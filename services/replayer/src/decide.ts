import { applySwap, solveSwapToPrice, spotPriceWad } from "@vestroia/core";
import type { Reserves, SwapPlan } from "@vestroia/core";

export interface DecideParams {
  reserves: Reserves;
  feeBps: bigint;
  priceScale: bigint;
  targetPriceWad: bigint;
  minMoveBps: bigint;
}

export type Decision =
  | { kind: "skip"; reason: "within-tolerance" | "dust"; spotWad: bigint }
  | { kind: "swap"; plan: SwapPlan; expectedOut: bigint; spotWad: bigint };

/** Decides whether the pool needs a swap to meet the target, and which one. */
export function decideSwap(params: DecideParams): Decision {
  const { reserves, feeBps, priceScale, targetPriceWad, minMoveBps } = params;
  const spotWad = spotPriceWad(reserves, priceScale);
  const distance = spotWad > targetPriceWad ? spotWad - targetPriceWad : targetPriceWad - spotWad;
  if (distance * 10_000n <= minMoveBps * targetPriceWad) return { kind: "skip", reason: "within-tolerance", spotWad };

  const plan = solveSwapToPrice({ ...reserves, feeBps, priceScale, targetPriceWad });
  if (plan === null) return { kind: "skip", reason: "within-tolerance", spotWad };
  const expectedOut = applySwap(reserves, feeBps, plan.tokenIn, plan.amountIn).amountOut;
  // The pool rejects swaps that pay nothing out; a move this small is below the pool's resolution.
  if (expectedOut === 0n) return { kind: "skip", reason: "dust", spotWad };
  return { kind: "swap", plan, expectedOut, spotWad };
}
