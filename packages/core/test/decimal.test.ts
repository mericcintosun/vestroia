import assert from "node:assert/strict";
import { test } from "node:test";
import { formatDecimal, parseDecimal, wholeToRaw } from "../src/math/decimal.ts";

test("parseDecimal handles integers, fractions and padding", () => {
  assert.equal(parseDecimal("1", 18), 10n ** 18n);
  assert.equal(parseDecimal("0.01152", 18), 11_520_000_000_000_000n);
  assert.equal(parseDecimal("12.5", 6), 12_500_000n);
  assert.equal(parseDecimal("0", 18), 0n);
  assert.equal(parseDecimal(" 0.000000000000000001 ", 18), 1n);
});

test("parseDecimal ignores trailing zeros beyond the precision but rejects real precision loss", () => {
  assert.equal(parseDecimal("0.50000", 1), 5n);
  assert.throws(() => parseDecimal("0.123", 2), /more than 2 fractional digits/);
});

test("parseDecimal rejects malformed input", () => {
  for (const bad of ["", "abc", "-1", "1e5", "1.", ".5", "1.2.3", "0x10", "1,5"]) {
    assert.throws(() => parseDecimal(bad, 18), /invalid decimal/, bad);
  }
});

test("parseDecimal is exact where a float would not be", () => {
  assert.equal(parseDecimal("0.1", 18) + parseDecimal("0.2", 18), parseDecimal("0.3", 18));
  assert.equal(parseDecimal("9007199254740993", 0), 9007199254740993n);
});

test("formatDecimal inverts parseDecimal and trims zeros", () => {
  assert.equal(formatDecimal(11_520_000_000_000_000n, 18), "0.01152");
  assert.equal(formatDecimal(3n * 10n ** 18n, 18), "3");
  assert.equal(formatDecimal(1n, 18), "0.000000000000000001");
  assert.equal(formatDecimal(0n, 6), "0");
  assert.equal(formatDecimal(-1_500_000n, 6), "-1.5");
  for (const text of ["0.01152", "123456.789", "5", "0.000001"]) {
    assert.equal(formatDecimal(parseDecimal(text, 18), 18), text);
  }
});

test("wholeToRaw scales by decimals", () => {
  assert.equal(wholeToRaw(5n, 6), 5_000_000n);
  assert.equal(wholeToRaw(1n, 18), 10n ** 18n);
});
