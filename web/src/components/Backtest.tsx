"use client";

import { useState } from "react";
import { formatNumber } from "@/lib/format.ts";

export interface BacktestRun {
  window: string;
  multiplier: number;
  intervalSeconds: number;
  feeBps: number;
  hold: number;
  final: number;
  min: number;
  breached: boolean;
  rebalances: number;
}

const WINDOW_LABELS: Record<string, string> = {
  crash: "Crash (14 days)",
  "unlock-day": "Unlock day",
  "unlock-crash-8h": "Unlock, 8-hour fall",
  "unlock-crash-4h": "Unlock, 4-hour fall",
  rally: "Rally (14 days)",
  chop: "Sideways (14 days)",
  full: "All data",
};

const INTERVAL_LABELS: Record<number, string> = { 0.3: "0.3 s (one Monad block)", 1: "1 s", 12: "12 s", 60: "1 min", 3600: "1 hour", 86400: "1 day" };

export function Backtest({ runs, headlineFeeBps, bandBps, generatedAt, source }: { runs: BacktestRun[]; headlineFeeBps: number; bandBps: number; generatedAt: string; source: string }) {
  const intervals = [...new Set(runs.map((r) => r.intervalSeconds))].sort((a, b) => a - b);
  const fees = [...new Set(runs.map((r) => r.feeBps))].sort((a, b) => b - a);
  const multipliers = [...new Set(runs.map((r) => r.multiplier))].sort((a, b) => a - b);
  const windowOrder = [...new Set(runs.map((r) => r.window))];
  const [interval, setInterval] = useState(intervals.includes(60) ? 60 : (intervals[0] ?? 60));
  const [fee, setFee] = useState(fees.includes(headlineFeeBps) ? headlineFeeBps : (fees[0] ?? headlineFeeBps));
  const selected = runs.filter((r) => r.intervalSeconds === interval && r.feeBps === fee);
  const windows = windowOrder.filter((w) => selected.some((r) => r.window === w));

  return (
    <section id="backtest" className="py-8">
      <div className="mb-4">
        <h2 className="text-2xl font-semibold tracking-tight">Backtest</h2>
        <p className="mt-1 max-w-4xl text-sm text-muted">
          The same rule on real MON/USDT prices ({source}), in a floating-point simulation: start 100, floor 90, rebalance band {formatNumber(bandBps / 100, 0)}%. Each cell is the final value
          and the lowest value during the period; runs that fell below the floor are red. Past data does not predict the future. Generated: {generatedAt}.
        </p>
      </div>
      <div className="mb-4 flex flex-wrap items-center gap-6 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-muted">Check interval</span>
          {intervals.map((i) => (
            <button key={i} type="button" onClick={() => setInterval(i)} className={`rounded-lg border px-3 py-1.5 ${i === interval ? "border-accent bg-accent text-white" : "border-rule bg-panel text-muted hover:text-text"}`}>
              {INTERVAL_LABELS[i] ?? `${i} s`}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-muted">Pool fee</span>
          {fees.map((f) => (
            <button key={f} type="button" onClick={() => setFee(f)} className={`rounded-lg border px-3 py-1.5 ${f === fee ? "border-accent bg-accent text-white" : "border-rule bg-panel text-muted hover:text-text"}`}>
              {formatNumber(f / 100, 2)}%
            </button>
          ))}
        </div>
      </div>
      <div className="overflow-x-auto rounded-2xl border border-rule bg-panel">
        <table className="w-full min-w-[1000px] text-left">
          <thead>
            <tr className="border-b border-rule text-xs tracking-wide text-dim">
              <th className="px-5 py-3 font-normal">Period</th>
              <th className="px-4 py-3 font-normal">Holding MON: final</th>
              {multipliers.map((m) => (
                <th key={m} className="px-4 py-3 font-normal">
                  {m}x: final / lowest
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {windows.map((w) => {
              const row = selected.filter((r) => r.window === w);
              const hold = row[0]?.hold;
              return (
                <tr key={w} className="border-b border-rule/70 last:border-b-0">
                  <td className="px-5 py-3 text-text">{WINDOW_LABELS[w] ?? w}</td>
                  <td className={`num px-4 py-3 text-lg ${hold !== undefined && hold < 90 ? "text-risk" : "text-text"}`}>{hold === undefined ? "-" : formatNumber(hold, 2)}</td>
                  {multipliers.map((m) => {
                    const run = row.find((r) => r.multiplier === m);
                    if (run === undefined) return <td key={m} className="px-4 py-3 text-dim">no data</td>;
                    return (
                      <td key={m} className="num px-4 py-3">
                        <span className="text-lg text-text">{formatNumber(run.final, 2)}</span>
                        <span className={`ml-2 text-sm ${run.breached ? "font-semibold text-breach" : "text-muted"}`}>/ {formatNumber(run.min, 2)}</span>
                      </td>
                    );
                  })}
                </tr>
              );
            })}
            {windows.length === 0 && (
              <tr>
                <td colSpan={multipliers.length + 2} className="px-5 py-8 text-center text-muted">
                  No runs in the summary file for this interval and fee.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-xs text-dim">
        The lowest value of holding MON during the period is not in the summary file, so only its final value is shown. Intervals under 1 second exist only for the unlock periods, which have
        tick data. The simulation has no TWAP lag, price impact or slippage.
      </p>
    </section>
  );
}
