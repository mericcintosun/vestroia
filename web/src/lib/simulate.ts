/**
 * The vault's rule applied to one position while the price falls, for the page's "try it" chart.
 * This is a calculation of the rule from the visitor's inputs, not a measurement: it has no trading
 * cost and no delay between a rebalance becoming due and being executed. The measured outcomes are
 * the backtest and the testnet runs.
 */
export interface FallPoint {
  /** Price fall from the start, as a fraction (0.3 = 30% down). */
  fall: number;
  /** Value of the same deposit held entirely in the risk asset. */
  hold: number;
  /** Value of the position. */
  value: number;
  /** Share of the position held in the risk asset, as a fraction. */
  riskShare: number;
  /** True when the rule traded at this point. */
  rebalanced: boolean;
}

export interface FallInput {
  deposit: number;
  /** Floor as a fraction of the deposit (0.9 = 90%). */
  floorShare: number;
  multiplier: number;
  /** Rebalance band as a fraction of the target exposure (0.05 = 5%). */
  band: number;
  /** Total price fall to simulate, as a fraction. */
  fall: number;
  /** "stepwise": the rule trades whenever it is due. "sudden": nobody trades during the fall. */
  mode: "stepwise" | "sudden";
}

/** The exposure the rule aims for: multiplier x cushion, never more than the whole position. */
export function targetExposure(value: number, floor: number, multiplier: number): number {
  const cushion = Math.max(value - floor, 0);
  return Math.min(multiplier * cushion, value);
}

/** Points per percent of fall: enough for a smooth line and for the band to be crossed between points. */
const POINTS_PER_PERCENT = 4;

export function simulateFall(input: FallInput): FallPoint[] {
  const { deposit, floorShare, multiplier, band, fall, mode } = input;
  const floor = deposit * floorShare;
  let exposure = targetExposure(deposit, floor, multiplier);
  let safe = deposit - exposure;
  let price = 1;
  const points: FallPoint[] = [{ fall: 0, hold: deposit, value: deposit, riskShare: exposure / deposit, rebalanced: false }];
  const steps = Math.max(1, Math.round(fall * 100 * POINTS_PER_PERCENT));

  for (let step = 1; step <= steps; step++) {
    const next = 1 - (fall * step) / steps;
    exposure *= next / price;
    price = next;
    const value = safe + exposure;
    let rebalanced = false;
    if (mode === "stepwise") {
      // The contract's trigger: the exposure is at least `band` of the target away from the
      // target; with the cushion gone the target is zero and everything is sold.
      const target = targetExposure(value, floor, multiplier);
      const due = target === 0 ? exposure > 0 : Math.abs(exposure - target) >= band * target;
      if (due) {
        exposure = target;
        safe = value - target;
        rebalanced = true;
      }
    }
    points.push({ fall: 1 - price, hold: deposit * price, value, riskShare: value === 0 ? 0 : exposure / value, rebalanced });
  }
  return points;
}
