import { test } from "node:test";
import assert from "node:assert/strict";
import { floorTo1, maxMultiplier, worstFall } from "./gaps.ts";
import { minuteChecks, plan, sampledChecks, simulate, targetExposure } from "./sim.ts";
import type { PricePoint, SimParams } from "./sim.ts";

// The known-answer vectors below are ported from contracts/test/unit/CppiMath.t.sol. The contract
// works in integers (USD = 1e6 safe units, RISK = 1e18 risk units); here 1 safe unit and 1 risk
// unit are 1.0, and amounts are compared with a float tolerance of 1e-9. Prices: P = 0.02 safe per
// risk unit.
const TOL = 1e-9;
const near = (a: number, b: number, msg?: string) => assert.ok(Math.abs(a - b) < TOL, `${msg ?? ""} ${a} vs ${b}`);
const P = 0.02;
const BAND = 500;

test("contract vector: targetExposure is multiplier times cushion, capped at value, zero below the floor", () => {
  near(targetExposure(100, 90, 4), 40);
  near(targetExposure(100, 90, 1), 10);
  near(targetExposure(100, 90, 2.5), 25);
  near(targetExposure(140, 90, 4), 140);
  near(targetExposure(88, 90, 4), 0);
});

test("contract vector: Plan_BuysFromAllSafe", () => {
  const p = plan(100, 0, 90, 4, BAND, P);
  assert.equal(p.action, "BuyRisk");
  near(p.amountIn, 40);
  near(p.value, 100);
  near(p.exposure, 0);
  near(p.targetExposure, 40);
});

test("contract vector: Plan_SellsExcess (risk units, the contract rounds up, the float does not)", () => {
  const p = plan(60, 2000, 90, 4, BAND, 0.018);
  assert.equal(p.action, "SellRisk");
  near(p.amountIn, 666.6666666666666, "units sold");
  near(p.value, 96);
  near(p.exposure, 36);
  near(p.targetExposure, 24);
});

test("contract vector: Plan_HoldsInsideBand", () => {
  const p = plan(60, 2000, 90, 4, BAND, 0.0201);
  assert.equal(p.action, "None");
  assert.equal(p.amountIn, 0);
});

test("contract vector: Plan_TradesExactlyAtTheBand (binary-exact price 0.25 so the boundary is exact in floats)", () => {
  // value 100, target 40, exposure 38: the shortfall is exactly 5% of the target
  let p = plan(62, 152, 90, 4, BAND, 0.25);
  assert.equal(p.action, "BuyRisk");
  near(p.amountIn, 2);
  // two micro-units more exposure (the contract uses 2 raw units of safe): just inside the band
  p = plan(62 - 2e-6, 152 + 8e-6, 90, 4, BAND, 0.25);
  assert.equal(p.action, "None");
});

test("contract vector: Plan_BandIsRelativeToTargetNotValue", () => {
  const p = plan(88.3, 110, 90, 4, BAND, P);
  near(p.value, 90.5);
  near(p.targetExposure, 2);
  assert.equal(p.action, "SellRisk");
  near(p.amountIn, 10);
});

test("contract vector: Plan_SellsEverythingWhenCushionIsGone", () => {
  const p = plan(89, 5, 90, 4, BAND, P);
  assert.equal(p.action, "SellRisk");
  near(p.amountIn, 5);
  near(p.targetExposure, 0);
});

test("contract vector: Plan_HoldsWhenBelowFloorWithNoExposure", () => {
  assert.equal(plan(88, 0, 90, 4, BAND, P).action, "None");
});

test("contract vector: Plan_SpendsAtMostTheSafeBalance", () => {
  const p = plan(60, 2000, 90, 4, BAND, 0.04);
  assert.equal(p.action, "BuyRisk");
  near(p.amountIn, 60);
});

test("contract vector: Plan_HoldsWhenFullyInvestedAndCapped", () => {
  assert.equal(plan(0, 3500, 90, 4, BAND, 0.04).action, "None");
});

// ---- path tests (zero-fee, tiny band so every check trades) ----
const base: SimParams = { deposit: 100, floorPct: 0.9, multiplier: 4, bandBps: 1e-6, feeBps: 0 };

function path(prices: number[]): PricePoint[] {
  return prices.map((price, i) => ({ time: 1_000_000 * 60 + i * 60, price }));
}
function smooth(p0: number, p1: number, n: number): PricePoint[] {
  const out: number[] = [];
  for (let i = 0; i <= n; i++) out.push(p0 * Math.pow(p1 / p0, i / n));
  return path(out);
}
const every = (p: PricePoint[]) => minuteChecks(p, 60);

test("constant price: value constant and no trades after the entry", () => {
  const pts = path(new Array<number>(500).fill(0.0123));
  const r = simulate(pts, every(pts), base);
  assert.equal(r.rebalances, 1);
  assert.ok(Math.abs(r.finalValue - 100) < 1e-9);
  assert.equal(r.belowFloor, false);
});

test("smooth fall of 45%, floor 90, multiplier 4: value about 90.9", () => {
  const pts = smooth(1, 0.55, 40000);
  const r = simulate(pts, every(pts), base);
  assert.ok(Math.abs(r.finalValue - 90.915) < 0.1, `final ${r.finalValue}`);
  assert.equal(r.belowFloor, false);
});

test("smooth rise of 50%, floor 90, multiplier 4: exposure caps at 100%, value about 136.8", () => {
  const pts = smooth(1, 1.5, 40000);
  const r = simulate(pts, every(pts), base);
  assert.ok(Math.abs(r.finalValue - 136.8) < 0.3, `final ${r.finalValue}`);
});

test("one step drop larger than 1/multiplier breaches the floor, the same drop in small steps does not", () => {
  const jump = path([1, 0.7]);
  assert.equal(simulate(jump, every(jump), base).belowFloor, true);
  const gradual = smooth(1, 0.7, 5000);
  const g = simulate(gradual, every(gradual), base);
  assert.equal(g.belowFloor, false);
  assert.ok(g.minValue > 90);
});

// SYNTHETIC DATA: a seeded random walk used only to test monotonic properties. Never real prices.
function syntheticWalk(n: number, seed: number): PricePoint[] {
  let s = seed >>> 0;
  const rnd = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
  const out: number[] = [1];
  for (let i = 1; i < n; i++) out.push(out[i - 1]! * Math.exp((rnd() + rnd() + rnd() + rnd() - 2) * 0.01));
  return path(out);
}

test("fees strictly reduce the final value (synthetic walk)", () => {
  const w = syntheticWalk(5000, 42);
  const free = simulate(w, every(w), { ...base, bandBps: 500, feeBps: 0 });
  const paid = simulate(w, every(w), { ...base, bandBps: 500, feeBps: 30 });
  assert.ok(paid.finalValue < free.finalValue);
  assert.ok(paid.feesPaid > 0);
});

test("turnover grows as the band shrinks (synthetic walk)", () => {
  const w = syntheticWalk(5000, 7);
  const t = [1000, 500, 200].map((bandBps) => simulate(w, every(w), { ...base, bandBps }).turnover);
  assert.ok(t[0]! < t[1]! && t[1]! < t[2]!, `${t}`);
});

test("checks only happen at multiples of the check interval", () => {
  const w = path([1, 1.2, 1.2, 1.2]);
  assert.equal(simulate(w, minuteChecks(w, 3600), base).rebalances, 1);
});

test("sampledChecks uses the last trade at or before each check time", () => {
  // trades at 0, 250, 700, 2500 ms; checks every 1000 ms from the epoch grid (0, 1000, 2000)
  const idx = sampledChecks([0, 250, 700, 2500], 1000, 3000);
  // check at 0 -> trade 0; at 1000 -> trade 2 (700 ms); at 2000 -> still trade 2 (merged); end 3000 excluded
  assert.deepEqual(idx, [0, 2]);
});

// ---- gap table helpers ----
test("worstFall finds the largest fall over a span, including starts between points", () => {
  // prices: 100 at 0, 90 at 10 s, 80 at 20 s, 100 at 30 s. Span 10 s: worst is 90 -> 80, a fall of 1/9
  const f = worstFall([0, 10000, 20000, 30000], [100, 90, 80, 100], 10000)!;
  assert.ok(Math.abs(f.fall - (1 - 80 / 90)) < 1e-12);
  // span 15 s: a start at 5 s sees price 100 (last point at or before) and 15 s later (20 s) price 80
  const g = worstFall([0, 10000, 20000, 30000], [100, 90, 80, 100], 15000)!;
  assert.ok(Math.abs(g.fall - 0.2) < 1e-12);
});

test("maxMultiplier: no fee, no band gives 1 / r; the result survives the fall it is computed for", () => {
  assert.ok(Math.abs(maxMultiplier(0.25, 0, 0) - 4) < 1e-12);
  const r = 0.1818;
  const m = floorTo1(maxMultiplier(r, 0.05, 0.003));
  assert.ok(m * 1.05 * (r + 0.003 * (1 - r)) <= 1);
  assert.ok((m + 0.1) * 1.05 * (r + 0.003 * (1 - r)) > 1);
});
