// Runs the CPPI simulator over real MON/USDT candles and writes results/backtest.json and .md.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DATA_DIR, RESULTS_DIR, iso, readCandles, utc } from "./common.ts";
import type { Candle } from "./common.ts";
import { constantMixBenchmark, holdBenchmark, realisedVolatility, simulate } from "./sim.ts";
import type { PathStats, PricePoint, SimParams, SimResult } from "./sim.ts";
import { pickWindows } from "./windows.ts";
import type { WindowDef } from "./windows.ts";

const FLOOR_PCT = 0.9;
const MULTIPLIERS = [2, 3, 4];
const BANDS = [0.005, 0.015, 0.03];
const FEE = 0.003;
const CHECKS: { label: string; seconds: number }[] = [
  { label: "1 day", seconds: 86400 },
  { label: "1 hour", seconds: 3600 },
  { label: "1 minute", seconds: 60 },
];
const SUBMINUTE_CHECKS: { label: string; seconds: number }[] = [
  { label: "10 seconds", seconds: 10 },
  { label: "1 second", seconds: 1 },
];

interface Run {
  dataset: string;
  multiplier: number;
  band: number;
  fee: number;
  checkLabel: string;
  checkSeconds: number;
  result: SimResult;
  hold: PathStats;
  constantMix: PathStats & { initialExposure: number };
}

interface WindowOut {
  name: string;
  rule: string;
  startTime: number;
  endTime: number;
  startUtc: string;
  endUtc: string;
  firstPointTime: number;
  lastPointTime: number;
  points: number;
  firstPrice: number;
  lastPrice: number;
  priceReturn: number;
  volatility: { perMinute: number; daily: number; annualised: number };
  worstDrops: { label: string; seconds: number; drop: number; from: number }[];
  runs: Run[];
  subMinuteRuns: Run[];
  subMinuteInfo: string | null;
}

function toPoints(candles: Candle[], start: number, end: number): PricePoint[] {
  const out: PricePoint[] = [];
  for (const c of candles) if (c.time >= start && c.time < end) out.push({ time: c.time, price: Number(c.close) });
  return out;
}

function runGrid(dataset: string, points: PricePoint[], checks: { label: string; seconds: number }[], fees: number[]): Run[] {
  const runs: Run[] = [];
  for (const fee of fees) {
    for (const multiplier of MULTIPLIERS) {
      for (const band of BANDS) {
        for (const check of checks) {
          const p: SimParams = { deposit: 100, floorPct: FLOOR_PCT, multiplier, band, fee, checkSeconds: check.seconds };
          runs.push({
            dataset,
            multiplier,
            band,
            fee,
            checkLabel: check.label,
            checkSeconds: check.seconds,
            result: simulate(points, p),
            hold: holdBenchmark(points, p),
            constantMix: constantMixBenchmark(points, p),
          });
        }
      }
    }
  }
  return runs;
}

const pct = (x: number, d = 2) => `${(x * 100).toFixed(d)}%`;
const num = (x: number, d = 2) => x.toFixed(d);

function runRow(r: Run): string {
  const s = r.result;
  return `| CPPI | ${r.multiplier}x | ${pct(r.band, 1)} | ${r.checkLabel} | ${num(s.finalValue)} | ${pct(s.totalReturn)} | ${num(s.minValue)} | ${num(s.minValueRatioToFloor, 3)} | ${s.belowFloor ? "yes" : "no"} | ${pct(s.maxDrawdown)} | ${s.rebalances} | ${num(s.turnover)} | ${num(s.feesPaid)} | ${num(s.finalCushion)} | ${pct(s.cashLockedFraction, 1)} |`;
}

function benchRow(label: string, mult: string, st: PathStats): string {
  return `| ${label} | ${mult} | - | - | ${num(st.finalValue)} | ${pct(st.totalReturn)} | ${num(st.minValue)} | ${num(st.minValueRatioToFloor, 3)} | ${st.belowFloor ? "yes" : "no"} | ${pct(st.maxDrawdown)} | 0 | 0.00 | - | - | - |`;
}

const TABLE_HEAD = [
  "| Strategy | Multiplier | Band | Check | Final value | Return | Min value | Min / floor | Below floor | Max drawdown | Rebalances | Turnover | Fees paid | Final cushion | Cash-locked |",
  "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
];

function table(runs: Run[], fee: number, bandFilter: number | null): string[] {
  const rows = [...TABLE_HEAD];
  const sel = runs.filter((r) => r.fee === fee && (bandFilter === null || r.band === bandFilter));
  for (const r of sel) rows.push(runRow(r));
  const first = sel[0]!;
  rows.push(benchRow("Buy and hold", "-", first.hold));
  for (const m of MULTIPLIERS) {
    const r = sel.find((x) => x.multiplier === m)!;
    rows.push(benchRow("Constant mix", `${m}x (${num(r.constantMix.initialExposure, 0)}% risk at start)`, r.constantMix));
  }
  return rows;
}

function summary(w: WindowOut): string {
  const main = w.runs.filter((r) => r.fee === FEE);
  const at = (m: number, band: number, check: number) => main.find((r) => r.multiplier === m && r.band === band && r.checkSeconds === check)!;
  const hold = main[0]!.hold;
  const parts: string[] = [];
  parts.push(
    `MON went from ${w.firstPrice} to ${w.lastPrice} (${pct(w.priceReturn)}), realised volatility ${pct(w.volatility.daily)} per day (${pct(w.volatility.annualised, 0)} annualised). Buy and hold ended at ${num(hold.finalValue)} (${pct(hold.totalReturn)}), lowest value ${num(hold.minValue)}, maximum drawdown ${pct(hold.maxDrawdown)}.`,
  );
  const cp = [2, 3, 4].map((m) => {
    const r = at(m, 0.015, 60);
    return `${m}x ended at ${num(r.result.finalValue)} (${pct(r.result.totalReturn)}), lowest ${num(r.result.minValue)}, ${r.result.rebalances} rebalances, fees ${num(r.result.feesPaid)}`;
  });
  parts.push(`With 1-minute checks, band 1.5% and fee 0.30%: ${cp.join("; ")}.`);
  const breached = main.filter((r) => r.result.belowFloor);
  if (breached.length === 0) {
    parts.push(`Value stayed at or above the floor of 90.00 in all ${main.length} runs with fee 0.30%.`);
  } else {
    const worst = breached.reduce((a, b) => (b.result.minValueRatioToFloor < a.result.minValueRatioToFloor ? b : a));
    const list = [...new Set(breached.map((r) => `${r.multiplier}x/${r.checkLabel}`))].join(", ");
    parts.push(
      `Value fell below the floor of 90.00 in ${breached.length} of ${main.length} runs with fee 0.30% (multiplier/check combinations: ${list}). The lowest value was ${num(worst.result.minValue)} (${num(worst.result.minValueRatioToFloor, 3)} of the floor) at ${worst.multiplier}x, band ${pct(worst.band, 1)}, ${worst.checkLabel} checks.`,
    );
  }
  const best = main.reduce((a, b) => (b.result.finalValue > a.result.finalValue ? b : a));
  const worstFinal = main.reduce((a, b) => (b.result.finalValue < a.result.finalValue ? b : a));
  parts.push(
    `Across the fee 0.30% runs the final value ranged from ${num(worstFinal.result.finalValue)} (${worstFinal.multiplier}x, band ${pct(worstFinal.band, 1)}, ${worstFinal.checkLabel}) to ${num(best.result.finalValue)} (${best.multiplier}x, band ${pct(best.band, 1)}, ${best.checkLabel}).`,
  );
  const free = w.runs.filter((r) => r.fee === 0);
  const pairDiffs = main.map((r) => {
    const f = free.find((x) => x.multiplier === r.multiplier && x.band === r.band && x.checkSeconds === r.checkSeconds)!;
    return f.result.finalValue - r.result.finalValue;
  });
  parts.push(`Final value with fee 0 minus final value with fee 0.30%, same parameters: ${num(Math.min(...pairDiffs))} to ${num(Math.max(...pairDiffs))} across the grid (a negative value means the fee-free run ended lower, because the fee changes which checks trigger trades).`);
  const locked = main.filter((r) => r.result.cashLockedFraction > 0);
  if (locked.length > 0) {
    const maxLocked = locked.reduce((a, b) => (b.result.cashLockedFraction > a.result.cashLockedFraction ? b : a));
    parts.push(`${locked.length} of ${main.length} runs spent time with zero exposure (up to ${pct(maxLocked.result.cashLockedFraction, 1)} of the window, ${maxLocked.multiplier}x, band ${pct(maxLocked.band, 1)}, ${maxLocked.checkLabel}); after the cushion is gone the position stays in the safe asset.`);
  } else {
    parts.push(`No run spent time with zero exposure.`);
  }
  const days = main.filter((r) => r.checkSeconds === 86400);
  const dayBreach = days.filter((r) => r.result.belowFloor).length;
  const minBreach = main.filter((r) => r.checkSeconds === 60 && r.result.belowFloor).length;
  parts.push(`Floor breaches: ${dayBreach} of ${days.length} runs with daily checks, ${minBreach} of ${main.filter((r) => r.checkSeconds === 60).length} runs with 1-minute checks.`);
  return parts.join(" ");
}

function main(): void {
  const csv = join(DATA_DIR, "mon-usd-1m.csv");
  if (!existsSync(csv)) throw new Error("run `node src/fetch.ts` first");
  mkdirSync(RESULTS_DIR, { recursive: true });
  const candles = readCandles(csv);
  const sec = readCandles(join(DATA_DIR, "mon-usd-1s-2026-11-23_25.csv"));
  const { windows, notes } = pickWindows(candles);
  const out: WindowOut[] = [];
  for (const def of windows) out.push(runWindow(def, candles, sec));

  const source = {
    exchange: "Bybit",
    symbol: "MONUSDT",
    market: "spot",
    interval: "1m",
    file: "data/mon-usd-1m.csv",
    firstCandle: iso(candles[0]!.time),
    lastCandle: iso(candles[candles.length - 1]!.time),
    candles: candles.length,
    detail: "data/SOURCES.md",
  };
  const assumptions = {
    deposit: 100,
    floorPct: FLOOR_PCT,
    multipliers: MULTIPLIERS,
    bands: BANDS,
    fee: FEE,
    checkIntervals: CHECKS.map((c) => c.label),
    pricing: "Each candle's close is the price at the candle's start time label. At a check the decision and the execution both use that close. The on-chain system uses a roughly 10-block average price and a constant-product pool with price impact; this simulation does not.",
    checkRule: "A check happens at the first point and at every point whose unix time is a multiple of the check interval (UTC aligned).",
    rebalances: "count of trades including the initial entry; turnover is traded value / initial deposit including the initial entry",
    benchmarks: "Buy and hold swaps the whole deposit at the first price and pays the same fee as the run it sits beside. Constant mix buys the initial exposure the CPPI position takes at the first price (same fee) and never trades again.",
    windowSearch: notes,
  };
  writeFileSync(join(RESULTS_DIR, "backtest.json"), JSON.stringify({ source, assumptions, windows: out }, null, 2) + "\n");

  const md: string[] = [];
  md.push("# Backtest of the Vestroia CPPI rule on real MON/USDT prices", "");
  md.push(`Data: Bybit spot MONUSDT 1-minute candles, ${source.firstCandle} to ${source.lastCandle}, ${source.candles} candles (see data/SOURCES.md). Deposit 100 in the safe asset, floor 90, fee 0.30% per trade unless stated, band as a share of position value.`, "");
  md.push("Simplifications: the position is checked only at multiples of the check interval; at a check, decision and execution both use that candle's close. The on-chain system uses a roughly 10-block average price and a pool with price impact; this simulation has neither, and it has no execution delay. Buy and hold and constant mix pay the same entry fee as the run beside them. Rebalances and turnover include the initial entry.", "");
  md.push("Window search: " + notes.join(" "), "");
  for (const w of out) {
    md.push(`## Window: ${w.name}`, "");
    md.push(`- Bounds: ${w.startUtc} to ${w.endUtc} (end exclusive), unix ${w.startTime} to ${w.endTime}.`);
    md.push(`- Rule: ${w.rule}.`);
    md.push(`- Points: ${w.points} one-minute closes, first ${w.firstPrice}, last ${w.lastPrice}.`);
    md.push(`- Realised volatility of 1-minute log returns: ${pct(w.volatility.perMinute, 4)} per minute, ${pct(w.volatility.daily)} per day, ${pct(w.volatility.annualised, 0)} annualised.`);
    md.push(`- Largest fall between consecutive checks (a fall above 1 / multiplier breaches the floor: 50% at 2x, 33.3% at 3x, 25% at 4x): ${w.worstDrops.map((d) => `${pct(d.drop)} over one ${d.label.replace("1 ", "")} step (from ${iso(d.from)})`).join("; ")}.`, "");
    md.push("### What this shows", "", summary(w), "");
    md.push("### Fee 0.30%", "", ...table(w.runs, FEE, null), "");
    md.push("### Fee 0 (band 1.5% only, to separate the cost of fees from the cost of the strategy)", "", ...table(w.runs, 0, 0.015), "");
    if (w.subMinuteRuns.length > 0) {
      md.push(`### Sub-minute checks (${w.subMinuteInfo}), fee 0.30%`, "", ...table(w.subMinuteRuns, FEE, null), "");
    }
  }
  writeFileSync(join(RESULTS_DIR, "backtest.md"), md.join("\n"));
  verify(out);
  console.log(`wrote results/backtest.json and results/backtest.md (${out.length} windows)`);
  for (const w of out) console.log(`${w.name}: ${w.startUtc} to ${w.endUtc}, ${w.points} points, return ${pct(w.priceReturn)}, vol/day ${pct(w.volatility.daily)}`);
}

/** Largest fall of the price between two consecutive check times (points on multiples of `seconds`). */
function worstDrop(points: PricePoint[], seconds: number, label: string): { label: string; seconds: number; drop: number; from: number } {
  let prev: PricePoint | undefined;
  let drop = 0;
  let from = points[0]!.time;
  for (let i = 0; i < points.length; i++) {
    const pt = points[i]!;
    if (i !== 0 && pt.time % seconds !== 0) continue;
    if (prev && 1 - pt.price / prev.price > drop) {
      drop = 1 - pt.price / prev.price;
      from = prev.time;
    }
    prev = pt;
  }
  return { label, seconds, drop, from };
}

function runWindow(def: WindowDef, candles: Candle[], sec: Candle[]): WindowOut {
  const points = toPoints(candles, def.startTime, def.endTime);
  if (points.length < 2) throw new Error(`window ${def.name} has no data`);
  const vol = realisedVolatility(points);
  const runs = [...runGrid("1m candles", points, CHECKS, [FEE]), ...runGrid("1m candles", points, CHECKS, [0])];
  let subMinuteRuns: Run[] = [];
  let subMinuteInfo: string | null = null;
  if (def.name === "unlock-day") {
    const sp = toPoints(sec, def.startTime, def.endTime);
    if (sp.length > 1) {
      subMinuteRuns = runGrid("1s trade-derived", sp, SUBMINUTE_CHECKS, [FEE]);
      subMinuteInfo = `${sp.length} seconds with at least one trade from Bybit tick trades, first ${iso(sp[0]!.time)}; seconds without a trade are absent and a check happens only at a second that has a trade`;
    }
  }
  return {
    name: def.name,
    rule: def.rule,
    startTime: def.startTime,
    endTime: def.endTime,
    startUtc: iso(def.startTime),
    endUtc: iso(def.endTime),
    firstPointTime: points[0]!.time,
    lastPointTime: points[points.length - 1]!.time,
    points: points.length,
    firstPrice: points[0]!.price,
    lastPrice: points[points.length - 1]!.price,
    priceReturn: points[points.length - 1]!.price / points[0]!.price - 1,
    volatility: { perMinute: vol.perStep, daily: vol.daily, annualised: vol.annualised },
    worstDrops: CHECKS.map((c) => worstDrop(points, c.seconds, c.label)),
    runs,
    subMinuteRuns,
    subMinuteInfo,
  };
}

/** Re-reads both files and checks that every run in the markdown tables matches the JSON. */
function verify(out: WindowOut[]): void {
  const json = JSON.parse(readFileSync(join(RESULTS_DIR, "backtest.json"), "utf8")) as { windows: WindowOut[] };
  const md = readFileSync(join(RESULTS_DIR, "backtest.md"), "utf8");
  let checked = 0;
  for (const w of json.windows) {
    const section = md.split(`## Window: ${w.name}`)[1]!.split("\n## Window:")[0]!;
    for (const r of [...w.runs.filter((x) => x.fee === FEE || x.band === 0.015), ...w.subMinuteRuns]) {
      const row = runRow(r);
      if (!section.includes(row)) throw new Error(`markdown row missing for ${w.name} ${r.multiplier}x ${r.band} ${r.checkLabel} fee ${r.fee}`);
      checked++;
    }
  }
  if (utc("2026-11-12T00:00:00Z") !== out.find((w) => w.name === "crash")!.startTime) throw new Error("crash window moved");
  console.log(`verified ${checked} markdown rows against backtest.json`);
}

main();
