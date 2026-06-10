import { http, createConfig } from "wagmi";
import { injected } from "wagmi/connectors";
import { somniaMainnet, somniaTestnet } from "./somnia";

// Add RainbowKit/ConnectKit connectors here if you want a richer connect modal.
export const wagmiConfig = createConfig({
  chains: [somniaMainnet, somniaTestnet],
  connectors: [injected()],
  transports: {
    [somniaMainnet.id]: http(),
    [somniaTestnet.id]: http(),
  },
});

// Per-market deployment config. Fill in after deploying OrderBook.sol.
export interface MarketConfig {
  orderBook: `0x${string}`;
  baseToken: `0x${string}`;   // e.g. WSOMI
  quoteToken: `0x${string}`;  // e.g. mUSDC
  baseSymbol: string;
  quoteSymbol: string;
  baseDecimals: number;       // assumed 18 in the demo contract
  quoteDecimals: number;      // assumed 18 in the demo contract
}

export const MARKETS: Record<string, MarketConfig> = {
  "WSOMI/USDC": {
    orderBook: "0x0000000000000000000000000000000000000000",
    baseToken: "0x0000000000000000000000000000000000000000",
    quoteToken: "0x0000000000000000000000000000000000000000",
    baseSymbol: "WSOMI",
    quoteSymbol: "USDC",
    baseDecimals: 18,
    quoteDecimals: 18,
  },
};

export const PRICE_SCALE = 10n ** 18n;
