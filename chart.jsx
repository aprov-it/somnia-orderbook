/* Candlestick chart + horizontal depth chart (canvas, live). */
const { useRef, useEffect, useState, useLayoutEffect } = React;

function useCanvas(draw, deps) {
  const hostRef = useRef(null);
  const canvasRef = useRef(null);
  useLayoutEffect(() => {
    const host = hostRef.current, cv = canvasRef.current;
    if (!host || !cv) return;
    const ro = new ResizeObserver(() => render());
    ro.observe(host);
    function render() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = host.clientWidth, h = host.clientHeight;
      cv.width = Math.max(1, Math.floor(w * dpr));
      cv.height = Math.max(1, Math.floor(h * dpr));
      const ctx = cv.getContext("2d");
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      draw(ctx, w, h);
    }
    render();
    return () => ro.disconnect();
  });
  return { hostRef, canvasRef };
}

const cssVar = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();

/* ---------------- Candlestick chart ---------------- */
function CandleChart({ engine, symbol, openOrders = [], position = null, onPickPrice }) {
  const TFS = ["1m", "5m", "15m", "1H", "4H"];
  const [tf, setTf] = useState("5m");
  const candlesRef = useRef([]);
  const tickCountRef = useRef(0);
  const [, force] = useState(0);
  const [hover, setHover] = useState(null);
  const geoRef = useRef(null);

  // seed candles whenever timeframe or market changes
  useEffect(() => {
    const N = { "1m": 70, "5m": 64, "15m": 58, "1H": 52, "4H": 46 }[tf];
    const vol = { "1m": 0.0006, "5m": 0.0011, "15m": 0.0019, "1H": 0.0032, "4H": 0.0058 }[tf];
    const tfMs = { "1m": 60e3, "5m": 300e3, "15m": 900e3, "1H": 3.6e6, "4H": 14.4e6 }[tf];
    const last = Number(engine.last) / 1e18 || 1.05;
    const now = Date.now();
    const arr = [];
    let p = last * (1 - vol * 9);
    for (let i = 0; i < N; i++) {
      const o = p;
      const drift = (Math.random() - 0.48) * vol * p * 2.4;
      const c = Math.max(0.0001, o + drift);
      const hi = Math.max(o, c) * (1 + Math.random() * vol * 1.4);
      const lo = Math.min(o, c) * (1 - Math.random() * vol * 1.4);
      arr.push({ o, h: hi, l: lo, c, v: 200 + Math.random() * 4000, ts: now - (N - 1 - i) * tfMs });
      p = c;
    }
    // rescale the whole series so it ends exactly at the live last price
    // (no giant "anchor candle" discontinuity at the right edge)
    const endC = arr[arr.length - 1].c;
    if (endC > 0) {
      const ratio = last / endC;
      for (const c of arr) { c.o *= ratio; c.h *= ratio; c.l *= ratio; c.c *= ratio; }
    }
    candlesRef.current = arr;
    force((x) => x + 1);
  }, [tf, symbol, engine]);

  // live updates from trades
  useEffect(() => {
    const rollEvery = { "1m": 6, "5m": 9, "15m": 12, "1H": 16, "4H": 22 }[tf];
    const unsub = engine.subscribe((e) => {
      if (e.type !== "trade") return;
      const arr = candlesRef.current;
      if (!arr.length) return;
      const price = Number(e.trade.price) / 1e18;
      const cur = arr[arr.length - 1];
      cur.c = price;
      if (price > cur.h) cur.h = price;
      if (price < cur.l) cur.l = price;
      cur.v += Number(e.trade.amount) / 1e18;
      tickCountRef.current++;
      if (tickCountRef.current >= rollEvery) {
        tickCountRef.current = 0;
        arr.push({ o: price, h: price, l: price, c: price, v: Number(e.trade.amount) / 1e18, ts: Date.now() });
        if (arr.length > 90) arr.shift();
      }
      force((x) => x + 1);
    });
    return unsub;
  }, [engine, tf]);

  const { hostRef, canvasRef } = useCanvas((ctx, w, h) => {
    const candles = candlesRef.current;
    ctx.clearRect(0, 0, w, h);
    if (!candles.length) return;
    const padR = 62, padB = 22, padT = 8;
    const volH = h * 0.18;
    const chartH = h - padB - padT - volH;
    const cw = w - padR;

    let hi = -Infinity, lo = Infinity, maxV = 0;
    for (const c of candles) { if (c.h > hi) hi = c.h; if (c.l < lo) lo = c.l; if (c.v > maxV) maxV = c.v; }
    const range = (hi - lo) || hi * 0.01;
    hi += range * 0.08; lo -= range * 0.08;
    const yOf = (p) => padT + (1 - (p - lo) / (hi - lo)) * chartH;

    // grid + price axis
    ctx.font = "10px " + cssVar("--mono") + ", monospace";
    ctx.textBaseline = "middle";
    const line = cssVar("--line"), faint = cssVar("--txt-faint");
    const steps = 5;
    for (let i = 0; i <= steps; i++) {
      const p = lo + ((hi - lo) * i) / steps;
      const y = yOf(p);
      ctx.strokeStyle = line;
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(cw, y); ctx.stroke();
      ctx.fillStyle = faint;
      ctx.textAlign = "left";
      ctx.fillText(p.toFixed(4), cw + 6, y);
    }

    const n = candles.length;
    const slot = cw / n;
    const bw = Math.max(1.5, Math.min(slot * 0.66, 12));
    const up = cssVar("--bid"), dn = cssVar("--ask");

    // volume histogram
    for (let i = 0; i < n; i++) {
      const c = candles[i];
      const x = i * slot + slot / 2;
      const vh = maxV ? (c.v / maxV) * volH : 0;
      ctx.fillStyle = (c.c >= c.o ? "rgba(46,189,133,0.28)" : "rgba(246,70,93,0.28)");
      ctx.fillRect(x - bw / 2, h - padB - vh, bw, vh);
    }

    // candles
    for (let i = 0; i < n; i++) {
      const c = candles[i];
      const x = i * slot + slot / 2;
      const col = c.c >= c.o ? up : dn;
      ctx.strokeStyle = col; ctx.fillStyle = col;
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(Math.round(x) + 0.5, yOf(c.h)); ctx.lineTo(Math.round(x) + 0.5, yOf(c.l)); ctx.stroke();
      const yo = yOf(c.o), yc = yOf(c.c);
      const top = Math.min(yo, yc), bh = Math.max(1, Math.abs(yc - yo));
      ctx.fillRect(x - bw / 2, top, bw, bh);
    }

    // time axis labels
    if (candles[0] && candles[0].ts) {
      const every = Math.max(1, Math.round(n / 6));
      ctx.fillStyle = faint; ctx.textAlign = "center"; ctx.textBaseline = "alphabetic";
      for (let i = every >> 1; i < n; i += every) {
        const x = i * slot + slot / 2;
        const d = new Date(candles[i].ts);
        const lbl = tf === "4H" || tf === "1H"
          ? (d.getMonth() + 1) + "/" + d.getDate() + " " + String(d.getHours()).padStart(2, "0") + ":00"
          : String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
        ctx.fillText(lbl, x, h - 7);
      }
      ctx.textAlign = "left"; ctx.textBaseline = "middle";
    }

    // last price line
    const lastP = candles[n - 1].c;
    const ly = yOf(lastP);
    const lastUp = candles[n - 1].c >= candles[n - 1].o;
    ctx.strokeStyle = lastUp ? up : dn;
    ctx.setLineDash([3, 3]); ctx.globalAlpha = 0.7;
    ctx.beginPath(); ctx.moveTo(0, ly); ctx.lineTo(cw, ly); ctx.stroke();
    ctx.setLineDash([]); ctx.globalAlpha = 1;
    ctx.fillStyle = lastUp ? up : dn;
    ctx.fillRect(cw, ly - 9, padR, 18);
    ctx.fillStyle = "#06060b"; ctx.textAlign = "left";
    ctx.fillText(lastP.toFixed(4), cw + 6, ly);

    // expose geometry for mouse handlers
    geoRef.current = { padR, padT, chartH, cw, slot, lo, hi, n };
    const priceOfY = (y) => lo + (1 - (y - padT) / chartH) * (hi - lo);

    // ---- your resting orders, drawn as price lines ----
    const inView = (p) => p <= hi && p >= lo;
    (openOrders || []).forEach((o) => {
      const p = Number(o.price) / 1e18;
      if (!inView(p)) return;
      const y = yOf(p);
      const col = o.side === "buy" ? up : dn;
      ctx.strokeStyle = col; ctx.globalAlpha = 0.85; ctx.lineWidth = 1; ctx.setLineDash([2, 4]);
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(cw, y); ctx.stroke();
      ctx.setLineDash([]); ctx.globalAlpha = 1;
      // left chip: side + size
      const label = (o.side === "buy" ? "BUY " : "SELL ") + (Number(o.amount - o.filled) / 1e18).toFixed(0);
      ctx.font = "9px " + cssVar("--mono") + ", monospace";
      const tw = ctx.measureText(label).width + 10;
      ctx.fillStyle = o.side === "buy" ? "rgba(46,189,133,0.9)" : "rgba(246,70,93,0.9)";
      ctx.fillRect(0, y - 7, tw, 14);
      ctx.fillStyle = "#06060b"; ctx.textAlign = "left"; ctx.textBaseline = "middle";
      ctx.fillText(label, 5, y);
    });

    // ---- position average entry ----
    if (position && position.base !== 0n) {
      const avg = Number(position.avg) / 1e18;
      if (inView(avg)) {
        const y = yOf(avg);
        ctx.strokeStyle = cssVar("--violet-bright"); ctx.globalAlpha = 0.9; ctx.lineWidth = 1.2; ctx.setLineDash([6, 3]);
        ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(cw, y); ctx.stroke();
        ctx.setLineDash([]); ctx.globalAlpha = 1;
        const lbl = (position.base > 0n ? "LONG AVG " : "SHORT AVG ") + avg.toFixed(4);
        ctx.font = "9px " + cssVar("--mono") + ", monospace";
        const tw = ctx.measureText(lbl).width + 10;
        ctx.fillStyle = cssVar("--violet-bright");
        ctx.fillRect(cw - tw, y - 7, tw, 14);
        ctx.fillStyle = "#06060b"; ctx.textAlign = "left"; ctx.textBaseline = "middle";
        ctx.fillText(lbl, cw - tw + 5, y);
      }
    }

    // ---- crosshair ----
    if (hover && hover.x != null) {
      const hx = Math.min(hover.x, cw), hy = hover.y;
      ctx.strokeStyle = "rgba(255,255,255,0.28)"; ctx.lineWidth = 1; ctx.setLineDash([3, 3]);
      ctx.beginPath(); ctx.moveTo(hx, padT); ctx.lineTo(hx, h - padB); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, hy); ctx.lineTo(cw, hy); ctx.stroke();
      ctx.setLineDash([]);
      // price tag on axis
      const pv = priceOfY(hy);
      ctx.fillStyle = cssVar("--bg-4");
      ctx.fillRect(cw, hy - 9, padR, 18);
      ctx.fillStyle = cssVar("--txt"); ctx.font = "10px " + cssVar("--mono") + ", monospace";
      ctx.textAlign = "left"; ctx.textBaseline = "middle";
      ctx.fillText(pv.toFixed(4), cw + 6, hy);
    }
  });

  function onMove(e) {
    const g = geoRef.current; if (!g) return;
    const r = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    let idx = Math.floor(x / g.slot);
    idx = Math.max(0, Math.min(g.n - 1, idx));
    setHover({ x, y, idx });
  }
  function onClickChart(e) {
    const g = geoRef.current; if (!g || !onPickPrice) return;
    const r = e.currentTarget.getBoundingClientRect();
    const y = e.clientY - r.top;
    const pv = g.lo + (1 - (y - g.padT) / g.chartH) * (g.hi - g.lo);
    if (pv > 0) onPickPrice(fmt.toScaled(pv.toFixed(4)));
  }

  const arr = candlesRef.current;
  const last = (hover && hover.idx != null && arr[hover.idx]) || arr[arr.length - 1];
  return (
    React.createElement("div", { className: "chart-wrap" },
      React.createElement("div", { className: "chart-toolbar" },
        TFS.map((t) =>
          React.createElement("button", { key: t, className: "tf-btn" + (t === tf ? " active" : ""), onClick: () => setTf(t) }, t)
        ),
        React.createElement("div", { style: { flex: 1 } }),
        React.createElement("span", { className: "panel-sub mono", style: { fontSize: 11 } }, "candles · " + symbol)
      ),
      React.createElement("div", {
        className: "chart-canvas-host", ref: hostRef,
        onMouseMove: onMove, onMouseLeave: () => setHover(null), onClick: onClickChart,
      },
        last && React.createElement("div", { className: "chart-legend" },
          React.createElement("span", { className: "ohlc mono", style: { color: "var(--txt-dim)" } },
            "O ", React.createElement("b", null, last.o.toFixed(4)), "  ",
            "H ", React.createElement("b", null, last.h.toFixed(4)), "  ",
            "L ", React.createElement("b", null, last.l.toFixed(4)), "  ",
            "C ", React.createElement("b", { style: { color: last.c >= last.o ? "var(--bid-2)" : "var(--ask-2)" } }, last.c.toFixed(4))
          )
        ),
        React.createElement("canvas", { ref: canvasRef })
      )
    )
  );
}

/* ---------------- Horizontal depth chart ---------------- */
function DepthChart({ book }) {
  const { hostRef, canvasRef } = useCanvas((ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    const bids = book.bids || [], asks = book.asks || [];
    if (!bids.length || !asks.length) return;

    // cumulative depth
    let cum = 0;
    const bidPts = bids.map((l) => { cum += Number(l.amount) / 1e18; return { p: Number(l.price) / 1e18, c: cum }; });
    cum = 0;
    const askPts = asks.map((l) => { cum += Number(l.amount) / 1e18; return { p: Number(l.price) / 1e18, c: cum }; });
    const maxC = Math.max(bidPts[bidPts.length - 1].c, askPts[askPts.length - 1].c);
    const minP = bidPts[bidPts.length - 1].p, maxP = askPts[askPts.length - 1].p;
    const mid = (bids[0].price + asks[0].price) / 2n;
    const midN = Number(mid) / 1e18;
    const pad = 4;
    const xOf = (p) => pad + ((p - minP) / (maxP - minP)) * (w - pad * 2);
    const yOf = (c) => h - 4 - (c / maxC) * (h - 10);

    function area(pts, color, fill, fromLeft) {
      ctx.beginPath();
      const ord = fromLeft ? pts.slice().reverse() : pts;
      ctx.moveTo(xOf(ord[0].p), h - 4);
      for (const pt of ord) ctx.lineTo(xOf(pt.p), yOf(pt.c));
      ctx.lineTo(xOf(ord[ord.length - 1].p), h - 4);
      ctx.closePath();
      ctx.fillStyle = fill; ctx.fill();
      ctx.beginPath();
      ctx.moveTo(xOf(ord[0].p), yOf(ord[0].c));
      for (const pt of ord) ctx.lineTo(xOf(pt.p), yOf(pt.c));
      ctx.strokeStyle = color; ctx.lineWidth = 1.4; ctx.stroke();
    }
    area(bidPts, cssVar("--bid"), "rgba(46,189,133,0.14)", true);
    area(askPts, cssVar("--ask"), "rgba(246,70,93,0.14)", false);

    // mid marker
    const mx = xOf(midN);
    ctx.strokeStyle = "rgba(255,255,255,0.18)"; ctx.setLineDash([2, 3]);
    ctx.beginPath(); ctx.moveTo(mx, 2); ctx.lineTo(mx, h - 4); ctx.stroke(); ctx.setLineDash([]);
  });
  return React.createElement("div", { className: "depthchart-host", ref: hostRef },
    React.createElement("canvas", { ref: canvasRef }));
}

Object.assign(window, { CandleChart, DepthChart, useCanvas, cssVar });
