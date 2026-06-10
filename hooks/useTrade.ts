import { useState, useCallback } from "react";
import type { OrderBookClient } from "../lib/client/OrderBookClient";
import type { PlaceLimitArgs } from "../lib/types";

export type TxState = "idle" | "signing" | "pending" | "confirmed" | "failed";

/** Wraps order actions with tx lifecycle state for the submit button. */
export function useTrade(client: OrderBookClient) {
  const [state, setState] = useState<TxState>("idle");
  const [error, setError] = useState<string>();

  const run = useCallback(
    async (fn: () => Promise<unknown>) => {
      setError(undefined);
      setState("signing");
      try {
        const p = fn();
        setState("pending");
        await p;
        setState("confirmed");
        setTimeout(() => setState("idle"), 1500);
      } catch (e) {
        setState("failed");
        setError(e instanceof Error ? e.message : String(e));
        setTimeout(() => setState("idle"), 2500);
      }
    },
    [],
  );

  return {
    state,
    error,
    placeLimit: (a: PlaceLimitArgs) => run(() => client.placeLimit(a)),
    marketBuy: (amount: bigint, maxQuoteIn: bigint) => run(() => client.marketBuy(amount, maxQuoteIn)),
    marketSell: (amount: bigint, minQuoteOut: bigint) => run(() => client.marketSell(amount, minQuoteOut)),
    cancel: (id: bigint) => run(() => client.cancel(id)),
  };
}
