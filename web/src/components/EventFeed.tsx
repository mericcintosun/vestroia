"use client";

import { useEffect, useRef, useState } from "react";
import { explorerTx } from "@/lib/chain.ts";
import { deployment } from "@/lib/deployment.ts";
import { formatPercentTr, formatUnitsTr, shortAddress } from "@/lib/format.ts";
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
  Rebalanced: { text: "Dengelendi", className: "text-accent" },
  RebalanceDeferred: { text: "Dengeleme bekliyor", className: "text-risk" },
  FloorBreached: { text: "Taban altında", className: "text-breach" },
  Opened: { text: "Pozisyon açıldı", className: "text-safe" },
  Deposited: { text: "Yatırıldı", className: "text-safe" },
  Withdrawn: { text: "Çekildi", className: "text-muted" },
  WithdrawnInKind: { text: "Varlık olarak çekildi", className: "text-muted" },
  GainsLocked: { text: "Kazanç kilitlendi", className: "text-safe" },
};

function describe(e: FeedEvent, c: VaultConfig): string {
  const a = e.args;
  const safe = (v: unknown): string => `${formatUnitsTr(v as bigint, c.safeDecimals, 2)} ${c.safeSymbol}`;
  const risk = (v: unknown): string => `${formatUnitsTr(v as bigint, c.riskDecimals, 2)} ${c.riskSymbol}`;
  const share = (v: unknown): string => formatPercentTr(Number(v) / 1e4, 0);
  switch (e.name) {
    case "Rebalanced":
      return Number(a.action) === 1
        ? `${risk(a.amountIn)} satıldı, ${safe(a.amountOut)} alındı · değer ${safe(a.value)} · taban ${safe(a.floor)}`
        : `${safe(a.amountIn)} ile ${risk(a.amountOut)} alındı · değer ${safe(a.value)} · taban ${safe(a.floor)}`;
    case "RebalanceDeferred":
      return Number(a.reason) === 0 ? "Piyasa fiyatı TWAP sınırının dışında; işlem bekletildi" : "İşlem çıktı üretmeyecek kadar küçük";
    case "FloorBreached":
      return `değer ${safe(a.value)} · taban ${safe(a.floor)}`;
    case "Opened":
      return `${safe(a.amount)} · taban ${safe(a.floor)} (${share(a.floorBps)}) · ${formatUnitsTr(a.multiplierWad as bigint, 18, 1)}x`;
    case "Deposited":
      return `${safe(a.amount)} · yeni taban ${safe(a.floor)}`;
    case "Withdrawn":
      return `${share(a.shareBps)} · ${safe(a.safeOut)} ödendi · kalan taban ${safe(a.floor)}`;
    case "WithdrawnInKind":
      return `${share(a.shareBps)} · ${safe(a.safeOut)} + ${risk(a.riskOut)} · kalan taban ${safe(a.floor)}`;
    case "GainsLocked":
      return `taban ${safe(a.previousFloor)} → ${safe(a.floor)}`;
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
    <section id="olay-akisi" className="py-8">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-2xl font-semibold tracking-tight">Olay akışı</h2>
          <p className="mt-1 text-sm text-muted">Kasanın zincirdeki olayları, en yenisi üstte.</p>
        </div>
        {scanned !== undefined && (
          <div className="num text-sm text-dim">
            taranan bloklar {formatUnitsTr(scanned.from, 0, 0)} – {formatUnitsTr(scanned.to, 0, 0)}
          </div>
        )}
      </div>
      <div className="max-h-[520px] overflow-y-auto rounded-2xl border border-rule bg-panel">
        {error !== undefined && <div className="border-b border-rule px-5 py-2 text-sm text-breach">Olaylar okunamadı: {error}</div>}
        {config === undefined || scanned === undefined ? (
          <div className="px-5 py-8 text-center text-muted">Olaylar zincirden okunuyor…</div>
        ) : events.length === 0 ? (
          <div className="px-5 py-8 text-center text-muted">Taranan bloklarda kasa olayı yok. Yeni olaylar geldikçe burada görünür.</div>
        ) : (
          events.map((e) => {
            const label = labels[e.name];
            return (
              <div key={e.id} className="feed-in border-b border-rule/70 px-5 py-2.5 text-sm last:border-b-0">
                <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
                  <span className={`font-semibold ${label.className}`}>{label.text}</span>
                  <span className="font-mono text-muted">{shortAddress(e.account)}</span>
                  <span className="num text-dim">#{formatUnitsTr(e.block, 0, 0)}</span>
                  <a href={explorerTx(e.txHash)} target="_blank" rel="noreferrer" className="ml-auto text-accent hover:underline">
                    işlem ↗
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
