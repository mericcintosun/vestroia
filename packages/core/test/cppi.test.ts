import assert from "node:assert/strict";
import { test } from "node:test";
import { cushion, exposure, plan, targetExposure, value } from "../src/math/cppi.ts";
import type { CppiMarket, CppiPosition } from "../src/math/cppi.ts";

// 18/6 decimals: scale 1e30. Price 2 safe per risk token. Safe amounts in 1e6 units, risk in 1e18.
const market: CppiMarket = { priceWad: 2n * 10n ** 18n, priceScale: 10n ** 30n, rebalanceBandBps: 150n };
const safe = (n: bigint) => n * 10n ** 6n;
const risk = (n: bigint) => n * 10n ** 18n;
const WAD = 10n ** 18n;

function position(safeWhole: bigint, riskWhole: bigint, floorWhole: bigint, multiplier: bigint): CppiPosition {
  return { safeBalance: safe(safeWhole), riskBalance: risk(riskWhole), floor: safe(floorWhole), multiplierWad: multiplier * WAD };
}

test("value, exposure, cushion and target for a mixed position", () => {
  const p = position(60n, 20n, 90n, 4n); // exposure 40, value 100
  assert.equal(exposure(p, market), safe(40n));
  assert.equal(value(p, market), safe(100n));
  assert.equal(cushion(p, market), safe(10n));
  assert.equal(targetExposure(p, market), safe(40n));
});

test("floor 90, 4x, value 100, all in safe: buy risk worth 40", () => {
  assert.deepEqual(plan(position(100n, 0n, 90n, 4n), market), { action: "BuyRisk", amountIn: safe(40n) });
});

test("position exactly at target is inside the band", () => {
  assert.deepEqual(plan(position(60n, 20n, 90n, 4n), market), { action: "None", amountIn: 0n });
});

test("small drift stays inside the band, a larger one triggers", () => {
  // target 40, exposure 40.5 of value 100.5: gap 0.5 -> 0.5% of value, below the 1.5% band.
  const inside: CppiPosition = { ...position(60n, 0n, 90n, 4n), riskBalance: risk(20n) + 250_000_000_000_000_000n };
  assert.equal(plan(inside, market).action, "None");
  // exposure 42 of value 102 with target 48 -> gap 6 -> 5.9% of value.
  assert.equal(plan(position(60n, 21n, 90n, 4n), market).action, "BuyRisk");
});

test("cushion gone with exposure sells all risk", () => {
  // value 90 = floor: cushion 0, target 0, holds 10 risk (20 value).
  assert.deepEqual(plan(position(70n, 10n, 90n, 4n), market), { action: "SellRisk", amountIn: risk(10n) });
  // below the floor behaves the same
  assert.deepEqual(plan(position(50n, 10n, 90n, 4n), market), { action: "SellRisk", amountIn: risk(10n) });
});

test("cushion gone without exposure does nothing", () => {
  assert.deepEqual(plan(position(90n, 0n, 90n, 4n), market), { action: "None", amountIn: 0n });
});

test("exposure above target sells the excess, converted to risk units", () => {
  // value 100, cushion 10, target 40, exposure 60 (30 risk) -> sell worth 20 = 10 risk.
  assert.deepEqual(plan(position(40n, 30n, 90n, 4n), market), { action: "SellRisk", amountIn: risk(10n) });
});

test("target is capped at 100% of value", () => {
  const p = position(100n, 0n, 50n, 4n); // 4 * 50 = 200 > value 100
  assert.equal(targetExposure(p, market), safe(100n));
  assert.deepEqual(plan(p, market), { action: "BuyRisk", amountIn: safe(100n) });
});

test("buy is limited by the safe balance", () => {
  // target 100 (capped), exposure 60 -> want 40 more but the position only has 40 safe: fine; shrink safe to 10.
  const p = position(10n, 30n, 50n, 6n); // value 70, cushion 20, target min(120, 70) = 70, exposure 60
  assert.deepEqual(plan(p, market), { action: "BuyRisk", amountIn: safe(10n) });
});

test("empty position does nothing", () => {
  assert.deepEqual(plan(position(0n, 0n, 0n, 4n), market), { action: "None", amountIn: 0n });
});
