// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Address} from "@openzeppelin/contracts/utils/Address.sol";

/// @title  OrderBookNative — CLOB where the QUOTE asset is native SOMI
/// @notice Same price-time CLOB as OrderBook.sol, but the quote currency is the chain's
///         native token (SOMI on Somnia, used via msg.value / direct transfer — SOMI has
///         no ERC20 contract address, like ETH). Base remains an ERC20.
/// @dev    Buyers escrow SOMI by sending msg.value; sellers escrow base via transferFrom.
///         Settlement pays SOMI with Address.sendValue. price = SOMI per base, scaled 1e18.
contract OrderBookNative is ReentrancyGuard {
    using SafeERC20 for IERC20;
    using Address for address payable;

    uint256 public constant PRICE_SCALE = 1e18;
    enum Status { OPEN, FILLED, CANCELLED }

    struct Order {
        uint256 id;
        address trader;
        bool isBuy;
        uint128 price;
        uint128 amount;
        uint128 filled;
        uint64  timestamp;
        uint256 prev;
        uint256 next;
        Status  status;
    }

    IERC20 public immutable baseToken;
    mapping(uint256 => Order) public orders;
    mapping(address => uint256[]) public userOrderIds;
    uint256 public bidHead;
    uint256 public askHead;
    uint256 public nextOrderId = 1;

    event OrderPlaced(uint256 indexed id, address indexed trader, bool isBuy, uint128 price, uint128 amount);
    event OrderCancelled(uint256 indexed id);
    event OrderFilled(uint256 indexed id, uint128 filled, bool fullyFilled);
    event Trade(uint256 indexed takerId, uint256 indexed makerId, uint128 price, uint128 amount);

    constructor(IERC20 _baseToken) {
        baseToken = _baseToken;
    }

    // --- Limit buy: escrow native SOMI via msg.value ---
    function placeLimitBuy(uint128 price, uint128 amount) external payable nonReentrant returns (uint256 id) {
        require(price > 0 && amount > 0, "bad params");
        uint256 maxQuote = (uint256(amount) * price) / PRICE_SCALE;
        require(msg.value == maxQuote, "wrong SOMI value");
        id = _createOrder(true, price, amount);

        (uint256 baseFilled, uint256 quoteSpent) =
            _matchAsks(id, amount, price, type(uint256).max, msg.sender);

        uint128 remaining = amount - uint128(baseFilled);
        orders[id].filled = uint128(baseFilled);

        uint256 restEscrow = (uint256(remaining) * price) / PRICE_SCALE;
        uint256 refund = maxQuote - quoteSpent - restEscrow;
        if (refund > 0) payable(msg.sender).sendValue(refund);

        if (remaining > 0) _insert(id, true);
        else orders[id].status = Status.FILLED;
    }

    // --- Limit sell: escrow base ERC20 ---
    function placeLimitSell(uint128 price, uint128 amount) external nonReentrant returns (uint256 id) {
        require(price > 0 && amount > 0, "bad params");
        id = _createOrder(false, price, amount);
        baseToken.safeTransferFrom(msg.sender, address(this), amount);

        (uint256 baseFilled,) = _matchBids(id, amount, price, msg.sender);
        uint128 remaining = amount - uint128(baseFilled);
        orders[id].filled = uint128(baseFilled);

        if (remaining > 0) _insert(id, false);
        else orders[id].status = Status.FILLED;
    }

    function cancelOrder(uint256 id) external nonReentrant {
        Order storage o = orders[id];
        require(o.trader == msg.sender, "not owner");
        require(o.status == Status.OPEN, "not open");
        _unlink(id);
        o.status = Status.CANCELLED;
        uint128 remaining = o.amount - o.filled;
        if (remaining > 0) {
            if (o.isBuy) payable(o.trader).sendValue((uint256(remaining) * o.price) / PRICE_SCALE);
            else baseToken.safeTransfer(o.trader, remaining);
        }
        emit OrderCancelled(id);
    }

    // taker buy consumes asks; pays makers in SOMI, receives base
    function _matchAsks(uint256 takerId, uint128 remaining, uint128 maxPrice, uint256 budget, address taker)
        internal returns (uint256 baseFilled, uint256 quoteSpent)
    {
        uint256 cur = askHead;
        while (remaining > 0 && cur != 0) {
            Order storage m = orders[cur];
            if (m.price > maxPrice) break;
            uint128 avail = m.amount - m.filled;
            uint128 fill = remaining < avail ? remaining : avail;
            uint256 quote = (uint256(fill) * m.price) / PRICE_SCALE;
            if (quoteSpent + quote > budget) break;

            baseToken.safeTransfer(taker, fill);          // maker's escrowed base
            payable(m.trader).sendValue(quote);            // pay maker in SOMI

            m.filled += fill;
            baseFilled += fill; quoteSpent += quote; remaining -= fill;
            emit Trade(takerId, cur, m.price, fill);
            if (m.filled == m.amount) { m.status = Status.FILLED; emit OrderFilled(cur, m.filled, true); uint256 n = m.next; _unlink(cur); cur = n; }
            else { emit OrderFilled(cur, m.filled, false); }
        }
    }

    // taker sell consumes bids; receives SOMI, gives base
    function _matchBids(uint256 takerId, uint128 remaining, uint128 minPrice, address taker)
        internal returns (uint256 baseFilled, uint256 quoteReceived)
    {
        uint256 cur = bidHead;
        while (remaining > 0 && cur != 0) {
            Order storage m = orders[cur];
            if (m.price < minPrice) break;
            uint128 avail = m.amount - m.filled;
            uint128 fill = remaining < avail ? remaining : avail;
            uint256 quote = (uint256(fill) * m.price) / PRICE_SCALE;

            baseToken.safeTransfer(m.trader, fill);        // taker's escrowed base -> maker
            payable(taker).sendValue(quote);               // maker's escrowed SOMI -> taker

            m.filled += fill;
            baseFilled += fill; quoteReceived += quote; remaining -= fill;
            emit Trade(takerId, cur, m.price, fill);
            if (m.filled == m.amount) { m.status = Status.FILLED; emit OrderFilled(cur, m.filled, true); uint256 n = m.next; _unlink(cur); cur = n; }
            else { emit OrderFilled(cur, m.filled, false); }
        }
    }

    function _createOrder(bool isBuy, uint128 price, uint128 amount) internal returns (uint256 id) {
        id = nextOrderId++;
        orders[id] = Order(id, msg.sender, isBuy, price, amount, 0, uint64(block.timestamp), 0, 0, Status.OPEN);
        userOrderIds[msg.sender].push(id);
        emit OrderPlaced(id, msg.sender, isBuy, price, amount);
    }

    function _insert(uint256 id, bool isBuy) internal {
        uint128 price = orders[id].price;
        uint256 head = isBuy ? bidHead : askHead;
        if (head == 0) { if (isBuy) bidHead = id; else askHead = id; return; }
        uint256 cur = head; uint256 prev = 0;
        while (cur != 0) {
            uint128 p = orders[cur].price;
            bool keeps = isBuy ? (p >= price) : (p <= price);
            if (!keeps) break;
            prev = cur; cur = orders[cur].next;
        }
        orders[id].prev = prev; orders[id].next = cur;
        if (prev == 0) { if (isBuy) bidHead = id; else askHead = id; } else orders[prev].next = id;
        if (cur != 0) orders[cur].prev = id;
    }

    function _unlink(uint256 id) internal {
        Order storage o = orders[id];
        uint256 prev = o.prev; uint256 next = o.next;
        if (prev != 0) orders[prev].next = next;
        else if (bidHead == id) bidHead = next;
        else if (askHead == id) askHead = next;
        if (next != 0) orders[next].prev = prev;
        o.prev = 0; o.next = 0;
    }

    function getBestBid() external view returns (uint128, uint128) {
        if (bidHead == 0) return (0, 0);
        Order storage o = orders[bidHead]; return (o.price, o.amount - o.filled);
    }
    function getBestAsk() external view returns (uint128, uint128) {
        if (askHead == 0) return (0, 0);
        Order storage o = orders[askHead]; return (o.price, o.amount - o.filled);
    }
    function getUserOrders(address u) external view returns (uint256[] memory) { return userOrderIds[u]; }
}
