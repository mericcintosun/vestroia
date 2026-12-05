import { decodeEventLog, encodeFunctionData, maxUint256 } from "viem";
import type { Address, Log, PublicClient } from "viem";
import { poolAbi, testTokenAbi } from "@vestroia/core";
import type { Reserves, SwapPlan, TxSenderLike } from "@vestroia/core";
import type { PoolPort, SwapOutcome } from "./engine.ts";
import type { InventoryPort } from "./inventory.ts";

export interface ChainPortParams {
  publicClient: PublicClient;
  sender: TxSenderLike;
  pool: Address;
  riskAsset: Address;
  safeAsset: Address;
  operator: Address;
  /** Gas limit floor of a swap, see `REPLAY_MIN_SWAP_GAS`. */
  minSwapGas?: bigint;
}

/** Last Sync event the pool emitted in a receipt: the reserves right after the swap. */
export function reservesFromSync(logs: readonly Log[], pool: Address): Reserves {
  for (const log of [...logs].reverse()) {
    if (log.address.toLowerCase() !== pool.toLowerCase()) continue;
    try {
      const decoded = decodeEventLog({ abi: poolAbi, data: log.data, topics: log.topics as [`0x${string}`, ...`0x${string}`[]] });
      if (decoded.eventName === "Sync") return { reserveRisk: decoded.args.reserveRisk, reserveSafe: decoded.args.reserveSafe };
    } catch {
      // not a pool event we know
    }
  }
  throw new Error("swap receipt has no Sync event from the pool");
}

export function createChainPool(params: ChainPortParams): PoolPort {
  const { publicClient, sender, pool, riskAsset, safeAsset, operator, minSwapGas } = params;
  return {
    async getReserves() {
      const [reserveRisk, reserveSafe] = await publicClient.readContract({ address: pool, abi: poolAbi, functionName: "getReserves" });
      return { reserveRisk, reserveSafe };
    },
    async swap(plan: SwapPlan): Promise<SwapOutcome> {
      const tokenIn = plan.tokenIn === "risk" ? riskAsset : safeAsset;
      const data = encodeFunctionData({ abi: poolAbi, functionName: "swapExactIn", args: [tokenIn, plan.amountIn, 0n, operator] });
      const result = await sender.send({ to: pool, data, ...(minSwapGas === undefined ? {} : { minGas: minSwapGas }) });
      const swapLog = result.logs.find((log) => log.address.toLowerCase() === pool.toLowerCase() && isSwapEvent(log));
      const amountOut = swapLog === undefined ? 0n : decodeSwapAmountOut(swapLog);
      return { reserves: reservesFromSync(result.logs, pool), amountOut, feePaidWei: result.feePaidWei, txHash: result.hash, blockNumber: result.blockNumber };
    },
  };
}

function decodeSwap(log: Log) {
  return decodeEventLog({ abi: poolAbi, data: log.data, topics: log.topics as [`0x${string}`, ...`0x${string}`[]] });
}

function isSwapEvent(log: Log): boolean {
  try {
    return decodeSwap(log).eventName === "Swap";
  } catch {
    return false;
  }
}

function decodeSwapAmountOut(log: Log): bigint {
  const decoded = decodeSwap(log);
  return decoded.eventName === "Swap" ? decoded.args.amountOut : 0n;
}

export function createChainInventory(params: ChainPortParams): InventoryPort {
  const { publicClient, sender, pool, operator } = params;
  return {
    balanceOf: (token) => publicClient.readContract({ address: token, abi: testTokenAbi, functionName: "balanceOf", args: [operator] }),
    allowance: (token) => publicClient.readContract({ address: token, abi: testTokenAbi, functionName: "allowance", args: [operator, pool] }),
    isMinter: (token) => publicClient.readContract({ address: token, abi: testTokenAbi, functionName: "isMinter", args: [operator] }),
    async mint(token, amount) {
      await sender.send({ to: token, data: encodeFunctionData({ abi: testTokenAbi, functionName: "mint", args: [operator, amount] }) });
    },
    async approveMax(token) {
      await sender.send({ to: token, data: encodeFunctionData({ abi: testTokenAbi, functionName: "approve", args: [pool, maxUint256] }) });
    },
  };
}
