/* Order entry: Limit/Market/Stop/TWAP · Buy/Sell · flags (post-only, IOC) ·
   %slider · slippage · stop trigger · TWAP slices · full tx lifecycle + finality flash. */

function estimateMarket(book, side, amtStr) {
  const SCALE = fmt.SCALE;
  const amt = fmt.toScaled(amtStr || "0");
  if (amt <= 0n) return null;
  const levels = (side === "buy" ? book.asks : book.bids) || [];
  let remaining = amt, quote = 0n, filled = 0n;
  for (const l of levels) {
    const take = remaining < l.amount ? remaining : l.amount;
    quote += fmt.quoteOf(l.price, take);
    filled += take; remaining -= take;
    if (remaining <= 0n) break;
  }
  const avg = filled > 0n ? (quote * SCALE) / filled : 0n;
  const best = levels[0] ? levels[0].price : 0n;
  const slip = best > 0n ? Math.abs(Number((avg - best) * 1000000n / best) / 10000) : 0;
  return { avg, quote, filled, remaining, slip, enough: remaining <= 0n, best };
}

const TYPES = [
  { id: "limit", label: "Limit" },
  { id: "market", label: "Market" },
  { id: "stop", label: "Stop" },
  { id: "twap", label: "TWAP" },
];

function OrderEntry({ engine, book, stats, balances, pickedPrice, connected, onConnect, onToast, canTrade = true, live, onHowItWorks }) {
  const SCALE = fmt.SCALE;
  const [type, setType] = React.useState("limit");
  const [side, setSide] = React.useState("buy");
  const [price, setPrice] = React.useState("");
  const [stopPrice, setStopPrice] = React.useState("");
  const [amount, setAmount] = React.useState("");
  const [pctActive, setPctActive] = React.useState(0);
  const [postOnly, setPostOnly] = React.useState(false);
  const [ioc, setIoc] = React.useState(false);
  const [stopLimit, setStopLimit] = React.useState(false);
  const [slices, setSlices] = React.useState(5);
  const [tx, setTx] = React.useState("idle"); // idle|signing|pending|confirmed|failed
  const [flash, setFlash] = React.useState(null); // finality flash text

  React.useEffect(() => {
    if (!price && stats.last) setPrice((Number(stats.last) / 1e18).toFixed(4));
    // eslint-disable-next-line
  }, [stats.last && price === ""]);

  React.useEffect(() => {
    if (pickedPrice) {
      const v = (Number(pickedPrice) / 1e18).toFixed(4);
      if (type === "stop") setStopPrice(v); else { if (type !== "limit") setType("limit"); setPrice(v); }
    }
    // eslint-disable-next-line
  }, [pickedPrice]);

  const priceB = fmt.toScaled(price || "0");
  const stopB = fmt.toScaled(stopPrice || "0");
  const amountB = fmt.toScaled(amount || "0");
  const isBuy = side === "buy";
  const availBase = balances.availBase, availQuote = balances.availQuote;
  const needsPrice = type === "limit" || (type === "stop" && stopLimit);
  const est = (type === "market" || type === "twap") ? estimateMarket(book, side, amount) : null;

  let totalQuote = 0n;
  if (needsPrice) totalQuote = fmt.quoteOf(priceB, amountB);
  else if (est) totalQuote = est.quote;
  else totalQuote = fmt.quoteOf(stats.last, amountB);

  function setPct(p) {
    setPctActive(p);
    if (isBuy) {
      const refPrice = needsPrice ? priceB : (stats.bestAsk || stats.last);
      if (refPrice > 0n) setAmount((Number((availQuote * SCALE / refPrice) * BigInt(p) / 100n) / 1e18).toFixed(2));
    } else {
      setAmount((Number(availBase * BigInt(p) / 100n) / 1e18).toFixed(2));
    }
  }
  function bump(field, dir) {
    const setMap = { price: [priceB, setPrice, SCALE / 10000n, 4], stop: [stopB, setStopPrice, SCALE / 10000n, 4], amount: [amountB, setAmount, SCALE, 2] };
    const [val, setter, step, dp] = setMap[field];
    let v = val + (dir > 0 ? step : -step); if (v < 0n) v = 0n;
    setter((Number(v) / 1e18).toFixed(dp));
    if (field === "amount") setPctActive(0);
  }

  // validation
  let err = null;
  if (amountB <= 0n) err = "Enter amount";
  else if (needsPrice && priceB <= 0n) err = "Enter price";
  else if (type === "stop" && stopB <= 0n) err = "Enter stop price";
  else if (isBuy && needsPrice && totalQuote > availQuote) err = "Insufficient " + engine.quoteSymbol;
  else if (!isBuy && amountB > availBase) err = "Insufficient " + engine.baseSymbol;
  else if (type === "market" && est && !est.enough) err = "Insufficient liquidity";
  const canSubmit = !err && (tx === "idle" || tx === "confirmed");

  function doFinalityFlash() {
    const ms = (720 + Math.round(Math.random() * 200)) / 1000;
    setFlash("✓ Final in " + ms.toFixed(2) + "s");
    setTimeout(() => setFlash(null), 1500);
  }

  function submit() {
    if (!canTrade) { onHowItWorks && onHowItWorks(); return; }
    if (!connected) { onConnect(); return; }
    if (!canSubmit) return;
    setTx("signing");
    setTimeout(() => {
      setTx("pending");
      setTimeout(() => {
        try {
          execute();
          setTx("confirmed");
          if (window.Sound) Sound.confirm();
          doFinalityFlash();
          if (type !== "twap") { setAmount(""); setPctActive(0); }
          setTimeout(() => setTx("idle"), 1300);
        } catch (e) {
          setTx("failed");
          if (window.Sound) Sound.error();
          onToast({ kind: "err", title: "Transaction reverted", sub: String(e.message || e) });
          setTimeout(() => setTx("idle"), 2200);
        }
      }, 230);
    }, 340);
  }

  function execute() {
    const S = engine.baseSymbol, Q = engine.quoteSymbol;
    if (type === "limit") {
      const r = engine.placeLimit({ side, price: priceB, amount: amountB, flags: { postOnly, ioc } });
      if (r.rejected) { throw new Error(r.reason); }
      const tags = [postOnly && "post-only", ioc && "IOC"].filter(Boolean).join(" · ");
      onToast({ kind: "ok", title: "Limit " + side.toUpperCase() + (tags ? " (" + tags + ")" : "") + (r.ioc ? " filled" : " placed"),
        sub: fmt.amt(r.ioc ? r.filled : amountB) + " " + S + " @ " + fmt.px(priceB), tx: mockHash() });
    } else if (type === "market") {
      const r = isBuy ? engine.marketBuy(amountB) : engine.marketSell(amountB);
      onToast({ kind: "ok", title: "Market " + side.toUpperCase() + " filled",
        sub: fmt.amt(r.filled) + " " + S + " @ ~" + fmt.px(r.avgPrice), tx: mockHash() });
    } else if (type === "stop") {
      engine.placeStop({ side, stopPrice: stopB, limitPrice: stopLimit ? priceB : null, amount: amountB });
      onToast({ kind: "info", title: (stopLimit ? "Stop-limit " : "Stop-market ") + side.toUpperCase() + " armed",
        sub: "Triggers @ " + fmt.px(stopB) + (stopLimit ? " → limit " + fmt.px(priceB) : ""), tx: mockHash() });
    } else if (type === "twap") {
      engine.placeTwap({ side, amount: amountB, slices, intervalMs: 1100 });
      onToast({ kind: "info", title: "TWAP " + side.toUpperCase() + " started",
        sub: fmt.amt(amountB) + " " + S + " over " + slices + " slices", tx: mockHash() });
    }
  }

  const submitLabel = () => {
    if (!canTrade) return ["Deploy contract to trade", null];
    if (!connected) return ["Connect Wallet", null];
    if (tx === "signing") return ["Signing…", "busy"];
    if (tx === "pending") return ["Confirming…", "busy"];
    if (tx === "confirmed") return ["Confirmed ✓", null];
    if (tx === "failed") return ["Reverted — retry", null];
    if (err) return [err, null];
    const verb = { limit: "", market: "", stop: "Arm Stop · ", twap: "Start TWAP · " }[type];
    return [verb + (isBuy ? "Buy " : "Sell ") + engine.baseSymbol, null];
  };
  const [label, busy] = submitLabel();
  const fmtBal = (x) => (x >= 10000n * SCALE ? fmt.abbr(x) : fmt.amt(x));
  const availStr = isBuy ? fmtBal(availQuote) + " " + engine.quoteSymbol : fmtBal(availBase) + " " + engine.baseSymbol;
  const stepBtns = (field) => (
    <div className="step">
      <button onClick={() => bump(field, 1)}>▲</button>
      <button onClick={() => bump(field, -1)}>▼</button>
    </div>
  );

  return (
    <div className="entry">
      <div className="entry-top">
      <div className="seg seg-4">
        {TYPES.map((t) =>
          <button key={t.id} className={type === t.id ? "active" : ""} onClick={() => setType(t.id)}>{t.label}</button>
        )}
      </div>

      <div className="bs-toggle">
        <button className={"buy" + (isBuy ? " active" : "")} onClick={() => { setSide("buy"); setPctActive(0); }}>Buy</button>
        <button className={"sell" + (!isBuy ? " active" : "")} onClick={() => { setSide("sell"); setPctActive(0); }}>Sell</button>
      </div>
      </div>

      <div className="entry-scroll">

      {type === "stop" && (
        <div className="field">
          <div className="field-label"><span>Stop trigger</span><span className="mono hint">last {fmt.px(stats.last)}</span></div>
          <div className="input-box">
            <input className="num" inputMode="decimal" value={stopPrice}
              onChange={(e) => setStopPrice(e.target.value.replace(/[^0-9.]/g, ""))} placeholder="0.0000" />
            <span className="unit">{engine.quoteSymbol}</span>{stepBtns("stop")}
          </div>
        </div>
      )}

      {needsPrice && (
        <div className="field">
          <div className="field-label"><span>{type === "stop" ? "Limit price" : "Price"}</span><span className="mono hint">mid {fmt.px(stats.last)}</span></div>
          <div className="input-box">
            <input className="num" inputMode="decimal" value={price}
              onChange={(e) => setPrice(e.target.value.replace(/[^0-9.]/g, ""))} placeholder="0.0000" />
            <span className="unit">{engine.quoteSymbol}</span>{stepBtns("price")}
          </div>
        </div>
      )}

      <div className="field">
        <div className="field-label">
          <span>Amount</span>
          <span className="avail" onClick={() => setPct(100)}>Avail {availStr}</span>
        </div>
        <div className="input-box">
          <input className="num" inputMode="decimal" value={amount}
            onChange={(e) => { setAmount(e.target.value.replace(/[^0-9.]/g, "")); setPctActive(0); }} placeholder="0.00" />
          <span className="unit">{engine.baseSymbol}</span>{stepBtns("amount")}
        </div>
      </div>

      <PctSlider value={pctActive} onChange={setPct} />

      {type === "limit" && (
        <div className="flag-row">
          <button className={"flag" + (postOnly ? " on" : "")} onClick={() => { setPostOnly(!postOnly); if (!postOnly) setIoc(false); }}>Post-only</button>
          <button className={"flag" + (ioc ? " on" : "")} onClick={() => { setIoc(!ioc); if (!ioc) setPostOnly(false); }}>IOC</button>
        </div>
      )}
      {type === "stop" && (
        <div className="flag-row">
          <button className={"flag" + (!stopLimit ? " on" : "")} onClick={() => setStopLimit(false)}>Stop-market</button>
          <button className={"flag" + (stopLimit ? " on" : "")} onClick={() => setStopLimit(true)}>Stop-limit</button>
        </div>
      )}
      {type === "twap" && (
        <div className="field">
          <div className="field-label"><span>Slices</span><span className="mono">{slices} × {amountB > 0n ? fmt.amt(amountB / BigInt(slices)) : "0"} {engine.baseSymbol}</span></div>
          <div className="pct-row">
            {[3, 5, 8, 12].map((n) => <button key={n} className={slices === n ? "active" : ""} onClick={() => setSlices(n)}>{n}</button>)}
          </div>
        </div>
      )}

      {needsPrice && (
        <div className="field">
          <div className="field-label"><span>Total</span></div>
          <div className="input-box">
            <input className="num" readOnly value={totalQuote > 0n ? fmt.usd(totalQuote) : ""} placeholder="0.00" />
            <span className="unit">{engine.quoteSymbol}</span>
          </div>
        </div>
      )}

      </div>{/* entry-scroll */}

      <div className="entry-foot">
      <div className="summary">
        {(type === "market" || type === "twap") && est ? (
          <React.Fragment>
            <div className="summary-row"><span className="k">{type === "twap" ? "Est. avg (now)" : "Est. avg price"}</span><span className="v">{est.filled > 0n ? fmt.px(est.avg) : "—"}</span></div>
            <div className="summary-row"><span className="k">Est. slippage</span><span className={"v" + (est.slip > 0.5 ? " warn" : "")}>{est.filled > 0n ? est.slip.toFixed(3) + "%" : "—"}</span></div>
            <div className="summary-row"><span className="k">{isBuy ? "Est. cost" : "Est. proceeds"}</span><span className="v">{fmt.usd(est.quote)} {engine.quoteSymbol}</span></div>
            {type === "twap" && <div className="summary-row"><span className="k">Schedule</span><span className="v">{slices} orders · ~1.1s apart</span></div>}
          </React.Fragment>
        ) : (
          <React.Fragment>
            <div className="summary-row"><span className="k">Order value</span><span className="v">{totalQuote > 0n ? fmt.usd(totalQuote) + " " + engine.quoteSymbol : "—"}</span></div>
            <div className="summary-row"><span className="k">Est. fee {postOnly ? "(−0.02% rebate)" : "(0.10%)"}</span><span className="v">{totalQuote > 0n ? fmt.usd(totalQuote / 1000n) + " " + engine.quoteSymbol : "—"}</span></div>
            <div className="summary-row"><span className="k">Network fee</span><span className="v">~0.0006 SOMI</span></div>
          </React.Fragment>
        )}
      </div>

      <div className="submit-wrap">
        <button className={"submit-btn " + (!canTrade ? "blocked" : (!connected ? "connect" : (busy ? "busy " : (isBuy ? "buy" : "sell"))))}
          disabled={busy === "busy" || (canTrade && connected && !!err && tx === "idle")} onClick={submit}>
          {busy === "busy" && <span className="spinner" />}
          {label}
        </button>
        {flash && <div className="finality-flash">{flash}</div>}
      </div>

      {!canTrade
        ? <div className="conn-note live">
            <strong>Live.</strong> Wallet &amp; network real · market simulated. Deploy an OrderBook to trade.{" "}
            <button className="link-inline" onClick={onHowItWorks}>How it works →</button>
          </div>
        : (!connected && <div className="conn-note">Preview runs on an in-memory matching engine.<br />Connect to trade live on Somnia.</div>)}
      </div>{/* entry-foot */}
    </div>
  );
}

function PctSlider({ value, onChange }) {
  const opts = [0, 25, 50, 75, 100];
  return (
    <div>
      <div className="slider-track">
        <div className="slider-fill" style={{ width: value + "%" }} />
        <div className="slider-knob" style={{ left: value + "%" }} />
        <input type="range" className="range-real" min="0" max="100" value={value}
          onChange={(e) => onChange(Number(e.target.value))} />
      </div>
      <div className="pct-row">
        {opts.map((o) => <button key={o} className={value === o ? "active" : ""} onClick={() => onChange(o)}>{o}%</button>)}
      </div>
    </div>
  );
}

function mockHash() {
  const h = "0x" + Array.from({ length: 8 }, () => Math.floor(Math.random() * 16).toString(16)).join("");
  return h + "…" + Array.from({ length: 4 }, () => Math.floor(Math.random() * 16).toString(16)).join("");
}

Object.assign(window, { OrderEntry, PctSlider, estimateMarket });
