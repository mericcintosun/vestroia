"use client";

import { useEffect, useRef, useState } from "react";
import { useConnection } from "wagmi";
import { explorerAddress } from "@/lib/chain.ts";
import { formatPercent, formatAmount, ratio, shortAddress } from "@/lib/format.ts";
import type { PositionRow } from "@/lib/reads.ts";
import { useVaultData } from "./VaultData.tsx";

/**
 * Distance to the floor. The solid line is the floor; the bar to its right is the cushion left, as
 * a share of the cushion the position started with (principal - floor). A value under its floor
 * shows as a red bar to the left of the line.
 */
export function CushionBar({ value, floor, principal }: { value: bigint; floor: bigint; principal: bigint }) {
  const startCushion = principal > floor ? principal - floor : floor / 10n;
  const share = ratio(value - floor, startCushion);
  const below = value < floor;
  const leftZone = 14; // percent of the track reserved for "under the floor"
  const maxShare = 1.25;
  const width = below ? Math.min(-share / 0.5, 1) * leftZone : (Math.min(Math.max(share, 0), maxShare) / maxShare) * (100 - leftZone);
  return (
    <div className="w-full">
      <div className="relative h-4 w-full rounded-sm bg-panel-2">
        {below ? (
          <div className="absolute top-0 h-full rounded-l-sm bg-breach" style={{ right: `${100 - leftZone}%`, width: `${width}%` }} />
        ) : (
          <div className="absolute top-0 h-full rounded-r-sm bg-accent transition-[width] duration-500" style={{ left: `${leftZone}%`, width: `${width}%` }} />
        )}
        {/* 100% of the starting cushion */}
        <div className="absolute top-0 h-full w-px bg-dim" style={{ left: `${leftZone + (100 - leftZone) / maxShare}%` }} />
        {/* the floor */}
        <div className="absolute -top-1 h-6 w-1 rounded-sm bg-floor" style={{ left: `calc(${leftZone}% - 2px)` }} />
      </div>
      <div className={`mt-1 text-right text-xs ${below ? "text-breach" : "text-dim"}`}>{below ? "below the floor" : `cushion left: ${formatPercent(share, 0)} of the start`}</div>
    </div>
  );
}

function RiskSplit({ exposure, value }: { exposure: bigint; value: bigint }) {
  const share = Math.min(Math.max(ratio(exposure, value), 0), 1);
  return (
    <div>
      <div className="num text-xl font-semibold text-risk">{formatPercent(share, 1)}</div>
      <div className="mt-1 flex h-2 w-full overflow-hidden rounded-sm">
        <div className="bg-risk" style={{ width: `${share * 100}%` }} />
        <div className="flex-1 bg-safe/70" />
      </div>
    </div>
  );
}

const columns = "grid grid-cols-[1.1fr_0.6fr_0.9fr_1.1fr_0.9fr_2fr_1fr_0.95fr] items-center gap-5";

export function LiveWatch() {
  const { snapshot, config, selected, setSelected } = useVaultData();
  const { address } = useConnection();
  const lastSeen = useRef(new Map<string, bigint>());
  const [flashes, setFlashes] = useState<Record<string, string>>({});

  // A row flashes when its position's lastRebalanceBlock moves forward.
  useEffect(() => {
    if (snapshot === undefined) return;
    const next: Record<string, string> = {};
    for (const p of snapshot.positions) {
      const previous = lastSeen.current.get(p.account);
      if (previous !== undefined && p.lastRebalanceBlock > previous) next[p.account] = p.lastRebalanceBlock.toString();
      lastSeen.current.set(p.account, p.lastRebalanceBlock);
    }
    if (Object.keys(next).length > 0) setFlashes((current) => ({ ...current, ...next }));
  }, [snapshot]);

  const ready = snapshot !== undefined && config !== undefined;
  const money = (v: bigint): string => (config === undefined ? "" : formatAmount(v, config.safeDecimals, 2));
  const sorted: PositionRow[] = ready ? [...snapshot.positions].sort((a, b) => Number(b.multiplierWad - a.multiplierWad)) : [];

  return (
    <section id="live" className="py-8">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-2xl font-semibold tracking-tight">Live</h2>
          <p className="mt-1 text-sm text-muted">
            Every open position in the vault, read once per second. Value is at the TWAP, the vault's valuation price, with the pool's instant (spot) price beside it.
            Click a row to draw its history below.
          </p>
        </div>
        {ready && (
          <div className="num text-sm text-muted">
            block <span className="text-text">{formatAmount(snapshot.block, 0, 0)}</span> · TWAP{" "}
            <span className="text-text">{formatAmount(snapshot.twapWad, 18, 6)}</span> · spot <span className="text-text">{formatAmount(snapshot.spotWad, 18, 6)}</span>
          </div>
        )}
      </div>

      <div className="overflow-x-auto rounded-2xl border border-rule bg-panel">
        <div className="min-w-[1100px]">
          <div className={`${columns} border-b border-rule px-5 py-3 text-xs uppercase tracking-wider text-dim`}>
            <span>Account</span>
            <span>Multiplier</span>
            <span>Floor</span>
            <span>Value (TWAP)</span>
            <span>Value (spot)</span>
            <span>Value / floor</span>
            <span>Risk asset share</span>
            <span>Last rebalance</span>
          </div>
          {!ready && <div className="px-5 py-10 text-center text-muted">Reading positions from the chain…</div>}
          {ready && sorted.length === 0 && <div className="px-5 py-10 text-center text-muted">There are no open positions in the vault right now.</div>}
          {ready &&
            sorted.map((p) => {
              const overFloor = ratio(p.valueTwap, p.floor);
              const below = p.valueTwap < p.floor;
              const belowSpot = p.valueSpot < p.floor;
              const isUser = address !== undefined && p.account.toLowerCase() === address.toLowerCase();
              const isSelected = selected !== undefined && selected.toLowerCase() === p.account.toLowerCase();
              const flash = flashes[p.account];
              return (
                <div
                  key={p.account}
                  role="button"
                  tabIndex={0}
                  onClick={() => setSelected(p.account)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") setSelected(p.account);
                  }}
                  className={`relative cursor-pointer border-b border-rule/70 px-5 py-4 last:border-b-0 hover:bg-panel-2 ${isSelected ? "bg-accent-soft" : ""}`}
                >
                  {flash !== undefined && <div key={flash} className="flash pointer-events-none absolute inset-0" />}
                  <div className={`relative ${columns}`}>
                    <div className="min-w-0">
                      <a href={explorerAddress(p.account)} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} className="font-mono text-base text-text hover:text-accent">
                        {shortAddress(p.account)}
                      </a>
                      <div className="mt-1 flex flex-wrap gap-1.5 text-xs">
                        {isUser && <span className="rounded bg-accent px-1.5 py-0.5 font-semibold text-white">you</span>}
                        {p.needsRebalance && <span className="rounded border border-risk/60 px-1.5 py-0.5 text-risk">rebalance deferred</span>}
                      </div>
                    </div>
                    <div className="num text-2xl font-semibold text-text">{formatAmount(p.multiplierWad, 18, 1)}x</div>
                    <div>
                      <div className="num text-xl text-text">{money(p.floor)}</div>
                      <div className="text-xs text-dim">floor share {formatPercent(p.floorBps / 1e4, 0)}</div>
                    </div>
                    <div className={`num text-3xl font-semibold ${below ? "text-breach" : "text-text"}`}>{money(p.valueTwap)}</div>
                    <div className={`num text-xl ${belowSpot ? "text-breach" : "text-muted"}`}>{money(p.valueSpot)}</div>
                    <div>
                      <div className={`num mb-1.5 text-3xl font-semibold ${below ? "text-breach" : "text-text"}`}>{formatPercent(overFloor, 1)}</div>
                      <CushionBar value={p.valueTwap} floor={p.floor} principal={p.principal} />
                    </div>
                    <RiskSplit exposure={p.exposureTwap} value={p.valueTwap} />
                    <div>
                      <div className="num text-base text-text">{p.lastRebalanceBlock === 0n ? "none yet" : `#${formatAmount(p.lastRebalanceBlock, 0, 0)}`}</div>
                      {p.lastRebalanceBlock !== 0n && (
                        <div className="num text-xs text-dim">{formatAmount(snapshot.block - p.lastRebalanceBlock, 0, 0)} blocks ago</div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
        </div>
      </div>
      <p className="mt-2 text-xs text-dim">
        Value / floor: the position's value as a share of its floor; below 100% means under the floor and is shown in red. The white line on the bar is the floor; the purple bar
        shows the cushion left as a share of the starting cushion (principal - floor). Orange: risk asset ({config?.riskSymbol ?? "tMON"}), teal: safe
        asset ({config?.safeSymbol ?? "tUSD"}).
      </p>
    </section>
  );
}
