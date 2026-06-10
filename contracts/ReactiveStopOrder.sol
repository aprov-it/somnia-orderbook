// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

interface IOrderBookMinimal {
    function marketBuy(uint128 amount, uint256 maxQuoteIn) external returns (uint128);
    function marketSell(uint128 amount, uint256 minQuoteOut) external returns (uint128);
    function getBestBid() external view returns (uint128 price, uint128 size);
    function getBestAsk() external view returns (uint128 price, uint128 size);
    function quoteToken() external view returns (IERC20);
    function baseToken() external view returns (IERC20);
}

/// @title  ReactiveStopOrder — keeper-free stop orders (SKETCH)
/// @notice Stop orders that fire THEMSELVES using Somnia's Native Reactivity.
///
/// @dev    ╔══════════════════════════════════════════════════════════════════╗
///         ║  THE PROBLEM EVERYWHERE ELSE                                     ║
///         ║                                                                  ║
///         ║  A smart contract is inert: it only runs when an external        ║
///         ║  transaction calls it. So on every other chain, a "stop order"   ║
///         ║  needs an off-chain KEEPER — a bot (Gelato, Chainlink            ║
///         ║  Automation, a cron job) that watches the price and submits a    ║
///         ║  trigger tx. That bot is a trust assumption, a latency tax, a    ║
///         ║  gas-bidding race, and a single point of failure at the exact    ║
///         ║  moment (a price crash) when it matters most.                    ║
///         ║                                                                  ║
///         ║  ON SOMNIA — THE AGENTIC L1                                      ║
///         ║                                                                  ║
///         ║  Native Reactivity lets a contract LISTEN for on-chain (or       ║
///         ║  off-chain) conditions and execute the moment they're met,       ║
///         ║  with the same trust guarantees as ordinary execution. The       ║
///         ║  protective exit below is enforced by consensus itself: no       ║
///         ║  keeper, no bot, no race.                                        ║
///         ╚══════════════════════════════════════════════════════════════════╝
///
///         This file is a deliberately small SKETCH: the reactive registration
///         call (`_subscribePriceUpdates`) is pseudocode — bind it to Somnia's
///         reactivity API (see docs.somnia.network) when deploying. Everything
///         else (escrow, trigger logic, settlement through the CLOB) compiles
///         against the real OrderBook in this repo.
contract ReactiveStopOrder is ReentrancyGuard {
    using SafeERC20 for IERC20;

    struct Stop {
        address trader;
        bool isBuy;        // buy-stop triggers when price rises to/above `triggerPrice`
        uint128 triggerPrice;
        uint128 amount;    // base amount
        uint256 escrowed;  // quote (buy) or base (sell) held until fire/cancel
        bool active;
    }

    IOrderBookMinimal public immutable book;
    mapping(uint256 => Stop) public stops;
    uint256 public nextStopId = 1;

    event StopArmed(uint256 indexed id, address indexed trader, bool isBuy, uint128 triggerPrice, uint128 amount);
    event StopFired(uint256 indexed id, uint128 filled);
    event StopCancelled(uint256 indexed id);

    constructor(IOrderBookMinimal _book) {
        book = _book;
        // ── NATIVE REACTIVITY (pseudocode) ────────────────────────────────
        // Register this contract to be executed by consensus whenever the
        // order book's last/mark price changes — no external caller needed:
        //
        //   somniaReactive.subscribe(
        //       address(book),               // source of the condition
        //       IOrderBookMinimal.getBestBid.selector,
        //       this.onPriceUpdate.selector  // our consensus-invoked callback
        //   );
        // ──────────────────────────────────────────────────────────────────
    }

    /// @notice Escrow funds and arm a stop. From here on, NO ONE needs to
    ///         watch the market — consensus does.
    function armStop(bool isBuy, uint128 triggerPrice, uint128 amount, uint256 maxQuoteIn)
        external
        nonReentrant
        returns (uint256 id)
    {
        require(triggerPrice > 0 && amount > 0, "bad params");
        uint256 escrow;
        if (isBuy) {
            escrow = maxQuoteIn; // worst-case quote spend, refunded on fire
            book.quoteToken().safeTransferFrom(msg.sender, address(this), escrow);
        } else {
            escrow = amount;
            book.baseToken().safeTransferFrom(msg.sender, address(this), escrow);
        }
        id = nextStopId++;
        stops[id] = Stop(msg.sender, isBuy, triggerPrice, amount, escrow, true);
        emit StopArmed(id, msg.sender, isBuy, triggerPrice, amount);
    }

    /// @notice THE REACTIVE CALLBACK. On Somnia this is invoked BY CONSENSUS
    ///         whenever the subscribed condition updates — it is not (and need
    ///         not be) called by any user or bot. On other chains this exact
    ///         function would have to be poked by a trusted keeper.
    /// @param  lastPrice the new mark/last price pushed by the reactivity runtime
    function onPriceUpdate(uint128 lastPrice, uint256[] calldata armedIds) external nonReentrant {
        // NOTE: in production, restrict msg.sender to the reactivity runtime.
        for (uint256 i = 0; i < armedIds.length; ++i) {
            Stop storage s = stops[armedIds[i]];
            if (!s.active) continue;

            bool crossed = s.isBuy ? lastPrice >= s.triggerPrice : lastPrice <= s.triggerPrice;
            if (!crossed) continue;

            s.active = false;
            uint128 filled;
            if (s.isBuy) {
                book.quoteToken().approve(address(book), s.escrowed);
                filled = book.marketBuy(s.amount, s.escrowed);
                // refund any unspent quote escrow
                uint256 rest = book.quoteToken().balanceOf(address(this));
                if (rest > 0) book.quoteToken().safeTransfer(s.trader, rest);
                book.baseToken().safeTransfer(s.trader, filled);
            } else {
                book.baseToken().approve(address(book), s.escrowed);
                filled = book.marketSell(s.amount, 0);
                uint256 quoteOut = book.quoteToken().balanceOf(address(this));
                if (quoteOut > 0) book.quoteToken().safeTransfer(s.trader, quoteOut);
            }
            emit StopFired(armedIds[i], filled);
        }
    }

    /// @notice Cancel an armed stop; escrow returns instantly (sub-cent gas).
    function cancelStop(uint256 id) external nonReentrant {
        Stop storage s = stops[id];
        require(s.trader == msg.sender, "not owner");
        require(s.active, "not active");
        s.active = false;
        if (s.isBuy) book.quoteToken().safeTransfer(s.trader, s.escrowed);
        else book.baseToken().safeTransfer(s.trader, s.escrowed);
        emit StopCancelled(id);
    }
}
