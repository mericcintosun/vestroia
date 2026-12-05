import assert from "node:assert/strict";
import { test } from "node:test";
import { cushion, exposure, plan, targetExposure, value } from "../src/math/cppi.ts";
import type { CppiMarket, CppiPosition } from "../src/math/cppi.ts";

// The same known answers as contracts/test/unit/CppiMath.t.sol: an 18-decimal risk asset, a
// 6-decimal safe asset (price scale 1e30), price 0.02, floor 90, multiplier 4x, band 5% of target.
const USD = 10n ** 6n;
const RISK = 10n ** 18n;
const WAD = 10n ** 18n;
const P = 2n * 10n ** 16n;

const at = (priceWad: bigint): CppiMarket => ({ priceWad, priceScale: 10n ** 30n, rebalanceBandBps: 500n });
const market = at(P);

function position(safeBalance: bigint, riskBalance: bigint, floor = 90n * USD, multiplierWad = 4n * WAD): CppiPosition {
  return { safeBalance, riskBalance, floor, multiplierWad };
}

test("value, exposure, cushion and target for a mixed position", () => {
  const p = position(60n * USD, 2000n * RISK);
  assert.equal(exposure(p, market), 40n * USD);
  assert.equal(value(p, market), 100n * USD);
  assert.equal(cushion(p, market), 10n * USD);
  assert.equal(targetExposure(p, market), 40n * USD);
});

test("target is the multiplier times the cushion, capped at the value, zero below the floor", () => {
  assert.equal(targetExposure(position(100n * USD, 0n, 90n * USD, 25n * 10n ** 17n), market), 25n * USD);
  assert.equal(targetExposure(position(140n * USD, 0n), market), 140n * USD);
  assert.equal(targetExposure(position(88n * USD, 0n), market), 0n);
});

test("buys from an all-safe position", () => {
  assert.deepEqual(plan(position(100n * USD, 0n), market), { action: "BuyRisk", amountIn: 40n * USD });
});

test("sells the excess, rounded up in risk units", () => {
  // Price 0.018: value 96, exposure 36, target 24.
  assert.deepEqual(plan(position(60n * USD, 2000n * RISK), at(18n * 10n ** 15n)), {
    action: "SellRisk",
    amountIn: 666_666_666_666_666_666_667n,
  });
});

test("holds inside the band", () => {
  assert.deepEqual(plan(position(60n * USD, 2000n * RISK), at(201n * 10n ** 14n)), { action: "None", amountIn: 0n });
});

test("trades exactly at the band and holds just inside it", () => {
  // Value 100, target 40, exposure 38: the shortfall is exactly 5% of the target.
  assert.deepEqual(plan(position(62n * USD, 1900n * RISK), market), { action: "BuyRisk", amountIn: 2n * USD });
  assert.deepEqual(plan(position(62n * USD - 2n, 1900n * RISK + 10n ** 14n), market), { action: "None", amountIn: 0n });
});

test("the band is relative to the target, not to the value", () => {
  // Value 90.5, target 2, exposure 2.2: 0.2% of the value but 10% of the target.
  const p = position(88_300_000n, 110n * RISK);
  assert.equal(value(p, market), 90_500_000n);
  assert.equal(targetExposure(p, market), 2n * USD);
  assert.deepEqual(plan(p, market), { action: "SellRisk", amountIn: 10n * RISK });
});

test("sells everything when the cushion is gone", () => {
  assert.deepEqual(plan(position(89n * USD, 5n * RISK), market), { action: "SellRisk", amountIn: 5n * RISK });
});

test("holds below the floor with no exposure", () => {
  assert.deepEqual(plan(position(88n * USD, 0n), market), { action: "None", amountIn: 0n });
});

test("spends at most the safe balance", () => {
  // Price doubled: value 140 and the cap makes the target the whole value.
  assert.deepEqual(plan(position(60n * USD, 2000n * RISK), at(4n * 10n ** 16n)), { action: "BuyRisk", amountIn: 60n * USD });
});

test("holds when fully invested and capped", () => {
  assert.deepEqual(plan(position(0n, 3500n * RISK), at(4n * 10n ** 16n)), { action: "None", amountIn: 0n });
});

test("an empty position does nothing", () => {
  assert.deepEqual(plan(position(0n, 0n, 0n), market), { action: "None", amountIn: 0n });
});
