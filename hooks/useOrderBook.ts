import { useEffect, useRef, useState } from "react";
import type { OrderBookClient } from "../lib/client/OrderBookClient";
import type { OrderBookSnapshot, TradeTick } from "../lib/types";

/**
 * Subscribes to a client (Mock or Chain) and keeps the book + trade tape in state.
 * The component is identical whether data comes from the mock engine or Somnia.
 */
export function useOrderBook(client: OrderBookClient, tapeSize = 40) {
  const [book, setBook] = useState<OrderBookSnapshot>({ bids: [], asks: [] });
  const [trades, setTrades] = useState<TradeTick[]>([]);
  const tradesRef = useRef<TradeTick[]>([]);

  useEffect(() => {
    const unsub = client.subscribe((e) => {
      if (e.type === "book") setBook(e.snapshot);
      else {
        tradesRef.current = [e.trade, ...tradesRef.current].slice(0, tapeSize);
        setTrades(tradesRef.current);
      }
    });
    return unsub;
  }, [client, tapeSize]);

  const spread =
    book.asks[0] && book.bids[0] ? book.asks[0].price - book.bids[0].price : 0n;

  return { book, trades, spread };
}
