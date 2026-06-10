# dreamDEX — a fully on-chain CLOB on Somnia, the Agentic L1

A portfolio-grade demo of a **central limit order book that lives entirely on-chain** — Somnia's
flagship use case. A fully on-chain CLOB is normally impractical: placing, resting and cancelling
orders are all transactions, matching is gas-heavy, and on a slow chain the book is stale before a
taker can act. **Somnia** changes the math: 1M+ TPS, sub-second finality and sub-cent fees let
matching and constant order churn run entirely in consensus.

**Where the speed comes from** (per [somnia.network/llms.txt](https://somnia.network/llms.txt)):
MultiStream consensus (every validator publishes its own data chain), IceDB (15–100 ns
reads/writes with built-in snapshotting), EVM bytecode compiled to near-native machine code, and
streaming compression with BLS aggregation — optimized single-core execution instead of parallel
execution that breaks down under correlated load.

**The agentic part matters for an exchange:**
- **Native Reactivity** — contracts execute the moment a condition is met, without being called.
  Stop orders need **no keeper bots** (`contracts/ReactiveStopOrder.sol` sketch; the demo's
  REACTIVE scene teaches it).
- **Somnia Agents** — consensus-validated compute jobs (JSON API Request, LLM Parse Website,
  LLM Inference) where multiple validators fetch & verify the same data. External prices with
  **no single oracle** (the *Index · Agent Feed* in the terminal's market strip).

## What's here

### 1. The terminal — `dreamDEX Terminal.html`
Dense multi-panel trading desk (dark theme, tabular numerals, no layout jank under live updates):
live candlestick chart (crosshair, your orders + position drawn on-chart), order book (vertical &
horizontal layouts, cumulative depth bars), depth chart, trades tape, order entry (Limit / Market /
Stop / TWAP, post-only & IOC, % slider, slippage estimate, full tx lifecycle), Position + PnL,
open orders / history / fills / balances, performance HUD (TPS, finality, gas, **SOMI burn
counter**), the **"Why Somnia?" benchmark overlay**, a **guided demo** teaching CLOB maker/taker
mechanics, a **"How it works"** explainer with a live source-code viewer, and a **DEMO / LIVE
mode switch** (Live connects a real injected wallet and switches it to Somnia; trading unlocks
once a contract is deployed).

### 2. Smart contracts — `contracts/`
- **`OrderBook.sol`** — per-market CLOB, ERC20 base × quote. Price-time priority via an intrusive
  doubly-linked list (O(1) cancel), bounded matching loop, slippage-guarded market orders,
  aggregated views, OpenZeppelin + full NatSpec.
- **`OrderBookNative.sol`** — variant quoting in **native SOMI** (`msg.value` escrow).
- **`ReactiveStopOrder.sol`** — *sketch*: keeper-free stop orders via Native Reactivity; the
  consensus-invoked `onPriceUpdate` callback replaces the keeper bot.
- **`test/OrderBook.t.sol`** — Foundry tests (rest / match / price improvement / cancel / market /
  slippage revert / aggregation).

### 3. Integration layer — `lib/` + `hooks/` (viem + wagmi v2)
One interface, `OrderBookClient`, two implementations: `MockClient` (preview) and `ChainClient`
(viem public client + wallet client, approve→place flow, WS event subscriptions). Swapping
**MockClient → ChainClient is the only change needed to go live.** `wallet.js` is the dependency-free
EIP-1193 bridge the HTML demo uses for Live mode.

## Somnia networks

| | Mainnet | Shannon Testnet |
|---|---|---|
| Chain ID | **5031** | **50312** |
| Currency | SOMI | STT |
| RPC | `https://api.infra.mainnet.somnia.network/` | `https://api.infra.testnet.somnia.network/` |
| Explorer | explorer.somnia.network | shannon-explorer.somnia.network |
| Test tokens | — | [testnet.somnia.network](https://testnet.somnia.network/) (faucet) or Discord `#dev-chat` |

Fully EVM-compatible — deploy with Hardhat / Foundry / viem unchanged.

## SOMI

Fixed supply of **1,000,000,000**; validators stake 5,000,000 SOMI to run a node; **50% of every
gas fee is burned** (the HUD's burn counter illustrates this). Distribution prioritizes community
(~27.9%) and ecosystem (~27.3%).

## Going live
1. Deploy `OrderBook.sol` (or `OrderBookNative.sol`) + tokens to Somnia (mainnet or Shannon).
2. Set the per-market address in `lib/wagmi.ts`; regenerate `lib/orderBookAbi.ts` from the ABI.
3. Swap `new MockClient(market)` → `new ChainClient(market, publicClient, walletClient, account)`.
   Every panel and hook is unchanged.

## Sources
- [Somnia docs](https://docs.somnia.network/) · [llms.txt](https://somnia.network/llms.txt) ·
  [Discord](https://discord.com/invite/somnia) · [Blog](https://somnianetwork.substack.com/)
- Performance figures (TPS, finality, fees, burn) are Somnia's published characteristics; the
  HUD/benchmark numbers in the demo are illustrative simulations of them.
