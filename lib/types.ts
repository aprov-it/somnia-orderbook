export type Side = "buy" | "sell";
export type OrderStatus = "open" | "filled" | "cancelled";

/** All amounts/prices are bigint base units. price = quote per base, scaled by PRICE_SCALE. */
export interface Level {
  price: bigint;
  amount: bigint; // aggregated base amount at this price level
}

export interface OrderBookSnapshot {
  bids: Level[]; // descending price
  asks: Level[]; // ascending price
}

export interface TradeTick {
  takerId: bigint;
  makerId: bigint;
  price: bigint;
  amount: bigint;
  ts: number;
  side: Side; // taker side
}

export interface UserOrder {
  id: bigint;
  side: Side;
  price: bigint;
  amount: bigint;
  filled: bigint;
  status: OrderStatus;
}

export type OrderBookEvent =
  | { type: "book"; snapshot: OrderBookSnapshot }
  | { type: "trade"; trade: TradeTick };

export interface PlaceLimitArgs {
  side: Side;
  price: bigint;
  amount: bigint;
}
