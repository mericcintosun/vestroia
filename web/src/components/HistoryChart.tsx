"use client";

import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import type { Address } from "viem";
import { useConnection } from "wagmi";
import { deployment } from "@/lib/deployment.ts";
import { formatPercent, formatAmount, shortAddress } from "@/lib/format.ts";
import { readHistory } from "@/lib/reads.ts";
import type { Checkpoint } from "@/lib/reads.ts";
import { useVaultData } from "./VaultData.tsx";

const W = 1000;
const H1 = 280;
const H2 = 110;
const PAD = { left: 70, right: 20, top: 16, bottom: 26 };

interface Point {
  t: number;
  value: number;
  exposure: number;
  live: boolean;
}

function timeLabel(seconds: number): string {
  return new Date(seconds * 1000).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

export function HistoryChart() {
  const { client, snapshot, config, selected } = useVaultData();
  const { address } = useConnection();
  const userHasPosition = snapshot?.user?.position !== undefined;
  // A clicked row first, then the connected account's position, then the first row of the live watch.
  const firstRow = snapshot === undefined ? undefined : [...snapshot.positions].sort((a, b) => Number(b.multiplierWad - a.multiplierWad))[0]?.account;
  const account: Address | undefined = selected ?? (userHasPosition ? address : firstRow);
  const position =
    account === undefined
      ? undefined
      : (snapshot?.positions.find((p) => p.account.toLowerCase() === account.toLowerCase()) ??
        (snapshot?.user?.position !== undefined && snapshot.user.account.toLowerCase() === account.toLowerCase() ? snapshot.user.position : undefined));
  const checkpointCount = position?.checkpointCount;
  const [history, setHistory] = useState<{ account: Address; points: Checkpoint[] }>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    if (account === undefined) return;
    let cancelled = false;
    readHistory(client, deployment, account, 512n)
      .then((points) => {
        if (!cancelled) {
          setHistory({ account, points });
          setError(undefined);
        }
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(e instanceof Error ? e.message.split("\n")[0] : String(e));
      });
    return () => {
      cancelled = true;
    };
  }, [client, account, checkpointCount]);

  const header = (
    <div className="mb-4">
      <h2 className="text-2xl font-semibold tracking-tight">History</h2>
      <p className="mt-1 text-sm text-muted">
        Position value and floor, from the checkpoints the vault keeps on chain (at opening, on each deposit, on locking in gains and after every rebalance); the last point is the live value.
      </p>
    </div>
  );

  if (account === undefined || config === undefined || snapshot === undefined) {
    return (
      <section id="history" className="py-8">
        {header}
        <div className="rounded-2xl border border-rule bg-panel px-6 py-10 text-center text-muted">Click a row in Live to see its chart, or connect a wallet that has a position.</div>
      </section>
    );
  }

  const scale = 10 ** config.safeDecimals;
  const points: Point[] = (history?.account === account ? history.points : []).map((c) => ({ t: c.timestamp, value: Number(c.value) / scale, exposure: c.exposureBps / 1e4, live: false }));
  if (position !== undefined) {
    points.push({ t: Number(snapshot.timestamp), value: Number(position.valueTwap) / scale, exposure: position.valueTwap === 0n ? 0 : Number((position.exposureTwap * 10_000n) / position.valueTwap) / 1e4, live: true });
  }
  const floor = position === undefined ? undefined : Number(position.floor) / scale;

  let chart: ReactNode;
  if (position === undefined) {
    chart = <div className="px-6 py-10 text-center text-muted">{shortAddress(account)} has no open position.</div>;
  } else if (history === undefined || history.account !== account) {
    chart = <div className="px-6 py-10 text-center text-muted">{error !== undefined ? `Could not read the history: ${error}` : "Reading the history from the chain…"}</div>;
  } else {
    const t0 = points[0]?.t ?? 0;
    const t1 = Math.max(points[points.length - 1]?.t ?? t0 + 1, t0 + 1);
    const values = points.map((p) => p.value).concat(floor === undefined ? [] : [floor]);
    const lo = Math.min(...values);
    const hi = Math.max(...values);
    const span = Math.max(hi - lo, hi * 0.01);
    const yMin = lo - span * 0.12;
    const yMax = hi + span * 0.12;
    const x = (t: number): number => PAD.left + ((t - t0) / (t1 - t0)) * (W - PAD.left - PAD.right);
    const y = (v: number): number => PAD.top + (1 - (v - yMin) / (yMax - yMin)) * (H1 - PAD.top - PAD.bottom);
    const line = points.map((p, i) => `${i === 0 ? "M" : "L"}${x(p.t).toFixed(1)},${y(p.value).toFixed(1)}`).join(" ");
    const floorY = floor === undefined ? undefined : y(floor);
    const area = floorY === undefined ? "" : `${line} L${x(t1).toFixed(1)},${floorY.toFixed(1)} L${x(t0).toFixed(1)},${floorY.toFixed(1)} Z`;
    const ticks = [yMin + (yMax - yMin) * 0.2, yMin + (yMax - yMin) * 0.5, yMin + (yMax - yMin) * 0.8];
    const y2 = (share: number): number => PAD.top + (1 - share) * (H2 - PAD.top - PAD.bottom);
    // Exposure share is a step function: it holds until the next checkpoint.
    const steps = points.map((p, i) => {
      const next = points[i + 1];
      return `${i === 0 ? "M" : "L"}${x(p.t).toFixed(1)},${y2(p.exposure).toFixed(1)} L${x(next?.t ?? p.t).toFixed(1)},${y2(p.exposure).toFixed(1)}`;
    });
    const exposureArea = `${steps.join(" ")} L${x(t1).toFixed(1)},${y2(0).toFixed(1)} L${x(t0).toFixed(1)},${y2(0).toFixed(1)} Z`;
    const last = points[points.length - 1];
    chart = (
      <div className="px-4 pb-4 pt-2">
        <svg viewBox={`0 0 ${W} ${H1}`} className="w-full" role="img" aria-label="Position value and floor">
          {ticks.map((v) => (
            <g key={v}>
              <line x1={PAD.left} x2={W - PAD.right} y1={y(v)} y2={y(v)} stroke="#1e2840" strokeDasharray="3 5" />
              <text x={PAD.left - 10} y={y(v) + 4} textAnchor="end" fontSize="13" fill="#5b6580" className="num">
                {v.toLocaleString("en-US", { maximumFractionDigits: 2, minimumFractionDigits: 2 })}
              </text>
            </g>
          ))}
          {area !== "" && <path d={area} fill="#836ef9" opacity="0.14" />}
          <path d={line} fill="none" stroke="#836ef9" strokeWidth="3" strokeLinejoin="round" />
          {points.map((p) => (
            <circle key={`${p.t}-${p.value}-${p.live}`} cx={x(p.t)} cy={y(p.value)} r={p.live ? 6 : 3.5} fill={p.live ? "#e6e9f2" : "#836ef9"} />
          ))}
          {floorY !== undefined && floor !== undefined && (
            <g>
              <line x1={PAD.left} x2={W - PAD.right} y1={floorY} y2={floorY} stroke="#e6e9f2" strokeWidth="3" />
              <text x={W - PAD.right} y={floorY + 20} textAnchor="end" fontSize="14" fill="#e6e9f2">
                current floor {floor.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </text>
            </g>
          )}
          <text x={PAD.left} y={H1 - 6} fontSize="12" fill="#5b6580">
            {timeLabel(t0)}
          </text>
          <text x={W - PAD.right} y={H1 - 6} fontSize="12" fill="#5b6580" textAnchor="end">
            {timeLabel(t1)}
          </text>
        </svg>
        <div className="mt-2 flex items-center justify-between px-2 text-xs text-muted">
          <span>Risk asset share</span>
          {last !== undefined && <span className="num text-risk">now {formatPercent(last.exposure, 1)}</span>}
        </div>
        <svg viewBox={`0 0 ${W} ${H2}`} className="w-full" role="img" aria-label="Risk asset share">
          <rect x={PAD.left} y={PAD.top} width={W - PAD.left - PAD.right} height={H2 - PAD.top - PAD.bottom} fill="#2dd4bf" opacity="0.12" />
          <path d={exposureArea} fill="#f5a524" opacity="0.85" />
          <text x={PAD.left - 10} y={y2(1) + 4} textAnchor="end" fontSize="12" fill="#5b6580">
            100%
          </text>
          <text x={PAD.left - 10} y={y2(0) + 4} textAnchor="end" fontSize="12" fill="#5b6580">
            0%
          </text>
        </svg>
      </div>
    );
  }

  return (
    <section id="history" className="py-8">
      {header}
      <div className="rounded-2xl border border-rule bg-panel">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-rule px-5 py-3 text-sm">
          <span className="font-mono text-text">{shortAddress(account)}</span>
          {position !== undefined && (
            <span className="num text-muted">
              {formatAmount(position.multiplierWad, 18, 1)}x · floor {formatAmount(position.floor, config.safeDecimals, 2)} {config.safeSymbol} · {position.checkpointCount} checkpoints
            </span>
          )}
        </div>
        {chart}
      </div>
    </section>
  );
}
