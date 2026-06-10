/* Somnia performance layer: live HUD ribbon, the LOUD benchmark overlay,
   and a RainbowKit-style connect / network-switch modal. */

/* ------- live network feed (simulated, plausible Somnia numbers) ------- */
function usePerf() {
  const [p, setP] = React.useState({ tps: 842000, block: 48213907, blockMs: 480, finalityMs: 820, gasUsd: 0.0006, load: 0.8, burned: 132450 });
  React.useEffect(() => {
    const id = setInterval(() => {
      setP((s) => {
        const tps = Math.max(640000, Math.min(1180000, s.tps + (Math.random() - 0.5) * 90000));
        return {
          tps,
          block: s.block + 1 + (Math.random() > 0.7 ? 1 : 0),
          blockMs: 360 + Math.round(Math.random() * 280),
          finalityMs: 720 + Math.round(Math.random() * 220),
          gasUsd: 0.0004 + Math.random() * 0.0005,
          load: tps / 1180000,
          burned: s.burned + 0.3 + Math.random() * 0.3, // 50% of gas is burned (illustrative 24h figure)
        };
      });
    }, 300);
    return () => clearInterval(id);
  }, []);
  return p;
}

/* Simulated Somnia Agent price feed — consensus-validated JSON API agent
   (multiple validators fetch & verify; no single oracle). Tracks last with a
   small independent deviation, refreshing every ~2s like a real agent round. */
function useAgentFeed(last) {
  const ref = React.useRef(last);
  ref.current = last;
  const [idx, setIdx] = React.useState(last);
  React.useEffect(() => {
    const tick = () => {
      const t = 100000000000000n; // 0.0001 × 1e18 (no ** — Babel transpiles it to Math.pow, which breaks BigInt)
      const off = BigInt(Math.floor((Math.random() - 0.5) * 6));
      setIdx(ref.current + t * off);
    };
    tick();
    const id = setInterval(tick, 2200);
    return () => clearInterval(id);
  }, []);
  return idx;
}

function fmtInt(n) { return Math.round(n).toLocaleString("en-US"); }

function PerfHud({ perf, onBenchmark, onPlayDemo, demoRunning, live, connected, wrongNet, address, chainName, chainSym, realNative, onHowItWorks, floodOn, onToggleFlood, ops }) {
  const cell = (label, value, accent) =>
    React.createElement("div", { className: "ph-cell", key: label },
      React.createElement("span", { className: "ph-label" }, label),
      React.createElement("span", { className: "ph-val num", style: accent ? { color: accent } : null }, value)
    );
  return (
    <div className={"perfhud" + (live ? " islive" : "")}>
      <div className="ph-brand">
        <span className="ph-bolt" style={live ? { color: "#ff5a72", filter: "drop-shadow(0 0 6px #ff5a72)" } : null}>⚡</span>
        <span className="ph-net">{live ? "SOMNIA" : "SOMNIA \u00b7 AGENTIC\u00a0L1"}</span>
        <span className="ph-live">
          <span className="dot live" style={live ? { background: "#ff5a72", boxShadow: "0 0 8px #ff5a72" } : null} />
          {live ? "LIVE" : "live"}
        </span>
      </div>
      <div className="ph-divider" />
      {live ? (
        <React.Fragment>
          {cell("WALLET", connected ? address : "not connected", connected ? null : "var(--txt-dim)")}
          {cell("NETWORK", wrongNet ? "wrong — switch" : chainName, wrongNet ? "var(--ask-2)" : "var(--bid-2)")}
          {cell("BALANCE", realNative != null ? fmt.amt(realNative) + " " + chainSym : "—")}
          {cell("ORDERBOOK", "not deployed", "var(--warn)")}
          {cell("TPS", fmtInt(perf.tps), "var(--cyan)")}
        </React.Fragment>
      ) : (
        <React.Fragment>
          {cell("TPS", fmtInt(perf.tps), "var(--cyan)")}
          {cell("BLOCK", "#" + fmtInt(perf.block))}
          {cell("BLOCK TIME", perf.blockMs + "ms")}
          {cell("FINALITY", (perf.finalityMs / 1000).toFixed(2) + "s", "var(--bid-2)")}
          {cell("GAS / ORDER", "$" + perf.gasUsd.toFixed(4))}
          {cell("SOMI BURNED \u00b7 24H", fmtInt(perf.burned), "var(--warn)")}
          {floodOn && cell("BOOK ORDERS / S", fmtInt(ops || 0), "var(--ask-2)")}
          {!floodOn && <div className="ph-loadwrap">
            <span className="ph-label">NETWORK LOAD</span>
            <div className="ph-loadbar"><i style={{ width: (perf.load * 100).toFixed(0) + "%" }} /></div>
          </div>}
        </React.Fragment>
      )}
      <div className="ph-spacer" />
      {live
        ? <span className="ph-livenote">market data simulated · trading needs a deployed OrderBook</span>
        : <span className="ph-livenote">network figures illustrative</span>}
      {!live && <button className={"ph-demo" + (floodOn ? " running" : "")} onClick={onToggleFlood} title="Hammer the book with hundreds of orders/sec — the kind of churn only Somnia can settle on-chain">
        {floodOn ? <React.Fragment><span className="ph-stopsq" />Stop flood</React.Fragment> : <React.Fragment>⚡ Flood</React.Fragment>}
      </button>}
      <button className={"ph-demo" + (demoRunning ? " running" : "")} onClick={onPlayDemo}>
        {demoRunning
          ? <React.Fragment><span className="ph-stopsq" />Stop demo</React.Fragment>
          : <React.Fragment><span className="ph-play">▶</span>Play demo</React.Fragment>}
      </button>
      <button className="ph-bench" onClick={onBenchmark}>
        Why Somnia? <span style={{ opacity: .6 }}>▸</span>
      </button>
    </div>
  );
}

/* --------------------------- benchmark overlay --------------------------- */
const VENUES = [
  { key: "eth", name: "Ethereum L1", sub: "monolithic settlement",
    costUsd: 2.85, finalitySec: 780, tps: 22, onchain: "Impractical", tone: "bad",
    note: "A resting + cancelled order can cost dollars in gas. A book that updates every block is unaffordable." },
  { key: "l2", name: "Arbitrum / Base", sub: "optimistic rollup",
    costUsd: 0.032, finalitySec: 420, tps: 250, onchain: "Rare", tone: "warn",
    note: "Cheaper, but matching still competes for blockspace and true finality waits on L1 settlement." },
  { key: "off", name: "Off-chain CLOB", sub: "centralized matching",
    costUsd: 0.0, finalitySec: 0.05, tps: 100000, onchain: "No", tone: "warn",
    note: "Fast and cheap — because the order book isn't on-chain at all. You trust an operator, not a contract." },
  { key: "somnia", name: "Somnia", sub: "the Agentic L1 \u00b7 1M+ TPS",
    costUsd: 0.0006, finalitySec: 0.82, tps: 1000000, onchain: "Yes", tone: "good",
    note: "Matching runs in consensus. Sub-cent fees and sub-second finality make a fully on-chain book practical \u2014 it's Somnia's flagship use case." },
];

function BenchmarkOverlay({ open, onClose, perf }) {
  const [orders, setOrders] = React.useState(1000);
  if (!open) return null;
  const maxCost = Math.max(...VENUES.map((v) => v.costUsd)) || 1;
  const maxTps = Math.max(...VENUES.map((v) => v.tps));
  const bar = (v, max, val) => Math.max(2, (val / max) * 100);

  return (
    <div className="overlay-scrim" onClick={onClose}>
      <div className="bench" onClick={(e) => e.stopPropagation()}>
        <div className="bench-head">
          <div>
            <div className="bench-kicker">⚡ The case for an on-chain order book</div>
            <h2 className="bench-title">A limit order is a <em>state write</em>.<br />Do it thousands of times a second — trustlessly.</h2>
          </div>
          <button className="bench-close" onClick={onClose}>✕</button>
        </div>

        <p className="bench-lede">
          Placing, resting, and cancelling orders are all on-chain transactions. A real order book churns
          constantly — which is exactly what makes a <strong>fully on-chain CLOB</strong> impractical almost everywhere.
          Here's the same single order across venues:
        </p>

        <div className="bench-grid">
          <div className="bench-col-head">
            <span>Venue</span><span className="r">Cost / order</span><span className="r">Time to finality</span><span className="r">On-chain book</span><span className="r">Order throughput</span>
          </div>
          {VENUES.map((v) =>
            <div key={v.key} className={"bench-row tone-" + v.tone}>
              <div className="bv-name">
                <div className="bv-dot" />
                <div><div className="bv-title">{v.name}</div><div className="bv-sub">{v.sub}</div></div>
              </div>
              <div className="bv-metric r">
                <span className="bv-num">{v.costUsd === 0 ? "$0*" : "$" + v.costUsd.toFixed(v.costUsd < 0.01 ? 4 : 2)}</span>
                <div className="bv-bar"><i style={{ width: bar(v, maxCost, v.costUsd) + "%" }} /></div>
              </div>
              <div className="bv-metric r">
                <span className="bv-num">{v.finalitySec >= 60 ? (v.finalitySec / 60).toFixed(0) + "m" : v.finalitySec + "s"}</span>
              </div>
              <div className="bv-metric r">
                <span className={"bv-pill " + v.tone}>{v.onchain}</span>
              </div>
              <div className="bv-metric r">
                <span className="bv-num">{v.tps >= 1000 ? fmtInt(v.tps / 1000) + "K" : v.tps}/s</span>
                <div className="bv-bar"><i style={{ width: bar(v, maxTps, v.tps) + "%" }} /></div>
              </div>
            </div>
          )}
        </div>

        <div className="bench-calc">
          <div className="calc-control">
            <span className="ph-label">Cost to place &amp; cancel</span>
            <div className="calc-orders">
              <input type="range" min="100" max="100000" step="100" value={orders}
                onChange={(e) => setOrders(Number(e.target.value))} className="calc-range" />
              <span className="num calc-n">{fmtInt(orders)}</span>
              <span className="calc-unit">orders</span>
            </div>
          </div>
          <div className="calc-out">
            <div className="calc-cell bad">
              <span className="cc-label">on Ethereum</span>
              <span className="cc-val num">${fmtInt(orders * VENUES[0].costUsd)}</span>
            </div>
            <div className="calc-arrow">→</div>
            <div className="calc-cell good">
              <span className="cc-label">on Somnia</span>
              <span className="cc-val num">${(orders * VENUES[3].costUsd).toFixed(2)}</span>
            </div>
            <div className="calc-mult">
              <span className="num">{fmtInt(VENUES[0].costUsd / VENUES[3].costUsd)}×</span>
              <span>cheaper</span>
            </div>
          </div>
        </div>

        <div className="bench-foot">
          <div className="bench-foot-stat"><span className="num" style={{ color: "var(--cyan)" }}>{fmtInt(perf.tps)}</span><span>live TPS right now</span></div>
          <div className="bench-foot-stat"><span className="num" style={{ color: "var(--bid-2)" }}>{(perf.finalityMs / 1000).toFixed(2)}s</span><span>to finality this block</span></div>
          <div className="bench-foot-note">*Off-chain venues are cheap because the order book never touches a contract — you trust the operator. Figures illustrative.</div>
        </div>
      </div>
    </div>
  );
}

/* --------------------------- connect modal --------------------------- */
const WALLETS = [
  { id: "metamask", name: "MetaMask", color: "#f6851b", glyph: "🦊" },
  { id: "rainbow", name: "Rainbow", color: "#6b5cff", glyph: "🌈" },
  { id: "walletconnect", name: "WalletConnect", color: "#3b99fc", glyph: "🔗" },
  { id: "coinbase", name: "Coinbase Wallet", color: "#1652f0", glyph: "🔵" },
];

function ConnectModal({ open, onClose, onConnect, live, chain }) {
  const [stage, setStage] = React.useState("pick"); // pick | connecting | network | nowallet | error
  const [wallet, setWallet] = React.useState(null);
  const [acct, setAcct] = React.useState(null);
  const [curChain, setCurChain] = React.useState(null);
  const [err, setErr] = React.useState(null);
  React.useEffect(() => { if (open) { setStage("pick"); setWallet(null); setAcct(null); setErr(null); } }, [open]);
  if (!open) return null;
  const tChain = chain || { name: "Somnia", id: 5031, symbol: "SOMI" };
  const onTarget = live && curChain === tChain.id;
  const chainLabel = (id) => id === 1 ? "Ethereum Mainnet" : id ? "chain " + id : "another network";

  async function choose(w) {
    setWallet(w);
    if (!live) { setStage("connecting"); setTimeout(() => setStage("network"), 1100); return; }
    if (!window.RealWallet || !window.RealWallet.isAvailable()) { setStage("nowallet"); return; }
    setStage("connecting");
    try {
      const a = await window.RealWallet.connect();
      setAcct(a); setCurChain(window.RealWallet.chainIdNum()); setStage("network");
    } catch (e) { setErr(String(e.message || e)); setStage("error"); }
  }
  async function approve() {
    if (!live) { onConnect({ name: wallet ? wallet.name : "Injected" }); return; }
    try {
      if (!onTarget) await window.RealWallet.switchChain(tChain);
      onConnect({ account: acct, name: wallet ? wallet.name : "Injected" });
    } catch (e) { setErr(String(e.message || e)); setStage("error"); }
  }

  return (
    <div className="overlay-scrim" onClick={onClose}>
      <div className="cmodal" onClick={(e) => e.stopPropagation()}>
        <div className="cmodal-head">
          <span className="cmodal-title">
            {stage === "network" ? "Switch network" : stage === "nowallet" ? "No wallet found" : stage === "error" ? "Connection failed" : "Connect a wallet"}
            {live && <span className="cmodal-livetag">LIVE</span>}
          </span>
          <button className="bench-close" onClick={onClose}>✕</button>
        </div>

        {stage === "pick" &&
          <div className="wallet-list">
            {WALLETS.map((w) =>
              <button key={w.id} className="wallet-opt" onClick={() => choose(w)}>
                <span className="wallet-glyph" style={{ background: w.color + "22", boxShadow: "inset 0 0 0 1px " + w.color + "55" }}>{w.glyph}</span>
                <span className="wallet-nm">{w.name}</span>
                <span className="wallet-go">›</span>
              </button>
            )}
            <div className="cmodal-foot">
              {live
                ? <React.Fragment>
                    {"Live mode connects your real browser wallet (injected EIP-1193) and switches it to " + tChain.name + "."}
                    {tChain.id === 50312 && <React.Fragment><br /><a className="faucet-link" href="https://testnet.somnia.network/" target="_blank" rel="noopener noreferrer">Need STT? Get test tokens from the faucet ↗</a></React.Fragment>}
                  </React.Fragment>
                : "Demo mode — no real wallet needed. This simulates a connection."}
            </div>
          </div>}

        {stage === "connecting" &&
          <div className="cmodal-connecting">
            <div className="connect-spin"><span className="wallet-glyph big" style={{ background: (wallet ? wallet.color : "#7b61ff") + "22" }}>{wallet ? wallet.glyph : "🔗"}</span></div>
            <div className="cc-title">Opening {wallet ? wallet.name : "wallet"}…</div>
            <div className="cc-sub">{live ? "Approve the connection in your wallet" : "Simulating connection…"}</div>
          </div>}

        {stage === "network" &&
          <div className="cmodal-network">
            <div className="net-row wrong">
              <span>Connected to</span><span className="net-name">{live ? chainLabel(curChain) : "Ethereum Mainnet"}</span>
            </div>
            <div className="net-switch-arrow">{onTarget ? "✓ already on Somnia" : "↓ dreamDEX runs on Somnia"}</div>
            <div className="net-row target">
              <span className="net-chip">⚡</span>
              <div style={{ flex: 1 }}>
                <div className="net-name big">{tChain.name}</div>
                <div className="net-meta num">chainId {tChain.id} · {tChain.symbol}</div>
              </div>
            </div>
            {acct && <div className="cmodal-acct mono">{acct.slice(0, 10)}…{acct.slice(-6)}</div>}
            {live && tChain.id === 50312 &&
              <a className="faucet-link center" href="https://testnet.somnia.network/" target="_blank" rel="noopener noreferrer">Need STT? Faucet ↗</a>}
            <button className="btn-connect" style={{ width: "100%", height: 42, marginTop: 4 }} onClick={approve}>
              {onTarget ? "Continue on " + tChain.name : "Switch to " + tChain.name}
            </button>
          </div>}

        {stage === "nowallet" &&
          <div className="cmodal-connecting">
            <div className="wallet-glyph big" style={{ background: "rgba(246,70,93,0.15)" }}>🦊</div>
            <div className="cc-title">No browser wallet detected</div>
            <div className="cc-sub">Install MetaMask (or another EIP-1193 wallet), then reconnect.</div>
            <a className="btn-connect" style={{ display: "grid", placeItems: "center", width: "100%", height: 40, textDecoration: "none", marginTop: 6 }}
              href="https://metamask.io/download/" target="_blank" rel="noopener noreferrer">Get MetaMask ↗</a>
          </div>}

        {stage === "error" &&
          <div className="cmodal-connecting">
            <div className="wallet-glyph big" style={{ background: "rgba(246,70,93,0.15)", color: "var(--ask-2)" }}>!</div>
            <div className="cc-title">Couldn't connect</div>
            <div className="cc-sub">{err}</div>
            <button className="btn-connect connected" style={{ width: "100%", height: 40, marginTop: 6 }} onClick={() => setStage("pick")}>Try again</button>
          </div>}
      </div>
    </div>
  );
}

Object.assign(window, { usePerf, useAgentFeed, PerfHud, BenchmarkOverlay, ConnectModal });
