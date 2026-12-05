import { readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const DATA_DIR = join(ROOT, "data");
export const RAW_DIR = join(DATA_DIR, "raw");
export const RESULTS_DIR = join(ROOT, "results");
export const SCENARIOS_DIR = join(ROOT, "scenarios");

/** One candle. Prices keep the exchange's own decimal strings; numbers are parsed copies. */
export interface Candle {
  time: number; // unix seconds, start of the candle
  open: string;
  high: string;
  low: string;
  close: string;
  volume: string;
}

export const CANDLE_HEADER = "time,open,high,low,close,volume";

export function readCandles(path: string): Candle[] {
  if (!existsSync(path)) return [];
  const lines = readFileSync(path, "utf8").split("\n").filter((l) => l.length > 0);
  const out: Candle[] = [];
  for (let i = 1; i < lines.length; i++) {
    const f = lines[i]!.split(",");
    out.push({
      time: Number(f[0]),
      open: f[1]!,
      high: f[2]!,
      low: f[3]!,
      close: f[4]!,
      volume: f[5]!,
    });
  }
  return out;
}

export function candleLine(c: Candle): string {
  return `${c.time},${c.open},${c.high},${c.low},${c.close},${c.volume}`;
}

export function iso(t: number): string {
  return new Date(t * 1000).toISOString().replace(".000Z", "Z");
}

export function utc(s: string): number {
  const t = Date.parse(s);
  if (Number.isNaN(t)) throw new Error(`bad date ${s}`);
  return Math.floor(t / 1000);
}

export interface FetchMeta {
  files: Record<string, { initialFetchedAt: string; lastFetchedAt: string; url: string }>;
}
