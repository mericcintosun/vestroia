import { applySwap, parseDecimal } from "@vestroia/core";
import type { Reserves, SwapPlan } from "@vestroia/core";
import type { PoolPort, SwapOutcome } from "./engine.ts";

/** A pool that lives in memory and applies swaps with the exact on-chain math, for --dry-run. */
export function createSimulatedPool(initial: Reserves, feeBps: bigint): PoolPort {
  let reserves = initial;
  return {
    async getReserves() {
      return reserves;
    },
    async swap(plan: SwapPlan): Promise<SwapOutcome> {
      const result = applySwap(reserves, feeBps, plan.tokenIn, plan.amountIn);
      reserves = { reserveRisk: result.reserveRisk, reserveSafe: result.reserveSafe };
      return { reserves, amountOut: result.amountOut, feePaidWei: 0n };
    },
  };
}

/** Dry-run pool shape: 18/6 decimals, 30 bps fee, 10M risk tokens, starting 5% above `startPriceWad`. */
export const DRY_RUN = { feeBps: 30n, priceScale: 10n ** 30n } as const;

export function dryRunReserves(startPriceWad: bigint): Reserves {
  const reserveRisk = parseDecimal("10000000", 0) * 10n ** 18n;
  const reserveSafe = (reserveRisk * ((startPriceWad * 105n) / 100n)) / DRY_RUN.priceScale;
  return { reserveRisk, reserveSafe };
}
