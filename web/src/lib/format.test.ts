import assert from "node:assert/strict";
import { test } from "node:test";
import { formatAmount, formatNumber, formatPercent, ratio } from "./format.ts";

test("formats raw units the en-US way", () => {
  assert.equal(formatAmount(1_234_567_890n, 6, 2), "1,234.57");
  assert.equal(formatAmount(5n, 6, 2), "0.00");
  assert.equal(formatAmount(5_000n, 6, 2), "0.01");
  assert.equal(formatAmount(-1_500_000n, 6, 1), "-1.5");
  assert.equal(formatAmount(10n ** 18n * 1234n, 18, 0), "1,234");
});

test("formats percentages with the sign first and the percent sign last", () => {
  assert.equal(formatPercent(0.2381), "23.81%");
  assert.equal(formatPercent(1.043, 1), "104.3%");
  assert.equal(formatPercent(0.9, 0), "90%");
  assert.equal(formatPercent(-0.05, 1), "-5.0%");
});

test("formats plain numbers with en-US separators", () => {
  assert.equal(formatNumber(1234.5678), "1,234.57");
  assert.equal(formatNumber(90, 0), "90");
});

test("ratio of bigints", () => {
  assert.equal(ratio(3n, 4n), 0.75);
  assert.ok(Number.isNaN(ratio(1n, 0n)));
});
