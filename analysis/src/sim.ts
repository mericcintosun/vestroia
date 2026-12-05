// CPPI position simulator. Floating-point arithmetic: this is analysis, not transaction code.
// The contract (contracts/src/libraries/CppiMath.sol, function plan) is authoritative; `plan` below
// follows it step by step in floating point.
//
//   exposure E = risk * P;  value V = safe + E;  cushion C = max(V - floor, 0);  target E* = min(m * C, V)
//   E > E*: if E* == 0 sell everything; else sell when (E - E*) * 10000 >= bandBps * E*
//           (the sale converts the excess to risk units and is capped at the balance)
//   E < E*: buy when (E* - E) * 10000 >= bandBps * E*, spending min(E* - E, safe)
//   fees: a sale of value S pays S * fee into the pool (safe received = S * (1 - fee));
//         a purchase spending s receives s * (1 - fee) worth of risk.
//
// Simplification: the position is checked only at the indices given by the caller, and decision and
// execution both use the price at that index. No TWAP, no price impact, no execution delay.

export interface PricePoint {
  time: number; // unix seconds (may be fractional for tick data)
  price: number;
}

export interface SimParams {
  deposit: number;
  floorPct: number; // 0.9 means floor = 90% of the deposit
  multiplier: number;
  bandBps: number; // share of the TARGET exposure, in basis points
  feeBps: number; // pool fee, in basis points
}

export type Action = "None" | "SellRisk" | "BuyRisk";

export interface Plan {
  action: Action;
  amountIn: number; // risk units to sell, or safe units to spend
  value: number;
  exposure: number;
  targetExposure: number;
}

export function targetExposure(value: number, floor: number, multiplier: number): number {
  return Math.min(multiplier * Math.max(value - floor, 0), value);
}

/** The decision of CppiMath.plan, in floating point. */
export function plan(safe: number, risk: number, floor: number, multiplier: number, bandBps: number, price: number): Plan {
  const exposure = risk * price;
  const value = safe + exposure;
  const target = targetExposure(value, floor, multiplier);
  const p: Plan = { action: "None", amountIn: 0, value, exposure, targetExposure: target };
  if (exposure > target) {
    if (target === 0) {
      p.action = "SellRisk";
      p.amountIn = risk;
    } else {
      const excess = exposure - target;
      if (excess * 10000 >= bandBps * target) {
        p.action = "SellRisk";
        p.amountIn = Math.min(risk, excess / price);
      }
    }
  } else if (target > exposure) {
    const shortfall = target - exposure;
    if (shortfall * 10000 >= bandBps * target) {
      const spend = Math.min(shortfall, safe);
      if (spend !== 0) {
        p.action = "BuyRisk";
        p.amountIn = spend;
      }
    }
  }
  return p;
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
}

/** Indices of the points at which a check happens: the opening point and every point on a multiple of `seconds`. */
export function minuteChecks(path: PricePoint[], seconds: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < path.length; i++) if (i === 0 || path[i]!.time % seconds === 0) out.push(i);
  return out;
}

/**
 * Check indices for tick data. A check happens at the opening tick and at every time T (an epoch
 * multiple of `intervalMs`) before `endMs`; the price used is the last trade at or before T.
 * Consecutive checks that see the same trade are merged (nothing changed between them).
 */
export function sampledChecks(tsMs: number[], intervalMs: number, endMs: number): number[] {
  const out: number[] = [0];
  let j = 0;
  for (let T = Math.ceil(tsMs[0]! / intervalMs) * intervalMs; T < endMs; T += intervalMs) {
    while (j + 1 < tsMs.length && tsMs[j + 1]! <= T) j++;
    if (j !== out[out.length - 1]) out.push(j);
  }
  return out;
}

/** Runs one position over `path`, checking only at the indices in `checks` (ascending). */
export function simulate(path: PricePoint[], checks: number[], p: SimParams): SimResult {
  if (path.length < 1) throw new Error("no price points");
  const fee = p.feeBps / 10000;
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
  let c = 0;
  for (let i = 0; i < path.length; i++) {
    const price = path[i]!.price;
    if (c < checks.length && checks[c] === i) {
      c++;
      const d = plan(safe, risk, floor, p.multiplier, p.bandBps, price);
      if (d.action === "SellRisk") {
        const sellValue = d.amountIn === risk ? risk * price : d.amountIn * price;
        risk = d.amountIn === risk ? 0 : risk - d.amountIn;
        safe += sellValue * (1 - fee);
        fees += sellValue * fee;
        traded += sellValue;
        rebalances++;
      } else if (d.action === "BuyRisk") {
        safe -= d.amountIn;
        risk += (d.amountIn * (1 - fee)) / price;
        fees += d.amountIn * fee;
        traded += d.amountIn;
        rebalances++;
        entered = true;
      }
    }
    const value = safe + risk * price;
    if (value < minValue) minValue = value;
    if (value > peak) peak = value;
    const dd = peak > 0 ? (peak - value) / peak : 0;
    if (dd > maxDd) maxDd = dd;
    if (risk === 0 && entered && i + 1 < path.length) locked += path[i + 1]!.time - path[i]!.time;
  }
  const last = path[path.length - 1]!;
  const finalValue = safe + risk * last.price;
  const span = last.time - path[0]!.time;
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
  };
}

function staticStats(path: PricePoint[], safe: number, risk: number, deposit: number, floor: number): PathStats {
  let minValue = Infinity;
  let peak = -Infinity;
  let maxDd = 0;
  for (const { price } of path) {
    const v = safe + risk * price;
    if (v < minValue) minValue = v;
    if (v > peak) peak = v;
    const dd = (peak - v) / peak;
    if (dd > maxDd) maxDd = dd;
  }
  const finalValue = safe + risk * path[path.length - 1]!.price;
  return {
    finalValue,
    totalReturn: finalValue / deposit - 1,
    minValue,
    minValueRatioToFloor: minValue / floor,
    belowFloor: minValue < floor,
    maxDrawdown: maxDd,
  };
}

/** Buy and hold: the whole deposit is swapped into the risk asset at the opening price (entry fee paid). */
export function holdBenchmark(path: PricePoint[], p: SimParams): PathStats {
  const units = (p.deposit * (1 - p.feeBps / 10000)) / path[0]!.price;
  return staticStats(path, 0, units, p.deposit, p.floorPct * p.deposit);
}

/** Constant mix: the split the CPPI position takes at the opening price (same fee), never rebalanced. */
export function constantMixBenchmark(path: PricePoint[], p: SimParams): PathStats & { initialExposure: number } {
  const floor = p.floorPct * p.deposit;
  const target = targetExposure(p.deposit, floor, p.multiplier);
  const units = (target * (1 - p.feeBps / 10000)) / path[0]!.price;
  return { ...staticStats(path, p.deposit - target, units, p.deposit, floor), initialExposure: target };
}

/** Realised volatility of consecutive log returns, scaled to one day and one year. */
export function realisedVolatility(path: PricePoint[]): { perStep: number; daily: number; annualised: number } {
  const r: number[] = [];
  for (let i = 1; i < path.length; i++) r.push(Math.log(path[i]!.price / path[i - 1]!.price));
  const n = r.length;
  const mean = r.reduce((s, x) => s + x, 0) / n;
  const variance = r.reduce((s, x) => s + (x - mean) ** 2, 0) / Math.max(n - 1, 1);
  const perStep = Math.sqrt(variance);
  const stepSeconds = (path[path.length - 1]!.time - path[0]!.time) / n;
  const daily = perStep * Math.sqrt(86400 / stepSeconds);
  return { perStep, daily, annualised: daily * Math.sqrt(365) };
}
