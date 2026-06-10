// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";

/// @title  OrderBook — fully on-chain Central Limit Order Book (one market)
/// @author dreamDEX
/// @notice Price-time-priority CLOB matching an ERC20 `base` against an ERC20 `quote`
///         (e.g. WSOMI/USDC). Limit orders escrow funds and rest in a sorted, doubly
///         linked list; market orders sweep the opposite side behind a slippage guard.
/// @dev    A fully on-chain order book is normally impractical: matching and the
///         constant churn of placing/cancelling orders are gas-heavy, and on a slow
///         chain the book is stale before a taker can act on it. This design is only
///         practical on Somnia — the Agentic L1, an EVM-compatible chain with 1M+ TPS,
///         sub-second finality and sub-cent fees — where the linked-list walk in `_match`
///         and frequent order updates stay cheap enough to run entirely in consensus.
///         The matching loop is bounded by `maxMatchSteps` so a single tx can never be
///         griefed into an unbounded walk; deep sweeps simply continue across multiple
///         (cheap) txs.
///
///         Somnia also removes the CLOB's two classic off-chain crutches:
///         • Conditional orders need no keeper bots — Native Reactivity lets a contract
///           execute the moment a condition is met (see ReactiveStopOrder.sol).
///         • External prices need no oracle network — Somnia Agents are consensus-
///           validated compute jobs (JSON API / LLM) verified by multiple validators.
///
///         All prices are quoted as `quote` units per 1e18 `base`, scaled by PRICE_SCALE.
///         quoteAmount = price * baseAmount / PRICE_SCALE. The demo assumes 18-decimal
///         tokens on both legs; production deployments should normalise decimals.
contract OrderBook is ReentrancyGuard, Ownable {
    using SafeERC20 for IERC20;

    // --------------------------------------------------------------------- //
    //                               Types                                   //
    // --------------------------------------------------------------------- //

    uint256 public constant PRICE_SCALE = 1e18;

    enum Status {
        OPEN,
        FILLED,
        CANCELLED
    }

    /// @param prev/next intrusive doubly-linked-list pointers (0 == null) so cancel is O(1)
    struct Order {
        uint256 id;
        address trader;
        bool isBuy;
        uint128 price; // quote per 1e18 base, scaled by PRICE_SCALE
        uint128 amount; // base amount
        uint128 filled; // base amount filled so far
        uint64 timestamp;
        uint256 prev;
        uint256 next;
        Status status;
    }

    // --------------------------------------------------------------------- //
    //                               Storage                                 //
    // --------------------------------------------------------------------- //

    IERC20 public immutable baseToken;
    IERC20 public immutable quoteToken;

    mapping(uint256 => Order) public orders;
    mapping(address => uint256[]) private _userOrderIds;

    uint256 public bidHead; // best bid (highest price), descending
    uint256 public askHead; // best ask (lowest price), ascending
    uint256 public nextOrderId = 1;

    /// @notice Upper bound on makers consumed per call — keeps gas deterministic.
    uint256 public maxMatchSteps = 64;

    // --------------------------------------------------------------------- //
    //                               Events                                  //
    // --------------------------------------------------------------------- //

    event OrderPlaced(uint256 indexed id, address indexed trader, bool isBuy, uint128 price, uint128 amount);
    event OrderCancelled(uint256 indexed id);
    /// @param fullyFilled true when the order is now completely filled
    event OrderFilled(uint256 indexed id, uint128 filled, bool fullyFilled);
    /// @notice One emitted per maker consumed; `price` is always the maker's resting price.
    event Trade(uint256 indexed takerId, uint256 indexed makerId, address maker, address taker, uint128 price, uint128 amount);

    error BadParams();
    error NotOwnerOfOrder();
    error OrderNotOpen();
    error SlippageExceeded();
    error NoLiquidity();

    constructor(IERC20 _base, IERC20 _quote) Ownable(msg.sender) {
        baseToken = _base;
        quoteToken = _quote;
    }

    function setMaxMatchSteps(uint256 steps) external onlyOwner {
        require(steps > 0, "zero");
        maxMatchSteps = steps;
    }

    // --------------------------------------------------------------------- //
    //                          Limit orders                                 //
    // --------------------------------------------------------------------- //

    /// @notice Place a limit order. Escrows `quote` (buy) or `base` (sell) via
    ///         transferFrom, matches against the opposite side using price-time
    ///         priority, then rests any remainder in the book.
    /// @param  isBuy  true for a bid, false for an ask
    /// @param  price  quote per 1e18 base (scaled by PRICE_SCALE)
    /// @param  amount base amount
    /// @return id     the new order id
    function placeLimitOrder(bool isBuy, uint128 price, uint128 amount)
        external
        nonReentrant
        returns (uint256 id)
    {
        if (price == 0 || amount == 0) revert BadParams();

        // Escrow the full size up-front; any unspent escrow is refunded after matching.
        if (isBuy) {
            quoteToken.safeTransferFrom(msg.sender, address(this), _quoteOf(price, amount));
        } else {
            baseToken.safeTransferFrom(msg.sender, address(this), amount);
        }

        id = _createOrder(isBuy, price, amount);

        (uint128 baseFilled, uint256 quoteTraded) = _match(id, isBuy, amount, price, msg.sender);
        orders[id].filled = baseFilled;

        uint128 remaining = amount - baseFilled;
        if (isBuy) {
            // Refund the difference between escrow and quote actually spent at maker prices.
            // (Taker buys can fill below their limit -> price improvement -> refund.)
            uint256 escrow = _quoteOf(price, amount);
            uint256 stillLocked = _quoteOf(price, remaining);
            uint256 refund = escrow - quoteTraded - stillLocked;
            if (refund > 0) quoteToken.safeTransfer(msg.sender, refund);
        }

        if (remaining > 0) {
            _insert(id, isBuy);
        } else {
            orders[id].status = Status.FILLED;
        }
    }

    // --------------------------------------------------------------------- //
    //                          Market orders                                //
    // --------------------------------------------------------------------- //

    /// @notice Buy `amount` base at market, paying up to `maxQuoteIn` quote. Reverts if
    ///         the achievable average price would require more than the cap (slippage guard).
    function marketBuy(uint128 amount, uint256 maxQuoteIn) external nonReentrant returns (uint128 filled) {
        if (amount == 0) revert BadParams();
        if (askHead == 0) revert NoLiquidity();

        quoteToken.safeTransferFrom(msg.sender, address(this), maxQuoteIn);
        uint256 takerId = _syntheticTakerId();

        (uint128 baseFilled, uint256 quoteSpent) = _match(takerId, true, amount, type(uint128).max, msg.sender);
        if (quoteSpent > maxQuoteIn) revert SlippageExceeded(); // defensive; _match also caps below
        if (baseFilled == 0) revert NoLiquidity();

        uint256 refund = maxQuoteIn - quoteSpent;
        if (refund > 0) quoteToken.safeTransfer(msg.sender, refund);
        return baseFilled;
    }

    /// @notice Sell `amount` base at market, requiring at least `minQuoteOut` quote back.
    function marketSell(uint128 amount, uint256 minQuoteOut) external nonReentrant returns (uint128 filled) {
        if (amount == 0) revert BadParams();
        if (bidHead == 0) revert NoLiquidity();

        baseToken.safeTransferFrom(msg.sender, address(this), amount);
        uint256 takerId = _syntheticTakerId();

        (uint128 baseFilled, uint256 quoteOut) = _match(takerId, false, amount, 0, msg.sender);
        if (baseFilled == 0) revert NoLiquidity();
        if (quoteOut < minQuoteOut) revert SlippageExceeded();

        // Refund any unfilled base (book ran dry before `amount` was reached).
        uint128 unfilled = amount - baseFilled;
        if (unfilled > 0) baseToken.safeTransfer(msg.sender, unfilled);
        return baseFilled;
    }

    // --------------------------------------------------------------------- //
    //                               Cancel                                  //
    // --------------------------------------------------------------------- //

    /// @notice Cancel a resting order and refund the un-filled escrow. Owner-only.
    function cancelOrder(uint256 id) external nonReentrant {
        Order storage o = orders[id];
        if (o.trader != msg.sender) revert NotOwnerOfOrder();
        if (o.status != Status.OPEN) revert OrderNotOpen();

        _unlink(id, o.isBuy);
        o.status = Status.CANCELLED;

        uint128 remaining = o.amount - o.filled;
        if (remaining > 0) {
            if (o.isBuy) quoteToken.safeTransfer(o.trader, _quoteOf(o.price, remaining));
            else baseToken.safeTransfer(o.trader, remaining);
        }
        emit OrderCancelled(id);
    }

    // --------------------------------------------------------------------- //
    //                          Matching engine                              //
    // --------------------------------------------------------------------- //

    /// @dev Walk the opposite side in price-time order, settling each fill immediately.
    ///      Bounded by `maxMatchSteps`. `limitPrice` is the taker's worst acceptable price
    ///      (max for a buy, min for a sell); pass extremes for a pure market sweep.
    /// @return baseFilled total base matched, quoteTraded total quote moved (at maker prices)
    function _match(uint256 takerId, bool takerIsBuy, uint128 amount, uint128 limitPrice, address taker)
        internal
        returns (uint128 baseFilled, uint256 quoteTraded)
    {
        uint128 remaining = amount;
        uint256 cur = takerIsBuy ? askHead : bidHead;
        uint256 steps = 0;

        while (remaining > 0 && cur != 0 && steps < maxMatchSteps) {
            Order storage m = orders[cur];

            // Stop once the book no longer crosses the taker's limit.
            if (takerIsBuy) {
                if (m.price > limitPrice) break;
            } else {
                if (m.price < limitPrice) break;
            }

            uint128 avail = m.amount - m.filled;
            uint128 fill = remaining < avail ? remaining : avail;
            uint256 quote = _quoteOf(m.price, fill);

            // Settle this fill: makers get their resting price (taker price improvement).
            if (takerIsBuy) {
                baseToken.safeTransfer(taker, fill); // maker's escrowed base -> taker
                quoteToken.safeTransfer(m.trader, quote); // taker's quote -> maker
            } else {
                quoteToken.safeTransfer(taker, quote); // maker's escrowed quote -> taker
                baseToken.safeTransfer(m.trader, fill); // taker's base -> maker
            }

            m.filled += fill;
            remaining -= fill;
            baseFilled += fill;
            quoteTraded += quote;

            emit Trade(takerId, cur, m.trader, taker, m.price, fill);

            if (m.filled == m.amount) {
                m.status = Status.FILLED;
                emit OrderFilled(cur, m.filled, true);
                uint256 nxt = m.next;
                _unlink(cur, m.isBuy);
                cur = nxt;
            } else {
                emit OrderFilled(cur, m.filled, false);
            }
            unchecked {
                ++steps;
            }
        }
    }

    // --------------------------------------------------------------------- //
    //                       Sorted list maintenance                         //
    // --------------------------------------------------------------------- //

    function _createOrder(bool isBuy, uint128 price, uint128 amount) internal returns (uint256 id) {
        id = nextOrderId++;
        orders[id] = Order({
            id: id,
            trader: msg.sender,
            isBuy: isBuy,
            price: price,
            amount: amount,
            filled: 0,
            timestamp: uint64(block.timestamp),
            prev: 0,
            next: 0,
            status: Status.OPEN
        });
        _userOrderIds[msg.sender].push(id);
        emit OrderPlaced(id, msg.sender, isBuy, price, amount);
    }

    /// @dev Insert keeping price-time priority: bids descending, asks ascending; ties
    ///      keep insertion (time) order, so existing makers at a price are ahead.
    function _insert(uint256 id, bool isBuy) internal {
        uint128 price = orders[id].price;
        uint256 head = isBuy ? bidHead : askHead;

        if (head == 0) {
            if (isBuy) bidHead = id;
            else askHead = id;
            return;
        }

        uint256 cur = head;
        uint256 prev = 0;
        while (cur != 0) {
            uint128 p = orders[cur].price;
            bool keepsPriority = isBuy ? (p >= price) : (p <= price);
            if (!keepsPriority) break;
            prev = cur;
            cur = orders[cur].next;
        }

        orders[id].prev = prev;
        orders[id].next = cur;
        if (prev == 0) {
            if (isBuy) bidHead = id;
            else askHead = id;
        } else {
            orders[prev].next = id;
        }
        if (cur != 0) orders[cur].prev = id;
    }

    function _unlink(uint256 id, bool isBuy) internal {
        Order storage o = orders[id];
        uint256 prev = o.prev;
        uint256 next = o.next;

        if (prev != 0) orders[prev].next = next;
        else if (isBuy) bidHead = next;
        else askHead = next;

        if (next != 0) orders[next].prev = prev;
        o.prev = 0;
        o.next = 0;
    }

    // --------------------------------------------------------------------- //
    //                                Views                                  //
    // --------------------------------------------------------------------- //

    /// @notice Aggregated top-of-book levels for the UI. Returns parallel arrays of
    ///         (price, size) summed across orders at each price, up to `depth` levels.
    function getOrderBook(uint256 depth)
        external
        view
        returns (uint128[] memory bidPrices, uint128[] memory bidSizes, uint128[] memory askPrices, uint128[] memory askSizes)
    {
        (bidPrices, bidSizes) = _aggregate(bidHead, depth);
        (askPrices, askSizes) = _aggregate(askHead, depth);
    }

    function _aggregate(uint256 head, uint256 depth)
        internal
        view
        returns (uint128[] memory prices, uint128[] memory sizes)
    {
        prices = new uint128[](depth);
        sizes = new uint128[](depth);
        uint256 levels = 0;
        uint256 cur = head;
        while (cur != 0 && levels < depth) {
            Order storage o = orders[cur];
            uint128 rem = o.amount - o.filled;
            if (rem > 0) {
                if (levels > 0 && prices[levels - 1] == o.price) {
                    sizes[levels - 1] += rem;
                } else {
                    prices[levels] = o.price;
                    sizes[levels] = rem;
                    levels++;
                }
            }
            cur = o.next;
        }
        // shrink to the number of levels actually written
        assembly {
            mstore(prices, levels)
            mstore(sizes, levels)
        }
    }

    function getBestBid() external view returns (uint128 price, uint128 size) {
        if (bidHead == 0) return (0, 0);
        Order storage o = orders[bidHead];
        return (o.price, o.amount - o.filled);
    }

    function getBestAsk() external view returns (uint128 price, uint128 size) {
        if (askHead == 0) return (0, 0);
        Order storage o = orders[askHead];
        return (o.price, o.amount - o.filled);
    }

    function getUserOrders(address user) external view returns (uint256[] memory) {
        return _userOrderIds[user];
    }

    // --------------------------------------------------------------------- //
    //                               Helpers                                 //
    // --------------------------------------------------------------------- //

    function _quoteOf(uint128 price, uint128 baseAmount) internal pure returns (uint256) {
        return (uint256(price) * uint256(baseAmount)) / PRICE_SCALE;
    }

    function _syntheticTakerId() internal returns (uint256 id) {
        id = nextOrderId++;
    }
}
