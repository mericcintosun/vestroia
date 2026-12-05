import { createPublicClient, http, webSocket } from "viem";
import type { Chain, PublicClient } from "viem";
import { foundry, monadTestnet } from "viem/chains";

export const ANVIL_CHAIN_ID = 31337;
export const MONAD_TESTNET_CHAIN_ID = 10143;

export interface ResolvedChain {
  chain: Chain;
  rpcUrl: string;
  wsUrl?: string;
}

export function resolveChain(chainId: number, overrides: { rpcUrl?: string | undefined; wsUrl?: string | undefined } = {}): ResolvedChain {
  const chain = chainId === ANVIL_CHAIN_ID ? foundry : chainId === MONAD_TESTNET_CHAIN_ID ? monadTestnet : undefined;
  if (chain === undefined) {
    throw new Error(`unsupported CHAIN_ID ${chainId}; supported: ${ANVIL_CHAIN_ID} (anvil), ${MONAD_TESTNET_CHAIN_ID} (Monad testnet)`);
  }
  const rpcUrl = overrides.rpcUrl ?? chain.rpcUrls.default.http[0];
  if (rpcUrl === undefined) throw new Error(`no RPC URL for chain ${chainId}`);
  return overrides.wsUrl === undefined ? { chain, rpcUrl } : { chain, rpcUrl, wsUrl: overrides.wsUrl };
}

/**
 * Client for reads and receipts. Reads use the default `latest` block tag.
 * viem caches the block number for four seconds by default, which is thirteen Monad blocks; the
 * cache is switched off so that every caller sees the block the chain is actually at.
 */
export function createReadClient(resolved: ResolvedChain, options: { aggregateReads?: boolean } = {}): PublicClient {
  return createPublicClient({
    chain: resolved.chain,
    transport: http(resolved.rpcUrl),
    cacheTime: 0,
    // Contract reads started together travel as one Multicall3 call: a public endpoint allows
    // 20 requests per second, and a burst of parallel reads alone would exceed it. On a chain
    // without Multicall3 (a fresh anvil) viem sends the reads one by one.
    ...(options.aggregateReads === true ? { batch: { multicall: true } } : {}),
  });
}

/** Client whose block subscription runs over WebSocket when WS_URL is set; undefined otherwise. */
export function createWatchClient(resolved: ResolvedChain): PublicClient | undefined {
  if (resolved.wsUrl === undefined) return undefined;
  return createPublicClient({ chain: resolved.chain, transport: webSocket(resolved.wsUrl), cacheTime: 0 });
}
