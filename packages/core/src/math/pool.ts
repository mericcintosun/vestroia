// Exact bigint mirror of ConstantProductPool. Every division truncates, as in Solidity.

export const BPS = 10_000n;

export type Token = "risk" | "safe";

export interface Reserves {
  reserveRisk: bigint;
  reserveSafe: bigint;
}

export interface SwapResult extends Reserves {
  amountOut: bigint;
}

export interface SwapPlan {
  tokenIn: Token;
  amountIn: bigint;
}

export function getAmountOut(amountIn: bigint, reserveIn: bigint, reserveOut: bigint, feeBps: bigint): bigint {
  const amountInAfterFee = amountIn * (BPS - feeBps);
  return (amountInAfterFee * reserveOut) / (reserveIn * BPS + amountInAfterFee);
}

export function spotPriceWad(reserves: Reserves, priceScale: bigint): bigint {
  return (reserves.reserveSafe * priceScale) / reserves.reserveRisk;
}

export function applySwap(reserves: Reserves, feeBps: bigint, tokenIn: Token, amountIn: bigint): SwapResult {
  if (tokenIn === "risk") {
    const amountOut = getAmountOut(amountIn, reserves.reserveRisk, reserves.reserveSafe, feeBps);
    return {
      reserveRisk: reserves.reserveRisk + amountIn,
      reserveSafe: reserves.reserveSafe - amountOut,
      amountOut,
    };
  }
  const amountOut = getAmountOut(amountIn, reserves.reserveSafe, reserves.reserveRisk, feeBps);
  return {
    reserveRisk: reserves.reserveRisk - amountOut,
    reserveSafe: reserves.reserveSafe + amountIn,
    amountOut,
  };
}

export function isqrt(value: bigint): bigint {
  if (value < 0n) throw new Error("isqrt of a negative number");
  if (value < 2n) return value;
  let x = 1n << BigInt((value.toString(2).length + 1) >> 1);
  for (;;) {
    const next = (x + value / x) >> 1n;
    if (next >= x) return x;
    x = next;
  }
}

export interface SolveParams extends Reserves {
  feeBps: bigint;
  priceScale: bigint;
  targetPriceWad: bigint;
}

/**
 * Smallest swap whose post-swap spot price is on the target side of it (at or above it when
 * buying risk, at or below it when selling). Returns null when the spot already equals the target.
 *
 * The post-swap price is monotone in the input, so after a closed-form seed (which ignores the
 * integer truncations) an exact bisection on `applySwap` pins the minimum.
 */
export function solveSwapToPrice(params: SolveParams): SwapPlan | null {
  const { reserveRisk, reserveSafe, feeBps, priceScale, targetPriceWad } = params;
  if (targetPriceWad <= 0n) throw new Error("target price must be positive");
  if (reserveRisk <= 0n || reserveSafe <= 0n) throw new Error("pool has no liquidity");
  const reserves = { reserveRisk, reserveSafe };
  const spot = spotPriceWad(reserves, priceScale);
  if (spot === targetPriceWad) return null;

  const raisePrice = spot < targetPriceWad;
  const tokenIn: Token = raisePrice ? "safe" : "risk";
  const reached = (amountIn: bigint): boolean => {
    const after = spotPriceWad(applySwap(reserves, feeBps, tokenIn, amountIn), priceScale);
    return raisePrice ? after >= targetPriceWad : after <= targetPriceWad;
  };

  const seed = seedAmountIn(params, raisePrice);
  let low: bigint; // known not to reach the target
  let high: bigint; // known to reach it
  if (reached(seed)) {
    high = seed;
    low = 0n;
    for (let step = 1n; step < seed; step *= 2n) {
      const probe = seed - step;
      if (!reached(probe)) {
        low = probe;
        break;
      }
      high = probe;
    }
  } else {
    low = seed;
    high = seed > 0n ? seed * 2n : 1n;
    while (!reached(high)) {
      low = high;
      high *= 2n;
      if (high > 1n << 200n) throw new Error("target price is unreachable");
    }
  }

  while (high - low > 1n) {
    const mid = (low + high) >> 1n;
    if (reached(mid)) high = mid;
    else low = mid;
  }
  return { tokenIn, amountIn: high };
}

// Without fees and truncation the post-swap invariant gives
//   buying risk:  safe' = sqrt(k * target / scale),  input = safe' - safe
//   selling risk: risk' = sqrt(k * scale / target),  input = risk' - risk
// and the fee grosses the input up by 10_000 / (10_000 - feeBps).
function seedAmountIn(params: SolveParams, raisePrice: boolean): bigint {
  const { reserveRisk, reserveSafe, feeBps, priceScale, targetPriceWad } = params;
  const k = reserveRisk * reserveSafe;
  const reachedReserve = raisePrice ? isqrt((k * targetPriceWad) / priceScale) : isqrt((k * priceScale) / targetPriceWad);
  const current = raisePrice ? reserveSafe : reserveRisk;
  const net = reachedReserve > current ? reachedReserve - current : 0n;
  return (net * BPS) / (BPS - feeBps);
}
