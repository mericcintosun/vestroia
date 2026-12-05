// Runs the CPPI simulator over real MON/USDT data and writes results/backtest.{json,md} and results/summary.json.
// Reads only committed files: data/mon-usd-1m.csv and data/ticks-2026-11-23_25.csv.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DATA_DIR, RESULTS_DIR, iso, readCandles } from "./common.ts";
import type { Candle } from "./common.ts";
import { ceilPct2, floorTo1, maxMultiplier, worstFall } from "./gaps.ts";
import { constantMixBenchmark, holdBenchmark, minuteChecks, realisedVolatility, sampledChecks, simulate } from "./sim.ts";
import type { PathStats, PricePoint, SimParams, SimResult } from "./sim.ts";
import { pickWindows } from "./windows.ts";
import type { WindowDef } from "./windows.ts";

const FLOOR_PCT = 0.9;
const MULTIPLIERS = [2, 3, 4, 5, 8, 10];
const BANDS_BPS = [200, 500, 1000];
const HEADLINE_BAND = 500;
const FEES_BPS = [30, 5];
const HEADLINE_FEE = 30;
const BLOCK_TIME_MS = 301;
const GAP_BAND = 0.05;
const TICK_FILE = "ticks-2026-11-23_25.csv";

interface Interval {
  label: string;
  seconds: number;
}
const MIN_INTERVALS: Interval[] = [
  { label: "1 day", seconds: 86400 },
  { label: "1 hour", seconds: 3600 },
  { label: "1 minute", seconds: 60 },
];
const SUB_INTERVALS: Interval[] = [
  { label: "0.3 s", seconds: 0.3 },
  { label: "1 s", seconds: 1 },
  { label: "12 s", seconds: 12 },
];
const ALL_INTERVALS: Interval[] = [SUB_INTERVALS[0]!, SUB_INTERVALS[1]!, SUB_INTERVALS[2]!, MIN_INTERVALS[2]!, MIN_INTERVALS[1]!, MIN_INTERVALS[0]!];
const TICK_WINDOWS = new Set(["unlock-day", "unlock-crash-8h", "unlock-crash-4h"]);

interface Run {
  dataset: string;
  multiplier: number;
  bandBps: number;
  feeBps: number;
  intervalLabel: string;
  intervalSeconds: number;
  result: SimResult;
  hold: PathStats;
  constantMix: PathStats & { initialExposure: number };
}

interface WindowFall {
  label: string;
  seconds: number;
  dataset: string;
  fall: number;
  from: number;
}

interface WindowOut {
  name: string;
  rule: string;
  startTime: number;
  endTime: number;
  startUtc: string;
  endUtc: string;
  points: number;
  tickPoints: number;
  startPrice: number;
  endPrice: number;
  priceReturn: number;
  volatility: { perMinute: number; daily: number; annualised: number };
  worstFalls: WindowFall[];
  runs: Run[];
}

interface Ticks {
  ms: number[];
  price: number[];
}

function readTicks(): Ticks {
  const lines = readFileSync(join(DATA_DIR, TICK_FILE), "utf8").split("\n").filter((l) => l.length > 0);
  const ms: number[] = [];
  const price: number[] = [];
  for (let i = 1; i < lines.length; i++) {
    const f = lines[i]!.split(",");
    ms.push(Number(f[0]));
    price.push(Number(f[1]));
  }
  return { ms, price };
}

function toPath(candles: Candle[], start: number, end: number): PricePoint[] {
  const out: PricePoint[] = [];
  for (const c of candles) if (c.time >= start && c.time < end) out.push({ time: c.time, price: Number(c.close) });
  return out;
}

function tickSlice(t: Ticks, start: number, end: number): { ms: number[]; path: PricePoint[] } {
  const ms: number[] = [];
  const path: PricePoint[] = [];
  for (let i = 0; i < t.ms.length; i++) {
    if (t.ms[i]! >= start * 1000 && t.ms[i]! < end * 1000) {
      ms.push(t.ms[i]!);
      path.push({ time: t.ms[i]! / 1000, price: t.price[i]! });
    }
  }
  return { ms, path };
}

function grid(dataset: string, path: PricePoint[], intervals: Interval[], checksFor: (i: Interval) => number[]): Run[] {
  const runs: Run[] = [];
  for (const iv of intervals) {
    const checks = checksFor(iv);
    for (const feeBps of FEES_BPS) {
      for (const multiplier of MULTIPLIERS) {
        for (const bandBps of BANDS_BPS) {
          const p: SimParams = { deposit: 100, floorPct: FLOOR_PCT, multiplier, bandBps, feeBps };
          runs.push({
            dataset,
            multiplier,
            bandBps,
            feeBps,
            intervalLabel: iv.label,
            intervalSeconds: iv.seconds,
            result: simulate(path, checks, p),
            hold: holdBenchmark(path, p),
            constantMix: constantMixBenchmark(path, p),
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
  return `| CPPI | ${r.multiplier}x | ${r.bandBps} | ${r.intervalLabel} | ${num(s.finalValue)} | ${pct(s.totalReturn)} | ${num(s.minValue)} | ${num(s.minValueRatioToFloor, 3)} | ${s.belowFloor ? "yes" : "no"} | ${pct(s.maxDrawdown)} | ${s.rebalances} | ${num(s.turnover)} | ${num(s.feesPaid)} | ${num(s.finalCushion)} | ${pct(s.cashLockedFraction, 1)} |`;
}

function benchRow(label: string, mult: string, st: PathStats): string {
  return `| ${label} | ${mult} | - | - | ${num(st.finalValue)} | ${pct(st.totalReturn)} | ${num(st.minValue)} | ${num(st.minValueRatioToFloor, 3)} | ${st.belowFloor ? "yes" : "no"} | ${pct(st.maxDrawdown)} | 0 | 0.00 | - | - | - |`;
}

const TABLE_HEAD = [
  "| Strategy | Multiplier | Band (bps) | Check | Final value | Return | Min value | Min / floor | Below floor | Max drawdown | Rebalances | Turnover | Fees paid | Final cushion | Cash-locked |",
  "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
];

function selection(runs: Run[], feeBps: number, bands: number[]): Run[] {
  return runs.filter((r) => r.feeBps === feeBps && bands.includes(r.bandBps));
}

function table(runs: Run[], feeBps: number, bands: number[]): { lines: string[]; rows: string[] } {
  const sel = selection(runs, feeBps, bands);
  const rows = sel.map(runRow);
  const lines = [...TABLE_HEAD, ...rows];
  const head = sel[0]!;
  lines.push(benchRow("Buy and hold", "-", head.hold));
  for (const m of MULTIPLIERS) {
    const r = sel.find((x) => x.multiplier === m)!;
    lines.push(benchRow("Constant mix", `${m}x (${num(r.constantMix.initialExposure, 0)}% in MON at start)`, r.constantMix));
  }
  return { lines, rows };
}

function summary(w: WindowOut): string {
  const main = selection(w.runs, HEADLINE_FEE, [HEADLINE_BAND]);
  const at = (m: number, sec: number) => main.find((r) => r.multiplier === m && r.intervalSeconds === sec)!;
  const hold = main[0]!.hold;
  const parts: string[] = [];
  parts.push(`MON went from ${w.startPrice} to ${w.endPrice} (${pct(w.priceReturn)}), realised volatility ${pct(w.volatility.daily)} per day (${pct(w.volatility.annualised, 0)} annualised). Buy and hold ended at ${num(hold.finalValue)} (${pct(hold.totalReturn)}), lowest value ${num(hold.minValue)}, maximum drawdown ${pct(hold.maxDrawdown)}.`);
  const cp = [3, 4, 5, 8, 10].map((m) => {
    const r = at(m, 60);
    return `${m}x ended at ${num(r.result.finalValue)} (${pct(r.result.totalReturn)}), lowest ${num(r.result.minValue)}, ${r.result.rebalances} rebalances, fees ${num(r.result.feesPaid)}`;
  });
  parts.push(`With 1-minute checks, band 500 bps and fee 30 bps: ${cp.join("; ")}.`);
  const breached = main.filter((r) => r.result.belowFloor);
  if (breached.length === 0) {
    parts.push(`Value stayed at or above the floor of 90.00 in all ${main.length} runs at band 500 bps and fee 30 bps.`);
  } else {
    const worst = breached.reduce((a, b) => (b.result.minValueRatioToFloor < a.result.minValueRatioToFloor ? b : a));
    const byM = MULTIPLIERS.map((m) => `${m}x: ${breached.filter((r) => r.multiplier === m).length} of ${main.filter((r) => r.multiplier === m).length}`).join(", ");
    parts.push(`Value fell below the floor of 90.00 in ${breached.length} of ${main.length} runs at band 500 bps and fee 30 bps (by multiplier: ${byM}). The lowest value was ${num(worst.result.minValue)} (${num(worst.result.minValueRatioToFloor, 3)} of the floor) at ${worst.multiplier}x, ${worst.intervalLabel} checks.`);
  }
  const falls = w.worstFalls.map((f) => `${pct(f.fall)} over ${f.label}`).join(", ");
  parts.push(`Largest fall over one check interval inside the window (rolling start): ${falls}. A multiplier m survives a fall r between two checks only if m * (1 + band) * (r + fee * (1 - r)) is at most 1.`);
  const best = main.reduce((a, b) => (b.result.finalValue > a.result.finalValue ? b : a));
  const worstFinal = main.reduce((a, b) => (b.result.finalValue < a.result.finalValue ? b : a));
  parts.push(`Final value ranged from ${num(worstFinal.result.finalValue)} (${worstFinal.multiplier}x, ${worstFinal.intervalLabel}) to ${num(best.result.finalValue)} (${best.multiplier}x, ${best.intervalLabel}).`);
  const diffs = main.map((r) => {
    const f5 = w.runs.find((x) => x.feeBps === 5 && x.multiplier === r.multiplier && x.bandBps === r.bandBps && x.intervalSeconds === r.intervalSeconds)!;
    return f5.result.finalValue - r.result.finalValue;
  });
  parts.push(`Final value at fee 5 bps minus final value at fee 30 bps, same parameters: ${num(Math.min(...diffs))} to ${num(Math.max(...diffs))}.`);
  const locked = main.filter((r) => r.result.cashLockedFraction > 0);
  if (locked.length > 0) {
    const m = locked.reduce((a, b) => (b.result.cashLockedFraction > a.result.cashLockedFraction ? b : a));
    parts.push(`${locked.length} of ${main.length} runs spent time with zero exposure (up to ${pct(m.result.cashLockedFraction, 1)} of the window, ${m.multiplier}x, ${m.intervalLabel}); after the cushion is gone the position stays in the safe asset.`);
  } else {
    parts.push("No run spent time with zero exposure.");
  }
  return parts.join(" ");
}

interface GapRow {
  label: string;
  seconds: number;
  dataset: string;
  worstFall: number;
  worstFallPct: number;
  worstFallAt: string;
  worstFallEnd: string;
  maxMultiplierFee30: number;
  maxMultiplierFee5: number;
}

function gapRow(label: string, seconds: number, dataset: string, f: { fall: number; startMs: number; endMs: number }): GapRow {
  return {
    label,
    seconds,
    dataset,
    worstFall: f.fall,
    worstFallPct: ceilPct2(f.fall),
    worstFallAt: new Date(f.startMs).toISOString(),
    worstFallEnd: new Date(f.endMs).toISOString(),
    maxMultiplierFee30: floorTo1(maxMultiplier(f.fall, GAP_BAND, 0.003)),
    maxMultiplierFee5: floorTo1(maxMultiplier(f.fall, GAP_BAND, 0.0005)),
  };
}

function main(): void {
  const csv = join(DATA_DIR, "mon-usd-1m.csv");
  if (!existsSync(csv) || !existsSync(join(DATA_DIR, TICK_FILE))) throw new Error("data files missing; run `node src/fetch.ts`");
  mkdirSync(RESULTS_DIR, { recursive: true });
  const candles = readCandles(csv);
  const ticks = readTicks();
  const { windows, notes } = pickWindows(candles);
  const tickRange = `${new Date(ticks.ms[0]!).toISOString()} to ${new Date(ticks.ms[ticks.ms.length - 1]!).toISOString()}`;
  const candleRange = `${iso(candles[0]!.time)} to ${iso(candles[candles.length - 1]!.time)}`;

  // gap table
  const tickDataset = `ticks ${tickRange}`;
  const minDataset = `1m closes ${candleRange}`;
  const gapTable: GapRow[] = [];
  for (const iv of ALL_INTERVALS) {
    const f = worstFall(ticks.ms, ticks.price, iv.seconds * 1000);
    if (f) gapTable.push(gapRow(iv.label, iv.seconds, tickDataset, f));
  }
  const cMs = candles.map((c) => c.time * 1000);
  const cPx = candles.map((c) => Number(c.close));
  for (const iv of MIN_INTERVALS.slice().reverse()) {
    const f = worstFall(cMs, cPx, iv.seconds * 1000);
    if (f) gapTable.push(gapRow(iv.label, iv.seconds, minDataset, f));
  }

  const out: WindowOut[] = [];
  for (const def of windows) out.push(runWindow(def, candles, ticks));

  const source = {
    exchange: "Bybit",
    symbol: "MONUSDT",
    market: "spot",
    url: "https://api.bybit.com/v5/market/kline?category=spot&symbol=MONUSDT&interval=1",
    tradesUrl: "https://public.bybit.com/spot/MONUSDT/MONUSDT_<date>.csv.gz",
    candleFile: "data/mon-usd-1m.csv",
    tickFile: `data/${TICK_FILE}`,
    candleRange,
    candles: candles.length,
    tickRange,
    ticks: ticks.ms.length,
    detail: "data/SOURCES.md",
  };
  const generatedAt = new Date().toISOString().replace(/\.\d+Z$/, "Z");
  const assumptions = {
    deposit: 100,
    floorPct: FLOOR_PCT,
    multipliers: MULTIPLIERS,
    bandsBps: BANDS_BPS,
    headline: { bandBps: HEADLINE_BAND, feeBps: HEADLINE_FEE, multiplier: 4 },
    feesBps: FEES_BPS,
    intervals: ALL_INTERVALS,
    blockTimeMs: BLOCK_TIME_MS,
    rule: "contracts/src/libraries/CppiMath.sol plan(): the band is a share of the target exposure",
    windowSearch: notes,
  };
  writeFileSync(join(RESULTS_DIR, "backtest.json"), JSON.stringify({ generatedAt, source, assumptions, gapTable, windows: out }, null, 2) + "\n");

  const summaryRuns = [];
  for (const w of out) {
    for (const r of w.runs) {
      if (r.bandBps !== HEADLINE_BAND) continue;
      summaryRuns.push({
        window: w.name,
        multiplier: r.multiplier,
        intervalSeconds: r.intervalSeconds,
        bandBps: r.bandBps,
        feeBps: r.feeBps,
        hold: round(r.hold.finalValue, 4),
        final: round(r.result.finalValue, 4),
        min: round(r.result.minValue, 4),
        minOverFloor: round(r.result.minValueRatioToFloor, 5),
        breached: r.result.belowFloor,
        rebalances: r.result.rebalances,
        feesPaid: round(r.result.feesPaid, 4),
      });
    }
  }
  writeFileSync(
    join(RESULTS_DIR, "summary.json"),
    JSON.stringify(
      {
        generatedAt,
        source: { exchange: source.exchange, symbol: source.symbol, url: source.url },
        blockTimeMs: BLOCK_TIME_MS,
        headline: { bandBps: HEADLINE_BAND, feeBps: HEADLINE_FEE },
        gapTable: gapTable.map((g) => ({
          label: g.label,
          seconds: g.seconds,
          dataset: g.dataset,
          worstFallPct: g.worstFallPct,
          worstFallAt: g.worstFallAt,
          maxMultiplierFee30: g.maxMultiplierFee30,
          maxMultiplierFee5: g.maxMultiplierFee5,
        })),
        runs: summaryRuns,
      },
      null,
      1,
    ) + "\n",
  );

  const md: string[] = [];
  md.push("# Backtest of the Vestroia CPPI rule on real MON/USDT prices", "");
  md.push(`Generated ${generatedAt}. Deposit 100 in the safe asset, floor 90. Multipliers ${MULTIPLIERS.join(", ")}; band 200, 500 and 1000 bps of the target exposure (headline 500); pool fee 30 and 5 bps (headline 30).`, "");
  md.push("## Method and limits", "");
  md.push("- Rule: `contracts/src/libraries/CppiMath.sol` `plan`, in floating point. Target exposure E* = min(m * cushion, value). Trade when |E - E*| * 10000 >= bandBps * E*; sell everything when E* is zero and E is positive. Sales convert the excess to risk units (capped at the balance); purchases spend min(shortfall, safe balance). The pool fee is charged on the traded value.");
  md.push(`- Data: Bybit spot MONUSDT. 1-minute candle closes, ${candleRange}, ${candles.length} candles. Trade ticks (millisecond timestamps, ${ticks.ms.length} trades) for ${tickRange}. See data/SOURCES.md.`);
  md.push("- Check intervals: 0.3 s (one Monad block, measured at 301 ms), 1 s, 12 s (one Ethereum block), 1 minute, 1 hour, 1 day. Intervals of 1 minute and longer use the 1-minute closes: a check happens at the opening point and at every point whose UTC time is a multiple of the interval. Intervals below 1 minute exist only on the tick window (2026-11-23 to 2026-11-25) and use the trade ticks: a check happens at the opening tick and at every multiple of the interval since the epoch, and the price at a check is the last trade at or before that time.");
  md.push("- Execution: the decision and the trade both happen at the price seen at the check. There is no TWAP lag, no pool price impact, no slippage and no delay between decision and trade. The on-chain system has a roughly 10-block average price and a constant-product pool; each of these makes real results differ from the numbers here.");
  md.push("- Value, drawdown and floor breaches are measured at every price point of the data (every candle, or every tick on the tick windows), not only at checks. A candle's close is labelled with the candle's start time.");
  md.push("- After the cushion is gone the position holds the safe asset for the rest of the window (no re-deposit, no `lockGains`). Cash-locked is the share of the window with zero exposure.");
  md.push("- Buy and hold and constant mix pay the same entry fee as the run beside them. Rebalances and turnover include the initial entry. Intervals longer than a window mean the position is checked only at its opening point (a 1-day interval in a 4-hour window never rebalances after entry).");
  md.push("- Past data says nothing certain about the future. The windows are single paths of one token, two of them selected because they were the worst or best in the data; the results are measurements of those paths, not estimates of what will happen.", "");
  md.push("Window search: " + notes.join(" "), "");
  md.push("## Gap table: the worst price fall over a span", "");
  md.push(`Worst value of 1 - P(t + D) / P(t) over every start t at the data's own resolution. mMax = 1 / ((1 + band) * (r + f * (1 - r))) with band = ${GAP_BAND} and f the pool fee: the largest multiplier whose floor survives that single fall for a position that was inside its band before it (the second term is the fee on selling what is left). r is rounded up to two decimals and mMax is rounded down to one decimal.`, "");
  md.push("| Span D | Data | Worst fall r | Start of the span (UTC) | mMax at fee 30 bps | mMax at fee 5 bps |", "| --- | --- | --- | --- | --- | --- |");
  for (const g of gapTable) md.push(`| ${g.label} | ${g.dataset} | ${g.worstFallPct.toFixed(2)}% | ${g.worstFallAt} | ${g.maxMultiplierFee30.toFixed(1)} | ${g.maxMultiplierFee5.toFixed(1)} |`);
  md.push("");
  const allRows: Map<string, string[]> = new Map();
  for (const w of out) {
    md.push(`## Window: ${w.name}`, "");
    md.push(`- Bounds: ${w.startUtc} to ${w.endUtc} (end exclusive), unix ${w.startTime} to ${w.endTime}.`);
    md.push(`- Rule: ${w.rule}.`);
    md.push(`- Points: ${w.points} one-minute closes${w.tickPoints > 0 ? `, ${w.tickPoints} trade ticks` : ""}; opening close ${w.startPrice}, last close ${w.endPrice}.`);
    md.push(`- Realised volatility of 1-minute log returns: ${pct(w.volatility.perMinute, 4)} per minute, ${pct(w.volatility.daily)} per day, ${pct(w.volatility.annualised, 0)} annualised.`, "");
    md.push("### What this shows", "", summary(w), "");
    const t1 = table(w.runs, HEADLINE_FEE, [HEADLINE_BAND]);
    md.push("### Band 500 bps, fee 30 bps (headline)", "", ...t1.lines, "");
    const t2 = table(w.runs, 5, [HEADLINE_BAND]);
    md.push("### Band 500 bps, fee 5 bps", "", ...t2.lines, "");
    const t3 = table(w.runs, HEADLINE_FEE, [200, 1000]);
    md.push("### Bands 200 and 1000 bps, fee 30 bps", "", ...t3.lines, "");
    allRows.set(w.name, [...t1.rows, ...t2.rows, ...t3.rows]);
  }
  writeFileSync(join(RESULTS_DIR, "backtest.md"), md.join("\n") + "\n");
  verify(allRows);
  console.log(`wrote results/backtest.json, backtest.md, summary.json (${out.length} windows)`);
  for (const g of gapTable) console.log(`gap ${g.label} [${g.dataset.slice(0, 5)}]: ${g.worstFallPct.toFixed(2)}% at ${g.worstFallAt}, mMax30 ${g.maxMultiplierFee30}, mMax5 ${g.maxMultiplierFee5}`);
  for (const w of out) console.log(`${w.name}: ${w.startUtc} to ${w.endUtc}, ${w.points} points, return ${pct(w.priceReturn)}`);
}

function round(x: number, d: number): number {
  const k = 10 ** d;
  return Math.round(x * k) / k;
}

function runWindow(def: WindowDef, candles: Candle[], ticks: Ticks): WindowOut {
  const path = toPath(candles, def.startTime, def.endTime);
  if (path.length < 2) throw new Error(`window ${def.name} has no data`);
  const vol = realisedVolatility(path);
  const runs = grid("1m closes", path, MIN_INTERVALS, (iv) => minuteChecks(path, iv.seconds));
  const falls: WindowFall[] = [];
  const addFalls = (ms: number[], px: number[], ivs: Interval[], dataset: string) => {
    for (const iv of ivs) {
      const f = worstFall(ms, px, iv.seconds * 1000);
      if (f) falls.push({ label: iv.label, seconds: iv.seconds, dataset, fall: f.fall, from: f.startMs / 1000 });
    }
  };
  let tickPoints = 0;
  if (TICK_WINDOWS.has(def.name)) {
    const ts = tickSlice(ticks, def.startTime, def.endTime);
    tickPoints = ts.path.length;
    const sub = grid("ticks", ts.path, SUB_INTERVALS, (iv) => sampledChecks(ts.ms, iv.seconds * 1000, def.endTime * 1000));
    runs.unshift(...sub);
    addFalls(ts.ms, ts.path.map((p) => p.price), SUB_INTERVALS, "ticks");
  }
  addFalls(path.map((p) => p.time * 1000), path.map((p) => p.price), MIN_INTERVALS.slice().reverse(), "1m closes");
  if (def.name.startsWith("unlock-crash")) {
    addFalls(path.map((p) => p.time * 1000), path.map((p) => p.price), [{ label: "30 minutes", seconds: 1800 }, { label: "2 hours", seconds: 7200 }], "1m closes");
  }
  falls.sort((a, b) => a.seconds - b.seconds);
  return {
    name: def.name,
    rule: def.rule,
    startTime: def.startTime,
    endTime: def.endTime,
    startUtc: iso(def.startTime),
    endUtc: iso(def.endTime),
    points: path.length,
    tickPoints,
    startPrice: path[0]!.price,
    endPrice: path[path.length - 1]!.price,
    priceReturn: path[path.length - 1]!.price / path[0]!.price - 1,
    volatility: { perMinute: vol.perStep, daily: vol.daily, annualised: vol.annualised },
    worstFalls: falls,
    runs,
  };
}

/** Re-reads both files and checks that every row in the markdown tables is the one the JSON holds. */
function verify(allRows: Map<string, string[]>): void {
  const json = JSON.parse(readFileSync(join(RESULTS_DIR, "backtest.json"), "utf8")) as { windows: WindowOut[] };
  const md = readFileSync(join(RESULTS_DIR, "backtest.md"), "utf8");
  let checked = 0;
  for (const w of json.windows) {
    const section = md.split(`## Window: ${w.name}\n`)[1]!.split("\n## Window:")[0]!;
    const wanted = [...selection(w.runs, HEADLINE_FEE, [HEADLINE_BAND]), ...selection(w.runs, 5, [HEADLINE_BAND]), ...selection(w.runs, HEADLINE_FEE, [200, 1000])];
    for (const r of wanted) {
      if (!section.includes(runRow(r))) throw new Error(`markdown row missing: ${w.name} ${r.multiplier}x ${r.bandBps} ${r.intervalLabel} fee ${r.feeBps}`);
      checked++;
    }
    if (wanted.length !== allRows.get(w.name)!.length) throw new Error("row count mismatch");
  }
  console.log(`verified ${checked} markdown rows against backtest.json`);
}

main();
