// Bigint mirror of the rebalance rule in docs/architecture.md, for logging and tests. The
// contract is authoritative: nothing here is used to build a transaction.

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

export function plan(position: CppiPosition, market: CppiMarket): CppiPlan {
  const current = exposure(position, market);
  const target = targetExposure(position, market);
  const total = value(position, market);
  const none: CppiPlan = { action: "None", amountIn: 0n };

  const cushionGone = target === 0n && current > 0n;
  const gap = current > target ? current - target : target - current;
  const outsideBand = total > 0n && gap * 10_000n >= market.rebalanceBandBps * total;
  if (!cushionGone && !outsideBand) return none;

  if (current > target) {
    // Selling everything is exact; a partial sale converts the excess value back to risk units.
    const riskToSell = target === 0n ? position.riskBalance : ((current - target) * market.priceScale) / market.priceWad;
    const amountIn = riskToSell < position.riskBalance ? riskToSell : position.riskBalance;
    return { action: "SellRisk", amountIn };
  }
  const wanted = target - current;
  const amountIn = wanted < position.safeBalance ? wanted : position.safeBalance;
  return amountIn === 0n ? none : { action: "BuyRisk", amountIn };
}
