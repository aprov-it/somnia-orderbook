import type { OrderBookClient } from "./OrderBookClient";
import { MockClient } from "./mockClient";

/**
 * One switch decides the data source. In Claude Design / preview keep "mock".
 * To go live, construct a ChainClient with a wagmi wallet client + market config.
 */
export function createClient(mode: "mock" | "chain" = "mock"): OrderBookClient {
  if (mode === "mock") return new MockClient({ autoFlow: true });
  throw new Error("Construct ChainClient(market, walletClient, account) directly when going live.");
}

export { MockClient } from "./mockClient";
export { ChainClient } from "./chainClient";
export type { OrderBookClient } from "./OrderBookClient";
