/**
 * The largest price fall between two rebalances that a position's floor survives, along any path,
 * as a fraction (0.2381 = 23.81%).
 *
 * @param band       rebalance band as a fraction of the target exposure (rebalanceBandBps / 1e4)
 * @param multiplier exposure multiplier (4 = 4x)
 * @param fee        worst trading cost the vault accepts, as a fraction (maxDeviationBps / 1e4)
 */
export function fallBound(band: number, multiplier: number, fee: number): number {
  const b = band;
  const m = multiplier;
  const f = fee;
  const u = 1 + f * m;
  const w = 1 + f * (m - 1);
  const q0 = Math.max(m * (1 + b), (m * (1 - f)) / (1 - f * m));
  const qs = (m * (w + Math.sqrt(f * (m - 1) * (1 - f)))) / (u * w - f * m);
  const q = Math.max(q0, qs);
  return (u * q - f * q * q - m) / (q * (w * q - m));
}
