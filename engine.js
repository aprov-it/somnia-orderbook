/* ============================================================
   dreamDEX mock matching engine — browser port of MockClient.
   Mirrors OrderBook.sol semantics: price-time priority, partial
   fills, price improvement; emits the SAME event shapes
   (OrderPlaced / Trade / OrderCancelled / OrderFilled).
   All amounts/prices are bigint base units (scaled 1e18).
   No float math is ever used for amounts or prices.
   ============================================================ */
(function () {
  "use strict";

  var SCALE = 10n ** 18n;

  // ---- formatting / scaled-integer helpers (display only) ----
  function toScaled(v, decimals) {
    decimals = decimals == null ? 18 : decimals;
    var s = String(v == null ? "" : v).trim();
    if (s === "" || s === ".") return 0n;
    var neg = s[0] === "-";
    if (neg) s = s.slice(1);
    var parts = s.split(".");
    var ip = parts[0] || "0";
    var fp = parts[1] || "";
    fp = (fp + "0".repeat(decimals)).slice(0, decimals);
    var r = BigInt(ip) * 10n ** BigInt(decimals) + BigInt(fp || "0");
    return neg ? -r : r;
  }

  function fmtUnits(x, decimals, dp, group) {
    if (x == null) return "—";
    var neg = x < 0n;
    var a = neg ? -x : x;
    var base = 10n ** BigInt(decimals);
    // round to dp
    var scaleDp = 10n ** BigInt(decimals - dp);
    var rounded = (a + scaleDp / 2n) / scaleDp; // value in dp units
    var unit = 10n ** BigInt(dp);
    var ip = rounded / unit;
    var fp = rounded % unit;
    var ipStr = ip.toString();
    if (group) ipStr = ipStr.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    var out = ipStr;
    if (dp > 0) out += "." + fp.toString().padStart(dp, "0");
    return (neg ? "-" : "") + out;
  }

  function fmtAbbr(x, decimals) {
    var n = Number(x) / Number(10n ** BigInt(decimals));
    var abs = Math.abs(n);
    if (abs >= 1e9) return (n / 1e9).toFixed(2) + "B";
    if (abs >= 1e6) return (n / 1e6).toFixed(2) + "M";
    if (abs >= 1e3) return (n / 1e3).toFixed(2) + "K";
    return n.toFixed(2);
  }

  var fmt = {
    SCALE: SCALE,
    toScaled: toScaled,
    px: function (p) { return fmtUnits(p, 18, 4, false); },
    amt: function (a) { return fmtUnits(a, 18, 2, true); },
    amt4: function (a) { return fmtUnits(a, 18, 4, true); },
    usd: function (q) { return fmtUnits(q, 18, 2, true); },
    abbr: function (q) { return fmtAbbr(q, 18); },
    quoteOf: function (price, amount) { return (price * amount) / SCALE; },
  };

  var ME = "0xYOU";

  // ============================================================
  function MockEngine(opts) {
    opts = opts || {};
    this.baseSymbol = opts.baseSymbol || "WSOMI";
    this.quoteSymbol = opts.quoteSymbol || "USDC";
    this.mid = opts.mid || toScaled("1.0500");
    this.tick = SCALE / 10000n; // 0.0001

    this.bids = []; // resting buys: price desc, FIFO
    this.asks = []; // resting sells: price asc, FIFO
    this.nextId = 1n;
    this.fillSeq = 1;

    this.listeners = new Set();   // (event) => void  — book/trade
    this.changeCbs = new Set();   // () => void       — derived panels

    this.fills = [];   // user fills (taker or maker)
    this.history = [];  // closed user orders (filled/cancelled)

    // balances (total + locked); available = total - locked
    this.bal = {
      base: opts.baseStart != null ? opts.baseStart : toScaled("24000"),
      quote: opts.quoteStart != null ? opts.quoteStart : toScaled("85000"),
      somi: toScaled("412.50"), // native gas balance
    };
    this.locked = { base: 0n, quote: 0n };

    // signed net position for PnL (seed a modest long so PnL is alive on load)
    this.pos = { base: toScaled("8000"), avg: (this.mid * 9795n) / 10000n, realized: toScaled("1840") };

    this.stops = []; // resting stop/stop-limit triggers
    this.twaps = []; // active TWAP schedules
    this.gasSpentSomi = 0n;
    this.txCount = 0;

    // market stats — seeded with a plausible 24h history so the strip is alive at t=0
    this.last = this.mid;
    this.open24 = (this.mid * 972n) / 1000n; // ~ +2.8% baseline
    this.high24 = (this.mid * 10310n) / 10000n;
    this.low24 = (this.mid * 9665n) / 10000n;
    this.vol24 = toScaled("4823500"); // quote volume
    this.volBase = toScaled("4598200");

    this.seed(this.mid);
    this.last = this.midOfBook() || this.mid;
    if (opts.autoFlow !== false) this.startFlow();
  }

  // ---------- public client API (matches OrderBookClient) ----------
  MockEngine.prototype.getOrderBook = function (depth) {
    return this.snapshot(depth || 20);
  };
  MockEngine.prototype.getUserOrders = function () {
    var me = this;
    return this.bids.concat(this.asks)
      .filter(function (o) { return o.trader === ME; })
      .map(function (o) {
        return {
          id: o.id, side: o.side, price: o.price,
          amount: o.amount, filled: o.filled,
          status: o.filled > 0n ? "partial" : "open", ts: o.ts,
        };
      })
      .sort(function (a, b) { return Number(b.id - a.id); });
  };
  MockEngine.prototype.getStops = function () {
    return this.stops.map(function (s) {
      return { id: s.id, side: s.side, stopPrice: s.stopPrice, limitPrice: s.limitPrice,
        amount: s.amount, kind: s.kind, ts: s.ts };
    });
  };
  MockEngine.prototype.getPosition = function () {
    var base = this.pos.base, avg = this.pos.avg;
    var unreal = base !== 0n ? ((this.last - avg) * base) / SCALE : 0n;
    var notional = (this.last * (base < 0n ? -base : base)) / SCALE;
    return {
      base: base, avg: avg, realized: this.pos.realized,
      unrealized: unreal, notional: notional,
      side: base > 0n ? "long" : (base < 0n ? "short" : "flat"),
    };
  };
  MockEngine.prototype.getFills = function () { return this.fills; };
  MockEngine.prototype.getHistory = function () { return this.history; };
  MockEngine.prototype.getBalances = function () {
    return {
      base: this.bal.base, quote: this.bal.quote, somi: this.bal.somi,
      lockedBase: this.locked.base, lockedQuote: this.locked.quote,
      availBase: this.bal.base - this.locked.base,
      availQuote: this.bal.quote - this.locked.quote,
    };
  };
  MockEngine.prototype.getStats = function () {
    var chg = this.last - this.open24;
    var pct = this.open24 > 0n ? Number(chg * 1000000n / this.open24) / 10000 : 0;
    return {
      last: this.last, open24: this.open24, change: chg, changePct: pct,
      high24: this.high24, low24: this.low24,
      vol24: this.vol24, volBase: this.volBase,
      bestBid: this.bids[0] ? this.bids[0].price : 0n,
      bestAsk: this.asks[0] ? this.asks[0].price : 0n,
    };
  };

  // place a user limit order. flags: { postOnly, ioc }
  MockEngine.prototype.placeLimit = function (args) {
    var side = args.side, price = args.price, amount = args.amount;
    var flags = args.flags || {};
    // post-only: reject if it would take (cross the opposite top of book)
    if (flags.postOnly) {
      var top = side === "buy" ? this.asks[0] : this.bids[0];
      var crosses = top && (side === "buy" ? top.price <= price : top.price >= price);
      if (crosses) return { rejected: true, reason: "Post-only would cross the book" };
    }
    this._gas();
    var id = this.nextId++;
    this.emit({ type: "placed", id: id, trader: ME, side: side, price: price, amount: amount });
    var res = this._place(ME, side, price, amount, false, id);
    var remaining = amount - res.filledBase;
    if (remaining > 0n && !flags.ioc) {
      // escrow remainder
      if (side === "buy") this.locked.quote += fmt.quoteOf(price, remaining);
      else this.locked.base += remaining;
      this.insert({ id: id, trader: ME, side: side, price: price, amount: remaining, filled: 0n, ts: Date.now() });
    } else if (res.filledBase > 0n) {
      this.closeUserOrder({ id: id, side: side, price: price, amount: res.filledBase, filled: res.filledBase, ts: Date.now() }, "filled");
    }
    this.emitBook(); this.fireChange();
    return { id: id, filled: res.filledBase, ioc: !!flags.ioc, remaining: remaining };
  };

  // stop / stop-limit: rests off-book until last price crosses the stop trigger.
  MockEngine.prototype.placeStop = function (args) {
    var id = this.nextId++;
    this.stops.push({
      id: id, side: args.side, stopPrice: args.stopPrice,
      limitPrice: args.limitPrice || null, amount: args.amount,
      kind: args.limitPrice ? "stop-limit" : "stop-market", ts: Date.now(),
    });
    this.fireChange();
    return { id: id };
  };
  MockEngine.prototype.cancelStop = function (id) {
    this.stops = this.stops.filter(function (s) { return s.id !== id; });
    this.fireChange();
  };
  MockEngine.prototype._checkStops = function () {
    if (!this.stops.length) return;
    var me = this, fired = [];
    this.stops = this.stops.filter(function (s) {
      // buy-stop triggers when price rises to/above stop; sell-stop when it falls to/below
      var hit = s.side === "buy" ? me.last >= s.stopPrice : me.last <= s.stopPrice;
      if (hit) { fired.push(s); return false; }
      return true;
    });
    fired.forEach(function (s) {
      if (s.limitPrice) me.placeLimit({ side: s.side, price: s.limitPrice, amount: s.amount });
      else if (s.side === "buy") me.marketBuy(s.amount);
      else me.marketSell(s.amount);
      me.emit({ type: "stopFired", stop: s });
    });
  };

  // TWAP: slice `amount` into `slices` market orders spaced `intervalMs` apart.
  MockEngine.prototype.placeTwap = function (args) {
    var me = this, id = this.nextId++;
    var slices = args.slices || 5;
    var per = args.amount / BigInt(slices);
    var rec = { id: id, side: args.side, amount: args.amount, slices: slices, done: 0, per: per, ts: Date.now() };
    this.twaps.push(rec);
    var i = 0;
    rec.timer = setInterval(function () {
      if (i >= slices) { clearInterval(rec.timer); me.twaps = me.twaps.filter(function (t) { return t.id !== id; }); me.fireChange(); return; }
      var amt = i === slices - 1 ? (args.amount - per * BigInt(slices - 1)) : per;
      if (args.side === "buy") me.marketBuy(amt); else me.marketSell(amt);
      rec.done = ++i;
      me.emit({ type: "twapSlice", id: id, slice: i, slices: slices });
      me.fireChange();
    }, args.intervalMs || 1100);
    this.fireChange();
    return { id: id };
  };
  MockEngine.prototype.getTwaps = function () {
    return this.twaps.map(function (t) { return { id: t.id, side: t.side, amount: t.amount, slices: t.slices, done: t.done }; });
  };

  MockEngine.prototype.marketBuy = function (amount) {
    this._gas();
    var id = this.nextId++;
    var res = this._place(ME, "buy", undefined, amount, true, id);
    this.emitBook(); this.fireChange();
    return { filled: res.filledBase, avgPrice: res.avgPrice };
  };
  MockEngine.prototype.marketSell = function (amount) {
    this._gas();
    var id = this.nextId++;
    var res = this._place(ME, "sell", undefined, amount, true, id);
    this.emitBook(); this.fireChange();
    return { filled: res.filledBase, avgPrice: res.avgPrice };
  };
  // tiny sub-cent gas per tx on Somnia
  MockEngine.prototype._gas = function () {
    var g = toScaled("0.0006") + BigInt(Math.floor(Math.random() * 400000000000000)); // ~0.0006-0.001 SOMI
    this.bal.somi -= g; this.gasSpentSomi += g; this.txCount++;
  };

  MockEngine.prototype.cancel = function (id) {
    var o = this._takeFromBook(id);
    if (!o) return;
    var remaining = o.amount - o.filled;
    if (remaining > 0n) {
      if (o.side === "buy") this.locked.quote -= fmt.quoteOf(o.price, remaining);
      else this.locked.base -= remaining;
    }
    this.emit({ type: "cancelled", id: id });
    this.closeUserOrder(o, "cancelled");
    this.emitBook(); this.fireChange();
  };

  MockEngine.prototype.subscribe = function (cb) {
    var me = this;
    this.listeners.add(cb);
    cb({ type: "book", snapshot: this.snapshot(20) });
    return function () { me.listeners.delete(cb); };
  };
  MockEngine.prototype.onChange = function (cb) {
    var me = this;
    this.changeCbs.add(cb);
    return function () { me.changeCbs.delete(cb); };
  };
  MockEngine.prototype.stop = function () {
    if (this.timer) clearInterval(this.timer);
    // clear any running TWAP schedules so they don't fire on a dead engine
    this.twaps.forEach(function (t) { if (t.timer) clearInterval(t.timer); });
    this.twaps = [];
    this.listeners.clear();
    this.changeCbs.clear();
  };

  // ---------- internal matching (mirror of on-chain engine) ----------
  // Returns { remaining, filledBase, quote, avgPrice }
  MockEngine.prototype._place = function (trader, side, limitPrice, amount, isMarket, takerId) {
    var remaining = amount;
    var book = side === "buy" ? this.asks : this.bids;
    var filledBase = 0n;
    var totalQuote = 0n;

    while (remaining > 0n && book.length > 0) {
      var maker = book[0];
      var crosses = limitPrice === undefined ? true
        : (side === "buy" ? maker.price <= limitPrice : maker.price >= limitPrice);
      if (!crosses) break;

      var avail = maker.amount - maker.filled;
      var fill = remaining < avail ? remaining : avail;
      var px = maker.price; // maker price -> taker price improvement
      var quote = fmt.quoteOf(px, fill);

      maker.filled += fill;
      remaining -= fill;
      filledBase += fill;
      totalQuote += quote;

      this._recordTrade(px, fill, side);
      this.emit({ type: "trade", trade: { takerId: takerId, makerId: maker.id, price: px, amount: fill, ts: Date.now(), side: side } });

      // balance + fill bookkeeping
      if (trader === ME) this._applyTaker(side, fill, quote);
      if (maker.trader === ME) this._applyMaker(maker.side, fill, quote, maker.id);
      if (trader === ME) this._recordFill(side, "taker", px, fill, quote, takerId);
      if (maker.trader === ME) this._recordFill(maker.side, "maker", px, fill, quote, maker.id);

      if (maker.filled >= maker.amount) {
        this.emit({ type: "filled", id: maker.id, filled: maker.filled, fully: true });
        if (maker.trader === ME) this.closeUserOrder(maker, "filled");
        book.shift();
      } else {
        this.emit({ type: "filled", id: maker.id, filled: maker.filled, fully: false });
      }
    }
    var avg = filledBase > 0n ? (totalQuote * SCALE) / filledBase : 0n;
    return { remaining: remaining, filledBase: filledBase, quote: totalQuote, avgPrice: avg };
  };

  MockEngine.prototype._applyTaker = function (side, fill, quote) {
    if (side === "buy") { this.bal.base += fill; this.bal.quote -= quote; }
    else { this.bal.base -= fill; this.bal.quote += quote; }
  };
  MockEngine.prototype._applyMaker = function (side, fill, quote, _id) {
    if (side === "buy") { this.bal.base += fill; this.bal.quote -= quote; this.locked.quote -= quote; }
    else { this.bal.base -= fill; this.locked.base -= fill; this.bal.quote += quote; }
  };

  MockEngine.prototype._recordFill = function (side, role, price, amount, quote, orderId) {
    this._applyPositionFill(side, price, amount);
    this.fills.unshift({
      id: this.fillSeq++, side: side, role: role, price: price,
      amount: amount, quote: quote, orderId: orderId, ts: Date.now(),
      fee: quote / 1000n, // 0.1% taker fee illustration
    });
    if (this.fills.length > 120) this.fills.length = 120;
    this.emit({ type: "userFill", side: side, price: price, amount: amount });
  };

  // signed average-cost position accounting (all bigint)
  MockEngine.prototype._applyPositionFill = function (side, price, amount) {
    var signed = side === "buy" ? amount : -amount;
    var pos = this.pos.base, avg = this.pos.avg;
    var abs = function (x) { return x < 0n ? -x : x; };
    var sameDir = pos === 0n || (pos > 0n) === (signed > 0n);
    if (sameDir) {
      var na = abs(pos) + abs(signed);
      this.pos.avg = na > 0n ? (avg * abs(pos) + price * abs(signed)) / na : 0n;
      this.pos.base = pos + signed;
    } else {
      var closing = abs(pos) < abs(signed) ? abs(pos) : abs(signed);
      var realized = pos > 0n ? ((price - avg) * closing) / SCALE : ((avg - price) * closing) / SCALE;
      this.pos.realized += realized;
      this.pos.base = pos + signed;
      if (this.pos.base === 0n) this.pos.avg = 0n;
      else if ((this.pos.base > 0n) !== (pos > 0n)) this.pos.avg = price; // flipped
    }
  };

  MockEngine.prototype._recordTrade = function (price, amount, side) {
    this.last = price;
    if (price > this.high24) this.high24 = price;
    if (price < this.low24 || this.low24 === 0n) this.low24 = price;
    var q = fmt.quoteOf(price, amount);
    this.vol24 += q;
    this.volBase += amount;
  };

  MockEngine.prototype.closeUserOrder = function (o, status) {
    this.history.unshift({
      id: o.id, side: o.side, price: o.price, amount: o.amount,
      filled: status === "filled" ? o.amount : o.filled, status: status, ts: Date.now(),
    });
    if (this.history.length > 120) this.history.length = 120;
  };

  // ---------- sorted insertion (price-time priority) ----------
  MockEngine.prototype.insert = function (o) {
    var book = o.side === "buy" ? this.bids : this.asks;
    var i = 0;
    while (i < book.length && (o.side === "buy" ? book[i].price >= o.price : book[i].price <= o.price)) i++;
    book.splice(i, 0, o);
  };
  MockEngine.prototype._takeFromBook = function (id) {
    var found = null;
    function take(arr) {
      for (var i = 0; i < arr.length; i++) if (arr[i].id === id) { found = arr[i]; arr.splice(i, 1); return; }
    }
    take(this.bids); if (!found) take(this.asks);
    return found;
  };

  // ---------- views ----------
  MockEngine.prototype.snapshot = function (depth) {
    function agg(book) {
      var levels = [];
      for (var i = 0; i < book.length; i++) {
        var o = book[i];
        var rem = o.amount - o.filled;
        if (rem <= 0n) continue;
        var top = levels[levels.length - 1];
        if (top && top.price === o.price) top.amount += rem;
        else if (levels.length < depth) levels.push({ price: o.price, amount: rem });
        else break;
      }
      return levels;
    }
    return { bids: agg(this.bids), asks: agg(this.asks) };
  };
  MockEngine.prototype.midOfBook = function () {
    var b = this.bids[0], a = this.asks[0];
    if (b && a) return (b.price + a.price) / 2n;
    return b ? b.price : (a ? a.price : 0n);
  };

  // ---------- events ----------
  MockEngine.prototype.emit = function (e) { this.listeners.forEach(function (cb) { cb(e); }); };
  MockEngine.prototype.emitBook = function () { this.emit({ type: "book", snapshot: this.snapshot(20) }); };
  MockEngine.prototype.fireChange = function () { this.changeCbs.forEach(function (cb) { cb(); }); };

  // ---------- demo liquidity ----------
  MockEngine.prototype.seed = function (mid) {
    var t = this.tick;
    for (var i = 1; i <= 16; i++) {
      var gap = BigInt(i);
      var szB = this._randSize();
      var szA = this._randSize();
      this.insert({ id: this.nextId++, trader: "mm", side: "buy", price: mid - t * gap, amount: szB, filled: 0n, ts: Date.now() });
      this.insert({ id: this.nextId++, trader: "mm", side: "sell", price: mid + t * gap, amount: szA, filled: 0n, ts: Date.now() });
    }
  };
  MockEngine.prototype._randSize = function () {
    // 150 .. 4200 base, in 0.5 steps
    var n = 300 + Math.floor(Math.random() * 8000); // tenths
    return BigInt(n) * (SCALE / 10n);
  };

  MockEngine.prototype.startFlow = function () {
    var me = this;
    this.flowMs = this.flowMs || 850;
    this.opsCount = this.opsCount || 0;
    var oneOrder = function () {
      var r = Math.random();
      var side = Math.random() > 0.5 ? "buy" : "sell";
      var size = BigInt(150 + Math.floor(Math.random() * 2600)) * (SCALE / 10n);
      if (r < 0.5) {
        // aggressive crossing order -> generates trades on the tape
        me._place("flow", side, undefined, size, true, me.nextId++);
      } else {
        // passive limit near the touch
        var ref = side === "buy"
          ? (me.bids[0] ? me.bids[0].price : me.mid) + me.tick * BigInt(Math.floor(Math.random() * 3))
          : (me.asks[0] ? me.asks[0].price : me.mid) - me.tick * BigInt(Math.floor(Math.random() * 3));
        var lid = me.nextId++;
        var res = me._place("flow", side, ref, size, false, lid);
        var rem = size - res.filledBase;
        if (rem > 0n) me.insert({ id: lid, trader: "flow", side: side, price: ref, amount: rem, filled: 0n, ts: Date.now() });
      }
      me.opsCount++;
    };
    var tick = function () {
      // random-walk the mid by +-2 ticks
      var drift = Math.floor((Math.random() - 0.5) * 5);
      me.mid += me.tick * BigInt(drift);

      // flood: target ~250 orders/s regardless of how fast the UI can flush —
      // scale the burst by actual elapsed time (timers coalesce under load)
      var n = 1;
      if (me.flood) {
        var now = Date.now();
        var elapsed = me._lastFloodTs ? now - me._lastFloodTs : 100;
        me._lastFloodTs = now;
        n = Math.max(5, Math.min(400, Math.round(elapsed * 0.25)));
      } else {
        me._lastFloodTs = null;
      }
      for (var i = 0; i < n; i++) oneOrder();

      me.replenish();
      me._checkStops();
      me.emitBook();
      me.fireChange();
    };
    this.timer = setInterval(tick, this.flowMs);
  };
  // flood mode: hammer the book with orders (the chain wouldn't blink; the UI shouldn't either)
  MockEngine.prototype.setFlood = function (on) {
    if (!!this.flood === !!on) return;
    this.flood = !!on;
    if (on) { this._preFloodMs = this.flowMs; this.setFlowSpeed(100); }
    else { this.setFlowSpeed(this._preFloodMs || 850); }
  };
  MockEngine.prototype.setFlowSpeed = function (ms) {
    this.flowMs = ms;
    if (this.timer) clearInterval(this.timer);
    this.startFlow();
  };

  // keep both sides populated so the book never empties out
  MockEngine.prototype.replenish = function () {
    var t = this.tick;
    var mid = this.midOfBook() || this.mid;
    while (this.bids.length < 16) {
      var i = this.bids.length + 1;
      this.insert({ id: this.nextId++, trader: "mm", side: "buy", price: mid - t * BigInt(i), amount: this._randSize(), filled: 0n, ts: Date.now() });
    }
    while (this.asks.length < 16) {
      var j = this.asks.length + 1;
      this.insert({ id: this.nextId++, trader: "mm", side: "sell", price: mid + t * BigInt(j), amount: this._randSize(), filled: 0n, ts: Date.now() });
    }
  };

  MockEngine.prototype.cancelAny = function (id) {
    if (this.stops.some(function (s) { return s.id === id; })) { this.cancelStop(id); return; }
    this.cancel(id);
  };

  // demo helpers: freeze the live flow for a stable, teachable book; fire stops on demand
  MockEngine.prototype.pauseFlow = function () { if (this.timer) { clearInterval(this.timer); this.timer = null; } };
  MockEngine.prototype.resumeFlow = function () { if (!this.timer) this.startFlow(); };
  MockEngine.prototype.pokeStops = function () { this._checkStops(); this.emitBook(); this.fireChange(); };
  // nudge last price by n ticks (demo: push price toward a stop trigger)
  MockEngine.prototype.nudge = function (ticks) {
    this.last = this.last + this.tick * BigInt(ticks);
    if (this.last > this.high24) this.high24 = this.last;
    if (this.last < this.low24) this.low24 = this.last;
    this.fireChange();
  };

  // drive an external (non-user) taker across the book — used by the guided demo
  // so the viewer's own resting order gets hit on cue.
  MockEngine.prototype.simulateTaker = function (side, amount) {
    var id = this.nextId++;
    var res = this._place("flow", side, undefined, amount, true, id);
    this.emitBook(); this.fireChange();
    return res;
  };

  window.fmt = fmt;
  window.MockEngine = MockEngine;
  window.DREAM_ME = ME;
})();
