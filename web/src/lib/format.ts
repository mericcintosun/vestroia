// Turkish number formatting for raw token amounts held as bigint: dot groups thousands, comma
// separates decimals. Rounds half away from zero at the requested number of digits.

function group(integer: string): string {
  return integer.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

/** `value` in raw units with `decimals` decimals, shown with `digits` fraction digits. */
export function formatUnitsTr(value: bigint, decimals: number, digits: number): string {
  const negative = value < 0n;
  const magnitude = negative ? -value : value;
  const scale = 10n ** BigInt(decimals);
  const shown = 10n ** BigInt(digits);
  const rounded = (magnitude * shown * 2n + scale) / (scale * 2n);
  const integer = rounded / shown;
  const fraction = rounded % shown;
  const text = digits === 0 ? group(integer.toString()) : `${group(integer.toString())},${fraction.toString().padStart(digits, "0")}`;
  return negative && rounded !== 0n ? `-${text}` : text;
}

/** A fraction (0.1234) as a Turkish percentage ("%12,34"). */
export function formatPercentTr(fraction: number, digits = 2): string {
  if (!Number.isFinite(fraction)) return "-";
  const text = Math.abs(fraction * 100).toLocaleString("tr-TR", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return `${fraction < 0 ? "-" : ""}%${text}`;
}

/** A plain number with Turkish separators. */
export function formatNumberTr(value: number, digits = 2): string {
  return value.toLocaleString("tr-TR", { minimumFractionDigits: digits, maximumFractionDigits: digits });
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

/**
 * Turkish ablative suffix ("'den", "'dan", "'ten", "'tan") for a number as written, e.g. "%13,9" ->
 * "'dan" (dokuz), "%20" -> "'den" (yirmi). Follows the last word the number is read with.
 */
export function ablativeSuffix(text: string): string {
  const digits = text.replace(/[^\d,]/g, "");
  const [integer = "", fraction = ""] = digits.split(",");
  const units: Record<string, string> = { "0": "dan", "1": "den", "2": "den", "3": "ten", "4": "ten", "5": "ten", "6": "dan", "7": "den", "8": "den", "9": "dan" };
  const tens: Record<string, string> = { "1": "dan", "2": "den", "3": "dan", "4": "tan", "5": "den", "6": "tan", "7": "ten", "8": "den", "9": "dan" };
  const read = (n: string): string => {
    const trimmed = n.replace(/^0+(?=\d)/, "");
    if (trimmed === "0" || trimmed === "") return units["0"] ?? "dan";
    const last = trimmed[trimmed.length - 1] ?? "0";
    if (last !== "0") return units[last] ?? "den";
    const ten = trimmed[trimmed.length - 2];
    if (ten !== undefined && ten !== "0") return tens[ten] ?? "den";
    return trimmed.length >= 4 && trimmed.endsWith("000") ? "den" : "den"; // yüz, bin
  };
  return `'${fraction !== "" && /[1-9]/.test(fraction) ? read(fraction) : read(integer)}`;
}
