"use client";

import { useState } from "react";
import { formatNumberTr } from "@/lib/format.ts";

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
  crash: "Çöküş (14 gün)",
  "unlock-day": "Kilit açılım günü",
  "unlock-crash-8h": "Kilit açılımı, 8 saatlik düşüş",
  "unlock-crash-4h": "Kilit açılımı, 4 saatlik düşüş",
  rally: "Yükseliş (14 gün)",
  chop: "Yatay seyir (14 gün)",
  full: "Tüm veri",
};

const INTERVAL_LABELS: Record<number, string> = { 0.3: "0,3 sn (bir Monad bloğu)", 1: "1 sn", 12: "12 sn", 60: "1 dk", 3600: "1 saat", 86400: "1 gün" };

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
    <section id="geri-test" className="py-8">
      <div className="mb-4">
        <h2 className="text-2xl font-semibold tracking-tight">Geri test</h2>
        <p className="mt-1 max-w-4xl text-sm text-muted">
          Gerçek MON/USDT fiyatları ({source}) üzerinde aynı kural, kayan noktalı bir simülasyonla: başlangıç 100, taban 90, dengeleme bandı %{formatNumberTr(bandBps / 100, 0)}. Her hücre bitiş
          değeri ve dönem içindeki en düşük değerdir; tabanın altına inen koşular kırmızıdır. Geçmiş veri geleceği göstermez. Üretim: {generatedAt}.
        </p>
      </div>
      <div className="mb-4 flex flex-wrap items-center gap-6 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-muted">Kontrol aralığı</span>
          {intervals.map((i) => (
            <button key={i} type="button" onClick={() => setInterval(i)} className={`rounded-lg border px-3 py-1.5 ${i === interval ? "border-accent bg-accent text-white" : "border-rule bg-panel text-muted hover:text-text"}`}>
              {INTERVAL_LABELS[i] ?? `${i} sn`}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-muted">Havuz ücreti</span>
          {fees.map((f) => (
            <button key={f} type="button" onClick={() => setFee(f)} className={`rounded-lg border px-3 py-1.5 ${f === fee ? "border-accent bg-accent text-white" : "border-rule bg-panel text-muted hover:text-text"}`}>
              %{formatNumberTr(f / 100, 2)}
            </button>
          ))}
        </div>
      </div>
      <div className="overflow-x-auto rounded-2xl border border-rule bg-panel">
        <table className="w-full min-w-[1000px] text-left">
          <thead>
            <tr className="border-b border-rule text-xs tracking-wide text-dim">
              <th className="px-5 py-3 font-normal">Dönem</th>
              <th className="px-4 py-3 font-normal">MON tutmak: bitiş</th>
              {multipliers.map((m) => (
                <th key={m} className="px-4 py-3 font-normal">
                  {m}x: bitiş / en düşük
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
                  <td className={`num px-4 py-3 text-lg ${hold !== undefined && hold < 90 ? "text-risk" : "text-text"}`}>{hold === undefined ? "-" : formatNumberTr(hold, 2)}</td>
                  {multipliers.map((m) => {
                    const run = row.find((r) => r.multiplier === m);
                    if (run === undefined) return <td key={m} className="px-4 py-3 text-dim">veri yok</td>;
                    return (
                      <td key={m} className="num px-4 py-3">
                        <span className="text-lg text-text">{formatNumberTr(run.final, 2)}</span>
                        <span className={`ml-2 text-sm ${run.breached ? "font-semibold text-breach" : "text-muted"}`}>/ {formatNumberTr(run.min, 2)}</span>
                      </td>
                    );
                  })}
                </tr>
              );
            })}
            {windows.length === 0 && (
              <tr>
                <td colSpan={multipliers.length + 2} className="px-5 py-8 text-center text-muted">
                  Bu aralık ve ücret için özet dosyasında koşu yok.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-xs text-dim">
        MON tutmanın dönem içindeki en düşük değeri özet dosyasında bulunmadığı için yalnızca bitiş değeri gösterilir. 1 saniyenin altındaki aralıklar yalnızca tik verisi olan kilit açılımı dönemlerinde
        vardır. Simülasyonda TWAP gecikmesi, fiyat etkisi ve kayma yoktur.
      </p>
    </section>
  );
}
