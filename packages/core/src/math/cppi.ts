// Bigint mirror of contracts/src/libraries/CppiMath.sol, for display, logging and tests. The
// contract is authoritative: nothing here is used to build a transaction. The test suite checks
// this file against the same known answers as contracts/test/unit/CppiMath.t.sol.

export const WAD = 10n ** 18n;

export type CppiAction = "None" | "SellRisk" | "BuyRisk";

export interface CppiPosition {
  safeBalance: bigint;
  riskBalance: bigint;
  floor: bigint;
  multiplierWad: bigint;
}

export interface CppiMarket {
  priceWad: bigint;
  priceScale: bigint;
  rebalanceBandBps: bigint;
}

export interface CppiPlan {
  action: CppiAction;
  /** Input amount: risk units for SellRisk, safe units for BuyRisk. */
  amountIn: bigint;
}

/** Risk balance valued in safe units. */
export function exposure(position: CppiPosition, market: CppiMarket): bigint {
  return (position.riskBalance * market.priceWad) / market.priceScale;
}

export function value(position: CppiPosition, market: CppiMarket): bigint {
  return position.safeBalance + exposure(position, market);
}

export function cushion(position: CppiPosition, market: CppiMarket): bigint {
  const total = value(position, market);
  return total > position.floor ? total - position.floor : 0n;
}

export function targetExposure(position: CppiPosition, market: CppiMarket): bigint {
  const target = (position.multiplierWad * cushion(position, market)) / WAD;
  const total = value(position, market);
  return target < total ? target : total;
}

/** Smallest risk amount worth at least `safeAmount` (the contract's CppiMath.toRiskUp). */
function toRiskUp(safeAmount: bigint, market: CppiMarket): bigint {
  const numerator = safeAmount * market.priceScale;
  return (numerator + market.priceWad - 1n) / market.priceWad;
}

/**
 * The trade CppiMath.plan() decides in the contract, step for step.
 * A trade is due when the exposure is at least `rebalanceBandBps` OF THE TARGET away from the
 * target. With the cushion gone the target is zero and everything is sold. Sales round the risk
 * amount up; purchases never spend more than the safe balance.
 */
export function plan(position: CppiPosition, market: CppiMarket): CppiPlan {
  const current = exposure(position, market);
  const target = targetExposure(position, market);
  const none: CppiPlan = { action: "None", amountIn: 0n };

  if (current > target) {
    if (target === 0n) return { action: "SellRisk", amountIn: position.riskBalance };
    const excess = current - target;
    if (excess * 10_000n < market.rebalanceBandBps * target) return none;
    const riskToSell = toRiskUp(excess, market);
    return { action: "SellRisk", amountIn: riskToSell < position.riskBalance ? riskToSell : position.riskBalance };
  }
  if (target > current) {
    const shortfall = target - current;
    if (shortfall * 10_000n < market.rebalanceBandBps * target) return none;
    const spend = shortfall < position.safeBalance ? shortfall : position.safeBalance;
    return spend === 0n ? none : { action: "BuyRisk", amountIn: spend };
  }
  return none;
}
