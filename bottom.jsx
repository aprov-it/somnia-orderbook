/* Bottom panel: Open Orders · Order History · Fills · Balances. */

function BottomPanel({ engine, openOrders, history, fills, balances, position, stops, twaps, baseSym, quoteSym, lastPx, onCancel, live, connected, realNative, realSym }) {
  const [tab, setTab] = React.useState("position");
  // in live mode there's no deployed contract, so on-chain user data is empty
  if (live) { openOrders = []; history = []; fills = []; stops = []; twaps = []; position = null; }
  const openCount = openOrders.length + (stops ? stops.length : 0) + (twaps ? twaps.length : 0);
  const tabs = [
    { id: "position", label: "Position", count: position && position.base !== 0n ? 1 : null },
    { id: "open", label: "Open Orders", count: openCount },
    { id: "history", label: "Order History", count: history.length },
    { id: "fills", label: "Fills", count: fills.length },
    { id: "balances", label: "Balances", count: null },
  ];
  const time = (ts) => new Date(ts).toLocaleTimeString("en-US", { hour12: false });

  return (
    <div className="bottom">
      <div className="bottom-tabs">
        {tabs.map((t) =>
          <button key={t.id} className={"bottom-tab" + (tab === t.id ? " active" : "")} onClick={() => setTab(t.id)}>
            {t.label}
            {t.count != null && t.count > 0 && <span className="tab-count">{t.count}</span>}
          </button>
        )}
      </div>
      <div className="bottom-body">
        {tab === "position" && (live
          ? <Empty text="No on-chain position — trading is disabled until an OrderBook is deployed" />
          : <PositionPanel position={position} baseSym={baseSym} quoteSym={quoteSym} lastPx={lastPx} />)}

        {tab === "open" && (openCount === 0
          ? <Empty text="No open orders" />
          : <table className="dt">
            <thead><tr>
              <th>Time</th><th>Side</th><th>Type</th><th className="r">Price</th>
              <th className="r">Amount ({baseSym})</th><th className="r">Filled / Progress</th>
              <th className="r">Total ({quoteSym})</th><th className="r"></th>
            </tr></thead>
            <tbody>
              {openOrders.map((o) => {
                const pct = Number(o.filled * 1000n / (o.amount || 1n)) / 10;
                return (
                  <tr key={"o" + o.id.toString()} className="fade-in">
                    <td className="muted">{time(o.ts)}</td>
                    <td className={o.side === "buy" ? "side-buy" : "side-sell"}>{o.side.toUpperCase()}</td>
                    <td className="muted">Limit</td>
                    <td className="r">{fmt.px(o.price)}</td>
                    <td className="r">{fmt.amt(o.amount)}</td>
                    <td className="r">
                      <span className="fill-prog"><span className="bar"><i style={{ width: pct + "%" }} /></span>{pct.toFixed(0)}%</span>
                    </td>
                    <td className="r">{fmt.usd(fmt.quoteOf(o.price, o.amount))}</td>
                    <td className="r"><button className="btn-cancel" onClick={() => onCancel(o.id)}>Cancel</button></td>
                  </tr>
                );
              })}
              {(stops || []).map((s) =>
                <tr key={"s" + s.id.toString()} className="fade-in">
                  <td className="muted">{time(s.ts)}</td>
                  <td className={s.side === "buy" ? "side-buy" : "side-sell"}>{s.side.toUpperCase()}</td>
                  <td><span className="tag partial">{s.kind}</span></td>
                  <td className="r">{fmt.px(s.stopPrice)}{s.limitPrice ? " → " + fmt.px(s.limitPrice) : ""}</td>
                  <td className="r">{fmt.amt(s.amount)}</td>
                  <td className="r muted">armed</td>
                  <td className="r">{s.limitPrice ? fmt.usd(fmt.quoteOf(s.limitPrice, s.amount)) : "—"}</td>
                  <td className="r"><button className="btn-cancel" onClick={() => onCancel(s.id)}>Cancel</button></td>
                </tr>
              )}
              {(twaps || []).map((t) =>
                <tr key={"t" + t.id.toString()} className="fade-in">
                  <td className="muted">live</td>
                  <td className={t.side === "buy" ? "side-buy" : "side-sell"}>{t.side.toUpperCase()}</td>
                  <td><span className="tag open">TWAP</span></td>
                  <td className="r muted">market</td>
                  <td className="r">{fmt.amt(t.amount)}</td>
                  <td className="r">
                    <span className="fill-prog"><span className="bar"><i style={{ width: (t.done / t.slices * 100) + "%" }} /></span>{t.done}/{t.slices}</span>
                  </td>
                  <td className="r muted">—</td>
                  <td className="r muted">running</td>
                </tr>
              )}
            </tbody>
          </table>)}

        {tab === "history" && (history.length === 0
          ? <Empty text="No order history yet" />
          : <table className="dt">
            <thead><tr>
              <th>Time</th><th>Side</th><th>Type</th><th className="r">Price</th>
              <th className="r">Amount ({baseSym})</th><th className="r">Filled</th><th>Status</th>
            </tr></thead>
            <tbody>
              {history.map((o, i) =>
                <tr key={o.id.toString() + "-" + i} className="fade-in">
                  <td className="muted">{time(o.ts)}</td>
                  <td className={o.side === "buy" ? "side-buy" : "side-sell"}>{o.side.toUpperCase()}</td>
                  <td className="muted">Limit</td>
                  <td className="r">{fmt.px(o.price)}</td>
                  <td className="r">{fmt.amt(o.amount)}</td>
                  <td className="r">{fmt.amt(o.filled)}</td>
                  <td><span className={"tag " + o.status}>{o.status}</span></td>
                </tr>
              )}
            </tbody>
          </table>)}

        {tab === "fills" && (fills.length === 0
          ? <Empty text="No fills yet — place an order to trade" />
          : <table className="dt">
            <thead><tr>
              <th>Time</th><th>Side</th><th>Role</th><th className="r">Price</th>
              <th className="r">Amount ({baseSym})</th><th className="r">Value ({quoteSym})</th><th className="r">Fee</th>
            </tr></thead>
            <tbody>
              {fills.map((f) =>
                <tr key={f.id} className="fade-in">
                  <td className="muted">{time(f.ts)}</td>
                  <td className={f.side === "buy" ? "side-buy" : "side-sell"}>{f.side.toUpperCase()}</td>
                  <td className="muted">{f.role === "maker" ? "Maker" : "Taker"}</td>
                  <td className="r">{fmt.px(f.price)}</td>
                  <td className="r">{fmt.amt(f.amount)}</td>
                  <td className="r">{fmt.usd(f.quote)}</td>
                  <td className="r muted">{fmt.usd(f.fee)}</td>
                </tr>
              )}
            </tbody>
          </table>)}

        {tab === "balances" && (live
          ? (!connected
            ? <Empty text="Connect a wallet in Live mode to read on-chain balances" />
            : <div className="bal-grid">
                <BalCard sym={realSym || "SOMI"} name="Native · live on-chain" amt={realNative != null ? realNative : 0n}
                  avail={realNative != null ? realNative : 0n} locked={0n}
                  color="#a594ff" bg="radial-gradient(120% 120% at 30% 20%, #2a1d6b, #120c33)" />
                <div className="bal-card bal-pending"><div className="bal-token"><div className="bal-icon" style={{ background: "var(--bg-4)", color: "var(--txt-dim)" }}>{baseSym.slice(0, 2)}</div><div><div className="bal-sym">{baseSym}</div><div className="bal-name">ERC20 · needs token + OrderBook</div></div></div><div className="bal-amt" style={{ color: "var(--txt-faint)" }}>—</div><div className="bal-pending-note">Deploy &amp; wire the contract to read this balance on-chain.</div></div>
                <div className="bal-card bal-pending"><div className="bal-token"><div className="bal-icon" style={{ background: "var(--bg-4)", color: "var(--txt-dim)" }}>{quoteSym.slice(0, 2)}</div><div><div className="bal-sym">{quoteSym}</div><div className="bal-name">ERC20 · needs token + OrderBook</div></div></div><div className="bal-amt" style={{ color: "var(--txt-faint)" }}>—</div><div className="bal-pending-note">Deploy &amp; wire the contract to read this balance on-chain.</div></div>
              </div>)
          : <div className="bal-grid">
            <BalCard sym="SOMI" name="Somnia · native gas" amt={balances.somi} avail={balances.somi} locked={0n}
              color="#a594ff" bg="radial-gradient(120% 120% at 30% 20%, #2a1d6b, #120c33)" usd={null} />
            <BalCard sym={baseSym} name="Base asset" amt={balances.base} avail={balances.availBase} locked={balances.lockedBase}
              color="#2fe0e0" bg="rgba(47,224,224,0.12)" usd={null} />
            <BalCard sym={quoteSym} name="Quote · stablecoin" amt={balances.quote} avail={balances.availQuote} locked={balances.lockedQuote}
              color="#2ebd85" bg="rgba(46,189,133,0.12)" usd={null} />
          </div>)}
      </div>
    </div>
  );
}

function PositionPanel({ position, baseSym, quoteSym, lastPx }) {
  if (!position || position.base === 0n) return <Empty text="No open position — your fills will build one here" />;
  const isLong = position.base > 0n;
  const absBase = isLong ? position.base : -position.base;
  const pnlPct = position.avg > 0n ? Number(position.unrealized * 1000000n / ((position.avg * absBase) / fmt.SCALE)) / 10000 : 0;
  const up = position.unrealized >= 0n;
  const stat = (k, v, cls) => (
    <div className="pos-stat"><span className="pos-k">{k}</span><span className={"pos-v num " + (cls || "")}>{v}</span></div>
  );
  return (
    <div className="pos-panel">
      <div className="pos-hero">
        <span className={"pos-side " + (isLong ? "long" : "short")}>{isLong ? "LONG" : "SHORT"}</span>
        <div className="pos-size num">{fmt.amt(absBase)} <span>{baseSym}</span></div>
        <div className="pos-notional num">≈ {fmt.usd(position.notional)} {quoteSym}</div>
      </div>
      <div className="pos-divider" />
      <div className="pos-stats">
        {stat("Avg entry", fmt.px(position.avg))}
        {stat("Mark price", fmt.px(lastPx))}
        {stat("Unrealized PnL", (up ? "+" : "") + fmt.usd(position.unrealized) + " " + quoteSym, up ? "pos" : "neg")}
        {stat("Unrealized %", (up ? "+" : "") + pnlPct.toFixed(2) + "%", up ? "pos" : "neg")}
        {stat("Realized PnL", (position.realized >= 0n ? "+" : "") + fmt.usd(position.realized) + " " + quoteSym, position.realized >= 0n ? "pos" : "neg")}
      </div>
      <div className="pos-bar-wrap">
        <div className="pos-bar-label"><span>entry {fmt.px(position.avg)}</span><span>mark {fmt.px(lastPx)}</span></div>
        <div className={"pos-bar " + (up ? "pos" : "neg")}>
          <div className="pos-bar-fill" style={{ width: Math.min(100, Math.abs(pnlPct) * 12 + 4) + "%" }} />
        </div>
      </div>
    </div>
  );
}

function BalCard({ sym, name, amt, avail, locked, color, bg }) {
  return (
    <div className="bal-card">
      <div className="bal-token">
        <div className="bal-icon" style={{ background: bg, color }}>{sym.slice(0, 2)}</div>
        <div>
          <div className="bal-sym">{sym}</div>
          <div className="bal-name">{name}</div>
        </div>
      </div>
      <div className="bal-amt">{fmt.amt(amt)}</div>
      <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
        <div className="bal-sub"><span className="k">Available</span><span className="v">{fmt.amt(avail)}</span></div>
        <div className="bal-sub"><span className="k">In orders</span><span className="v">{fmt.amt(locked)}</span></div>
      </div>
    </div>
  );
}

function Empty({ text }) {
  return (
    <div className="empty-state">
      <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
        <rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 9h18M8 4v16" />
      </svg>
      <span>{text}</span>
    </div>
  );
}

Object.assign(window, { BottomPanel, BalCard, Empty, PositionPanel });
