// Downloads real MON/USDT market data from Bybit (no API key) and writes data/ + SOURCES.md.
// Idempotent and resumable: raw monthly files are extended from their last row, trade days already
// on disk are skipped. Nothing is filled, interpolated or synthesised.
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import {
  CANDLE_HEADER,
  DATA_DIR,
  RAW_DIR,
  candleLine,
  iso,
  readCandles,
  utc,
} from "./common.ts";
import type { Candle, FetchMeta } from "./common.ts";

const UA = "Mozilla/5.0 (compatible; research-client)";
const SYMBOL = "MONUSDT";
const KLINE_URL = "https://api.bybit.com/v5/market/kline";
const TRADES_URL = "https://public.bybit.com/spot/MONUSDT/MONUSDT_{date}.csv.gz";
const GATE_URL = "https://api.gateio.ws/api/v4/spot/candlesticks";
const LAUNCH = utc("2025-11-24T00:00:00Z"); // Monad mainnet / MON token launch day
const TRADE_DAYS = ["2026-11-23", "2026-11-24", "2026-11-25"];
const META_PATH = join(DATA_DIR, "meta.json");

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function getText(url: string, binary = false): Promise<string | Buffer> {
  let lastErr = "";
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      const res = await fetch(url, { headers: { "User-Agent": UA } });
      if (res.ok) {
        return binary ? Buffer.from(await res.arrayBuffer()) : await res.text();
      }
      lastErr = `HTTP ${res.status}`;
      if (res.status === 404) throw new Error(`HTTP 404 ${url}`);
    } catch (e) {
      lastErr = String(e);
      if (lastErr.includes("HTTP 404")) throw e;
    }
    await sleep(1000 * 2 ** attempt);
  }
  throw new Error(`giving up on ${url}: ${lastErr}`);
}

function loadMeta(): FetchMeta {
  if (existsSync(META_PATH)) return JSON.parse(readFileSync(META_PATH, "utf8")) as FetchMeta;
  return { files: {} };
}

function touchMeta(meta: FetchMeta, file: string, url: string, now: string): void {
  const prev = meta.files[file];
  meta.files[file] = { firstFetchedAt: prev?.firstFetchedAt ?? now, lastFetchedAt: now, url };
}

function monthKey(t: number): string {
  return iso(t).slice(0, 7);
}

function writeCandleFile(path: string, rows: Candle[]): void {
  writeFileSync(path, CANDLE_HEADER + "\n" + rows.map(candleLine).join("\n") + (rows.length ? "\n" : ""));
}

interface KlineResult {
  retCode: number;
  retMsg: string;
  result: { list: string[][] };
}

/** Bybit 1-minute spot klines, sequential 1000-row requests, merged into monthly raw CSV files. */
async function fetchBybitKlines(meta: FetchMeta, until: number, nowIso: string): Promise<void> {
  mkdirSync(RAW_DIR, { recursive: true });
  const months = new Map<string, Candle[]>();
  for (const f of readdirSync(RAW_DIR)) {
    const m = /^bybit-spot-MONUSDT-1m-(\d{4}-\d{2})\.csv$/.exec(f);
    if (m) months.set(m[1]!, readCandles(join(RAW_DIR, f)));
  }
  // resume point: one minute after the newest stored row
  let newest = 0;
  for (const rows of months.values()) for (const r of rows) newest = Math.max(newest, r.time);
  let cursor = newest > 0 ? newest + 60 : LAUNCH;
  const touched = new Set<string>();
  let requests = 0;
  const save = () => {
    for (const k of touched) {
      const byTime = new Map<number, Candle>();
      for (const r of months.get(k)!) byTime.set(r.time, r);
      const rows = [...byTime.values()].sort((a, b) => a.time - b.time);
      const file = `bybit-spot-MONUSDT-1m-${k}.csv`;
      writeCandleFile(join(RAW_DIR, file), rows);
      touchMeta(meta, file, `${KLINE_URL}?category=spot&symbol=${SYMBOL}&interval=1&start=<ms>&end=<ms>&limit=1000`, nowIso);
    }
    writeFileSync(META_PATH, JSON.stringify(meta, null, 2) + "\n");
  };
  while (cursor < until) {
    const endT = Math.min(cursor + 999 * 60, until - 60);
    const url = `${KLINE_URL}?category=spot&symbol=${SYMBOL}&interval=1&start=${cursor * 1000}&end=${endT * 1000}&limit=1000`;
    let body: KlineResult | undefined;
    for (let attempt = 0; attempt < 8; attempt++) {
      const parsed = JSON.parse((await getText(url)) as string) as KlineResult;
      if (parsed.retCode === 0) {
        body = parsed;
        break;
      }
      console.log(`  Bybit retCode ${parsed.retCode} ${parsed.retMsg}, retry ${attempt + 1}`);
      await sleep(1000 * 2 ** Math.min(attempt, 5));
    }
    if (!body) {
      save();
      throw new Error(`Bybit kept failing for ${url}`);
    }
    for (const r of body.result.list) {
      const c: Candle = { time: Number(r[0]) / 1000, open: r[1]!, high: r[2]!, low: r[3]!, close: r[4]!, volume: r[5]! };
      if (c.time < cursor || c.time > endT || c.time + 60 > until) continue;
      const k = monthKey(c.time);
      const rows = months.get(k) ?? [];
      if (!months.has(k)) months.set(k, rows);
      rows.push(c);
      touched.add(k);
    }
    cursor = endT + 60;
    requests++;
    if (requests % 50 === 0) save();
    if (requests % 50 === 0) console.log(`  klines up to ${iso(cursor)} (${requests} requests)`);
    await sleep(150);
  }
  save();
  console.log(`klines: ${requests} requests, cursor ${iso(cursor)}`);
}

interface Trade {
  id: string;
  tsMs: number;
  price: string;
  volume: string;
  side: string;
}

/** Bybit public trade files for the unlock days (real tick data, millisecond timestamps). */
async function fetchTrades(meta: FetchMeta, nowIso: string): Promise<void> {
  for (const day of TRADE_DAYS) {
    const file = `bybit-spot-MONUSDT-trades-${day}.csv`;
    const path = join(RAW_DIR, file);
    if (existsSync(path)) continue;
    const url = TRADES_URL.replace("{date}", day);
    const gz = (await getText(url, true)) as Buffer;
    writeFileSync(path, gunzipSync(gz));
    touchMeta(meta, file, url, nowIso);
    console.log(`trades ${day} downloaded`);
    await sleep(300);
  }
}

function readTrades(day: string): Trade[] {
  const lines = readFileSync(join(RAW_DIR, `bybit-spot-MONUSDT-trades-${day}.csv`), "utf8").split("\n");
  const out: Trade[] = [];
  for (let i = 1; i < lines.length; i++) {
    if (!lines[i]) continue;
    const f = lines[i]!.split(",");
    out.push({ id: f[0]!, tsMs: Number(f[1]), price: f[2]!, volume: f[3]!, side: f[4]! });
  }
  return out;
}

/** One candle per second that has at least one trade; seconds without trades are absent (gaps). */
function tradesToSeconds(trades: Trade[]): Candle[] {
  const sorted = [...trades].sort((a, b) => a.tsMs - b.tsMs || Number(a.id) - Number(b.id));
  const out: Candle[] = [];
  let cur: { t: number; o: string; h: string; l: string; c: string; v: number } | undefined;
  const flush = () => {
    if (cur) out.push({ time: cur.t, open: cur.o, high: cur.h, low: cur.l, close: cur.c, volume: String(Math.round(cur.v * 1e8) / 1e8) });
  };
  for (const tr of sorted) {
    const t = Math.floor(tr.tsMs / 1000);
    const v = Number(tr.volume);
    if (!cur || cur.t !== t) {
      flush();
      cur = { t, o: tr.price, h: tr.price, l: tr.price, c: tr.price, v };
    } else {
      if (Number(tr.price) > Number(cur.h)) cur.h = tr.price;
      if (Number(tr.price) < Number(cur.l)) cur.l = tr.price;
      cur.c = tr.price;
      cur.v += v;
    }
  }
  flush();
  return out;
}

interface Gap {
  from: number;
  to: number;
  missing: number;
}

function findGaps(rows: Candle[], step: number): Gap[] {
  const gaps: Gap[] = [];
  for (let i = 1; i < rows.length; i++) {
    const d = rows[i]!.time - rows[i - 1]!.time;
    if (d > step) gaps.push({ from: rows[i - 1]!.time + step, to: rows[i]!.time - step, missing: d / step - 1 });
  }
  return gaps;
}

function describeGaps(gaps: Gap[]): string {
  if (gaps.length === 0) return "none";
  const total = gaps.reduce((s, g) => s + g.missing, 0);
  const shown = gaps.slice(0, 20).map((g) => `${iso(g.from)} to ${iso(g.to)} (${g.missing})`);
  return `${gaps.length} gap(s), ${total} missing candles: ${shown.join("; ")}${gaps.length > 20 ? "; ..." : ""}`;
}

/** Cross-check: Gate.io 1-minute closes (last 10000 points only) against the Bybit 1m closes. */
async function crossCheck(bybit: Map<number, Candle>, meta: FetchMeta, nowIso: string): Promise<string> {
  const to = Math.floor(Date.now() / 1000) - 120;
  const from = to - 9000 * 60;
  const rows: Candle[] = [];
  let cursor = from;
  while (cursor < to) {
    const end = Math.min(cursor + 999 * 60, to);
    const url = `${GATE_URL}?currency_pair=MON_USDT&interval=1m&from=${cursor}&to=${end}`;
    const body = JSON.parse((await getText(url)) as string) as string[][];
    for (const r of body) rows.push({ time: Number(r[0]), open: r[5]!, high: r[3]!, low: r[4]!, close: r[2]!, volume: r[6]! });
    cursor = end + 60;
    await sleep(250);
  }
  const byTime = new Map<number, Candle>();
  for (const r of rows) byTime.set(r.time, r);
  const sorted = [...byTime.values()].sort((a, b) => a.time - b.time);
  mkdirSync(RAW_DIR, { recursive: true });
  const file = "gate-spot-MON_USDT-1m-crosscheck.csv";
  writeCandleFile(join(RAW_DIR, file), sorted);
  touchMeta(meta, file, `${GATE_URL}?currency_pair=MON_USDT&interval=1m&from=<s>&to=<s>`, nowIso);
  let n = 0;
  let sumRel = 0;
  let maxRel = 0;
  let within1 = 0;
  for (const g of sorted) {
    const b = bybit.get(g.time);
    if (!b || Number(g.volume) === 0) continue;
    const rel = Math.abs(Number(g.close) - Number(b.close)) / Number(b.close);
    n++;
    sumRel += rel;
    maxRel = Math.max(maxRel, rel);
    if (rel <= 0.01) within1++;
  }
  return `Gate.io 1m vs Bybit 1m close, ${iso(sorted[0]!.time)} to ${iso(sorted[sorted.length - 1]!.time)}, ${n} minutes with Gate volume: mean abs diff ${(100 * sumRel / n).toFixed(3)}%, max ${(100 * maxRel).toFixed(2)}%, ${(100 * within1 / n).toFixed(1)}% within 1%`;
}

async function main(): Promise<void> {
  mkdirSync(RAW_DIR, { recursive: true });
  const meta = loadMeta();
  const nowIso = new Date().toISOString().replace(/\.\d+Z$/, "Z");
  // only complete candles, and a stable end: the start of the current UTC hour
  const until = Math.floor(Date.now() / 1000 / 3600) * 3600;
  const hasData = readdirSync(RAW_DIR).some((f) => f.startsWith("bybit-spot-MONUSDT-1m-"));
  console.log(hasData ? "resuming kline download" : "starting kline download from launch");
  await fetchBybitKlines(meta, until, nowIso);
  await fetchTrades(meta, nowIso);

  // normalised 1m file
  const all = new Map<number, Candle>();
  for (const f of readdirSync(RAW_DIR).sort()) {
    if (/^bybit-spot-MONUSDT-1m-\d{4}-\d{2}\.csv$/.test(f)) for (const r of readCandles(join(RAW_DIR, f))) all.set(r.time, r);
  }
  const rows = [...all.values()].sort((a, b) => a.time - b.time);
  if (rows.length === 0) throw new Error("no kline rows downloaded");
  writeCandleFile(join(DATA_DIR, "mon-usd-1m.csv"), rows);
  const gaps1m = findGaps(rows, 60);

  // per-second candles derived from the real trades
  const secRows: Candle[] = [];
  const tradeInfo: string[] = [];
  for (const day of TRADE_DAYS) {
    const trades = readTrades(day);
    const secs = tradesToSeconds(trades);
    secRows.push(...secs);
    tradeInfo.push(`${day}: ${trades.length} trades, ${secs.length} seconds with trades`);
  }
  secRows.sort((a, b) => a.time - b.time);
  writeCandleFile(join(DATA_DIR, "mon-usd-1s-2026-11-23_25.csv"), secRows);

  // check: 1m candles rebuilt from trades against the kline candles
  const fromTrades = new Map<number, string>();
  for (const s of secRows) fromTrades.set(Math.floor(s.time / 60) * 60, s.close); // last second's close wins (sorted)
  let cmp = 0;
  let same = 0;
  let maxRel = 0;
  for (const [t, close] of fromTrades) {
    const k = all.get(t);
    if (!k) continue;
    cmp++;
    const rel = Math.abs(Number(k.close) - Number(close)) / Number(k.close);
    if (rel === 0) same++;
    maxRel = Math.max(maxRel, rel);
  }
  const tradeCheck = `last trade price in each minute vs kline close: ${cmp} minutes compared, ${same} identical, max relative difference ${(100 * maxRel).toFixed(3)}%`;

  // price sanity checks (daily closes from the 1m data)
  const closeAt = (iso0: string): string => {
    const t = utc(iso0) - 60;
    const c = all.get(t);
    return c ? `${c.close} (candle ${iso(t)})` : "missing";
  };
  const sanity: [string, string, string][] = [
    ["2026-11-12 close (end of day)", "about 0.0173", closeAt("2026-11-13T00:00:00Z")],
    ["2026-11-23 close (end of day)", "about 0.0115", closeAt("2026-11-24T00:00:00Z")],
    ["2026-11-24 close (end of day)", "about 0.0095", closeAt("2026-11-25T00:00:00Z")],
    ["2026-11-25 close (end of day)", "about 0.0111", closeAt("2026-11-26T00:00:00Z")],
  ];
  const firstClose = rows[0]!;

  let cross = "not run";
  try {
    cross = await crossCheck(all, meta, nowIso);
  } catch (e) {
    cross = `failed: ${String(e)}`;
  }
  writeFileSync(META_PATH, JSON.stringify(meta, null, 2) + "\n");

  // SOURCES.md
  const lines: string[] = [];
  lines.push("# Data sources", "");
  lines.push("All data is real exchange data. Nothing is interpolated, filled or synthesised. Gaps are reported, not repaired.", "");
  lines.push("Symbol: MONUSDT is Monad's MON token on Bybit spot. The first daily candle is 2025-11-24 (launch day, opening 0.005 during the listing auction, close 0.03048); the price level (0.03 to 0.05 at launch, 0.008 in December 2026) is consistent with the token launched at a public sale price of 0.025 on 2025-11-24. Note that the Bybit public-trade directory also lists 2024 files for a symbol of the same name; those are not used.", "");
  lines.push("## Files", "");
  lines.push("| File | Exchange | Endpoint | Symbol | Interval | First timestamp | Last timestamp | Rows | Gaps | Fetched (UTC) |");
  lines.push("| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |");
  const rawFiles = readdirSync(RAW_DIR).sort();
  for (const f of rawFiles) {
    const m = meta.files[f];
    const path = join(RAW_DIR, f);
    if (f.includes("-trades-")) {
      const day = /(\d{4}-\d{2}-\d{2})/.exec(f)![1]!;
      const tr = readTrades(day);
      const first = Math.min(...tr.map((t) => t.tsMs));
      const last = Math.max(...tr.map((t) => t.tsMs));
      lines.push(`| data/raw/${f} | Bybit | ${m?.url ?? ""} (static daily file, not a REST endpoint) | MONUSDT | tick trades | ${new Date(first).toISOString()} | ${new Date(last).toISOString()} | ${tr.length} | not applicable (trade ticks) | ${m?.lastFetchedAt ?? "unknown"} |`);
    } else {
      const r = readCandles(path);
      const exch = f.startsWith("gate") ? "Gate.io" : "Bybit";
      const sym = f.startsWith("gate") ? "MON_USDT" : "MONUSDT";
      lines.push(`| data/raw/${f} | ${exch} | ${m?.url ?? ""} | ${sym} | 1m | ${iso(r[0]!.time)} | ${iso(r[r.length - 1]!.time)} | ${r.length} | ${describeGaps(findGaps(r, 60))} | ${m?.lastFetchedAt ?? "unknown"} |`);
    }
  }
  lines.push(`| data/mon-usd-1m.csv | Bybit (merged from the monthly raw files, sorted, de-duplicated) | see raw files | MONUSDT | 1m | ${iso(firstClose.time)} | ${iso(rows[rows.length - 1]!.time)} | ${rows.length} | ${describeGaps(gaps1m)} | ${nowIso} (merged) |`);
  lines.push(`| data/mon-usd-1s-2026-11-23_25.csv | Bybit (derived from the raw trade files: open, high, low, last price and summed volume of the trades in each second) | see trade files | MONUSDT | 1s, only seconds that had a trade | ${iso(secRows[0]!.time)} | ${iso(secRows[secRows.length - 1]!.time)} | ${secRows.length} | seconds without any trade are absent (no carry-forward) | ${nowIso} (derived) |`);
  lines.push("");
  lines.push("Candle columns: `time` is unix seconds at the start of the candle; prices are the exchange's own decimal strings. Bybit returns a zero-volume candle (open = high = low = close = previous close) for a minute without trades; those rows are the exchange's own and are kept.", "");
  lines.push("## Coverage", "");
  lines.push(`- 1-minute history: ${iso(rows[0]!.time)} to ${iso(rows[rows.length - 1]!.time)} (last complete minute before the UTC hour of the fetch), ${rows.length} candles.`);
  lines.push(`- 1-minute gaps: ${describeGaps(gaps1m)}.`);
  lines.push(`- Sub-minute data: real trade ticks for 2026-11-23, 2026-11-24 and 2026-11-25 UTC (${tradeInfo.join("; ")}). Binance spot 1-second klines exist only from its MON listing on 2026-12-02 and were not used.`);
  lines.push("");
  lines.push("## Sanity checks", "");
  lines.push("| Check | Expected (from news, approximate) | Observed |");
  lines.push("| --- | --- | --- |");
  for (const [a, b, c] of sanity) lines.push(`| ${a} | ${b} | ${c} |`);
  lines.push("");
  lines.push(`- Trade-versus-kline consistency: ${tradeCheck}.`);
  lines.push(`- Cross-exchange: ${cross}.`);
  lines.push("");
  lines.push("## Endpoints tried", "");
  lines.push("Bybit v5 kline, OKX history-candles, Binance klines, Gate.io candlesticks, MEXC klines, Coinbase Exchange candles and KuCoin candles all answered for MON. Binance has MONUSDT only from 2026-12-02 (first daily candle). Coinbase MON-USD daily history starts 2025-12-21 (checked with 86400-second candles). Gate.io 1m and 10s history is limited to the latest 10000 points (error `Candlestick too long ago. Maximum 10000 points ago are allowed`), so it is used only for the cross-check. Bybit gives 1m history from launch and tick trades for the unlock days, so it is the primary source.", "");
  writeFileSync(join(DATA_DIR, "SOURCES.md"), lines.join("\n"));
  console.log("done");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
