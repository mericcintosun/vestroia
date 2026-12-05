import { formatDecimal } from "@vestroia/core";

/** Fixed point to a decimal string rounded down to `places` fractional digits. */
export function formatFixed(value: bigint, decimals: number, places: number): string {
  if (places >= decimals) return formatDecimal(value, decimals);
  const cut = 10n ** BigInt(decimals - places);
  const text = formatDecimal((value / cut) * cut, decimals);
  if (places === 0) return text;
  const [whole = "0", fraction = ""] = text.split(".");
  return `${whole}.${fraction.padEnd(places, "0")}`;
}

/** Basis points as a percentage with two decimals: 10_222n -> "102.22". */
export function formatBps(bps: bigint): string {
  return formatFixed(bps, 2, 2);
}

/** Signed change between two amounts, in percent with two decimals. */
export function formatChange(from: bigint, to: bigint): string {
  if (from === 0n) return "n/a";
  const bps = ((to - from) * 10_000n) / from;
  return `${bps >= 0n ? "+" : ""}${formatFixed(bps, 2, 2)}`;
}

/** Pads columns so a list of rows prints as an aligned plain-text table. */
export function table(rows: readonly (readonly string[])[]): string {
  const widths: number[] = [];
  for (const row of rows) row.forEach((cell, column) => (widths[column] = Math.max(widths[column] ?? 0, cell.length)));
  return rows.map((row) => row.map((cell, column) => cell.padEnd(widths[column] ?? 0)).join("  ").trimEnd()).join("\n");
}
