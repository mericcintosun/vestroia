import assert from "node:assert/strict";
import { test } from "node:test";
import { applySwap, getAmountOut, isqrt, solveSwapToPrice, spotPriceWad } from "../src/math/pool.ts";
import type { Reserves, SolveParams } from "../src/math/pool.ts";

test("getAmountOut matches hand-computed values", () => {
  // 1000 * 9970 * 10000 / (10000 * 10000 + 1000 * 9970) = 906.6 -> 906
  assert.equal(getAmountOut(1000n, 10_000n, 10_000n, 30n), 906n);
  // No fee: 1000 * 10000 * 10000 / (10000 * 10000 + 1000 * 10000) = 909.09 -> 909
  assert.equal(getAmountOut(1000n, 10_000n, 10_000n, 0n), 909n);
  // Asymmetric reserves: 100 * 9970 * 5000 / (2000 * 10000 + 100 * 9970) = 4_985_000_000 / 20_997_000 -> 237
  assert.equal(getAmountOut(100n, 2_000n, 5_000n, 30n), 237n);
  assert.equal(getAmountOut(0n, 2_000n, 5_000n, 30n), 0n);
});

test("applySwap updates reserves in both directions", () => {
  const reserves: Reserves = { reserveRisk: 10_000n, reserveSafe: 20_000n };
  const sellRisk = applySwap(reserves, 30n, "risk", 1000n);
  assert.equal(sellRisk.amountOut, getAmountOut(1000n, 10_000n, 20_000n, 30n));
  assert.deepEqual([sellRisk.reserveRisk, sellRisk.reserveSafe], [11_000n, 20_000n - sellRisk.amountOut]);
  const buyRisk = applySwap(reserves, 30n, "safe", 1000n);
  assert.equal(buyRisk.amountOut, getAmountOut(1000n, 20_000n, 10_000n, 30n));
  assert.deepEqual([buyRisk.reserveRisk, buyRisk.reserveSafe], [10_000n - buyRisk.amountOut, 21_000n]);
});

test("spotPriceWad uses the price scale", () => {
  // 18/6 decimals: 1000 tokens of risk against 11.52 safe tokens is 0.01152 per risk token.
  const scale = 10n ** 30n;
  const reserves = { reserveRisk: 1000n * 10n ** 18n, reserveSafe: 11_520_000n };
  assert.equal(spotPriceWad(reserves, scale), 11_520_000_000_000_000n);
  assert.equal(spotPriceWad({ reserveRisk: 10n ** 21n, reserveSafe: 2n * 10n ** 21n }, 10n ** 18n), 2n * 10n ** 18n);
});

test("isqrt is the floor square root", () => {
  for (const n of [0n, 1n, 2n, 3n, 4n, 15n, 16n, 17n, 10n ** 40n, 10n ** 40n - 1n, 2n ** 200n + 12345n]) {
    const r = isqrt(n);
    assert.ok(r * r <= n && (r + 1n) * (r + 1n) > n, `isqrt(${n})`);
  }
});

// mulberry32: small seeded PRNG so failures are reproducible.
function prng(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomBigInt(next: () => number, min: number, max: number): bigint {
  return BigInt(min + Math.floor(next() * (max - min + 1)));
}

function reaches(params: SolveParams, tokenIn: "risk" | "safe", amountIn: bigint): "above" | "below" | "equal" {
  const after = spotPriceWad(applySwap(params, params.feeBps, tokenIn, amountIn), params.priceScale);
  return after > params.targetPriceWad ? "above" : after < params.targetPriceWad ? "below" : "equal";
}

test("solveSwapToPrice reaches the target minimally in both directions (seeded random cases)", () => {
  const next = prng(20261205);
  let buys = 0;
  let sells = 0;
  let nulls = 0;
  for (let i = 0; i < 600; i++) {
    const decimals = next() < 0.5 ? { risk: 18, safe: 6 } : { risk: 18, safe: 18 };
    const feeBps = next() < 0.5 ? 0n : 30n;
    const priceScale = 10n ** BigInt(18 + decimals.risk - decimals.safe);
    const riskWhole = randomBigInt(next, 1_000, 2_000_000_000);
    const priceMilli = randomBigInt(next, 1, 5_000_000); // 0.001 .. 5000 safe per risk
    const reserveRisk = riskWhole * 10n ** BigInt(decimals.risk);
    const reserveSafe = (riskWhole * priceMilli * 10n ** BigInt(decimals.safe)) / 1000n;
    if (reserveSafe === 0n) continue;
    const spot = spotPriceWad({ reserveRisk, reserveSafe }, priceScale);
    // Move between -60% and +150%, in ppm steps that include very small moves.
    const ppm = randomBigInt(next, -600_000, 1_500_000) / (next() < 0.3 ? 1000n : 1n);
    const target = (spot * (1_000_000n + ppm)) / 1_000_000n;
    if (target <= 0n) continue;

    const params: SolveParams = { reserveRisk, reserveSafe, feeBps, priceScale, targetPriceWad: target };
    const plan = solveSwapToPrice(params);
    if (spot === target) {
      assert.equal(plan, null);
      nulls++;
      continue;
    }
    assert.notEqual(plan, null);
    const { tokenIn, amountIn } = plan!;
    assert.ok(amountIn > 0n);
    const raise = spot < target;
    assert.equal(tokenIn, raise ? "safe" : "risk");
    raise ? buys++ : sells++;

    const hit = reaches(params, tokenIn, amountIn);
    const short = reaches(params, tokenIn, amountIn - 1n);
    if (raise) {
      assert.ok(hit === "above" || hit === "equal", `case ${i}: post-swap price must reach the target`);
      assert.equal(short, "below", `case ${i}: one unit less must be short`);
    } else {
      assert.ok(hit === "below" || hit === "equal", `case ${i}: post-swap price must reach the target`);
      assert.equal(short, "above", `case ${i}: one unit less must be short`);
    }
  }
  assert.ok(buys > 100 && sells > 100, `both directions exercised (buys=${buys}, sells=${sells}, nulls=${nulls})`);
});

test("solveSwapToPrice returns null when spot equals the target", () => {
  const reserves = { reserveRisk: 10n ** 24n, reserveSafe: 10n ** 12n };
  const scale = 10n ** 30n;
  const target = spotPriceWad(reserves, scale);
  assert.equal(solveSwapToPrice({ ...reserves, feeBps: 30n, priceScale: scale, targetPriceWad: target }), null);
});

test("solveSwapToPrice on a simple pool matches the closed form", () => {
  // 1:1 pool of 1e18 each, no fee. Doubling the price needs safe' = sqrt(2) * 1e18, so about 0.4142e18 in.
  const plan = solveSwapToPrice({ reserveRisk: 10n ** 18n, reserveSafe: 10n ** 18n, feeBps: 0n, priceScale: 10n ** 18n, targetPriceWad: 2n * 10n ** 18n });
  assert.equal(plan?.tokenIn, "safe");
  const approx = 414_213_562_373_095_049n;
  const diff = plan!.amountIn > approx ? plan!.amountIn - approx : approx - plan!.amountIn;
  assert.ok(diff < 10n, `amountIn ${plan!.amountIn} should be within a few units of ${approx}`);
});

test("solveSwapToPrice rejects invalid input", () => {
  const base = { reserveRisk: 10n, reserveSafe: 10n, feeBps: 0n, priceScale: 1n };
  assert.throws(() => solveSwapToPrice({ ...base, targetPriceWad: 0n }), /positive/);
  assert.throws(() => solveSwapToPrice({ ...base, reserveRisk: 0n, targetPriceWad: 1n }), /liquidity/);
});
