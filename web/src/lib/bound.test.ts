import assert from "node:assert/strict";
import { test } from "node:test";
import { fallBound } from "./bound.ts";

// Known values for band 5%, given with the formula. Compared in percent, rounded to the digits given.
const cases: Array<{ m: number; f: number; percent: number; digits: number }> = [
  { m: 4, f: 0, percent: 23.81, digits: 2 },
  { m: 4, f: 0.003, percent: 20.41, digits: 2 },
  { m: 4, f: 0.01, percent: 16.88, digits: 2 },
  { m: 4, f: 0.02, percent: 13.88, digits: 2 },
  { m: 6, f: 0.02, percent: 7.565, digits: 3 },
];

for (const { m, f, percent, digits } of cases) {
  test(`fall bound for m=${m}, f=${f}, b=5% is ${percent}%`, () => {
    const got = fallBound(0.05, m, f) * 100;
    assert.equal(Number(got.toFixed(digits)), percent, `got ${got}`);
  });
}

test("a higher multiplier survives a smaller fall", () => {
  let previous = Number.POSITIVE_INFINITY;
  for (let m = 1.5; m <= 6; m += 0.5) {
    const bound = fallBound(0.05, m, 0.01);
    assert.ok(bound > 0 && bound < previous, `m=${m}: ${bound}`);
    previous = bound;
  }
});
