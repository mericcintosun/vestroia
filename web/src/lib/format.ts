// en-US number formatting for raw token amounts held as bigint: comma groups thousands, dot
// separates decimals. Rounds half away from zero at the requested number of digits.

function group(integer: string): string {
  return integer.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/** `value` in raw units with `decimals` decimals, shown with `digits` fraction digits. */
export function formatAmount(value: bigint, decimals: number, digits: number): string {
  const negative = value < 0n;
  const magnitude = negative ? -value : value;
  const scale = 10n ** BigInt(decimals);
  const shown = 10n ** BigInt(digits);
  const rounded = (magnitude * shown * 2n + scale) / (scale * 2n);
  const integer = rounded / shown;
  const fraction = rounded % shown;
  const text = digits === 0 ? group(integer.toString()) : `${group(integer.toString())}.${fraction.toString().padStart(digits, "0")}`;
  return negative && rounded !== 0n ? `-${text}` : text;
}

/** A fraction (0.1234) as a percentage ("12.34%"). */
export function formatPercent(fraction: number, digits = 2): string {
  if (!Number.isFinite(fraction)) return "-";
  const text = Math.abs(fraction * 100).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return `${fraction < 0 ? "-" : ""}${text}%`;
}

/** A plain number with en-US separators. */
export function formatNumber(value: number, digits = 2): string {
  return value.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

/** ratio = numerator / denominator as a float, for display only. */
export function ratio(numerator: bigint, denominator: bigint): number {
  if (denominator === 0n) return Number.NaN;
  // Keep 9 significant fraction digits before converting to a float.
  return Number((numerator * 1_000_000_000n) / denominator) / 1e9;
}

export function shortAddress(address: string): string {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}
