/* App shell — wires the OrderBookClient (MockEngine) into the terminal panels,
   plus the Somnia performance layer, guided demo, and Tweaks.
   Swapping MockEngine for ChainClient (viem/wagmi) is the only change to go live. */

const MARKETS = {
  "WSOMI/USDC": { base: "WSOMI", quote: "USDC", mid: "1.0500" },
  "WSOMI/USDT": { base: "WSOMI", quote: "USDT", mid: "1.0485" },
};

const ACCENTS = {
  Indigo:  { v: "#5e68cf", b: "#9aa3f5", d: "#383f8f" },
  Violet:  { v: "#7b61ff", b: "#a594ff", d: "#4a37b8" },
  Cyan:    { v: "#16b8c4", b: "#3fe6ef", d: "#0c6f78" },
  Emerald: { v: "#1f9d68", b: "#4fe0a6", d: "#10623f" },
};
const THEMES = {
  Black:    { bg: "#000000", b1: "#060606", b2: "#0b0b0b", b3: "#121212", b4: "#1c1c1c" },
  Obsidian: { bg: "#06060b", b1: "#0a0a12", b2: "#0e0e18", b3: "#14141f", b4: "#1b1b27" },
  Midnight: { bg: "#05080f", b1: "#091018", b2: "#0d1622", b3: "#12202f", b4: "#1a2c3f" },
};

const TWEAK_DEFAULTS = /*EDITMODE-BEGIN*/{
  "accent": "Indigo",
  "theme": "Black",
  "flowSpeed": 850,
  "sound": true,
  "motion": true
}/*EDITMODE-END*/;

function ToastHost({ toasts, onDismiss }) {
  const icon = (k) => k === "ok"
    ? <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3"><path d="M5 13l4 4L19 7" /></svg>
    : k === "err"
      ? <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3"><path d="M6 6l12 12M18 6L6 18" /></svg>
      : <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3"><path d="M12 8v5M12 16h.01" /></svg>;
  return (
    <div className="toast-host">
      {toasts.map((t) =>
        <div key={t.id} className="toast">
          <span className="toast-progress" style={{ animationDuration: (t.ms || 7000) + "ms" }} />
          <div className={"ic " + t.kind}>{icon(t.kind)}</div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="tt">{t.title}</div>
            {t.sub && <div className="ts mono">{t.sub}</div>}
            {t.tx && <div className="tx">{t.tx}</div>}
          </div>
          <button className="toast-x" title="Dismiss" onClick={() => onDismiss(t.id)}>✕</button>
        </div>
      )}
    </div>
  );
}

function IntroSplash({ onDone }) {
  const [leaving, setLeaving] = React.useState(false);
  React.useEffect(() => {
    const t1 = setTimeout(() => setLeaving(true), 2700);
    const t2 = setTimeout(onDone, 3400);
    return () => { clearTimeout(t1); clearTimeout(t2); };
  }, []);
  function skip() { setLeaving(true); setTimeout(onDone, 250); }
  return (
    <div className={"splash" + (leaving ? " leaving" : "")} onClick={skip}>
      <div className="splash-inner">
        <div className="splash-mark">{"{d}"}</div>
        <div className="splash-name">dreamdex</div>
        <div className="splash-sub">a fully on-chain CLOB · built on somnia, the agentic L1</div>
        <div className="splash-hint">click to enter</div>
      </div>
    </div>
  );
}

function Terminal({ engine, marketKey, setMarketKey, t, setTweak, mode, setMode, chainKey, setChainKey, autoDemo, onAutoDemoDone }) {
  const m = MARKETS[marketKey];
  const [book, setBook] = React.useState({ bids: [], asks: [] });
  const [trades, setTrades] = React.useState([]);
  const [, bump] = React.useState(0);
  const [connected, setConnected] = React.useState(false);
  const [address, setAddress] = React.useState("");
  const [pickedPrice, setPickedPrice] = React.useState(null);
  const [toasts, setToasts] = React.useState([]);
  const [showBench, setShowBench] = React.useState(false);
  const [showConnect, setShowConnect] = React.useState(false);
  const [showHiw, setShowHiw] = React.useState(false);
  const [pulse, setPulse] = React.useState(null);
  const [realChainId, setRealChainId] = React.useState(null);
  const [realNative, setRealNative] = React.useState(null);
  const realAcctRef = React.useRef(null);
  const prevLastRef = React.useRef(engine.last);
  const perf = usePerf();
  const indexPx = useAgentFeed(engine.last);

  const live = mode === "live";
  const CH = (window.RealWallet && window.RealWallet.CHAINS) || {};
  const targetChain = CH[chainKey] || { name: "Somnia", id: 5031, symbol: "SOMI" };
  const wrongNet = live && connected && realChainId != null && realChainId !== targetChain.id;
  const canTrade = !live; // no contract deployed in this preview

  React.useEffect(() => {
    const unsub = engine.subscribe((e) => {
      if (e.type === "book") setBook(e.snapshot);
      else if (e.type === "trade") setTrades((tr) => [e.trade, ...tr].slice(0, 40));
      else if (e.type === "userFill") {
        if (window.Sound) Sound.fill(e.side === "buy");
        setPulse({ side: e.side, k: Math.random() });
        setTimeout(() => setPulse(null), 650);
      }
    });
    const unsubC = engine.onChange(() => bump((x) => x + 1));
    return () => { unsub(); unsubC(); };
  }, [engine]);

  const stats = engine.getStats();
  const balances = engine.getBalances();
  const openOrders = engine.getUserOrders();
  const fills = engine.getFills();
  const history = engine.getHistory();
  const position = engine.getPosition();
  const stops = engine.getStops();
  const twaps = engine.getTwaps();

  // mark book levels where you have resting orders
  const myLevels = { bid: new Set(), ask: new Set() };
  openOrders.forEach((o) => myLevels[o.side === "buy" ? "bid" : "ask"].add(o.price.toString()));

  const prevLast = prevLastRef.current;
  React.useEffect(() => { prevLastRef.current = stats.last; });

  const TOAST_MS = 7000;
  function pushToast(t) {
    const id = Math.random().toString(36).slice(2);
    setToasts((arr) => [{ id, ms: TOAST_MS, ...t }, ...arr].slice(0, 4));
    setTimeout(() => setToasts((arr) => arr.filter((x) => x.id !== id)), TOAST_MS);
  }
  function dismissToast(id) {
    setToasts((arr) => arr.filter((x) => x.id !== id));
  }

  function shorten(a) { return a ? a.slice(0, 6) + "…" + a.slice(-4) : ""; }
  async function refreshBalance() {
    if (!live || !realAcctRef.current || !window.RealWallet) return;
    try { setRealNative(await window.RealWallet.getBalance(realAcctRef.current)); } catch (e) {}
  }
  // track real wallet account/chain changes while live
  React.useEffect(() => {
    if (!window.RealWallet) return;
    const off = window.RealWallet.onChange((s) => {
      setRealChainId(window.RealWallet.chainIdNum());
      if (!s.account) { if (live) { setConnected(false); setAddress(""); realAcctRef.current = null; setRealNative(null); } }
      else { realAcctRef.current = s.account; if (live) { setAddress(shorten(s.account)); refreshBalance(); } }
    });
    return off;
    // eslint-disable-next-line
  }, [live]);

  function doConnect(payload) {
    setShowConnect(false);
    if (live && payload && payload.account) {
      realAcctRef.current = payload.account;
      setConnected(true); setAddress(shorten(payload.account));
      setRealChainId(window.RealWallet ? window.RealWallet.chainIdNum() : null);
      refreshBalance();
      if (window.Sound) Sound.connect();
      pushToast({ kind: "info", title: "Wallet connected", sub: shorten(payload.account) + " · " + targetChain.name });
    } else {
      const r4 = () => Array.from({ length: 4 }, () => Math.floor(Math.random() * 16).toString(16)).join("");
      setConnected(true); setAddress("0x" + r4() + "…" + r4());
      if (window.Sound) Sound.connect();
      pushToast({ kind: "info", title: "Wallet connected", sub: "Somnia · chain 5031 · " + ((payload && payload.name) || "injected") });
    }
  }
  function onConnectClick() {
    if (connected) {
      setConnected(false); setAddress(""); realAcctRef.current = null; setRealNative(null);
      if (live && window.RealWallet) window.RealWallet.disconnect();
      return;
    }
    setShowConnect(true);
  }
  function toggleMode(v) {
    if (v === mode) return;
    setMode(v);
    setConnected(false); setAddress(""); realAcctRef.current = null; setRealNative(null);
    pushToast({ kind: "info", title: v === "live" ? "Live mode" : "Demo mode",
      sub: v === "live" ? "Connect a real wallet on Somnia" : "Simulated matching engine" });
  }
  function pickChain(k) {
    setChainKey(k);
    if (live && connected && window.RealWallet) {
      window.RealWallet.switchChain(window.RealWallet.CHAINS[k])
        .then(() => { setRealChainId(window.RealWallet.chainIdNum()); refreshBalance(); })
        .catch((e) => pushToast({ kind: "err", title: "Network switch failed", sub: String(e.message || e) }));
    }
  }

  // presentation reset: wipe only our own keys, reload fresh
  function hardReset() {
    try { ["dd_mode", "dd_chain", "dd_book_layout", "dd_intro_done"].forEach((k) => localStorage.removeItem(k)); } catch (e) {}
    location.reload();
  }

  const demo = useDemo({ engine, connected, connect: () => { if (!live) doConnect({ name: "Rainbow" }); }, pushToast });

  // auto-start the guided demo on first-ever load (skippable via its Skip button)
  const autoRan = React.useRef(false);
  React.useEffect(() => {
    if (autoDemo && !autoRan.current) {
      autoRan.current = true;
      const id = setTimeout(() => { demo.start(); onAutoDemoDone(); }, 600);
      return () => clearTimeout(id);
    }
    // eslint-disable-next-line
  }, [autoDemo]);

  // flood mode: hammer the book; sample orders/sec
  const [floodOn, setFloodOn] = React.useState(false);
  const [ops, setOps] = React.useState(0);
  React.useEffect(() => {
    if (!floodOn) return;
    engine.setFlood(true);
    let prev = engine.opsCount || 0;
    const sample = setInterval(() => {
      const cur = engine.opsCount || 0;
      setOps((cur - prev) * 2); // 500ms window -> per-second
      prev = cur;
    }, 500);
    const auto = setTimeout(() => setFloodOn(false), 14000); // auto-calm
    return () => {
      clearInterval(sample); clearTimeout(auto);
      engine.setFlood(false);
      engine.setFlowSpeed(t.flowSpeed);
      setOps(0);
    };
    // eslint-disable-next-line
  }, [floodOn, engine]);

  function cancel(id) {
    engine.cancelAny(id);
    if (window.Sound) Sound.cancel();
    pushToast({ kind: "info", title: "Order cancelled", sub: "Escrow refunded · #" + id.toString() });
  }

  return (
    <div className="terminal">
      <div className="area-topbar">
        <TopBar marketKey={marketKey} markets={MARKETS} onPickMarket={setMarketKey}
          stats={stats} connected={connected} address={address} onConnect={onConnectClick} prevLast={prevLast}
          mode={mode} onToggleMode={toggleMode} chainKey={chainKey} onPickChain={pickChain}
          onHowItWorks={() => setShowHiw(true)} wrongNet={wrongNet} onReset={hardReset} />
      </div>
      <div className="area-strip">
        <MarketStrip stats={stats} baseSym={m.base} quoteSym={m.quote} prevLast={prevLast} indexPx={indexPx} />
      </div>
      <div className="area-perf">
        <PerfHud perf={perf} onBenchmark={() => setShowBench(true)}
          onPlayDemo={demo.start} demoRunning={demo.running}
          live={live} connected={connected} wrongNet={wrongNet} address={address}
          chainName={targetChain.name} chainSym={targetChain.symbol}
          realNative={realNative} onHowItWorks={() => setShowHiw(true)}
          floodOn={floodOn} onToggleFlood={() => setFloodOn((f) => !f)} ops={ops} />
      </div>

      <div className="area-chart">
        <CandleChart engine={engine} symbol={marketKey} openOrders={openOrders}
          position={position} onPickPrice={setPickedPrice} />
        <TradesTape trades={trades} baseSym={m.base} />
      </div>

      <div className="area-book">
        <OrderBook book={book} stats={stats} prevLast={prevLast} hl={demo.hl} myLevels={myLevels}
          baseSym={m.base} quoteSym={m.quote} onPickPrice={setPickedPrice} />
        <div className="depthchart-wrap">
          <div className="panel-head"><span className="panel-title">Depth</span></div>
          <DepthChart book={book} />
        </div>
      </div>

      <div className={"area-entry" + (pulse ? " pulse-" + pulse.side : "")}>
        <OrderEntry engine={engine} book={book} stats={stats} balances={balances}
          pickedPrice={pickedPrice} connected={connected} onConnect={onConnectClick} onToast={pushToast}
          canTrade={canTrade} live={live} onHowItWorks={() => setShowHiw(true)} />
      </div>

      <div className="area-bottom">
        <BottomPanel engine={engine} openOrders={openOrders} history={history} fills={fills}
          balances={balances} position={position} stops={stops} twaps={twaps}
          lastPx={stats.last} baseSym={m.base} quoteSym={m.quote} onCancel={cancel}
          live={live} connected={connected} realNative={realNative} realSym={targetChain.symbol} />
      </div>

      <DemoBanner demo={demo} />
      <ToastHost toasts={toasts} onDismiss={dismissToast} />
      <BenchmarkOverlay open={showBench} onClose={() => setShowBench(false)} perf={perf} />
      <HowItWorks open={showHiw} onClose={() => setShowHiw(false)} onBenchmark={() => setShowBench(true)} />
      <ConnectModal open={showConnect} onClose={() => setShowConnect(false)} onConnect={doConnect}
        live={live} chain={targetChain} />

      <TweaksPanel>
        <TweakSection label="Brand" />
        <TweakColor label="Accent" value={ACCENTS[t.accent] ? ACCENTS[t.accent].b : ACCENTS.Indigo.b}
          options={Object.keys(ACCENTS).map((k) => ACCENTS[k].b)}
          onChange={(hex) => setTweak("accent", Object.keys(ACCENTS).find((k) => ACCENTS[k].b === hex) || "Indigo")} />
        <TweakSelect label="Background" value={t.theme} options={Object.keys(THEMES)}
          onChange={(v) => setTweak("theme", v)} />
        <TweakSection label="Market simulation" />
        <TweakRadio label="Flow speed" value={String(t.flowSpeed)} options={["1400", "850", "450", "200"]}
          onChange={(v) => setTweak("flowSpeed", Number(v))} />
        <TweakSection label="Feel" />
        <TweakToggle label="Sound on fills / confirms" value={t.sound} onChange={(v) => setTweak("sound", v)} />
        <TweakToggle label="Motion (flashes, pulses)" value={t.motion} onChange={(v) => setTweak("motion", v)} />
        <TweakButton label="Run benchmark" onClick={() => setShowBench(true)} />
        <TweakButton label="How it works" onClick={() => setShowHiw(true)} />
        <TweakButton label={demo.running ? "Stop demo" : "Play guided demo"} onClick={demo.start} />
      </TweaksPanel>
    </div>
  );
}

function App() {
  const [marketKey, setMarketKey] = React.useState("WSOMI/USDC");
  const [engine, setEngine] = React.useState(null);
  const [t, setTweak] = useTweaks(TWEAK_DEFAULTS);
  const [mode, setModeRaw] = React.useState(() => { try { return localStorage.getItem("dd_mode") || "demo"; } catch (e) { return "demo"; } });
  const [chainKey, setChainKeyRaw] = React.useState(() => { try { return localStorage.getItem("dd_chain") || "mainnet"; } catch (e) { return "mainnet"; } });
  const setMode = (v) => { setModeRaw(v); try { localStorage.setItem("dd_mode", v); } catch (e) {} };
  const setChainKey = (v) => { setChainKeyRaw(v); try { localStorage.setItem("dd_chain", v); } catch (e) {} };

  React.useEffect(() => {
    const m = MARKETS[marketKey];
    const eng = new MockEngine({ baseSymbol: m.base, quoteSymbol: m.quote, mid: fmt.toScaled(m.mid) });
    setEngine(eng);
    return () => eng.stop();
  }, [marketKey]);

  // apply tweaks
  React.useEffect(() => {
    const root = document.documentElement.style;
    const a = ACCENTS[t.accent] || ACCENTS.Indigo;
    root.setProperty("--violet", a.v); root.setProperty("--violet-bright", a.b); root.setProperty("--violet-deep", a.d);
    const th = THEMES[t.theme] || THEMES.Black;
    root.setProperty("--bg", th.bg); root.setProperty("--bg-1", th.b1); root.setProperty("--bg-2", th.b2);
    root.setProperty("--bg-3", th.b3); root.setProperty("--bg-4", th.b4);
  }, [t.accent, t.theme]);
  React.useEffect(() => { if (window.Sound) Sound.setEnabled(t.sound); }, [t.sound]);
  React.useEffect(() => { document.documentElement.classList.toggle("no-motion", !t.motion); }, [t.motion]);
  React.useEffect(() => { if (engine) engine.setFlowSpeed(t.flowSpeed); }, [engine, t.flowSpeed]);

  const [splash, setSplash] = React.useState(true);
  const [autoDemo, setAutoDemo] = React.useState(false);
  function splashDone() {
    setSplash(false);
    try {
      if (!localStorage.getItem("dd_intro_done")) setAutoDemo(true);
    } catch (e) {}
  }
  function autoDemoDone() {
    setAutoDemo(false);
    try { localStorage.setItem("dd_intro_done", "1"); } catch (e) {}
  }

  if (!engine) return null;
  return (
    <React.Fragment>
      <Terminal key={marketKey} engine={engine} marketKey={marketKey} setMarketKey={setMarketKey}
        t={t} setTweak={setTweak} mode={mode} setMode={setMode} chainKey={chainKey} setChainKey={setChainKey}
        autoDemo={autoDemo} onAutoDemoDone={autoDemoDone} />
      {splash && <IntroSplash onDone={splashDone} />}
    </React.Fragment>
  );
}

ReactDOM.createRoot(document.getElementById("root")).render(<App />);
