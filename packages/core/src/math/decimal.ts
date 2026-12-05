const DECIMAL_PATTERN = /^(\d+)(?:\.(\d+))?$/;

/**
 * Parses a non-negative decimal string into fixed point with `decimals` fractional digits.
 * Throws instead of rounding when the string has more precision than `decimals`, so a price is
 * never silently altered on its way into a transaction.
 */
export function parseDecimal(text: string, decimals: number): bigint {
  const match = DECIMAL_PATTERN.exec(text.trim());
  if (match === null) throw new Error(`invalid decimal string: ${JSON.stringify(text)}`);
  const whole = match[1] as string;
  const fraction = match[2] ?? "";
  const significantFraction = fraction.replace(/0+$/, "");
  if (significantFraction.length > decimals) {
    throw new Error(`decimal ${JSON.stringify(text)} has more than ${decimals} fractional digits`);
  }
  return BigInt(whole + significantFraction.padEnd(decimals, "0"));
}

/** Formats fixed point as a decimal string without trailing zeros ("1.5", "0.01152", "3"). */
export function formatDecimal(value: bigint, decimals: number): string {
  const negative = value < 0n;
  const digits = (negative ? -value : value).toString().padStart(decimals + 1, "0");
  const whole = digits.slice(0, digits.length - decimals);
  const fraction = digits.slice(digits.length - decimals).replace(/0+$/, "");
  return `${negative ? "-" : ""}${whole}${fraction === "" ? "" : `.${fraction}`}`;
}

/** Whole tokens to raw units: `wholeToRaw(5n, 6) === 5_000_000n`. */
export function wholeToRaw(whole: bigint, decimals: number): bigint {
  return whole * 10n ** BigInt(decimals);
}
