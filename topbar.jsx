/* Top bar (brand, market selector, network, wallet) + market stats strip. */

function BrandMark() {
  return <div className="brand-mark">{"{d}"}</div>;
}

function TopBar({ marketKey, markets, onPickMarket, stats, connected, address, onConnect,
  mode, onToggleMode, chainKey, onPickChain, onHowItWorks, wrongNet, onReset }) {
  const [open, setOpen] = React.useState(false);
  const [netOpen, setNetOpen] = React.useState(false);
  const m = markets[marketKey];
  const pos = stats.changePct >= 0;
  const live = mode === "live";
  const CH = (window.RealWallet && window.RealWallet.CHAINS) || {};
  const chain = CH[chainKey] || { name: "Somnia", id: 5031 };
  const shortName = chainKey === "testnet" ? "Shannon" : "Somnia";
  return (
    <div className="topbar">
      <div className="brand">
        <BrandMark />
        <div>
          <div className="brand-name">dreamdex</div>
          <div className="brand-tag">on-chain clob · agentic L1</div>
        </div>
      </div>

      <div className="market-pick" onClick={() => setOpen((o) => !o)}>
        <span className="pair">{marketKey}</span>
        <span className="chev">▾</span>
        {open &&
          <div className="market-menu" onMouseLeave={() => setOpen(false)}>
            {Object.keys(markets).map((k) =>
              <div key={k} className="market-menu-item" onClick={(e) => { e.stopPropagation(); onPickMarket(k); setOpen(false); }}>
                <span className="pm-pair">{k}</span>
                <span className="pm-px mono">{markets[k].mid}</span>
              </div>
            )}
          </div>}
      </div>

      <div className="stat">
        <span className="stat-label">Last Price</span>
        <span className="stat-val num" style={{ color: pos ? "var(--bid-2)" : "var(--ask-2)" }}>{fmt.px(stats.last)}</span>
      </div>
      <div className="stat">
        <span className="stat-label">24h Change</span>
        <span className="stat-val num" style={{ color: pos ? "var(--bid-2)" : "var(--ask-2)" }}>
          {pos ? "+" : ""}{stats.changePct.toFixed(2)}%
        </span>
      </div>
      <div className="stat">
        <span className="stat-label">24h Volume</span>
        <span className="stat-val num">{fmt.abbr(stats.vol24)} {m.quote}</span>
      </div>

      <div className="spacer" />

      <button className="hiw-link" onClick={onHowItWorks} title="How it works">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 7.5v.5" strokeLinecap="round" /></svg>
        How it works
      </button>

      <button className="hiw-link reset" onClick={onReset} title="Reset the demo — wipe state and reload fresh">
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M3 12a9 9 0 1 0 3-6.7" /><path d="M3 4v5h5" /></svg>
      </button>

      <div className="mode-toggle" title="Switch between the simulated engine and a real wallet on Somnia">
        <button className={mode === "demo" ? "active" : ""} onClick={() => onToggleMode("demo")}>DEMO</button>
        <button className={"live-opt" + (live ? " active" : "")} onClick={() => onToggleMode("live")}>
          <span className="dot" style={{ background: live ? "#ff5a72" : "var(--txt-faint)" }} />LIVE
        </button>
      </div>

      <div className={"net-badge" + (live ? " clickable" : "") + (live && connected && wrongNet ? " wrong" : "")}
        onClick={() => live && setNetOpen((o) => !o)}>
        <span className="dot live" style={live && connected && wrongNet ? { background: "var(--ask)", boxShadow: "0 0 8px var(--ask)" } : null} />
        {live && connected && wrongNet ? "Wrong network" : (shortName + " · " + chain.id)}
        {live && <span className="chev">▾</span>}
        {netOpen && live &&
          <div className="market-menu" style={{ width: 210 }} onMouseLeave={() => setNetOpen(false)}>
            {Object.keys(CH).map((k) =>
              <div key={k} className="market-menu-item" onClick={(e) => { e.stopPropagation(); onPickChain(k); setNetOpen(false); }}>
                <span className="pm-pair">{CH[k].name}</span>
                <span className="pm-px mono">{CH[k].id}</span>
              </div>
            )}
          </div>}
      </div>

      {connected
        ? <button className="btn-connect connected" onClick={onConnect}>
            <span className="wallet-pill"><span className="dot" style={{ background: live ? "#ff5a72" : "var(--bid)" }} /><span className="addr">{address}</span></span>
          </button>
        : <button className={"btn-connect" + (live ? " live" : "")} onClick={onConnect}>{live ? "Connect Wallet" : "Connect Wallet"}</button>}
    </div>
  );
}

function MarketStrip({ stats, baseSym, quoteSym, indexPx }) {
  const pos = stats.changePct >= 0;
  const cell = (label, val, cls) =>
    <div className="stat" key={label}>
      <span className="stat-label">{label}</span>
      <span className={"stat-val num " + (cls || "")}>{val}</span>
    </div>;
  return (
    <div className="strip">
      <div className="last-px">
        <span className="px num" style={{ color: pos ? "var(--bid-2)" : "var(--ask-2)" }}>{fmt.px(stats.last)}</span>
        <span className="chg-pill num" style={{
          background: pos ? "var(--bid-bg)" : "var(--ask-bg)",
          color: pos ? "var(--bid-2)" : "var(--ask-2)",
        }}>{pos ? "+" : ""}{fmt.px(stats.change)} ({pos ? "+" : ""}{stats.changePct.toFixed(2)}%)</span>
      </div>
      <div className="divider" />
      {cell("24h High", fmt.px(stats.high24))}
      {cell("24h Low", fmt.px(stats.low24))}
      {cell("24h Volume (" + baseSym + ")", fmt.abbr(stats.volBase))}
      {cell("24h Volume (" + quoteSym + ")", fmt.abbr(stats.vol24))}
      <div className="divider" />
      {cell("Best Bid", fmt.px(stats.bestBid), "")}
      {cell("Best Ask", fmt.px(stats.bestAsk), "")}
      <div className="divider" />
      <div className="stat" title="Somnia Agent price feed — a consensus-validated JSON API job: multiple validators fetch & verify the same data before it enters the chain. No single oracle.">
        <span className="stat-label agent"><span className="agent-dot" />Index · Agent Feed</span>
        <span className="stat-val num" style={{ color: "var(--cyan)" }}>{indexPx != null ? fmt.px(indexPx) : "—"}</span>
      </div>
    </div>
  );
}

Object.assign(window, { TopBar, MarketStrip, BrandMark });
