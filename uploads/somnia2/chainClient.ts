import {
  createPublicClient,
  webSocket,
  http,
  type PublicClient,
  type WalletClient,
  maxUint256,
} from "viem";
import type { OrderBookClient } from "./OrderBookClient";
import type {
  OrderBookSnapshot,
  OrderBookEvent,
  UserOrder,
  PlaceLimitArgs,
} from "../types";
import { orderBookAbi } from "../orderBookAbi";
import { somniaMainnet } from "../somnia";
import type { MarketConfig } from "../wagmi";

const erc20Abi = [
  { type: "function", name: "allowance", stateMutability: "view", inputs: [{ name: "o", type: "address" }, { name: "s", type: "address" }], outputs: [{ type: "uint256" }] },
  { type: "function", name: "approve", stateMutability: "nonpayable", inputs: [{ name: "s", type: "address" }, { name: "a", type: "uint256" }], outputs: [{ type: "bool" }] },
  { type: "function", name: "balanceOf", stateMutability: "view", inputs: [{ name: "a", type: "address" }], outputs: [{ type: "uint256" }] },
] as const;

/**
 * ChainClient — talks to a deployed OrderBook on Somnia.
 * Reads via a public client (WS preferred for live events), writes via the
 * connected wallet client (wagmi). Implements the SAME interface as MockClient.
 */
export class ChainClient implements OrderBookClient {
  private pub: PublicClient;

  constructor(
    private market: MarketConfig,
    private wallet: WalletClient,
    private account: `0x${string}`,
  ) {
    this.pub = createPublicClient({
      chain: somniaMainnet,
      transport: somniaMainnet.rpcUrls.default.webSocket
        ? webSocket(somniaMainnet.rpcUrls.default.webSocket[0])
        : http(),
    });
  }

  async getOrderBook(depth: number): Promise<OrderBookSnapshot> {
    const [bidP, bidA, askP, askA] = (await this.pub.readContract({
      address: this.market.orderBook,
      abi: orderBookAbi,
      functionName: "getOrderBook",
      args: [BigInt(depth)],
    })) as [bigint[], bigint[], bigint[], bigint[]];
    return {
      bids: bidP.map((price, i) => ({ price, amount: bidA[i] })),
      asks: askP.map((price, i) => ({ price, amount: askA[i] })),
    };
  }

  async getUserOrders(user: `0x${string}`): Promise<UserOrder[]> {
    const ids = (await this.pub.readContract({
      address: this.market.orderBook,
      abi: orderBookAbi,
      functionName: "getUserOrders",
      args: [user],
    })) as bigint[];
    const out: UserOrder[] = [];
    for (const id of ids) {
      const o = (await this.pub.readContract({
        address: this.market.orderBook,
        abi: orderBookAbi,
        functionName: "orders",
        args: [id],
      })) as readonly unknown[];
      // tuple: id,trader,isBuy,price,amount,filled,timestamp,prev,next,status
      const status = Number(o[9]);
      if (status !== 0) continue; // OPEN only
      out.push({
        id: o[0] as bigint,
        side: (o[2] as boolean) ? "buy" : "sell",
        price: o[3] as bigint,
        amount: o[4] as bigint,
        filled: o[5] as bigint,
        status: "open",
      });
    }
    return out;
  }

  private async ensureAllowance(token: `0x${string}`, needed: bigint) {
    const current = (await this.pub.readContract({
      address: token,
      abi: erc20Abi,
      functionName: "allowance",
      args: [this.account, this.market.orderBook],
    })) as bigint;
    if (current >= needed) return;
    const hash = await this.wallet.writeContract({
      address: token,
      abi: erc20Abi,
      functionName: "approve",
      args: [this.market.orderBook, maxUint256],
      account: this.account,
      chain: somniaMainnet,
    });
    await this.pub.waitForTransactionReceipt({ hash });
  }

  async placeLimit({ side, price, amount }: PlaceLimitArgs) {
    // approve the asset being escrowed (quote for buy, base for sell)
    if (side === "buy") {
      const maxQuote = (amount * price) / 10n ** 18n;
      await this.ensureAllowance(this.market.quoteToken, maxQuote);
    } else {
      await this.ensureAllowance(this.market.baseToken, amount);
    }
    const hash = await this.wallet.writeContract({
      address: this.market.orderBook,
      abi: orderBookAbi,
      functionName: "placeLimitOrder",
      args: [side === "buy", price, amount],
      account: this.account,
      chain: somniaMainnet,
    });
    await this.pub.waitForTransactionReceipt({ hash });
    return { id: 0n }; // resolve real id from the OrderPlaced log if needed
  }

  async marketBuy(amount: bigint, maxQuoteIn: bigint) {
    await this.ensureAllowance(this.market.quoteToken, maxQuoteIn);
    const hash = await this.wallet.writeContract({
      address: this.market.orderBook,
      abi: orderBookAbi,
      functionName: "marketBuy",
      args: [amount, maxQuoteIn],
      account: this.account,
      chain: somniaMainnet,
    });
    await this.pub.waitForTransactionReceipt({ hash });
    return { filled: amount };
  }

  async marketSell(amount: bigint, minQuoteOut: bigint) {
    await this.ensureAllowance(this.market.baseToken, amount);
    const hash = await this.wallet.writeContract({
      address: this.market.orderBook,
      abi: orderBookAbi,
      functionName: "marketSell",
      args: [amount, minQuoteOut],
      account: this.account,
      chain: somniaMainnet,
    });
    await this.pub.waitForTransactionReceipt({ hash });
    return { filled: amount };
  }

  async cancel(id: bigint) {
    const hash = await this.wallet.writeContract({
      address: this.market.orderBook,
      abi: orderBookAbi,
      functionName: "cancelOrder",
      args: [id],
      account: this.account,
      chain: somniaMainnet,
    });
    await this.pub.waitForTransactionReceipt({ hash });
  }

  subscribe(cb: (e: OrderBookEvent) => void) {
    const refetchBook = async () =>
      cb({ type: "book", snapshot: await this.getOrderBook(20) });

    // Any book-mutating event -> refetch the aggregated book.
    const unwatchMutations = this.pub.watchContractEvent({
      address: this.market.orderBook,
      abi: orderBookAbi,
      onLogs: () => void refetchBook(),
    });

    // Trade events -> push ticks for the tape.
    const unwatchTrades = this.pub.watchContractEvent({
      address: this.market.orderBook,
      abi: orderBookAbi,
      eventName: "Trade",
      onLogs: (logs) => {
        for (const l of logs) {
          const a = l.args as { takerId: bigint; makerId: bigint; price: bigint; amount: bigint };
          cb({
            type: "trade",
            trade: { takerId: a.takerId, makerId: a.makerId, price: a.price, amount: a.amount, ts: Date.now(), side: "buy" },
          });
        }
      },
    });

    void refetchBook();
    return () => {
      unwatchMutations();
      unwatchTrades();
    };
  }
}
