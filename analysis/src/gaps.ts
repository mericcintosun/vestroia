// Worst price fall over any span of a given length, and the largest multiplier that survives it.

export interface Fall {
  fall: number; // 1 - P(t + D) / P(t), as a fraction
  startMs: number;
  endMs: number;
}

/**
 * max over t of 1 - P(t + D) / P(t), where P is the step function "last point at or before t".
 * Candidates are every start at a data point (end price: last point at or before t + D) and every
 * end at a data point (start price: last point at or before t - D). Both t and t + D must lie inside
 * the data range.
 */
export function worstFall(timesMs: number[], prices: number[], spanMs: number): Fall | null {
  const n = timesMs.length;
  const t0 = timesMs[0]!;
  const tn = timesMs[n - 1]!;
  let best: Fall = { fall: -Infinity, startMs: t0, endMs: t0 };
  let found = false;
  const consider = (startMs: number, startPrice: number, endMs: number, endPrice: number) => {
    const f = 1 - endPrice / startPrice;
    if (f > best.fall) best = { fall: f, startMs, endMs };
    found = true;
  };
  // start at a point
  let j = 0;
  for (let i = 0; i < n; i++) {
    const end = timesMs[i]! + spanMs;
    if (end > tn) break;
    while (j + 1 < n && timesMs[j + 1]! <= end) j++;
    consider(timesMs[i]!, prices[i]!, end, prices[j]!);
  }
  // end at a point
  let k = 0;
  for (let i = 0; i < n; i++) {
    const start = timesMs[i]! - spanMs;
    if (start < t0) continue;
    while (k + 1 < n && timesMs[k + 1]! <= start) k++;
    consider(start, prices[k]!, timesMs[i]!, prices[i]!);
  }
  return found ? best : null;
}

/**
 * Largest multiplier whose floor survives a single fall `r` for a position that was inside its band
 * before it: 1 / ((1 + band) * (r + f * (1 - r))). `band` is the band as a fraction of the target,
 * f the pool fee as a fraction (paid when the remaining exposure is sold).
 */
export function maxMultiplier(r: number, band: number, f: number): number {
  return 1 / ((1 + band) * (r + f * (1 - r)));
}

export const floorTo1 = (x: number) => Math.floor(x * 10) / 10;
export const ceilPct2 = (fraction: number) => Math.ceil(fraction * 10000) / 100;
