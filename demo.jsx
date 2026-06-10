/* Guided demo — a pausable scene machine (Back / Play-Pause / Next, ~6s per scene)
   that teaches CLOB mechanics: maker vs taker, price-time priority, the same fill
   from both sides, maker rebate vs taker fee, and per-fill on-chain settlement.
   It freezes the live flow for a stable, teachable book and drives the real engine. */

const { useState: useStateD, useEffect: useEffectD, useRef: useRefD, useMemo: useMemoD } = React;

function useDemo({ engine, connected, connect, pushToast }) {
  // Scene hold must outlast toast lifetime (7s) — some scenes fire a second
  // toast ~2.7s in (stop trigger, cancel), so 10s guarantees each scene's
  // notifications are gone before the next scene begins.
  const HOLD = 10000;
  const [idx, setIdx] = useStateD(-1);
  const [paused, setPaused] = useStateD(false);
  const [hl, setHl] = useStateD(null);
  const maxReached = useRefD(-1);
  const store = useRefD({});
  const timer = useRefD(null);
  const extra = useRefD([]);
  const ctxRef = useRefD({});
  ctxRef.current = { engine, pushToast, store: store.current, tick: engine.tick };

  function later(ms, fn) { const id = setTimeout(fn, ms); extra.current.push(id); return id; }
  function clearExtra() { extra.current.forEach(clearTimeout); extra.current = []; }

  const scenes = useMemoD(() => buildScenes(), [engine]);

  function publish(sc) {
    setHl(sc.hl ? sc.hl(ctxRef.current) : null);
  }
  function goTo(n, runAction) {
    if (n < 0) return;
    if (n >= scenes.length) { stop(); return; }
    if (runAction && n > maxReached.current) {
      maxReached.current = n;
      const sc = scenes[n];
      if (sc.action) sc.action(ctxRef.current);
    }
    setIdx(n);
    publish(scenes[n]);
  }

  function start() {
    if (idx >= 0) { stop(); return; }
    clearExtra();
    maxReached.current = -1;
    store.current = {};
    ctxRef.current.store = store.current;
    if (!connected) connect();
    engine.pauseFlow();
    engine.replenish(); engine.emitBook();
    setPaused(false);
    goTo(0, true);
  }
  function stop() {
    clearTimeout(timer.current);
    clearExtra();
    engine.resumeFlow();
    setIdx(-1); setHl(null); setPaused(false);
    maxReached.current = -1;
  }

  // autoplay timer
  useEffectD(() => {
    clearTimeout(timer.current);
    if (idx < 0 || paused) return;
    timer.current = setTimeout(() => goTo(idx + 1, true), HOLD);
    return () => clearTimeout(timer.current);
    // eslint-disable-next-line
  }, [idx, paused]);

  useEffectD(() => () => { clearTimeout(timer.current); clearExtra(); }, []);

  return {
    running: idx >= 0, paused, idx, total: scenes.length,
    scene: idx >= 0 ? scenes[idx] : null, hl,
    start, stop,
    pause: () => setPaused((p) => !p),
    next: () => goTo(idx + 1, true),
    prev: () => { setPaused(true); goTo(idx - 1, false); },
  };

  // ---- scene definitions ----
  function buildScenes() {
    const S = engine.baseSymbol, Q = engine.quoteSymbol;
    const tk = engine.tick;
    return [
      {
        tag: "CLOB 101", title: "Two roles: makers & takers",
        sub: "Makers post resting limit orders that add liquidity; takers cross the spread to consume it. Every post, fill, and cancel is an on-chain transaction.",
        concept: true,
        hl: () => ({ concept: true }),
        // NOTE: no connect() here — start() already connects; calling it again
        // double-fires the "Wallet connected" toast (state not committed yet).
      },
      {
        tag: "MAKER", title: "You post as a MAKER",
        sub: "A limit buy rests at the top of the book — it doesn't take, it waits. You add depth to the bid side and qualify for the maker rebate.",
        econ: { maker: "maker · −0.02% rebate" },
        hl: (c) => ({ makerPrice: c.store.makerPx, makerSide: "bid", tag: "YOUR MAKER" }),
        action: (c) => {
          const px = c.engine.getStats().bestAsk - tk;
          const r = c.engine.placeLimit({ side: "buy", price: px, amount: fmt.toScaled("6000") });
          c.store.makerId = r.id; c.store.makerPx = px;
          if (window.Sound) Sound.place();
          c.pushToast({ kind: "ok", title: "Maker order posted", sub: "6,000 " + S + " @ " + fmt.px(px) + " · resting", tx: hashD() });
        },
      },
      {
        tag: "FIFO", title: "Price–time priority",
        sub: "The book fills best-price first; ties break by time. Your order joins a FIFO queue at its price level — orders posted earlier sit ahead and fill before yours.",
        hl: (c) => ({ makerPrice: c.store.makerPx, makerSide: "bid", tag: "YOU · IN QUEUE", queue: true }),
      },
      {
        tag: "FILL", title: "A taker lifts your order",
        sub: "An incoming market SELL crosses the spread and matches your resting bid — a partial fill of 2,500. Settlement is atomic: the taker's base is transferred to you, your escrowed quote to the taker.",
        econ: { maker: "you (maker) · −0.02%", taker: "taker · 0.10% fee" },
        settle: "escrow → transfer, per fill",
        hl: (c) => ({ makerPrice: c.store.makerPx, makerSide: "bid", tag: "YOU", takerSide: "sell", takerActive: true, sweepLevels: 1 }),
        action: (c) => {
          c.engine.simulateTaker("sell", fmt.toScaled("2500"));
          if (window.Sound) Sound.fill(false);
          c.pushToast({ kind: "info", title: "Partially filled", sub: "2,500 " + S + " · taker crossed the spread" });
        },
      },
      {
        tag: "BOTH SIDES", title: "Same fill, two sides",
        sub: "The remainder fills and your maker order leaves the book. One trade, two perspectives: your resting maker order earned the rebate; the taker paid the fee for immediacy — settled on-chain in ~0.8s.",
        econ: { maker: "you (maker) filled", taker: "taker paid 0.10%" },
        hl: (c) => ({ makerPrice: c.store.makerPx, makerSide: "bid", tag: "YOU", takerSide: "sell", takerActive: true, sweepLevels: 1 }),
        action: (c) => {
          c.engine.simulateTaker("sell", fmt.toScaled("3800"));
          if (window.Sound) Sound.fill(true);
          c.pushToast({ kind: "ok", title: "Fully filled", sub: "6,000 " + S + " · position updated", tx: hashD() });
        },
      },
      {
        tag: "TAKER", title: "Now you're the TAKER",
        sub: "A market BUY crosses the spread and sweeps several ask makers in strict price order — paying the taker fee for instant execution. You consume liquidity instead of posting it.",
        econ: { taker: "you (taker) · 0.10% fee" },
        hl: () => ({ takerSide: "buy", takerActive: true, sweepLevels: 6, tag: "SWEEPING ASKS" }),
        action: (c) => {
          c.engine.replenish(); c.engine.emitBook();
          const r = c.engine.marketBuy(fmt.toScaled("5500"));
          if (window.Sound) Sound.fill(true);
          c.pushToast({ kind: "ok", title: "Market buy swept the book", sub: "5,500 " + S + " @ ~" + fmt.px(r.avgPrice), tx: hashD() });
          later(700, () => { c.engine.replenish(); c.engine.emitBook(); c.engine.fireChange(); });
        },
      },
      {
        tag: "REACTIVE", title: "A stop fires itself — no keeper",
        sub: "Everywhere else, stop orders need off-chain keeper bots watching the market. Somnia's Native Reactivity lets the contract listen in consensus and execute the moment last price crosses the trigger — then it fills as a market (taker) order.",
        econ: { taker: "fires as taker · 0.10% fee" },
        settle: "Native Reactivity · keeper-free",
        hl: () => ({ takerSide: "buy", takerActive: false, sweepLevels: 4, tag: "STOP ARMED" }),
        action: (c) => {
          const stopPx = c.engine.getStats().last + tk * 6n;
          c.engine.placeStop({ side: "buy", stopPrice: stopPx, limitPrice: null, amount: fmt.toScaled("3000") });
          if (window.Sound) Sound.place();
          c.pushToast({ kind: "info", title: "Reactive stop armed", sub: "Triggers @ " + fmt.px(stopPx) + " · no keeper needed" });
          later(2600, () => {
            c.engine.replenish(); c.engine.emitBook();
            c.engine.nudge(8);
            c.engine.pokeStops();
            if (window.Sound) Sound.fill(true);
            c.pushToast({ kind: "ok", title: "Stop fired in consensus", sub: "Native Reactivity · no keeper bot", tx: hashD() });
            setHl({ takerSide: "buy", takerActive: true, sweepLevels: 4, tag: "STOP FIRED" });
          });
        },
      },
      {
        tag: "CANCEL", title: "Cancel refunds escrow",
        sub: "Post a resting sell, then cancel it — the escrowed base returns instantly for sub-cent gas. Makers can reprice constantly because order updates are cheap on Somnia.",
        hl: (c) => ({ makerPrice: c.store.cancelPx, makerSide: "ask", tag: "YOUR MAKER" }),
        action: (c) => {
          const px = c.engine.getStats().bestBid + tk * 16n;
          const r = c.engine.placeLimit({ side: "sell", price: px, amount: fmt.toScaled("3500") });
          c.store.cancelId = r.id; c.store.cancelPx = px;
          if (window.Sound) Sound.place();
          c.pushToast({ kind: "ok", title: "Maker order posted", sub: "3,500 " + S + " @ " + fmt.px(px) });
          later(2700, () => {
            c.engine.cancelAny(c.store.cancelId);
            if (window.Sound) Sound.cancel();
            c.pushToast({ kind: "info", title: "Cancelled · escrow refunded", sub: "3,500 " + S + " returned · sub-cent gas" });
            setHl({ makerPrice: null });
          });
        },
      },
      {
        tag: "TWAP", title: "TWAP slices into clips",
        sub: "A TWAP splits a large order into timed taker clips, smoothing market impact across the book. Each clip is its own on-chain fill — only practical when fees are sub-cent.",
        hl: () => ({ takerSide: "buy", takerActive: true, sweepLevels: 3, tag: "TWAP CLIPS" }),
        action: (c) => {
          c.engine.replenish(); c.engine.emitBook();
          c.engine.placeTwap({ side: "buy", amount: fmt.toScaled("4000"), slices: 4, intervalMs: 1100 });
          c.pushToast({ kind: "info", title: "TWAP started", sub: "4,000 " + S + " · 4 clips ~1.1s apart" });
        },
      },
      {
        tag: "RECAP", title: "A full on-chain lifecycle",
        sub: "Post · queue · partial · fill · sweep · stop · cancel · TWAP — every step a transaction, matched in consensus with sub-second finality and sub-cent fees. That's what makes a fully on-chain CLOB practical on Somnia.",
        hl: () => null,
      },
    ];
  }
}

function DemoBanner({ demo }) {
  const { scene, idx, total, paused, running, pause, next, prev, stop } = demo;
  const ref = useRefD(null);
  const [pos, setPos] = useStateD(null);
  const [dragging, setDragging] = useStateD(false);

  function onDown(e) {
    const el = ref.current; if (!el) return;
    const r = el.getBoundingClientRect();
    const off = { dx: e.clientX - r.left, dy: e.clientY - r.top };
    setDragging(true);
    function mv(ev) {
      const w = el.offsetWidth, h = el.offsetHeight;
      let x = ev.clientX - off.dx, y = ev.clientY - off.dy;
      x = Math.max(6, Math.min(window.innerWidth - w - 6, x));
      y = Math.max(6, Math.min(window.innerHeight - h - 6, y));
      setPos({ x, y });
    }
    function up() { setDragging(false); window.removeEventListener("mousemove", mv); window.removeEventListener("mouseup", up); }
    window.addEventListener("mousemove", mv);
    window.addEventListener("mouseup", up);
    e.preventDefault();
  }

  if (!scene) return null;
  const style = pos ? { left: pos.x, top: pos.y, right: "auto", bottom: "auto", transform: "none", animation: "none" } : null;
  return (
    <div className={"demo-banner" + (dragging ? " dragging" : "")} ref={ref} style={style}>
      <div className="demo-grip" onMouseDown={onDown} title="Drag to move">⠿</div>
      <div className="demo-left">
        <div className="demo-badge">▶ GUIDED DEMO</div>
        <div className="demo-tag">{scene.tag}</div>
        <div className="demo-steps">
          {Array.from({ length: total }).map((_, i) =>
            <span key={i} className={"demo-pip" + (i < idx ? " done" : "") + (i === idx ? " active" : "")} />
          )}
        </div>
      </div>

      <div className="demo-body">
        <div className="demo-title-row">
          <span className="demo-title">{scene.title}</span>
          <span className="demo-count num">{idx + 1}/{total}</span>
        </div>
        <div className="demo-sub">{scene.sub}</div>
        {(scene.econ || scene.settle) &&
          <div className="demo-econ">
            {scene.econ && scene.econ.maker && <span className="econ-chip maker">{scene.econ.maker}</span>}
            {scene.econ && scene.econ.taker && <span className="econ-chip taker">{scene.econ.taker}</span>}
            {scene.settle && <span className="econ-chip settle">⛓ {scene.settle}</span>}
          </div>}
      </div>

      <div className="demo-controls">
        <button className="demo-ctl" onClick={prev} disabled={idx === 0} title="Back">‹</button>
        <button className="demo-ctl play" onClick={pause} title={paused ? "Play" : "Pause"}>
          {paused ? "▶" : "❚❚"}
        </button>
        <button className="demo-ctl" onClick={next} title="Next">›</button>
        <button className="demo-skip" onClick={stop}>Skip ✕</button>
      </div>
    </div>
  );
}

function hashD() {
  return "0x" + Array.from({ length: 8 }, () => Math.floor(Math.random() * 16).toString(16)).join("") +
    "…" + Array.from({ length: 4 }, () => Math.floor(Math.random() * 16).toString(16)).join("");
}

Object.assign(window, { useDemo, DemoBanner });
