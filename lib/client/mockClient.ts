import type { OrderBookClient } from "./OrderBookClient";
import type {
  OrderBookSnapshot,
  OrderBookEvent,
  UserOrder,
  PlaceLimitArgs,
  Side,
  Level,
  TradeTick,
} from "../types";
import { PRICE_SCALE } from "../wagmi";

interface RestingOrder {
  id: bigint;
  trader: string;
  side: Side;
  price: bigint;
  amount: bigint;
  filled: bigint;
}

/**
 * MockClient — an in-memory CLOB that mirrors OrderBook.sol semantics
 * (price-time priority, partial fills, price improvement) and emits the SAME
 * event shapes the contract emits. Drives the preview so the terminal is fully
 * interactive with no chain or wallet. Swap for ChainClient to go live.
 */
export class MockClient implements OrderBookClient {
  private bids: RestingOrder[] = []; // sorted: price desc, then FIFO
  private asks: RestingOrder[] = []; // sorted: price asc, then FIFO
  private nextId = 1n;
  private listeners = new Set<(e: OrderBookEvent) => void>();
  private me = "0xYOU";
  private timer?: ReturnType<typeof setInterval>;

  constructor(opts?: { mid?: bigint; autoFlow?: boolean }) {
    const mid = opts?.mid ?? 100n * PRICE_SCALE;
    this.seed(mid);
    if (opts?.autoFlow ?? true) this.startFlow(mid);
  }

  // --- public API -------------------------------------------------------

  async getOrderBook(depth: number): Promise<OrderBookSnapshot> {
    return this.snapshot(depth);
  }

  async getUserOrders(): Promise<UserOrder[]> {
    return [...this.bids, ...this.asks]
      .filter((o) => o.trader === this.me)
      .map((o) => ({
        id: o.id,
        side: o.side,
        price: o.price,
        amount: o.amount,
        filled: o.filled,
        status: "open" as const,
      }));
  }

  async placeLimit({ side, price, amount }: PlaceLimitArgs) {
    const id = this.nextId++;
    const remaining = this.match(side, amount, price, this.me, id);
    if (remaining > 0n) this.insert({ id, trader: this.me, side, price, amount: remaining, filled: 0n });
    this.emitBook();
    return { id };
  }

  async marketBuy(amount: bigint) {
    const id = this.nextId++;
    const remaining = this.match("buy", amount, undefined, this.me, id);
    this.emitBook();
    return { filled: amount - remaining };
  }

  async marketSell(amount: bigint) {
    const id = this.nextId++;
    const remaining = this.match("sell", amount, undefined, this.me, id);
    this.emitBook();
    return { filled: amount - remaining };
  }

  async cancel(id: bigint) {
    this.bids = this.bids.filter((o) => o.id !== id);
    this.asks = this.asks.filter((o) => o.id !== id);
    this.emitBook();
  }

  subscribe(cb: (e: OrderBookEvent) => void) {
    this.listeners.add(cb);
    cb({ type: "book", snapshot: this.snapshot(20) });
    return () => this.listeners.delete(cb);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
  }

  // --- matching (mirror of the on-chain engine) ------------------------

  private match(
    takerSide: Side,
    amount: bigint,
    limitPrice: bigint | undefined,
    trader: string,
    takerId: bigint,
  ): bigint {
    let remaining = amount;
    const book = takerSide === "buy" ? this.asks : this.bids;
    while (remaining > 0n && book.length > 0) {
      const maker = book[0];
      const crosses =
        limitPrice === undefined
          ? true
          : takerSide === "buy"
            ? maker.price <= limitPrice
            : maker.price >= limitPrice;
      if (!crosses) break;

      const avail = maker.amount - maker.filled;
      const fill = remaining < avail ? remaining : avail;
      maker.filled += fill;
      remaining -= fill;

      this.emit({
        type: "trade",
        trade: {
          takerId,
          makerId: maker.id,
          price: maker.price, // makers get their price -> taker price improvement
          amount: fill,
          ts: Date.now(),
          side: takerSide,
        } satisfies TradeTick,
      });

      if (maker.filled >= maker.amount) book.shift();
    }
    return remaining;
  }

  // --- sorted insertion (price-time priority) --------------------------

  private insert(o: RestingOrder) {
    const book = o.side === "buy" ? this.bids : this.asks;
    let i = 0;
    while (
      i < book.length &&
      (o.side === "buy" ? book[i].price >= o.price : book[i].price <= o.price)
    ) {
      i++;
    }
    book.splice(i, 0, o);
  }

  // --- views & events ---------------------------------------------------

  private snapshot(depth: number): OrderBookSnapshot {
    const agg = (book: RestingOrder[]): Level[] => {
      const levels: Level[] = [];
      for (const o of book) {
        const rem = o.amount - o.filled;
        const top = levels[levels.length - 1];
        if (top && top.price === o.price) top.amount += rem;
        else if (levels.length < depth) levels.push({ price: o.price, amount: rem });
      }
      return levels;
    };
    return { bids: agg(this.bids), asks: agg(this.asks) };
  }

  private emit(e: OrderBookEvent) {
    this.listeners.forEach((cb) => cb(e));
  }
  private emitBook() {
    this.emit({ type: "book", snapshot: this.snapshot(20) });
  }

  // --- demo liquidity ---------------------------------------------------

  private seed(mid: bigint) {
    const tick = PRICE_SCALE / 10n; // 0.1 price tick
    for (let i = 1; i <= 12; i++) {
      const sz = BigInt(1 + Math.floor(Math.random() * 8)) * (PRICE_SCALE / 2n);
      this.insert({ id: this.nextId++, trader: "mm", side: "buy", price: mid - tick * BigInt(i), amount: sz, filled: 0n });
      this.insert({ id: this.nextId++, trader: "mm", side: "sell", price: mid + tick * BigInt(i), amount: sz, filled: 0n });
    }
  }

  private startFlow(mid: bigint) {
    this.timer = setInterval(() => {
      const buy = Math.random() > 0.5;
      const size = BigInt(1 + Math.floor(Math.random() * 4)) * (PRICE_SCALE / 4n);
      const drift = BigInt(Math.floor((Math.random() - 0.5) * 6)) * (PRICE_SCALE / 10n);
      this.placeLimit({ side: buy ? "buy" : "sell", price: mid + drift, amount: size });
    }, 1200);
  }
}
