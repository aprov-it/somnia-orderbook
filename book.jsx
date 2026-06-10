/* Order book + spread row + recent-trades tape. */

const IconRows = () => React.createElement("svg", { width: 13, height: 13, viewBox: "0 0 16 16", fill: "currentColor" },
  React.createElement("rect", { x: 2, y: 3, width: 12, height: 2.4, rx: 1 }),
  React.createElement("rect", { x: 2, y: 7, width: 12, height: 2.4, rx: 1 }),
  React.createElement("rect", { x: 2, y: 11, width: 12, height: 2.4, rx: 1 }));
const IconCols = () => React.createElement("svg", { width: 13, height: 13, viewBox: "0 0 16 16", fill: "currentColor" },
  React.createElement("rect", { x: 3, y: 2, width: 4, height: 12, rx: 1 }),
  React.createElement("rect", { x: 9, y: 2, width: 4, height: 12, rx: 1 }));

function OrderBook({ book, stats, onPickPrice, baseSym, quoteSym, prevLast, hl, myLevels }) {
  const [layout, setLayout] = React.useState(() => {
    try { return localStorage.getItem("dd_book_layout") || "v"; } catch (e) { return "v"; }
  });
  const setL = (v) => { setLayout(v); try { localStorage.setItem("dd_book_layout", v); } catch (e) {} };
  const DEPTH = layout === "h" ? 12 : 10;
  const asks = (book.asks || []).slice(0, DEPTH);
  const bids = (book.bids || []).slice(0, DEPTH);

  // cumulative totals (from the touch outward)
  let ca = 0n; const askCum = asks.map((l) => (ca += l.amount, { ...l, cum: ca }));
  let cb = 0n; const bidCum = bids.map((l) => (cb += l.amount, { ...l, cum: cb }));
  const maxCum = (() => {
    const a = askCum.length ? askCum[askCum.length - 1].cum : 0n;
    const b = bidCum.length ? bidCum[bidCum.length - 1].cum : 0n;
    return a > b ? a : b;
  })() || 1n;
  const pct = (c) => Number((c * 10000n) / maxCum) / 100;

  const last = stats.last;
  const up = last >= (prevLast || last);
  const spread = stats.bestAsk && stats.bestBid ? stats.bestAsk - stats.bestBid : 0n;
  const spreadPct = stats.bestBid > 0n ? Number((spread * 1000000n) / stats.bestBid) / 10000 : 0;

  const isMakerRow = (l, side) => hl && hl.makerPrice != null && l.price === hl.makerPrice && (hl.makerSide === (side === "bid" ? "bid" : "ask"));
  const isTakerRow = (side, rankFromTouch) => hl && hl.takerActive && hl.takerSide && rankFromTouch != null &&
    ((hl.takerSide === "buy" && side === "ask") || (hl.takerSide === "sell" && side === "bid")) &&
    rankFromTouch < (hl.sweepLevels || 1);

  const isMine = (l, side) => myLevels && myLevels[side].has(l.price.toString());

  const row = (l, side, rankFromTouch) => {
    const isMaker = isMakerRow(l, side);
    const isTaker = isTakerRow(side, rankFromTouch);
    const mine = isMine(l, side);
    return (
      React.createElement("div", {
        key: side + "-" + l.price.toString() + "-" + l.amount.toString(),
        className: "book-row " + side + " flash" + (isMaker ? " bk-maker" : "") + (isTaker ? " bk-taker" : ""),
        style: isTaker ? { animationDelay: (rankFromTouch * 70) + "ms" } : null,
        onClick: () => onPickPrice(l.price),
        title: mine ? "You have a resting order at this level" : undefined,
      },
        React.createElement("span", { className: "depth-bar", style: { width: pct(l.cum) + "%" } }),
        mine && !isMaker && React.createElement("span", { className: "my-dot" }),
        isMaker && React.createElement("span", { className: "bk-tag" }, hl.tag || "YOU"),
        React.createElement("span", { className: "p" }, fmt.px(l.price)),
        React.createElement("span", { className: "a" }, fmt.amt(l.amount)),
        React.createElement("span", { className: "tot" }, fmt.abbr(l.cum))
      )
    );
  };

  // one side of the horizontal (split) book
  const hrow = (l, side, rank) => {
    const isMaker = isMakerRow(l, side);
    const isTaker = isTakerRow(side, rank);
    const mine = isMine(l, side);
    const priceEl = React.createElement("span", { className: "hp" }, fmt.px(l.price));
    const sizeEl = React.createElement("span", { className: "ha" }, fmt.amt(l.amount));
    return React.createElement("div", {
      key: side + "-" + l.price.toString() + "-" + l.amount.toString(),
      className: "hbook-row " + side + (isMaker ? " bk-maker" : "") + (isTaker ? " bk-taker" : ""),
      style: isTaker ? { animationDelay: (rank * 70) + "ms" } : null,
      onClick: () => onPickPrice(l.price),
      title: mine ? "You have a resting order at this level" : undefined,
    },
      React.createElement("span", { className: "hdepth", style: { width: pct(l.cum) + "%" } }),
      mine && !isMaker && React.createElement("span", { className: "my-dot" + (side === "ask" ? " right" : "") }),
      isMaker && React.createElement("span", { className: "bk-tag" }, hl.tag || "YOU"),
      side === "bid" ? priceEl : sizeEl,
      side === "bid" ? sizeEl : priceEl
    );
  };

  const header = React.createElement("div", { className: "panel-head" },
    React.createElement("span", { className: "panel-title" }, "Order Book"),
    React.createElement("div", { style: { flex: 1 } }),
    React.createElement("div", { className: "book-layout-toggle" },
      React.createElement("button", { className: layout === "v" ? "active" : "", onClick: () => setL("v"), title: "Vertical" }, React.createElement(IconRows)),
      React.createElement("button", { className: layout === "h" ? "active" : "", onClick: () => setL("h"), title: "Horizontal" }, React.createElement(IconCols))
    ),
    React.createElement("span", { className: "panel-sub mono", style: { fontSize: 10, marginLeft: 10 } }, "0.0001")
  );

  const spreadRow = React.createElement("div", { className: "spread-row" },
    React.createElement("div", { className: "big-px", style: { color: up ? "var(--bid-2)" : "var(--ask-2)" } },
      fmt.px(last),
      React.createElement("span", { style: { fontSize: 11 } }, up ? "▲" : "▼")
    ),
    React.createElement("div", { className: "spread-meta" },
      "spread ", fmt.px(spread), " · ", spreadPct.toFixed(3), "%"
    )
  );

  if (layout === "h") {
    return (
      React.createElement("div", { className: "book-wrap" },
        header,
        spreadRow,
        React.createElement("div", { className: "hbook-cols" },
          React.createElement("span", { className: "l" }, "Bid · " + quoteSym),
          React.createElement("span", { className: "r" }, "Size"),
          React.createElement("span", { className: "l" }, "Size"),
          React.createElement("span", { className: "r" }, "Ask · " + quoteSym)
        ),
        React.createElement("div", { className: "hbook-body" },
          React.createElement("div", { className: "hbook-col bids" }, bidCum.map((l, i) => hrow(l, "bid", i))),
          React.createElement("div", { className: "hbook-col asks" }, askCum.map((l, i) => hrow(l, "ask", i)))
        )
      )
    );
  }

  return (
    React.createElement("div", { className: "book-wrap" },
      header,
      React.createElement("div", { className: "book-cols" },
        React.createElement("span", null, "Price"),
        React.createElement("span", null, "Size·" + baseSym),
        React.createElement("span", null, "Total")
      ),
      React.createElement("div", { className: "book-side asks" },
        React.createElement("div", { className: "book-rows asks" },
          askCum.slice().reverse().map((l, i) => row(l, "ask", askCum.length - 1 - i))
        )
      ),
      spreadRow,
      React.createElement("div", { className: "book-side bids" },
        React.createElement("div", { className: "book-rows bids" },
          bidCum.map((l, i) => row(l, "bid", i))
        )
      )
    )
  );
}

function TradesTape({ trades, baseSym }) {
  return (
    React.createElement("div", { className: "tape-wrap" },
      React.createElement("div", { className: "panel-head" },
        React.createElement("span", { className: "panel-title" }, "Recent Trades")
      ),
      React.createElement("div", { className: "tape-cols" },
        React.createElement("span", null, "Time"),
        React.createElement("span", null, "Price"),
        React.createElement("span", null, "Size·" + baseSym)
      ),
      React.createElement("div", { className: "tape-rows" },
        trades.map((t, i) =>
          React.createElement("div", {
            key: t.takerId.toString() + "-" + t.makerId.toString() + "-" + i,
            className: "tape-row " + t.side + (i === 0 ? (t.side === "buy" ? " flash-buy" : " flash-sell") : ""),
          },
            React.createElement("span", { className: "t" }, new Date(t.ts).toLocaleTimeString("en-US", { hour12: false })),
            React.createElement("span", { className: "p" }, fmt.px(t.price)),
            React.createElement("span", null, fmt.amt(t.amount))
          )
        )
      )
    )
  );
}

Object.assign(window, { OrderBook, TradesTape });
