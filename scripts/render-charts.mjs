#!/usr/bin/env node
// Renders the README's charts from the committed backtest results.
// Usage: node scripts/render-charts.mjs
// Reads analysis/results/summary.json and writes SVG files into docs/assets/.
// Every plotted number comes from that file; nothing here is typed in by hand.

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const sourcePath = 'analysis/results/summary.json';
const summary = JSON.parse(readFileSync(join(root, sourcePath), 'utf8'));
const outDir = join(root, 'docs/assets');
mkdirSync(outDir, { recursive: true });

const C = {
  bg: '#0b1020',
  panel: '#121a33',
  grid: '#26304f',
  text: '#E6E9F2',
  muted: '#9aa3bd',
  vault: '#836EF9',
  hold: '#F5A524',
  safe: '#2DD4BF',
  floor: '#E6E9F2',
  below: '#F04438',
};
const FONT = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif";
const FLOOR = 90; // the backtest's floor: deposit 100, floor 90 (analysis/results/backtest.md)

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const fmt = (n, d = 2) => n.toFixed(d);

function frame(width, height, title, subtitle, body) {
  const footer = `Data: ${sourcePath} (generated ${summary.generatedAt}). Regenerate: pnpm backtest, then node scripts/render-charts.mjs`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="${FONT}">
<rect x="0" y="0" width="${width}" height="${height}" rx="16" ry="16" fill="${C.bg}"/>
<text x="32" y="44" fill="${C.text}" font-size="22" font-weight="600">${esc(title)}</text>
<text x="32" y="70" fill="${C.muted}" font-size="14">${esc(subtitle)}</text>
${body}
<text x="32" y="${height - 18}" fill="${C.muted}" font-size="11">${esc(footer)}</text>
</svg>
`;
}

function run(window, multiplier, intervalSeconds, feeBps = summary.headline.feeBps) {
  const r = summary.runs.find(
    (x) =>
      x.window === window &&
      x.multiplier === multiplier &&
      x.intervalSeconds === intervalSeconds &&
      x.feeBps === feeBps &&
      x.bandBps === summary.headline.bandBps,
  );
  if (!r) throw new Error(`no run for ${window} ${multiplier}x ${intervalSeconds}s fee ${feeBps}`);
  return r;
}

// Chart 1: final value against holding MON, per window, one-minute checks.
function chartFinalVsHold() {
  const windows = [
    ['crash', 'Crash', '2026-11-12 to 11-26'],
    ['unlock-crash-8h', 'Eight hours', '2026-11-24'],
    ['unlock-day', 'Two days', '2026-11-23 to 11-25'],
    ['chop', 'Sideways', '2026-01-30 to 02-13'],
    ['rally', 'Rally', '2026-03-28 to 04-11'],
    ['full', 'Whole history', '2025-11-24 to 2026-12-05'],
  ];
  const series = [
    { key: 'hold', label: 'Hold MON', color: C.hold, value: (w) => run(w, 2, 60).hold },
    { key: '2x', label: 'Vault 2x', color: '#B7A9FF', value: (w) => run(w, 2, 60).final },
    { key: '4x', label: 'Vault 4x', color: C.vault, value: (w) => run(w, 4, 60).final },
  ];
  const W = 960, H = 520;
  const L = 72, R = 32, T = 130, B = 110;
  const pw = W - L - R, ph = H - T - B;
  const all = windows.flatMap(([w]) => series.map((s) => s.value(w)));
  const yMax = Math.ceil(Math.max(...all) / 20) * 20;
  const y = (v) => T + ph - (v / yMax) * ph;
  let body = '';
  for (let v = 0; v <= yMax; v += 20) {
    body += `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="${C.grid}" stroke-width="1"/>`;
    body += `<text x="${L - 10}" y="${y(v) + 4}" fill="${C.muted}" font-size="12" text-anchor="end">${v}</text>`;
  }
  const gw = pw / windows.length;
  const bw = Math.min(34, (gw - 24) / series.length);
  windows.forEach(([w, name, dates], i) => {
    const gx = L + i * gw + (gw - bw * series.length) / 2;
    series.forEach((s, j) => {
      const v = s.value(w);
      const x = gx + j * bw;
      body += `<rect x="${x + 2}" y="${y(v)}" width="${bw - 4}" height="${y(0) - y(v)}" rx="3" fill="${s.color}"/>`;
      body += `<text x="${x + bw / 2}" y="${y(v) - 6}" fill="${C.text}" font-size="10.5" text-anchor="middle">${fmt(v, 1)}</text>`;
    });
    const cx = L + i * gw + gw / 2;
    body += `<text x="${cx}" y="${y(0) + 22}" fill="${C.text}" font-size="13" font-weight="600" text-anchor="middle">${esc(name)}</text>`;
    body += `<text x="${cx}" y="${y(0) + 40}" fill="${C.muted}" font-size="11" text-anchor="middle">${esc(dates)}</text>`;
  });
  body += `<line x1="${L}" x2="${W - R}" y1="${y(FLOOR)}" y2="${y(FLOOR)}" stroke="${C.floor}" stroke-width="1.5" stroke-dasharray="6 5"/>`;
  body += `<text x="${L + 6}" y="${y(FLOOR) - 6}" fill="${C.floor}" font-size="12">floor ${FLOOR}</text>`;
  body += `<text x="20" y="${T + ph / 2}" fill="${C.muted}" font-size="12" text-anchor="middle" transform="rotate(-90 20 ${T + ph / 2})">Final value (start 100)</text>`;
  let lx = 32;
  for (const s of series) {
    body += `<rect x="${lx}" y="90" width="14" height="14" rx="3" fill="${s.color}"/>`;
    body += `<text x="${lx + 20}" y="102" fill="${C.text}" font-size="13">${esc(s.label)}</text>`;
    lx += 120;
  }
  return frame(
    W,
    H,
    'Backtest: final value of 100 against holding MON',
    'Real MON/USDT prices, floor 90, checks every minute, band 5%, pool fee 0.30%',
    body,
  );
}

// Chart 2: lowest value as a share of the floor, by check interval and multiplier (two-day window).
function chartCheckInterval() {
  const window = 'unlock-day';
  const intervals = [
    [0.3, '0.3 s', 'one Monad block'],
    [1, '1 s', ''],
    [12, '12 s', 'one Ethereum block'],
    [60, '1 minute', ''],
    [3600, '1 hour', ''],
    [86400, '1 day', ''],
  ];
  const multipliers = [2, 3, 4, 5, 8, 10];
  const W = 960, H = 490;
  const L = 120, R = 32, T = 172, B = 56;
  const cw = (W - L - R) / intervals.length;
  const ch = (H - T - B) / multipliers.length;
  let body = '';
  intervals.forEach(([, label, note], i) => {
    const cx = L + i * cw + cw / 2;
    body += `<text x="${cx}" y="${T - 28}" fill="${C.text}" font-size="13" font-weight="600" text-anchor="middle">${esc(label)}</text>`;
    if (note) body += `<text x="${cx}" y="${T - 12}" fill="${C.muted}" font-size="11" text-anchor="middle">${esc(note)}</text>`;
  });
  body += `<text x="${L - 16}" y="${T - 28}" fill="${C.muted}" font-size="12" text-anchor="end">Check every</text>`;
  multipliers.forEach((m, j) => {
    const cy = T + j * ch;
    body += `<text x="${L - 16}" y="${cy + ch / 2 + 5}" fill="${C.text}" font-size="13" font-weight="600" text-anchor="end">${m}x</text>`;
    intervals.forEach(([sec], i) => {
      const r = run(window, m, sec);
      const pct = r.minOverFloor * 100;
      const below = r.minOverFloor < 1;
      const margin = Math.min(Math.max(r.minOverFloor - 1, 0) / 0.06, 1);
      const fill = below ? C.below : C.vault;
      const opacity = below ? 0.9 : 0.25 + 0.6 * margin;
      const x = L + i * cw;
      body += `<rect x="${x + 3}" y="${cy + 3}" width="${cw - 6}" height="${ch - 6}" rx="6" fill="${fill}" fill-opacity="${fmt(opacity, 2)}"/>`;
      body += `<text x="${x + cw / 2}" y="${cy + ch / 2 + 5}" fill="${C.text}" font-size="13.5" text-anchor="middle">${fmt(pct)}%</text>`;
    });
  });
  const ly = 92;
  body += `<rect x="32" y="${ly}" width="14" height="14" rx="3" fill="${C.vault}" fill-opacity="0.7"/>`;
  body += `<text x="52" y="${ly + 12}" fill="${C.text}" font-size="13">stayed above the floor (brighter: further above)</text>`;
  body += `<rect x="380" y="${ly}" width="14" height="14" rx="3" fill="${C.below}" fill-opacity="0.9"/>`;
  body += `<text x="400" y="${ly + 12}" fill="${C.text}" font-size="13">went below the floor</text>`;
  return frame(
    W,
    H,
    'Lowest value as a share of the floor, by check interval',
    'Backtest, MON/USDT 2026-11-23 to 11-25 (trade ticks below 1 minute), floor 90, band 5%, fee 0.30%',
    body,
  );
}

// Chart 3: the worst fall of the price over a span, from the trade ticks.
function chartGapTable() {
  const rows = summary.gapTable.filter((g) => g.dataset.startsWith('ticks'));
  const notes = { 0.3: 'one Monad block', 12: 'one Ethereum block' };
  const W = 960, H = 430;
  const L = 170, R = 250, T = 110, B = 56;
  const pw = W - L - R;
  const rh = (H - T - B) / rows.length;
  const xMax = Math.ceil(Math.max(...rows.map((g) => g.worstFallPct)) / 5) * 5;
  const x = (v) => L + (v / xMax) * pw;
  let body = '';
  for (let v = 0; v <= xMax; v += 5) {
    body += `<line x1="${x(v)}" x2="${x(v)}" y1="${T - 6}" y2="${H - B}" stroke="${C.grid}" stroke-width="1"/>`;
    body += `<text x="${x(v)}" y="${H - B + 18}" fill="${C.muted}" font-size="12" text-anchor="middle">${v}%</text>`;
  }
  body += `<text x="${W - R + 24}" y="${T - 14}" fill="${C.muted}" font-size="12">largest multiplier that</text>`;
  body += `<text x="${W - R + 24}" y="${T}" fill="${C.muted}" font-size="12">survives that one fall</text>`;
  rows.forEach((g, i) => {
    const cy = T + i * rh + rh / 2;
    const note = notes[g.seconds];
    body += `<text x="${L - 14}" y="${cy + (note ? 0 : 5)}" fill="${C.text}" font-size="13" font-weight="600" text-anchor="end">${esc(g.label)}</text>`;
    if (note) body += `<text x="${L - 14}" y="${cy + 15}" fill="${C.muted}" font-size="11" text-anchor="end">${esc(note)}</text>`;
    body += `<rect x="${L}" y="${cy - rh * 0.32}" width="${x(g.worstFallPct) - L}" height="${rh * 0.64}" rx="4" fill="${C.hold}"/>`;
    body += `<text x="${x(g.worstFallPct) + 8}" y="${cy + 5}" fill="${C.text}" font-size="13">${fmt(g.worstFallPct)}%</text>`;
    body += `<text x="${W - R + 24}" y="${cy + 5}" fill="${C.safe}" font-size="13" font-weight="600">${fmt(g.maxMultiplierFee30, 1)}x</text>`;
  });
  return frame(
    W,
    H,
    'Worst fall of the MON price over a span',
    `Bybit MONUSDT trade ticks, ${rows[0].dataset.replace(/^ticks /, '').replace(/T[0-9:.]+Z/g, '')}; band 5%, pool fee 0.30%`,
    body,
  );
}

const charts = {
  'chart-final-vs-hold.svg': chartFinalVsHold(),
  'chart-check-interval.svg': chartCheckInterval(),
  'chart-worst-fall.svg': chartGapTable(),
};
for (const [name, svg] of Object.entries(charts)) {
  writeFileSync(join(outDir, name), svg);
  console.log(`wrote docs/assets/${name}`);
}
