# dreamDEX CLOB — frontend skeleton (viem + wagmi)

Type-checked against viem v2 + wagmi v2 (`tsc --noEmit` clean).

## The one idea
The terminal only ever talks to `OrderBookClient`. Two implementations:
- `MockClient` — in-memory matching engine that mirrors `OrderBook.sol` (price-time
  priority, partial fills, price improvement) and emits the SAME events. Drives an
  interactive preview with no chain/wallet. Has an auto-flow that injects orders so
  the book feels alive.
- `ChainClient` — reads `getOrderBook` / `getUserOrders` via a viem public client
  (WebSocket on Somnia for live events), writes via the wagmi wallet client, handles
  the ERC20 approve -> place flow, and live-updates from contract events.

Switch source in `lib/client/index.ts` (`createClient("mock" | "chain")`).

## Files
- `lib/somnia.ts` — Somnia mainnet (5031) + Shannon testnet (50312) viem chains.
- `lib/wagmi.ts` — wagmi config + per-market deployment config (`MARKETS`).
- `lib/orderBookAbi.ts` — ABI generated from the compiled contract.
- `lib/types.ts` — Side / Level / OrderBookSnapshot / TradeTick / UserOrder.
- `lib/client/*` — the client interface + Mock + Chain.
- `hooks/useOrderBook.ts` — book + trade tape subscription.
- `hooks/useTrade.ts` — order actions with tx-lifecycle state for the submit button.

## Wiring into the Claude Design prompt
The prompt's "put the data source behind one interface (OrderBookClient) with Mock
and Chain implementations" is exactly this. Drop these files in, point the UI panels
at `useOrderBook(client)` and `useTrade(client)`, and build the visual terminal on top.

## To go live on Somnia
1. Deploy `OrderBook.sol` + mock tokens; fill addresses in `MARKETS`.
2. `const client = new ChainClient(market, walletClient, account)`.
3. Everything else (panels, hooks) is unchanged.
