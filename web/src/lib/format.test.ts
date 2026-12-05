import assert from "node:assert/strict";
import { test } from "node:test";
import { ablativeSuffix, formatPercentTr, formatUnitsTr, ratio } from "./format.ts";

test("formats raw units the Turkish way", () => {
  assert.equal(formatUnitsTr(1_234_567_890n, 6, 2), "1.234,57");
  assert.equal(formatUnitsTr(5n, 6, 2), "0,00");
  assert.equal(formatUnitsTr(5_000n, 6, 2), "0,01");
  assert.equal(formatUnitsTr(-1_500_000n, 6, 1), "-1,5");
  assert.equal(formatUnitsTr(10n ** 18n * 1234n, 18, 0), "1.234");
});

test("formats percentages with the sign first", () => {
  assert.equal(formatPercentTr(0.2381), "%23,81");
  assert.equal(formatPercentTr(1.043, 1), "%104,3");
});

test("ratio of bigints", () => {
  assert.equal(ratio(3n, 4n), 0.75);
  assert.ok(Number.isNaN(ratio(1n, 0n)));
});

test("Turkish ablative suffix follows the last word", () => {
  assert.equal(ablativeSuffix("%13,9"), "'dan");
  assert.equal(ablativeSuffix("%23,8"), "'den");
  assert.equal(ablativeSuffix("%20,4"), "'ten");
  assert.equal(ablativeSuffix("%7,6"), "'dan");
  assert.equal(ablativeSuffix("%20"), "'den");
  assert.equal(ablativeSuffix("%30"), "'dan");
  assert.equal(ablativeSuffix("%100"), "'den");
  assert.equal(ablativeSuffix("%16,9"), "'dan");
});
