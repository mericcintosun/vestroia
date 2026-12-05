import assert from "node:assert/strict";
import { test } from "node:test";
import { PositionTracker, valueAt } from "../src/tracker.ts";
import type { PositionSample } from "../src/tracker.ts";

// 18-decimal risk asset, 6-decimal safe asset.
const SCALE = 10n ** 30n;
const USD = 10n ** 6n;
const RISK = 10n ** 18n;
const price = (thousandths: bigint): bigint => thousandths * 10n ** 15n; // 20n -> 0.020

function sample(block: bigint, spot: bigint, twap: bigint, safe: bigint, risk: bigint, checkpoints = 1): PositionSample {
  return { block, spotWad: spot, twapWad: twap, safeBalance: safe, riskBalance: risk, floor: 90n * USD, checkpointCount: checkpoints };
}

test("values a position at a given price", () => {
  const s = sample(1n, price(20n), price(20n), 60n * USD, 2000n * RISK);
  assert.equal(valueAt(s, price(20n), SCALE), 100n * USD);
  assert.equal(valueAt(s, price(10n), SCALE), 80n * USD);
});

test("no samples, no summary", () => {
  assert.equal(new PositionTracker(SCALE).summary(), undefined);
});

test("tracks the lowest value against the floor at both prices", () => {
  const tracker = new PositionTracker(SCALE);
  tracker.add(sample(10n, price(20n), price(20n), 60n * USD, 2000n * RISK)); // 100
  tracker.add(sample(11n, price(15n), price(18n), 60n * USD, 2000n * RISK)); // spot 90, twap 96
  tracker.add(sample(12n, price(14n), price(15n), 80n * USD, 800n * RISK, 2)); // spot 91.2, twap 92
  const summary = tracker.summary();
  assert.ok(summary);

  assert.equal(summary.samples, 3);
  assert.equal(summary.firstBlock, 10n);
  assert.equal(summary.lastBlock, 12n);
  assert.equal(summary.startValue, 100n * USD);
  assert.equal(summary.endValue, 92n * USD);
  assert.equal(summary.endValueAtSpot, 91_200_000n);
  assert.deepEqual(summary.lowestAtSpot, { value: 90n * USD, floor: 90n * USD, overFloorBps: 10_000n, block: 11n });
  assert.deepEqual(summary.lowest, { value: 92n * USD, floor: 90n * USD, overFloorBps: 10_222n, block: 12n });
  assert.equal(summary.samplesBelowFloor, 0);
  assert.equal(summary.checkpoints, 1);
});

test("counts samples below the floor and compares with holding", () => {
  const tracker = new PositionTracker(SCALE);
  tracker.add(sample(1n, price(20n), price(20n), 60n * USD, 2000n * RISK)); // 100
  tracker.add(sample(2n, price(10n), price(10n), 60n * USD, 2000n * RISK)); // 80: below the floor
  tracker.add(sample(3n, price(16n), price(16n), 60n * USD, 2000n * RISK)); // 92
  const summary = tracker.summary();
  assert.ok(summary);

  assert.equal(summary.samplesBelowFloor, 1);
  assert.equal(summary.lowestAtSpot.overFloorBps, 8888n);
  assert.equal(summary.lowestSpotWad, price(10n));
  // Holding 100 of the risk asset from the start: 50 at the low, 80 at the end.
  assert.equal(summary.holdLowestValue, 50n * USD);
  assert.equal(summary.holdEndValue, 80n * USD);
});
