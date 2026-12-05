// Every chain read the page makes. Plain functions over a viem PublicClient so the same code runs in
// the browser and in scripts/check-reads.ts under Node.
//
// One poll is one multicall: prices, totals, every open position and the connected account's state
// travel together, so the numbers on screen belong to the same block. Multicall3 reports that block.
import { createPublicClient, http } from "viem";
import type { AbiEvent, Address, ContractFunctionParameters, Hash, PublicClient } from "viem";
import { poolAbi } from "../generated/abi/pool.ts";
import { testTokenAbi } from "../generated/abi/testToken.ts";
import { vaultAbi } from "../generated/abi/vault.ts";
import { monadTestnet, RPC_URL } from "./chain.ts";

export interface Deployment {
  chainId: number;
  vault: Address;
  pool: Address;
  riskAsset: Address;
  safeAsset: Address;
  bootstrap: Address;
  deployedAtBlock: number;
}

export interface VaultConfig {
  priceScale: bigint;
  twapWindow: number;
  rebalanceBandBps: number;
  maxDeviationBps: number;
  minFloorBps: number;
  maxFloorBps: number;
  minMultiplierWad: bigint;
  maxMultiplierWad: bigint;
  minDeposit: bigint;
  historyCapacity: bigint;
  safeDecimals: number;
  riskDecimals: number;
  safeSymbol: string;
  riskSymbol: string;
  faucetAmount: bigint;
  faucetCooldown: bigint;
}

export interface PositionView {
  safeBalance: bigint;
  riskBalance: bigint;
  floor: bigint;
  principal: bigint;
  multiplierWad: bigint;
  floorBps: number;
  lastRebalanceBlock: bigint;
  checkpointCount: number;
}

export interface PositionRow extends PositionView {
  account: Address;
  /** Value at the TWAP (the vault's valuation price), in safe-asset units. */
  valueTwap: bigint;
  /** Value at the pool's spot price. */
  valueSpot: bigint;
  /** Risk-asset holdings valued at the TWAP. */
  exposureTwap: bigint;
  /** needsRebalance(account): a trade would execute now. */
  needsRebalance: boolean;
}

export interface VaultStatus {
  priceWad: bigint;
  value: bigint;
  floor: bigint;
  cushion: bigint;
  exposure: bigint;
  targetExposure: bigint;
  action: number;
  amountIn: bigint;
  floorBreached: boolean;
}

export interface UserState {
  account: Address;
  position: PositionRow | undefined;
  status: VaultStatus | undefined;
  safeBalance: bigint;
  riskBalance: bigint;
  nativeBalance: bigint;
  allowance: bigint;
  nextFaucetAt: bigint;
}

export interface Snapshot {
  block: bigint;
  timestamp: bigint;
  spotWad: bigint;
  twapWad: bigint;
  accountCount: bigint;
  totalSafe: bigint;
  totalRisk: bigint;
  positions: PositionRow[];
  user: UserState | undefined;
}

export interface Checkpoint {
  timestamp: number;
  blockNumber: number;
  priceWad: bigint;
  value: bigint;
  exposureBps: number;
}

const MULTICALL3: Address = "0xcA11bde05977b3631167028862bE2a173976CA11";

/** Multicall3 reports the block its own call runs in; viem's bundled ABI carries aggregate3 only. */
const multicall3Abi = [
  { type: "function", name: "getBlockNumber", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "uint256" }] },
  { type: "function", name: "getCurrentBlockTimestamp", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "uint256" }] },
  { type: "function", name: "getEthBalance", stateMutability: "view", inputs: [{ name: "addr", type: "address" }], outputs: [{ name: "", type: "uint256" }] },
] as const;

/**
 * The read client. viem caches the block number for four seconds by default (about thirteen Monad
 * blocks); `cacheTime: 0` turns that off.
 */
export function createReadClient(rpcUrl: string = RPC_URL): PublicClient {
  return createPublicClient({ chain: monadTestnet, transport: http(rpcUrl, { retryCount: 1 }), cacheTime: 0 }) as PublicClient;
}

/** safeAmount = riskAmount * priceWad / priceScale (raw units). */
export function riskValue(riskAmount: bigint, priceWad: bigint, priceScale: bigint): bigint {
  return (riskAmount * priceWad) / priceScale;
}

export async function readConfig(client: PublicClient, d: Deployment): Promise<VaultConfig> {
  const vault = { address: d.vault, abi: vaultAbi } as const;
  const safe = { address: d.safeAsset, abi: testTokenAbi } as const;
  const risk = { address: d.riskAsset, abi: testTokenAbi } as const;
  const r = await client.multicall({
    allowFailure: false,
    contracts: [
      { ...vault, functionName: "priceScale" },
      { ...vault, functionName: "twapWindow" },
      { ...vault, functionName: "rebalanceBandBps" },
      { ...vault, functionName: "maxDeviationBps" },
      { ...vault, functionName: "minFloorBps" },
      { ...vault, functionName: "maxFloorBps" },
      { ...vault, functionName: "minMultiplierWad" },
      { ...vault, functionName: "maxMultiplierWad" },
      { ...vault, functionName: "minDeposit" },
      { ...vault, functionName: "historyCapacity" },
      { ...safe, functionName: "decimals" },
      { ...risk, functionName: "decimals" },
      { ...safe, functionName: "symbol" },
      { ...risk, functionName: "symbol" },
      { ...safe, functionName: "faucetAmount" },
      { ...safe, functionName: "faucetCooldown" },
    ],
  });
  return {
    priceScale: r[0],
    twapWindow: Number(r[1]),
    rebalanceBandBps: Number(r[2]),
    maxDeviationBps: Number(r[3]),
    minFloorBps: Number(r[4]),
    maxFloorBps: Number(r[5]),
    minMultiplierWad: r[6],
    maxMultiplierWad: r[7],
    minDeposit: r[8],
    historyCapacity: r[9],
    safeDecimals: Number(r[10]),
    riskDecimals: Number(r[11]),
    safeSymbol: r[12],
    riskSymbol: r[13],
    faucetAmount: r[14],
    faucetCooldown: r[15],
  };
}

/** The open-position set, in the vault's order. */
export async function readAccounts(client: PublicClient, d: Deployment, count: bigint, blockNumber?: bigint): Promise<Address[]> {
  if (count === 0n) return [];
  const contracts = Array.from({ length: Number(count) }, (_unused, index) => ({
    address: d.vault,
    abi: vaultAbi,
    functionName: "accountAt" as const,
    args: [BigInt(index)] as const,
  }));
  return client.multicall({ contracts, allowFailure: false, ...(blockNumber === undefined ? {} : { blockNumber }) });
}

type CallResult = { status: "success"; result: unknown } | { status: "failure"; error: Error };

function rowOf(account: Address, view: PositionView, needsRebalance: boolean, spotWad: bigint, twapWad: bigint, priceScale: bigint): PositionRow {
  const exposureTwap = riskValue(view.riskBalance, twapWad, priceScale);
  return {
    ...view,
    account,
    exposureTwap,
    valueTwap: view.safeBalance + exposureTwap,
    valueSpot: view.safeBalance + riskValue(view.riskBalance, spotWad, priceScale),
    needsRebalance,
  };
}

/**
 * One poll: block, prices, totals, the positions of `accounts` and, if given, the state of `user`.
 * Accounts whose position is closed are left out (positionOf returns zeros for them).
 */
export async function readSnapshot(client: PublicClient, d: Deployment, config: VaultConfig, accounts: readonly Address[], user?: Address): Promise<Snapshot> {
  const vault = { address: d.vault, abi: vaultAbi } as const;
  const pool = { address: d.pool, abi: poolAbi } as const;
  const mc = { address: MULTICALL3, abi: multicall3Abi } as const;
  const head = [
    { ...mc, functionName: "getBlockNumber" },
    { ...mc, functionName: "getCurrentBlockTimestamp" },
    { ...pool, functionName: "spotPrice" },
    { ...pool, functionName: "twapPrice", args: [config.twapWindow] },
    { ...vault, functionName: "accountCount" },
    { ...vault, functionName: "totalSafe" },
    { ...vault, functionName: "totalRisk" },
  ];
  const perAccount = accounts.flatMap((account) => [
    { ...vault, functionName: "positionOf", args: [account] },
    { ...vault, functionName: "needsRebalance", args: [account] },
  ]);
  const userCalls =
    user === undefined
      ? []
      : [
          { ...vault, functionName: "positionOf", args: [user] },
          { ...vault, functionName: "needsRebalance", args: [user] },
          { ...vault, functionName: "statusOf", args: [user] },
          { address: d.safeAsset, abi: testTokenAbi, functionName: "balanceOf", args: [user] },
          { address: d.riskAsset, abi: testTokenAbi, functionName: "balanceOf", args: [user] },
          { ...mc, functionName: "getEthBalance", args: [user] },
          { address: d.safeAsset, abi: testTokenAbi, functionName: "allowance", args: [user, d.vault] },
          { address: d.safeAsset, abi: testTokenAbi, functionName: "nextFaucetAt", args: [user] },
        ];
  const contracts = [...head, ...perAccount, ...userCalls] as unknown as readonly ContractFunctionParameters[];
  const results = (await client.multicall({ contracts, allowFailure: true })) as unknown as readonly CallResult[];

  const value = <T>(index: number): T => {
    const item = results[index];
    if (item === undefined || item.status !== "success") throw new Error(`read ${index} failed: ${item?.status === "failure" ? item.error.message.split("\n")[0] : "missing"}`);
    return item.result as T;
  };
  const optional = <T>(index: number): T | undefined => {
    const item = results[index];
    return item !== undefined && item.status === "success" ? (item.result as T) : undefined;
  };

  const block = value<bigint>(0);
  const timestamp = value<bigint>(1);
  const spotWad = value<bigint>(2);
  const twapWad = value<bigint>(3);
  const positions: PositionRow[] = [];
  accounts.forEach((account, i) => {
    const view = optional<PositionView>(head.length + 2 * i);
    if (view === undefined || view.multiplierWad === 0n) return;
    positions.push(rowOf(account, view, optional<boolean>(head.length + 2 * i + 1) === true, spotWad, twapWad, config.priceScale));
  });

  let userState: UserState | undefined;
  if (user !== undefined) {
    const base = head.length + perAccount.length;
    const view = value<PositionView>(base);
    userState = {
      account: user,
      position: view.multiplierWad === 0n ? undefined : rowOf(user, view, optional<boolean>(base + 1) === true, spotWad, twapWad, config.priceScale),
      status: optional<VaultStatus>(base + 2),
      safeBalance: value<bigint>(base + 3),
      riskBalance: value<bigint>(base + 4),
      nativeBalance: value<bigint>(base + 5),
      allowance: value<bigint>(base + 6),
      nextFaucetAt: value<bigint>(base + 7),
    };
  }

  return {
    block,
    timestamp,
    spotWad,
    twapWad,
    accountCount: value<bigint>(4),
    totalSafe: value<bigint>(5),
    totalRisk: value<bigint>(6),
    positions,
    user: userState,
  };
}

/** The most recent checkpoints of `account`, oldest first. */
export async function readHistory(client: PublicClient, d: Deployment, account: Address, maxCount = 512n): Promise<Checkpoint[]> {
  const points = await client.readContract({ address: d.vault, abi: vaultAbi, functionName: "historyOf", args: [account, maxCount] });
  return points.map((p) => ({ timestamp: Number(p.timestamp), blockNumber: Number(p.blockNumber), priceWad: p.priceWad, value: p.value, exposureBps: Number(p.exposureBps) }));
}

export const FEED_EVENT_NAMES = ["Rebalanced", "RebalanceDeferred", "FloorBreached", "Opened", "Deposited", "Withdrawn", "WithdrawnInKind", "GainsLocked"] as const;
export type FeedEventName = (typeof FEED_EVENT_NAMES)[number];

const feedEvents = vaultAbi.filter((item): item is Extract<(typeof vaultAbi)[number], { type: "event" }> => item.type === "event" && (FEED_EVENT_NAMES as readonly string[]).includes(item.name)) as unknown as AbiEvent[];

export interface FeedEvent {
  id: string;
  name: FeedEventName;
  block: bigint;
  txHash: Hash;
  logIndex: number;
  account: Address;
  args: Record<string, unknown>;
}

/** Vault events in [fromBlock, toBlock], newest first. Keep the range small: public RPCs cap it. */
export async function readEvents(client: PublicClient, d: Deployment, fromBlock: bigint, toBlock: bigint): Promise<FeedEvent[]> {
  if (toBlock < fromBlock) return [];
  const logs = await client.getLogs({ address: d.vault, events: feedEvents, fromBlock, toBlock });
  const events: FeedEvent[] = [];
  for (const log of logs) {
    const name = (log as { eventName?: string }).eventName;
    const args = ((log as { args?: unknown }).args ?? {}) as Record<string, unknown>;
    if (name === undefined || log.blockNumber === null || log.transactionHash === null || log.logIndex === null) continue;
    events.push({
      id: `${log.transactionHash}:${log.logIndex}`,
      name: name as FeedEventName,
      block: log.blockNumber,
      txHash: log.transactionHash,
      logIndex: log.logIndex,
      account: args.account as Address,
      args,
    });
  }
  return events.reverse();
}
