// CPPI position simulator. Floating-point arithmetic: this is analysis, not transaction code.
//
// Rule (same as docs/architecture.md):
//   exposure E = risk * P;  value V = safe + E;  cushion C = max(V - floor, 0);
//   target E* = min(m * C, V)
//   rebalance when (E* == 0 and E > 0) or |E - E*| >= band * V
//   sell: risk worth (E - E*) is sold, receiving that amount * (1 - fee) in safe
//   buy:  spend s = min(E* - E, safe) of safe, receiving s * (1 - fee) worth of risk
//
// Simplification: the position is only checked at points whose time is a multiple of
// `checkSeconds` (and at the first point). Decision and execution both use that point's price.
// There is no TWAP, no pool price impact and no execution delay.

export interface PricePoint {
  time: number; // unix seconds
  price: number;
}

export interface SimParams {
  deposit: number;
  floorPct: number; // 0.9 means floor = 90% of the deposit
  multiplier: number;
  band: number; // fraction of value, 0.015 = 1.5%
  fee: number; // fraction, 0.003 = 0.30%
  checkSeconds: number;
}

export interface PathStats {
  finalValue: number;
  totalReturn: number;
  minValue: number;
  minValueRatioToFloor: number; // min value / floor
  belowFloor: boolean;
  maxDrawdown: number; // fraction, peak to trough of the value path (positive number)
}

export interface SimResult extends PathStats {
  rebalances: number; // trades, including the initial entry
  turnover: number; // sum of traded value / deposit, including the initial entry
  feesPaid: number; // in safe units
  finalCushion: number;
  cashLockedSeconds: number; // time with zero exposure after the initial entry
  cashLockedFraction: number;
  floor: number;
  firstTradeTime: number;
}

export function isCheck(time: number, index: number, checkSeconds: number): boolean {
  return index === 0 || time % checkSeconds === 0;
}

export function simulate(points: PricePoint[], p: SimParams): SimResult {
  if (points.length < 1) throw new Error("no price points");
  const floor = p.floorPct * p.deposit;
  let safe = p.deposit;
  let risk = 0;
  let rebalances = 0;
  let traded = 0;
  let fees = 0;
  let minValue = Infinity;
  let peak = -Infinity;
  let maxDd = 0;
  let locked = 0;
  let entered = false;
  let firstTradeTime = points[0]!.time;

  for (let i = 0; i < points.length; i++) {
    const { time, price } = points[i]!;
    if (isCheck(time, i, p.checkSeconds)) {
      const e = risk * price;
      const v = safe + e;
      const cushion = Math.max(v - floor, 0);
      const target = Math.min(p.multiplier * cushion, v);
      const due = (target === 0 && e > 0) || Math.abs(e - target) >= p.band * v;
      if (due && target !== e) {
        if (e > target) {
          const sellValue = e - target;
          risk -= sellValue / price;
          if (target === 0) risk = 0;
          safe += sellValue * (1 - p.fee);
          fees += sellValue * p.fee;
          traded += sellValue;
          rebalances++;
        } else {
          const spend = Math.min(target - e, safe);
          if (spend > 0) {
            safe -= spend;
            risk += (spend * (1 - p.fee)) / price;
            fees += spend * p.fee;
            traded += spend;
            rebalances++;
            if (!entered) {
              entered = true;
              firstTradeTime = time;
            }
          }
        }
      }
    }
    const value = safe + risk * price;
    if (value < minValue) minValue = value;
    if (value > peak) peak = value;
    const dd = peak > 0 ? (peak - value) / peak : 0;
    if (dd > maxDd) maxDd = dd;
    if (risk === 0 && i + 1 < points.length && (entered || rebalances > 0)) {
      locked += points[i + 1]!.time - time;
    }
  }
  const last = points[points.length - 1]!;
  const finalValue = safe + risk * last.price;
  const span = last.time - points[0]!.time;
  return {
    finalValue,
    totalReturn: finalValue / p.deposit - 1,
    minValue,
    minValueRatioToFloor: minValue / floor,
    belowFloor: minValue < floor,
    maxDrawdown: maxDd,
    rebalances,
    turnover: traded / p.deposit,
    feesPaid: fees,
    finalCushion: Math.max(finalValue - floor, 0),
    cashLockedSeconds: locked,
    cashLockedFraction: span > 0 ? locked / span : 0,
    floor,
    firstTradeTime,
  };
}

/** Value path statistics of a position that holds `risk` units and `safe` cash and never trades. */
function staticStats(points: PricePoint[], safe: number, risk: number, deposit: number, floor: number): PathStats {
  let minValue = Infinity;
  let peak = -Infinity;
  let maxDd = 0;
  for (const { price } of points) {
    const v = safe + risk * price;
    if (v < minValue) minValue = v;
    if (v > peak) peak = v;
    const dd = (peak - v) / peak;
    if (dd > maxDd) maxDd = dd;
  }
  const finalValue = safe + risk * points[points.length - 1]!.price;
  return {
    finalValue,
    totalReturn: finalValue / deposit - 1,
    minValue,
    minValueRatioToFloor: minValue / floor,
    belowFloor: minValue < floor,
    maxDrawdown: maxDd,
  };
}

/** Buy and hold: the whole deposit is swapped into the risk asset at the first price (entry fee paid). */
export function holdBenchmark(points: PricePoint[], p: SimParams): PathStats {
  const floor = p.floorPct * p.deposit;
  const units = (p.deposit * (1 - p.fee)) / points[0]!.price;
  return staticStats(points, 0, units, p.deposit, floor);
}

/** Constant mix: the same initial split the CPPI position takes at the first price, never rebalanced. */
export function constantMixBenchmark(points: PricePoint[], p: SimParams): PathStats & { initialExposure: number } {
  const floor = p.floorPct * p.deposit;
  const cushion = Math.max(p.deposit - floor, 0);
  const target = Math.min(p.multiplier * cushion, p.deposit);
  const units = (target * (1 - p.fee)) / points[0]!.price;
  return { ...staticStats(points, p.deposit - target, units, p.deposit, floor), initialExposure: target };
}

/** Realised volatility of consecutive log returns, scaled to one day and one year. */
export function realisedVolatility(points: PricePoint[]): { perStep: number; daily: number; annualised: number; stepSeconds: number } {
  const r: number[] = [];
  for (let i = 1; i < points.length; i++) r.push(Math.log(points[i]!.price / points[i - 1]!.price));
  const n = r.length;
  const mean = r.reduce((s, x) => s + x, 0) / n;
  const variance = r.reduce((s, x) => s + (x - mean) ** 2, 0) / Math.max(n - 1, 1);
  const perStep = Math.sqrt(variance);
  const span = points[points.length - 1]!.time - points[0]!.time;
  const stepSeconds = span / n;
  const daily = perStep * Math.sqrt(86400 / stepSeconds);
  return { perStep, daily, annualised: daily * Math.sqrt(365), stepSeconds };
}
