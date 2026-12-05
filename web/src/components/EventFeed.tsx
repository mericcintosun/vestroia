"use client";

import { useEffect, useRef, useState } from "react";
import { explorerTx } from "@/lib/chain.ts";
import { deployment } from "@/lib/deployment.ts";
import { formatPercent, formatAmount, shortAddress } from "@/lib/format.ts";
import { readEvents } from "@/lib/reads.ts";
import type { FeedEvent, FeedEventName, VaultConfig } from "@/lib/reads.ts";
import { useVaultData } from "./VaultData.tsx";

/** The public RPC caps eth_getLogs at 100 blocks. */
const CHUNK = 100n;
/** Blocks read back on load, newest first. */
const BACKFILL = 1000n;
const POLL_MS = 2000;
const KEEP = 60;

const labels: Record<FeedEventName, { text: string; className: string }> = {
  Rebalanced: { text: "Rebalanced", className: "text-accent" },
  RebalanceDeferred: { text: "Rebalance deferred", className: "text-risk" },
  FloorBreached: { text: "Below the floor", className: "text-breach" },
  Opened: { text: "Position opened", className: "text-safe" },
  Deposited: { text: "Deposited", className: "text-safe" },
  Withdrawn: { text: "Withdrawn", className: "text-muted" },
  WithdrawnInKind: { text: "Withdrawn in kind", className: "text-muted" },
  GainsLocked: { text: "Gains locked in", className: "text-safe" },
};

function describe(e: FeedEvent, c: VaultConfig): string {
  const a = e.args;
  const safe = (v: unknown): string => `${formatAmount(v as bigint, c.safeDecimals, 2)} ${c.safeSymbol}`;
  const risk = (v: unknown): string => `${formatAmount(v as bigint, c.riskDecimals, 2)} ${c.riskSymbol}`;
  const share = (v: unknown): string => formatPercent(Number(v) / 1e4, 0);
  switch (e.name) {
    case "Rebalanced":
      return Number(a.action) === 1
        ? `sold ${risk(a.amountIn)}, received ${safe(a.amountOut)} · value ${safe(a.value)} · floor ${safe(a.floor)}`
        : `bought ${risk(a.amountOut)} with ${safe(a.amountIn)} · value ${safe(a.value)} · floor ${safe(a.floor)}`;
    case "RebalanceDeferred":
      return Number(a.reason) === 0 ? "Market price is outside the TWAP limit; the trade was deferred" : "The trade is too small to produce any output";
    case "FloorBreached":
      return `value ${safe(a.value)} · floor ${safe(a.floor)}`;
    case "Opened":
      return `${safe(a.amount)} · floor ${safe(a.floor)} (${share(a.floorBps)}) · ${formatAmount(a.multiplierWad as bigint, 18, 1)}x`;
    case "Deposited":
      return `${safe(a.amount)} · new floor ${safe(a.floor)}`;
    case "Withdrawn":
      return `${share(a.shareBps)} · ${safe(a.safeOut)} paid out · remaining floor ${safe(a.floor)}`;
    case "WithdrawnInKind":
      return `${share(a.shareBps)} · ${safe(a.safeOut)} + ${risk(a.riskOut)} · remaining floor ${safe(a.floor)}`;
    case "GainsLocked":
      return `floor ${safe(a.previousFloor)} → ${safe(a.floor)}`;
  }
}

export function EventFeed() {
  const { client, snapshot, config } = useVaultData();
  const headRef = useRef<bigint | undefined>(undefined);
  headRef.current = snapshot?.block;
  const [events, setEvents] = useState<FeedEvent[]>([]);
  const [scanned, setScanned] = useState<{ from: bigint; to: bigint }>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    let cancelled = false;
    let next: bigint | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const add = (list: FeedEvent[]): void => {
      if (list.length === 0) return;
      setEvents((previous) => {
        const byId = new Map(previous.map((e) => [e.id, e]));
        for (const e of list) byId.set(e.id, e);
        return [...byId.values()].sort((x, y) => (x.block === y.block ? y.logIndex - x.logIndex : x.block > y.block ? -1 : 1)).slice(0, KEEP);
      });
    };
    const run = async (): Promise<void> => {
      let delay = POLL_MS;
      const head = headRef.current;
      if (head !== undefined) {
        try {
          if (next === undefined) {
            const start = (() => {
              const wanted = head - BACKFILL + 1n;
              const deployed = BigInt(deployment.deployedAtBlock);
              return wanted > deployed ? wanted : deployed;
            })();
            let to = head;
            while (to >= start && !cancelled) {
              const from = to - CHUNK + 1n > start ? to - CHUNK + 1n : start;
              add(await readEvents(client, deployment, from, to));
              setScanned({ from, to: head });
              to = from - 1n;
              await new Promise((resolve) => setTimeout(resolve, 150));
            }
            next = head + 1n;
          } else if (head >= next) {
            const to = head - next + 1n > CHUNK ? next + CHUNK - 1n : head;
            add(await readEvents(client, deployment, next, to));
            setScanned((s) => ({ from: s?.from ?? next ?? to, to }));
            next = to + 1n;
            if (head > to) delay = 300; // catching up
          }
          setError(undefined);
        } catch (e) {
          setError(e instanceof Error ? ((e as { shortMessage?: string }).shortMessage ?? e.message.split("\n")[0]) : String(e));
        }
      } else {
        delay = 500;
      }
      if (!cancelled) timer = setTimeout(() => void run(), delay);
    };
    void run();
    return () => {
      cancelled = true;
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [client]);

  return (
    <section id="events" className="py-8">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-2xl font-semibold tracking-tight">Events</h2>
          <p className="mt-1 text-sm text-muted">The vault's on-chain events, newest first.</p>
        </div>
        {scanned !== undefined && (
          <div className="num text-sm text-dim">
            blocks scanned {formatAmount(scanned.from, 0, 0)} – {formatAmount(scanned.to, 0, 0)}
          </div>
        )}
      </div>
      <div className="max-h-[520px] overflow-y-auto rounded-2xl border border-rule bg-panel">
        {error !== undefined && <div className="border-b border-rule px-5 py-2 text-sm text-breach">Could not read events: {error}</div>}
        {config === undefined || scanned === undefined ? (
          <div className="px-5 py-8 text-center text-muted">Reading events from the chain…</div>
        ) : events.length === 0 ? (
          <div className="px-5 py-8 text-center text-muted">No vault events in the scanned blocks. New events appear here as they arrive.</div>
        ) : (
          events.map((e) => {
            const label = labels[e.name];
            return (
              <div key={e.id} className="feed-in border-b border-rule/70 px-5 py-2.5 text-sm last:border-b-0">
                <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
                  <span className={`font-semibold ${label.className}`}>{label.text}</span>
                  <span className="font-mono text-muted">{shortAddress(e.account)}</span>
                  <span className="num text-dim">#{formatAmount(e.block, 0, 0)}</span>
                  <a href={explorerTx(e.txHash)} target="_blank" rel="noreferrer" className="ml-auto text-accent hover:underline">
                    transaction ↗
                  </a>
                </div>
                <div className="num mt-1 text-text">{describe(e, config)}</div>
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}
