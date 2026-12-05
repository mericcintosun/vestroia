// Writes the replayer scenario files from real 1-minute closes. No interpolation; gaps stay gaps.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DATA_DIR, SCENARIOS_DIR, iso, readCandles } from "./common.ts";
import type { FetchMeta } from "./common.ts";
import { pickWindows } from "./windows.ts";

const DESCRIPTIONS: Record<string, string> = {
  crash: "MON/USDT 1m closes, 2026-11-12 to 2026-11-26 UTC, around the 2026-11-24 unlock",
  "unlock-day": "MON/USDT 1m closes, 2026-11-23 to 2026-11-25 UTC, the day before and the day of the 2026-11-24 unlock",
  "unlock-crash-8h": "MON/USDT 1m closes, the 8-hour window inside 2026-11-23 to 2026-11-25 UTC with the most negative return",
  "unlock-crash-4h": "MON/USDT 1m closes, the 4-hour window inside 2026-11-23 to 2026-11-25 UTC with the most negative return",
  rally: "MON/USDT 1m closes, the 14-day window with the highest return in the downloaded history (launch day excluded)",
  chop: "MON/USDT 1m closes, the 14-day window with absolute return below 5% and the highest realised volatility",
};

function main(): void {
  mkdirSync(SCENARIOS_DIR, { recursive: true });
  const candles = readCandles(join(DATA_DIR, "mon-usd-1m.csv"));
  const meta = JSON.parse(readFileSync(join(DATA_DIR, "meta.json"), "utf8")) as FetchMeta;
  const { windows } = pickWindows(candles);
  for (const w of windows) {
    if (!(w.name in DESCRIPTIONS)) continue;
    const points: [number, string][] = [];
    for (const c of candles) if (c.time >= w.startTime && c.time < w.endTime) points.push([c.time, c.close]);
    for (let i = 1; i < points.length; i++) if (points[i]![0] <= points[i - 1]![0]) throw new Error("points not strictly ascending");
    // fetchedAt: the latest fetch time among the monthly raw files that the window touches
    const months = new Set<string>([iso(w.startTime).slice(0, 7), iso(w.endTime - 60).slice(0, 7)]);
    let fetchedAt = "";
    for (const m of months) {
      const f = meta.files[`bybit-spot-MONUSDT-1m-${m}.csv`];
      if (f && f.lastFetchedAt > fetchedAt) fetchedAt = f.lastFetchedAt;
    }
    const scenario = {
      name: w.name,
      description: DESCRIPTIONS[w.name]!,
      source: {
        exchange: "Bybit",
        symbol: "MONUSDT",
        interval: "1m",
        url: "https://api.bybit.com/v5/market/kline?category=spot&symbol=MONUSDT&interval=1",
        fetchedAt,
      },
      startTime: w.startTime,
      endTime: w.endTime,
      points,
    };
    writeFileSync(join(SCENARIOS_DIR, `${w.name}.json`), JSON.stringify(scenario) + "\n");
    console.log(`${w.name}.json: ${points.length} points, ${iso(w.startTime)} to ${iso(w.endTime)}`);
  }
}

main();
