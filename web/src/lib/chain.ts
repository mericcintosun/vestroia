import { defineChain } from "viem";

/**
 * Read RPC: NEXT_PUBLIC_RPC_URL, else a public Monad testnet endpoint that answers browsers (CORS).
 * The requests of one machine add up against a public endpoint's rate limit, so the default is the
 * one the read-only watcher uses in scripts/demo-testnet.sh and not the keeper's or the
 * replayer's: on the machine that runs a replay, a browser must not spend the allowance of a
 * service that sends transactions.
 */
export const RPC_URL: string = process.env.NEXT_PUBLIC_RPC_URL || "https://rpc.ankr.com/monad_testnet";

export const EXPLORER_URL = "https://testnet.monadvision.com";

export const monadTestnet = defineChain({
  id: 10_143,
  name: "Monad Testnet",
  nativeCurrency: { name: "Testnet MON", symbol: "MON", decimals: 18 },
  rpcUrls: { default: { http: [RPC_URL] } },
  blockExplorers: { default: { name: "MonadVision", url: EXPLORER_URL } },
  contracts: { multicall3: { address: "0xcA11bde05977b3631167028862bE2a173976CA11", blockCreated: 251_449 } },
  testnet: true,
});

export const explorerAddress = (address: string): string => `${EXPLORER_URL}/address/${address}`;
export const explorerTx = (hash: string): string => `${EXPLORER_URL}/tx/${hash}`;
