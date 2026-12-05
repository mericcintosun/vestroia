import { test } from "node:test";
import assert from "node:assert/strict";
import { simulate } from "./sim.ts";
import type { PricePoint, SimParams } from "./sim.ts";

const base: SimParams = { deposit: 100, floorPct: 0.9, multiplier: 4, band: 1e-9, fee: 0, checkSeconds: 60 };

function path(prices: number[]): PricePoint[] {
  return prices.map((price, i) => ({ time: 1_000_000 * 60 + i * 60, price }));
}

/** Geometric path from p0 to p1 in n equal log steps. */
function smooth(p0: number, p1: number, n: number): PricePoint[] {
  const out: number[] = [];
  for (let i = 0; i <= n; i++) out.push(p0 * Math.pow(p1 / p0, i / n));
  return path(out);
}

test("constant price: value constant and no trades after the first", () => {
  const r = simulate(path(new Array<number>(500).fill(0.0123)), base);
  assert.equal(r.rebalances, 1);
  assert.ok(Math.abs(r.finalValue - 100) < 1e-9);
  assert.ok(Math.abs(r.minValue - 100) < 1e-9);
  assert.equal(r.belowFloor, false);
});

test("smooth fall of 45%, floor 90, multiplier 4: value about 90.9", () => {
  const r = simulate(smooth(1, 0.55, 40000), base);
  assert.ok(Math.abs(r.finalValue - 90.915) < 0.1, `final ${r.finalValue}`);
  assert.equal(r.belowFloor, false);
});

test("smooth rise of 50%, floor 90, multiplier 4: exposure caps at 100%, value about 136.8", () => {
  const r = simulate(smooth(1, 1.5, 40000), base);
  assert.ok(Math.abs(r.finalValue - 136.8) < 0.3, `final ${r.finalValue}`);
});

test("one step drop larger than 1/multiplier breaches the floor, the same drop in small steps does not", () => {
  const jump = simulate(path([1, 0.7]), base);
  assert.equal(jump.belowFloor, true);
  assert.ok(jump.minValue < 90);
  const gradual = simulate(smooth(1, 0.7, 5000), base);
  assert.equal(gradual.belowFloor, false);
  assert.ok(gradual.minValue > 90);
});

// SYNTHETIC DATA: a seeded random walk used only to test monotonic properties. Never real prices.
function syntheticWalk(n: number, seed: number): PricePoint[] {
  let s = seed >>> 0;
  const rnd = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
  const out: number[] = [1];
  for (let i = 1; i < n; i++) {
    const shock = (rnd() + rnd() + rnd() + rnd() - 2) * 0.01; // roughly normal, about 1.1% per step
    out.push(out[i - 1]! * Math.exp(shock));
  }
  return path(out);
}

test("fees strictly reduce the final value (synthetic walk)", () => {
  const walk = syntheticWalk(5000, 42);
  const free = simulate(walk, { ...base, band: 0.015, fee: 0 });
  const paid = simulate(walk, { ...base, band: 0.015, fee: 0.003 });
  assert.ok(paid.finalValue < free.finalValue);
  assert.ok(paid.feesPaid > 0);
});

test("turnover grows as the band shrinks (synthetic walk)", () => {
  const walk = syntheticWalk(5000, 7);
  const t = [0.03, 0.015, 0.005].map((band) => simulate(walk, { ...base, band }).turnover);
  assert.ok(t[0]! < t[1]!, `${t}`);
  assert.ok(t[1]! < t[2]!, `${t}`);
});

test("checks only happen at multiples of the check interval", () => {
  const walk = path([1, 1.2, 1.2, 1.2]); // times are multiples of 60 only
  const coarse = simulate(walk, { ...base, checkSeconds: 3600 });
  assert.equal(coarse.rebalances, 1); // only the entry; the later points are not multiples of 3600
});
