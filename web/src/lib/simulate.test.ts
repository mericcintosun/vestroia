import assert from "node:assert/strict";
import { test } from "node:test";
import { simulateFall, targetExposure } from "./simulate.ts";

test("target exposure is multiplier x cushion, capped at the position's value", () => {
  assert.equal(targetExposure(100, 90, 4), 40);
  assert.equal(targetExposure(100, 50, 6), 100);
  assert.equal(targetExposure(85, 90, 4), 0);
});

test("a stepwise fall keeps the position above its floor and below its start", () => {
  for (const multiplier of [1, 2, 3, 4, 5, 6]) {
    for (const floorShare of [0.5, 0.8, 0.9, 0.99]) {
      const points = simulateFall({ deposit: 100, floorShare, multiplier, band: 0.05, fall: 0.7, mode: "stepwise" });
      const last = points.at(-1);
      assert.ok(last !== undefined);
      assert.ok(Math.abs(last.fall - 0.7) < 1e-9);
      assert.ok(Math.abs(last.hold - 30) < 1e-9);
      for (const point of points) {
        assert.ok(point.value >= 100 * floorShare - 1e-9, `m=${multiplier} f=${floorShare}: ${point.value} under the floor at ${point.fall}`);
        assert.ok(point.value <= 100 + 1e-9);
      }
    }
  }
});

test("a stepwise fall sells in steps", () => {
  const points = simulateFall({ deposit: 100, floorShare: 0.9, multiplier: 4, band: 0.05, fall: 0.3, mode: "stepwise" });
  const trades = points.filter((point) => point.rebalanced).length;
  assert.ok(trades > 3, `${trades} trades`);
  const last = points.at(-1);
  assert.ok(last !== undefined && last.riskShare < 0.4);
});

test("a sudden fall is a straight line: value = deposit - exposure x fall", () => {
  const points = simulateFall({ deposit: 100, floorShare: 0.9, multiplier: 4, band: 0.05, fall: 0.3, mode: "sudden" });
  const last = points.at(-1);
  assert.ok(last !== undefined);
  // Exposure 40, fall 30%: 100 - 12 = 88, which is under the floor of 90.
  assert.ok(Math.abs(last.value - 88) < 1e-9);
  assert.equal(points.some((point) => point.rebalanced), false);
  // The floor is crossed at a fall of 1 / multiplier.
  const crossing = points.find((point) => point.value < 90);
  assert.ok(crossing !== undefined && Math.abs(crossing.fall - 0.25) < 0.01);
});
