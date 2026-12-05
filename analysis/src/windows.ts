// Window selection by explicit rules on the real 1-minute data.
import { iso, utc } from "./common.ts";
import type { Candle } from "./common.ts";

export interface WindowDef {
  name: string;
  rule: string;
  startTime: number; // inclusive, unix seconds
  endTime: number; // exclusive
}

const DAY = 86400;
const FOURTEEN = 14 * DAY;
/** Launch day (2025-11-24) is excluded from the searched windows: it contains the listing auction. */
export const SEARCH_FROM = utc("2025-11-25T00:00:00Z");

export interface Candidate {
  startTime: number;
  ret: number;
  vol: number; // standard deviation of 1m log returns, per minute
}

/** All 14-day windows starting on a whole UTC hour, with return and 1m realised volatility. */
export function candidates(candles: Candle[]): Candidate[] {
  const n = candles.length;
  const index = new Map<number, number>();
  const price: number[] = [];
  for (let i = 0; i < n; i++) {
    index.set(candles[i]!.time, i);
    price.push(Number(candles[i]!.close));
  }
  // prefix sums over consecutive 1m log returns (r[i] is the return into candle i)
  const s1 = new Float64Array(n + 1);
  const s2 = new Float64Array(n + 1);
  for (let i = 1; i < n; i++) {
    const r = Math.log(price[i]! / price[i - 1]!);
    s1[i + 1] = s1[i]! + r;
    s2[i + 1] = s2[i]! + r * r;
  }
  const out: Candidate[] = [];
  const last = candles[n - 1]!.time;
  for (let t = Math.ceil(SEARCH_FROM / 3600) * 3600; t + FOURTEEN <= last + 60; t += 3600) {
    const a = index.get(t);
    const b = index.get(t + FOURTEEN - 60); // last candle inside [t, t + 14d)
    if (a === undefined || b === undefined || b - a !== FOURTEEN / 60 - 1) continue; // gap inside: skip
    const m = b - a; // number of returns
    const sum = s1[b + 1]! - s1[a + 1]!;
    const sq = s2[b + 1]! - s2[a + 1]!;
    const variance = (sq - (sum * sum) / m) / (m - 1);
    out.push({ startTime: t, ret: price[b]! / price[a]! - 1, vol: Math.sqrt(Math.max(variance, 0)) });
  }
  return out;
}

/** Window of `lengthSec` (whole-minute start, inside [from, to]) with the most negative return of the 1m closes. */
function worstWindow(candles: Candle[], lengthSec: number, from: number, to: number): { startTime: number; ret: number } {
  const byTime = new Map<number, number>();
  for (const c of candles) byTime.set(c.time, Number(c.close));
  let best = { startTime: from, ret: Infinity };
  for (let s = from; s + lengthSec <= to; s += 60) {
    const a = byTime.get(s);
    const b = byTime.get(s + lengthSec - 60);
    if (a === undefined || b === undefined) continue;
    const ret = b / a - 1;
    if (ret < best.ret) best = { startTime: s, ret };
  }
  return best;
}

export function pickWindows(candles: Candle[]): { windows: WindowDef[]; notes: string[] } {
  const cands = candidates(candles);
  const notes: string[] = [];
  const rally = cands.reduce((a, b) => (b.ret > a.ret ? b : a));
  const chopPool = cands.filter((c) => Math.abs(c.ret) < 0.05);
  const chop = chopPool.reduce((a, b) => (b.vol > a.vol ? b : a));
  notes.push(`${cands.length} candidate 14-day windows (start on a whole UTC hour, start >= ${iso(SEARCH_FROM)}); ${chopPool.length} of them have an absolute return below 5%.`);
  const unlockFrom = utc("2026-11-23T00:00:00Z");
  const unlockTo = utc("2026-11-25T00:00:00Z");
  const w8 = worstWindow(candles, 8 * 3600, unlockFrom, unlockTo);
  const w4 = worstWindow(candles, 4 * 3600, unlockFrom, unlockTo);
  const opening = candles[0]!;
  const lastC = candles[candles.length - 1]!;
  const windows: WindowDef[] = [
    {
      name: "crash",
      rule: "fixed: 2026-11-12 00:00 to 2026-11-26 00:00 UTC, the run-up to and aftermath of the 2026-11-24 token unlock",
      startTime: utc("2026-11-12T00:00:00Z"),
      endTime: utc("2026-11-26T00:00:00Z"),
    },
    {
      name: "unlock-day",
      rule: "fixed: 2026-11-23 00:00 to 2026-11-25 00:00 UTC",
      startTime: utc("2026-11-23T00:00:00Z"),
      endTime: utc("2026-11-25T00:00:00Z"),
    },
    {
      name: "unlock-crash-8h",
      rule: `the 8-hour window (whole-minute start) inside 2026-11-23 00:00 to 2026-11-25 00:00 UTC with the most negative return of the 1m closes; return ${(w8.ret * 100).toFixed(2)}%`,
      startTime: w8.startTime,
      endTime: w8.startTime + 8 * 3600,
    },
    {
      name: "unlock-crash-4h",
      rule: `the 4-hour window (whole-minute start) inside 2026-11-23 00:00 to 2026-11-25 00:00 UTC with the most negative return of the 1m closes; return ${(w4.ret * 100).toFixed(2)}%`,
      startTime: w4.startTime,
      endTime: w4.startTime + 4 * 3600,
    },
    {
      name: "rally",
      rule: `the 14-day window (start on a whole UTC hour, start >= ${iso(SEARCH_FROM)}, i.e. launch day excluded) with the highest return; return ${(rally.ret * 100).toFixed(2)}%`,
      startTime: rally.startTime,
      endTime: rally.startTime + FOURTEEN,
    },
    {
      name: "chop",
      rule: `among 14-day windows (same candidates) with absolute return below 5%, the one with the highest realised volatility; return ${(chop.ret * 100).toFixed(2)}%, 1m volatility ${(chop.vol * 100).toFixed(4)}% per minute`,
      startTime: chop.startTime,
      endTime: chop.startTime + FOURTEEN,
    },
    {
      name: "full",
      rule: "the whole 1-minute history in data/mon-usd-1m.csv (the opening point is the close of the earliest candle after the listing, 2025-11-24 15:00 UTC; the 0.005 auction open is not used)",
      startTime: opening.time,
      endTime: lastC.time + 60,
    },
  ];
  return { windows, notes };
}
