/* "How it works" — full-screen explainer: demo↔live, the OrderBookClient seam,
   order lifecycle, UI→contract map, why-Somnia, live source preview, go-live steps. */

const HIW_FILES = [
  { key: "ob", label: "OrderBook.sol", path: "contracts/OrderBook.sol", lang: "sol",
    blurb: "Per-market CLOB: ERC20 base × ERC20 quote. Price-time priority via an intrusive doubly-linked list (O(1) cancel); bounded matching loop.",
    symbols: [
      ["placeLimitOrder", "Escrows funds, matches against the opposite side, rests the remainder."],
      ["marketBuy", "Sweeps the asks behind a maxQuoteIn slippage guard; refunds the unspent."],
      ["_match", "The engine: walks the book in price-time order, settling each fill atomically."],
      ["cancelOrder", "Owner-only; unlinks the order and refunds un-filled escrow."],
      ["getOrderBook", "Aggregated bid/ask levels for the UI."],
    ] },
  { key: "obn", label: "OrderBookNative.sol", path: "contracts/OrderBookNative.sol", lang: "sol",
    blurb: "Same engine, but the quote leg is native SOMI — escrow via msg.value, settle with sendValue. Shows SOMI used like ETH.",
    symbols: [["placeBuyLimit", "payable — escrows SOMI directly from msg.value."], ["receive", "Accepts native SOMI settlement."]] },
  { key: "test", label: "OrderBook.t.sol", path: "contracts/test/OrderBook.t.sol", lang: "sol",
    blurb: "Foundry tests: rest a limit, partial→full match, price-improvement refund, cancel + owner guard, market buy, slippage revert, aggregation.",
    symbols: [["test_match_partialThenFull", "Crossing buy fills an ask partially, then fully."], ["test_marketBuy_slippageRevert", "Reverts when the cap can't cover the price."]] },
  { key: "react", label: "ReactiveStopOrder.sol", path: "contracts/ReactiveStopOrder.sol", lang: "sol",
    blurb: "Sketch: keeper-free stop orders via Somnia's Native Reactivity — the contract listens for price updates in consensus and fires the stop itself. No off-chain bots.",
    symbols: [["armStop", "Escrows funds and registers the trigger condition on-chain."], ["onPriceUpdate", "Executed by consensus when the condition is met — no external transaction."]] },
  { key: "chain", label: "chainClient.ts", path: "lib/client/chainClient.ts", lang: "ts",
    blurb: "The viem/wagmi implementation of OrderBookClient. Reads via a public client (WS for live events), writes via the wallet client, handles approve→place.",
    symbols: [["placeLimit", "approve → writeContract(placeLimitOrder) → wait for receipt."], ["subscribe", "watchContractEvent → same event shapes the MockClient emits."]] },
];

const SOL_KW = "pragma|solidity|contract|interface|library|is|public|private|internal|external|view|pure|payable|returns|return|function|constructor|modifier|event|emit|struct|enum|mapping|memory|storage|calldata|if|else|for|while|require|revert|error|using|import|new|address|bool|uint256|uint128|uint64|uint8|uint|int|bytes32|bytes|string|immutable|constant|override|virtual|indexed|unchecked|assembly|this|true|false|nonReentrant|onlyOwner";
const TS_KW = "import|export|from|const|let|var|function|return|type|interface|class|extends|implements|public|private|readonly|async|await|new|if|else|for|while|try|catch|throw|of|as|typeof|void|null|undefined|true|false|this|enum|namespace|abstract|get|set";

function escapeHtml(s) { return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }

function highlight(code, lang) {
  var esc = escapeHtml(code);
  var kw = lang === "ts" ? TS_KW : SOL_KW;
  var re = new RegExp(
    "(\\/\\*[\\s\\S]*?\\*\\/|\\/\\/[^\\n]*)" +          // comments
    "|(\"(?:[^\"\\\\]|\\\\.)*\"|'(?:[^'\\\\]|\\\\.)*')" + // strings
    "|\\b(\\d[\\d_\\.ex]*)\\b" +                          // numbers
    "|\\b(" + kw + ")\\b", "g");
  return esc.replace(re, function (m, c, s, n, k) {
    if (c) return '<span class="tk-c">' + c + "</span>";
    if (s) return '<span class="tk-s">' + s + "</span>";
    if (n) return '<span class="tk-n">' + n + "</span>";
    if (k) return '<span class="tk-k">' + k + "</span>";
    return m;
  });
}

function CodeViewer() {
  const [sel, setSel] = React.useState("ob");
  const [code, setCode] = React.useState("");
  const [err, setErr] = React.useState(null);
  const preRef = React.useRef(null);
  const file = HIW_FILES.find((f) => f.key === sel);

  React.useEffect(() => {
    let alive = true;
    setCode(""); setErr(null);
    const embedded = window.__DD_SOURCES && window.__DD_SOURCES[file.path];
    if (embedded) { setCode(embedded); return; }
    fetch(file.path).then((r) => { if (!r.ok) throw new Error("HTTP " + r.status); return r.text(); })
      .then((t) => { if (alive) setCode(t); })
      .catch((e) => { if (alive) setErr(String(e.message || e)); });
    return () => { alive = false; };
  }, [sel]);

  function jumpTo(name) {
    const pre = preRef.current; if (!pre || !code) return;
    const idx = code.indexOf(name + "(") >= 0 ? code.indexOf(name + "(") : code.indexOf(name);
    if (idx < 0) return;
    const line = code.slice(0, idx).split("\n").length;
    pre.scrollTop = Math.max(0, (line - 3) * 18);
  }

  const lineCount = code ? code.split("\n").length : 0;
  return (
    <div className="cv">
      <div className="cv-tabs">
        {HIW_FILES.map((f) =>
          <button key={f.key} className={"cv-tab" + (f.key === sel ? " active" : "")} onClick={() => setSel(f.key)}>
            {f.label}
          </button>
        )}
        <div style={{ flex: 1 }} />
        <span className="cv-meta mono">{lineCount ? lineCount + " lines" : ""}</span>
      </div>
      <div className="cv-body">
        <div className="cv-code-wrap">
          {err
            ? <div className="cv-err">Couldn't load {file.path} — {err}</div>
            : !code
              ? <div className="cv-err">Loading {file.label}…</div>
              : <pre className="cv-code" ref={preRef}><code dangerouslySetInnerHTML={{ __html: highlight(code, file.lang) }} /></pre>}
        </div>
        <div className="cv-side">
          <div className="cv-blurb">{file.blurb}</div>
          <div className="cv-sym-title">Key symbols</div>
          {file.symbols.map(([name, note]) =>
            <button key={name} className="cv-sym" onClick={() => jumpTo(name)}>
              <span className="cv-sym-name mono">{name}</span>
              <span className="cv-sym-note">{note}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/* ---- diagram + map data ---- */
const UI_MAP = [
  ["Place limit (Buy / Sell)", "placeLimitOrder(isBuy, price, amount)", "OrderPlaced · Trade · OrderFilled"],
  ["Market order", "marketBuy / marketSell(amount, slippage)", "Trade · OrderFilled"],
  ["Cancel resting order", "cancelOrder(id)", "OrderCancelled"],
  ["Stop order (keeper-free)", "ReactiveStopOrder.armStop(...) → fires via Native Reactivity", "StopArmed · StopFired"],
  ["Index price", "Somnia Agent · JSON API Request (consensus-validated)", "— (agent round)"],
  ["Order book + depth", "getOrderBook(depth) · getBestBid / getBestAsk", "— (view)"],
  ["Your open orders", "getUserOrders(address)", "— (view)"],
  ["Approve (two-step)", "IERC20.approve(orderBook, amount)", "Approval"],
];

const LIFECYCLE = [
  ["01", "Approve", "ERC20.approve(orderBook, amount) — one-time allowance so the contract can pull your escrow.", "Approval"],
  ["02", "Place", "placeLimitOrder escrows quote (buy) or base (sell) via transferFrom.", "OrderPlaced"],
  ["03", "Match", "_match walks the opposite side in price-time order; each fill transfers base/quote atomically.", "Trade · OrderFilled"],
  ["04", "Rest / settle", "Unfilled remainder rests in the book; fully-filled orders leave it. Cancel refunds escrow.", "OrderCancelled"],
];

function HowItWorks({ open, onClose, onBenchmark }) {
  const [sec, setSec] = React.useState("overview");
  const bodyRef = React.useRef(null);
  if (!open) return null;
  const NAV = [
    ["overview", "Overview"], ["arch", "Architecture"], ["lifecycle", "Order lifecycle"],
    ["map", "UI → Contract"], ["why", "Why Somnia"], ["agents", "Agents & Reactivity"], ["code", "Source code"], ["golive", "Go live"],
  ];
  function go(id) {
    setSec(id);
    const el = bodyRef.current && bodyRef.current.querySelector('[data-sec="' + id + '"]');
    if (el && bodyRef.current) bodyRef.current.scrollTo({ top: el.offsetTop - 12, behavior: "smooth" });
  }

  return (
    <div className="overlay-scrim" onClick={onClose}>
      <div className="hiw" onClick={(e) => e.stopPropagation()}>
        <div className="hiw-head">
          <div>
            <div className="hiw-kicker">⚙ Architecture &amp; mechanics</div>
            <h2 className="hiw-title">How dreamDEX works</h2>
          </div>
          <button className="bench-close" onClick={onClose}>✕</button>
        </div>

        <div className="hiw-main">
          <nav className="hiw-nav">
            {NAV.map(([id, label]) =>
              <button key={id} className={"hiw-navitem" + (sec === id ? " active" : "")} onClick={() => go(id)}>{label}</button>
            )}
          </nav>

          <div className="hiw-body" ref={bodyRef} onScroll={(e) => {
            // highlight nav by scroll position
            const secs = e.currentTarget.querySelectorAll("[data-sec]");
            let cur = sec;
            secs.forEach((s) => { if (s.offsetTop - 60 <= e.currentTarget.scrollTop) cur = s.getAttribute("data-sec"); });
            if (cur !== sec) setSec(cur);
          }}>
            {/* OVERVIEW */}
            <section data-sec="overview" className="hiw-sec">
              <h3>Demo vs. Live</h3>
              <p className="hiw-p">dreamDEX runs the exact same UI over two interchangeable data sources. <strong>Demo</strong> drives everything from an in-memory matching engine that mirrors the contract's semantics and emits the same events. <strong>Live</strong> connects your real wallet and switches it to Somnia.</p>
              <div className="hiw-cards2">
                <div className="hiw-card demo">
                  <div className="hiw-card-tag">DEMO</div>
                  <ul><li>In-memory CLOB engine</li><li>Simulated market flow, fills &amp; PnL</li><li>Instant, no wallet needed</li><li>Same event shapes as on-chain</li></ul>
                </div>
                <div className="hiw-card live">
                  <div className="hiw-card-tag">LIVE</div>
                  <ul><li>Real injected wallet (EIP-1193)</li><li>Switches to Somnia (5031 / 50312)</li><li>Reads your real native balance</li><li>Trading unlocks once an OrderBook is deployed &amp; wired</li></ul>
                </div>
              </div>
              <p className="hiw-note">In this preview no contract is deployed, so Live keeps market data simulated and disables order submission — wallet, network and native balance are real.</p>
            </section>

            {/* ARCHITECTURE */}
            <section data-sec="arch" className="hiw-sec">
              <h3>The OrderBookClient seam</h3>
              <p className="hiw-p">The UI only ever talks to one interface. Two implementations sit behind it; swapping <span className="mono">MockClient → ChainClient</span> is the single change to go live.</p>
              <div className="arch-diagram">
                <div className="arch-row"><div className="arch-box ui">UI panels<span>book · chart · entry · orders</span></div></div>
                <div className="arch-arrow">↓</div>
                <div className="arch-row"><div className="arch-box hook">React hooks<span>useOrderBook · useTrade · useBalances</span></div></div>
                <div className="arch-arrow">↓</div>
                <div className="arch-row"><div className="arch-box iface">interface OrderBookClient<span>getOrderBook · placeLimit · cancel · subscribe</span></div></div>
                <div className="arch-arrow">↓ one of ↓</div>
                <div className="arch-row split">
                  <div className="arch-box mock">MockClient<span>in-memory engine (this demo)</span></div>
                  <div className="arch-box chain">ChainClient<span>viem public + wallet client</span></div>
                </div>
                <div className="arch-arrow only-right">↓</div>
                <div className="arch-row right">
                  <div className="arch-box contract">OrderBook.sol<span>on Somnia · matching in consensus</span></div>
                </div>
              </div>
            </section>

            {/* LIFECYCLE */}
            <section data-sec="lifecycle" className="hiw-sec">
              <h3>Order lifecycle</h3>
              <p className="hiw-p">A limit order is a sequence of on-chain transactions and events:</p>
              <div className="life-steps">
                {LIFECYCLE.map(([n, t, d, ev]) =>
                  <div key={n} className="life-step">
                    <div className="life-n mono">{n}</div>
                    <div className="life-t">{t}</div>
                    <div className="life-d">{d}</div>
                    <div className="life-ev mono">{ev}</div>
                  </div>
                )}
              </div>
            </section>

            {/* UI -> CONTRACT MAP */}
            <section data-sec="map" className="hiw-sec">
              <h3>Each UI action → Solidity function</h3>
              <div className="map-table">
                <div className="map-head"><span>UI action</span><span>Contract call</span><span>Events</span></div>
                {UI_MAP.map(([a, fn, ev]) =>
                  <div key={a} className="map-row">
                    <span className="map-a">{a}</span>
                    <span className="map-fn mono">{fn}</span>
                    <span className="map-ev mono">{ev}</span>
                  </div>
                )}
              </div>
            </section>

            {/* WHY SOMNIA */}
            <section data-sec="why" className="hiw-sec">
              <h3>Why this is only practical on Somnia</h3>
              <p className="hiw-p">Placing, resting and cancelling orders are all transactions — a real book churns constantly. That's unaffordable or too slow almost everywhere. Somnia — <strong>the Agentic L1</strong> — delivers 1M+ TPS, sub-second finality and sub-cent fees, letting the matching loop and constant order updates run entirely in consensus. Fully on-chain order book exchanges are one of its flagship use cases.</p>
              <p className="hiw-p" style={{ marginTop: 10 }}>Under the hood: <strong>MultiStream consensus</strong> (every validator publishes its own data chain), <strong>IceDB</strong> (15–100 ns reads/writes) and EVM bytecode <strong>compiled to near-native machine code</strong> — single-core speed instead of fragile parallelism.</p>
              <div className="why-stats">
                <div className="why-stat"><span className="num">1M+</span><span>TPS</span></div>
                <div className="why-stat"><span className="num">~0.8s</span><span>finality</span></div>
                <div className="why-stat"><span className="num">&lt;$0.001</span><span>gas / order</span></div>
              </div>
              <button className="hiw-btn" onClick={() => { onClose(); onBenchmark && onBenchmark(); }}>Open the benchmark →</button>
            </section>

            {/* AGENTS & REACTIVITY */}
            <section data-sec="agents" className="hiw-sec">
              <h3>Agents &amp; Native Reactivity</h3>
              <p className="hiw-p">Two Somnia primitives change what an exchange contract can do by itself:</p>

              <div className="hiw-cards2" style={{ maxWidth: 880 }}>
                <div className="hiw-card live" style={{ borderColor: "rgba(47,224,224,0.35)" }}>
                  <div className="hiw-card-tag" style={{ background: "rgba(47,224,224,0.12)", color: "var(--cyan)" }}>NATIVE REACTIVITY</div>
                  <ul>
                    <li>Contracts respond to on-chain / off-chain events <strong>without being called</strong></li>
                    <li>No keeper bots, no cron jobs, no Gelato</li>
                    <li><strong>Applied here:</strong> stop orders fire in consensus the instant price crosses the trigger — see <span className="mono">ReactiveStopOrder.sol</span> below and the REACTIVE scene in the guided demo</li>
                  </ul>
                </div>
                <div className="hiw-card demo">
                  <div className="hiw-card-tag">SOMNIA AGENTS</div>
                  <ul>
                    <li>Consensus-validated compute jobs: multiple validators fetch &amp; verify the same data — <strong>no single oracle</strong></li>
                    <li>Three types: <span className="mono">JSON API Request</span>, <span className="mono">LLM Parse Website</span>, <span className="mono">LLM Inference</span></li>
                    <li>Invoked via standard Solidity ABI encoding</li>
                    <li><strong>Applied here:</strong> the oracle-free <em>Index · Agent Feed</em> price in the market strip</li>
                  </ul>
                </div>
              </div>
              <p className="hiw-note">In this preview both are simulated; on Somnia they run with the same trust guarantees as on-chain execution.</p>
            </section>

            {/* SOURCE */}
            <section data-sec="code" className="hiw-sec">
              <h3>Source code</h3>
              <p className="hiw-p">The companion contracts and the viem/wagmi integration — loaded live from the project:</p>
              <CodeViewer />
            </section>

            {/* GO LIVE */}
            <section data-sec="golive" className="hiw-sec">
              <h3>Go live in 3 steps</h3>
              <div className="golive">
                <div className="golive-step"><div className="gl-n mono">1</div><div><b>Deploy</b> OrderBook.sol (or OrderBookNative.sol) and your base/quote tokens to Somnia.</div></div>
                <div className="golive-step"><div className="gl-n mono">2</div><div><b>Wire addresses</b> — set the per-market deployment address in <span className="mono">lib/wagmi.ts</span> and regenerate <span className="mono">orderBookAbi.ts</span> from the compiled ABI.</div></div>
                <div className="golive-step"><div className="gl-n mono">3</div><div><b>Swap the client</b> — that's the only code change:</div></div>
              </div>
              <pre className="cv-code golive-code"><code dangerouslySetInnerHTML={{ __html: highlight(
                '// before (demo)\nconst client = new MockClient(market);\n\n// after (live on Somnia) — every panel & hook unchanged\nconst client = new ChainClient(market, publicClient, walletClient, account);', "ts") }} /></pre>
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}

Object.assign(window, { HowItWorks, CodeViewer });
