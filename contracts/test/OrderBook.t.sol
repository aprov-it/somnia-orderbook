// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {OrderBook} from "../OrderBook.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @dev Minimal mintable ERC20 for the harness (WSOMI base / USDC quote stand-ins).
contract MockToken is ERC20 {
    constructor(string memory n, string memory s) ERC20(n, s) {}
    function mint(address to, uint256 a) external { _mint(to, a); }
}

/// @title OrderBook test outline — placeLimit / match / cancel / market-with-slippage.
/// @notice Run with `forge test -vvv`. PRICE_SCALE = 1e18; price = quote per 1e18 base.
contract OrderBookTest is Test {
    OrderBook book;
    MockToken base;  // WSOMI
    MockToken quote; // USDC

    address maker = address(0xMA);
    address taker = address(0xTA);

    uint128 constant PX = 1.05e18;     // 1.05 quote / base
    uint128 constant SIZE = 1000e18;   // 1000 base

    function setUp() public {
        base = new MockToken("Wrapped SOMI", "WSOMI");
        quote = new MockToken("USD Coin", "USDC");
        book = new OrderBook(base, quote);

        base.mint(maker, 1_000_000e18);
        quote.mint(taker, 1_000_000e18);
        base.mint(taker, 1_000_000e18);
        quote.mint(maker, 1_000_000e18);

        vm.prank(maker);  base.approve(address(book), type(uint256).max);
        vm.prank(maker);  quote.approve(address(book), type(uint256).max);
        vm.prank(taker);  base.approve(address(book), type(uint256).max);
        vm.prank(taker);  quote.approve(address(book), type(uint256).max);
    }

    // --- a resting limit ask escrows base and sits at the touch ---
    function test_placeLimit_rests() public {
        vm.prank(maker);
        uint256 id = book.placeLimitOrder(false, PX, SIZE); // sell

        (uint128 p, uint128 s) = book.getBestAsk();
        assertEq(p, PX);
        assertEq(s, SIZE);
        assertEq(base.balanceOf(address(book)), SIZE);     // escrowed
        assertEq(book.getUserOrders(maker)[0], id);
    }

    // --- a crossing buy matches the ask, partial then full ---
    function test_match_partialThenFull() public {
        vm.prank(maker);
        book.placeLimitOrder(false, PX, SIZE);             // ask 1000 @ 1.05

        // taker buys 400 -> partial fill, ask remains 600
        vm.prank(taker);
        book.placeLimitOrder(true, PX, 400e18);
        (, uint128 s1) = book.getBestAsk();
        assertEq(s1, 600e18);
        assertEq(base.balanceOf(taker), 1_000_000e18 + 400e18);

        // taker buys 600 -> ask fully consumed, book empty on ask side
        vm.prank(taker);
        book.placeLimitOrder(true, PX, 600e18);
        (uint128 p2,) = book.getBestAsk();
        assertEq(p2, 0);
    }

    // --- price improvement: buy limit above the ask fills at the maker's lower price ---
    function test_priceImprovement_refund() public {
        vm.prank(maker);
        book.placeLimitOrder(false, PX, SIZE);             // ask @ 1.05
        uint256 before = quote.balanceOf(taker);

        vm.prank(taker);
        book.placeLimitOrder(true, 1.10e18, SIZE);         // willing to pay 1.10
        // spent at 1.05, not 1.10 -> excess escrow refunded
        uint256 spent = before - quote.balanceOf(taker);
        assertEq(spent, uint256(PX) * SIZE / 1e18);
    }

    // --- cancel refunds the un-filled escrow and unlinks ---
    function test_cancel_refunds() public {
        vm.prank(maker);
        uint256 id = book.placeLimitOrder(true, PX, SIZE); // bid escrows quote
        uint256 locked = uint256(PX) * SIZE / 1e18;
        assertEq(quote.balanceOf(address(book)), locked);

        vm.prank(maker);
        book.cancelOrder(id);
        assertEq(quote.balanceOf(address(book)), 0);
        (uint128 p,) = book.getBestBid();
        assertEq(p, 0);
    }

    function test_cancel_onlyOwner() public {
        vm.prank(maker);
        uint256 id = book.placeLimitOrder(true, PX, SIZE);
        vm.prank(taker);
        vm.expectRevert(OrderBook.NotOwnerOfOrder.selector);
        book.cancelOrder(id);
    }

    // --- market buy fills against the book and refunds unspent quote ---
    function test_marketBuy() public {
        vm.prank(maker);
        book.placeLimitOrder(false, PX, SIZE);
        uint256 maxIn = uint256(PX) * 500e18 / 1e18 + 1e18; // budget for 500 + buffer

        vm.prank(taker);
        uint128 filled = book.marketBuy(500e18, maxIn);
        assertEq(filled, 500e18);
        assertEq(base.balanceOf(taker), 1_000_000e18 + 500e18);
    }

    // --- market order reverts when the cap can't cover the achievable price ---
    function test_marketBuy_slippageRevert() public {
        vm.prank(maker);
        book.placeLimitOrder(false, PX, SIZE);
        // budget only enough for ~10 base but ask 500 of liquidity at 1.05
        uint256 tinyCap = uint256(PX) * 10e18 / 1e18;

        vm.prank(taker);
        vm.expectRevert(OrderBook.SlippageExceeded.selector);
        book.marketBuy(500e18, tinyCap);
    }

    function test_marketSell_noLiquidityReverts() public {
        vm.prank(taker);
        vm.expectRevert(OrderBook.NoLiquidity.selector);
        book.marketSell(100e18, 0);
    }

    // --- aggregated view sums size across orders at the same price level ---
    function test_getOrderBook_aggregates() public {
        vm.prank(maker); book.placeLimitOrder(false, PX, 300e18);
        vm.prank(maker); book.placeLimitOrder(false, PX, 200e18);
        vm.prank(maker); book.placeLimitOrder(false, PX + 0.01e18, 100e18);

        (, , uint128[] memory askP, uint128[] memory askS) = book.getOrderBook(10);
        assertEq(askP.length, 2);
        assertEq(askP[0], PX);
        assertEq(askS[0], 500e18);          // 300 + 200 aggregated
        assertEq(askP[1], PX + 0.01e18);
        assertEq(askS[1], 100e18);
    }
}
