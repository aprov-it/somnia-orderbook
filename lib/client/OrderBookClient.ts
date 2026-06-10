import type {
  OrderBookSnapshot,
  UserOrder,
  PlaceLimitArgs,
  OrderBookEvent,
} from "../types";

/**
 * Single seam between the UI and the data source.
 * The terminal ONLY talks to this interface, so MockClient (preview)
 * and ChainClient (live Somnia) are fully interchangeable.
 */
export interface OrderBookClient {
  getOrderBook(depth: number): Promise<OrderBookSnapshot>;
  getUserOrders(user: `0x${string}`): Promise<UserOrder[]>;

  placeLimit(args: PlaceLimitArgs): Promise<{ id: bigint }>;
  marketBuy(amount: bigint, maxQuoteIn: bigint): Promise<{ filled: bigint }>;
  marketSell(amount: bigint, minQuoteOut: bigint): Promise<{ filled: bigint }>;
  cancel(id: bigint): Promise<void>;

  /** Live updates. Returns an unsubscribe function. */
  subscribe(cb: (e: OrderBookEvent) => void): () => void;
}
