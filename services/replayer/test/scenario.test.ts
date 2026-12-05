import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { loadScenario, parseScenario, priceAt, scenarioTimeAt, sliceScenario } from "../src/scenario.ts";

const WAD = 10n ** 18n;
const valid = {
  name: "t",
  description: "d",
  startTime: 100,
  endTime: 200,
  points: [
    [100, "1.5"],
    [130, "2"],
    [160, "0.5"],
  ],
};

test("parseScenario parses prices exactly", () => {
  const scenario = parseScenario(valid);
  assert.deepEqual(scenario.points, [
    { time: 100, priceWad: 3n * WAD / 2n },
    { time: 130, priceWad: 2n * WAD },
    { time: 160, priceWad: WAD / 2n },
  ]);
});

test("parseScenario lists every problem", () => {
  const bad = { name: "", startTime: 10, endTime: 5, points: [[1, "1"], [1, "2"], [3, "abc"], [4, "0"], ["x", "1"]] };
  assert.throws(
    () => parseScenario(bad),
    (error: Error) => {
      for (const needle of ["name", "endTime must be after", "not after", "points[2]", "must be positive", "points[4]"]) {
        assert.ok(error.message.includes(needle), `${needle} in ${error.message}`);
      }
      return true;
    },
  );
  assert.throws(() => parseScenario({ ...valid, points: [] }), /non-empty/);
  assert.throws(() => parseScenario(null), /invalid scenario/);
});

test("priceAt is a step function over real prints", () => {
  const { points } = parseScenario(valid);
  assert.equal(priceAt(points, 100), 3n * WAD / 2n);
  assert.equal(priceAt(points, 129), 3n * WAD / 2n); // never interpolated
  assert.equal(priceAt(points, 130), 2n * WAD);
  assert.equal(priceAt(points, 159), 2n * WAD);
  assert.equal(priceAt(points, 160), WAD / 2n);
  assert.equal(priceAt(points, 10_000), WAD / 2n);
  assert.equal(priceAt(points, 5), 3n * WAD / 2n); // before the first print
});

test("scenarioTimeAt maps wall time at a speed, in whole seconds", () => {
  assert.equal(scenarioTimeAt(1000, 480_000n, 0), 1000);
  assert.equal(scenarioTimeAt(1000, 480_000n, 1000), 1480);
  assert.equal(scenarioTimeAt(1000, 480_000n, 2500), 1000 + 1200);
  assert.equal(scenarioTimeAt(1000, 1_500n, 10_000), 1015); // speed 1.5x for 10 s
  assert.equal(scenarioTimeAt(1000, 1_000n, 100_000), 1100); // speed 1x
  assert.equal(scenarioTimeAt(1000, 1_000n, -50), 1000);
});

test("sliceScenario offsets from startTime and rejects empty windows", () => {
  const scenario = parseScenario(valid);
  const sliced = sliceScenario(scenario, 30, 60);
  assert.deepEqual([sliced.startTime, sliced.endTime], [130, 160]);
  assert.equal(priceAt(sliced.points, sliced.startTime), 2n * WAD);
  assert.deepEqual([sliceScenario(scenario, undefined, undefined).startTime, sliceScenario(scenario, 10, undefined).endTime], [100, 200]);
  assert.throws(() => sliceScenario(scenario, 60, 30), /empty window/);
});

test("the shipped fixture loads", () => {
  const scenario = loadScenario(fileURLToPath(new URL("./fixtures/synthetic-fixture-scenario.json", import.meta.url)));
  assert.equal(scenario.name, "synthetic-fixture");
  assert.equal(scenario.points.length, 11);
});
