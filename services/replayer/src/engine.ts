import { formatDecimal, spotPriceWad } from "@vestroia/core";
import type { Logger, Reserves, SwapPlan } from "@vestroia/core";
import { decideSwap } from "./decide.ts";
import type { ReplayStats } from "./stats.ts";

export interface SwapOutcome {
  /** Reserves after the swap, taken from the pool's Sync event (or the local simulation). */
  reserves: Reserves;
  amountOut: bigint;
  feePaidWei: bigint;
  txHash?: string;
  blockNumber?: bigint;
}

/** The pool as the engine sees it: real on chain, simulated in --dry-run, fake in tests. */
export interface PoolPort {
  getReserves(): Promise<Reserves>;
  swap(plan: SwapPlan): Promise<SwapOutcome>;
}

export interface EngineParams {
  port: PoolPort;
  logger: Logger;
  stats: ReplayStats;
  feeBps: bigint;
  priceScale: bigint;
  minMoveBps: bigint;
  dryRun: boolean;
}

export class ReplayEngine {
  readonly #params: EngineParams;

  constructor(params: EngineParams) {
    this.#params = params;
  }

  /** Moves the pool toward `targetPriceWad` once. Reserves are re-read first: others trade too. */
  async moveTo(targetPriceWad: bigint, label: string, extra: Record<string, unknown> = {}): Promise<{ swapped: boolean }> {
    const { port, logger, stats, feeBps, priceScale, minMoveBps, dryRun } = this.#params;
    const reserves = await port.getReserves();
    const decision = decideSwap({ reserves, feeBps, priceScale, targetPriceWad, minMoveBps });
    const common = { ...extra, dryRun, targetPrice: formatDecimal(targetPriceWad, 18), spotBefore: formatDecimal(decision.spotWad, 18) };

    if (decision.kind === "skip") {
      logger.info(label, { ...common, swap: false, skipReason: decision.reason });
      return { swapped: false };
    }
    const outcome = await port.swap(decision.plan);
    const spotAfterWad = spotPriceWad(outcome.reserves, priceScale);
    stats.recordSwap(outcome.feePaidWei, spotAfterWad, targetPriceWad);
    logger.info(label, {
      ...common,
      swap: true,
      spotAfter: formatDecimal(spotAfterWad, 18),
      tokenIn: decision.plan.tokenIn,
      amountIn: decision.plan.amountIn,
      amountOut: outcome.amountOut,
      txHash: outcome.txHash,
      block: outcome.blockNumber,
      feePaidWei: outcome.feePaidWei,
    });
    return { swapped: true };
  }
}
