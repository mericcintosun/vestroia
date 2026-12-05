"use client";

import { formatAmount } from "@/lib/format.ts";
import { useVaultData } from "./VaultData.tsx";

function Stat({ label, value, unit, hint }: { label: string; value: string | undefined; unit?: string; hint?: string }) {
  return (
    <div className="rounded-xl border border-rule bg-panel px-5 py-4">
      <div className="text-sm text-muted">{label}</div>
      <div className="num mt-1 text-2xl font-semibold text-text">{value ?? <span className="text-base font-normal text-dim">Reading from the chain…</span>}</div>
      {value !== undefined && unit !== undefined && <div className="text-sm text-muted">{unit}</div>}
      {hint !== undefined && <div className="mt-1 text-xs text-dim">{hint}</div>}
    </div>
  );
}

/** The vault's totals and the pool's two prices, read from the chain once per second. */
export function VaultStats() {
  const { snapshot, config } = useVaultData();
  const pair = config === undefined ? undefined : `${config.safeSymbol} / ${config.riskSymbol}`;
  return (
    <div className="grid grid-cols-2 gap-3 pt-10 md:grid-cols-3 xl:grid-cols-6">
      <Stat label="Pool spot price" value={snapshot === undefined ? undefined : formatAmount(snapshot.spotWad, 18, 6)} {...(pair === undefined ? {} : { unit: pair })} />
      <Stat
        label="TWAP (valuation price)"
        value={snapshot === undefined ? undefined : formatAmount(snapshot.twapWad, 18, 6)}
        {...(pair === undefined ? {} : { unit: pair })}
        {...(config === undefined ? {} : { hint: `average of the last ${config.twapWindow} blocks` })}
      />
      <Stat label="Open positions" value={snapshot === undefined ? undefined : snapshot.accountCount.toString()} />
      <Stat
        label="Safe asset in the vault"
        value={snapshot === undefined || config === undefined ? undefined : formatAmount(snapshot.totalSafe, config.safeDecimals, 2)}
        {...(config === undefined ? {} : { unit: config.safeSymbol })}
      />
      <Stat
        label="Risk asset in the vault"
        value={snapshot === undefined || config === undefined ? undefined : formatAmount(snapshot.totalRisk, config.riskDecimals, 2)}
        {...(config === undefined ? {} : { unit: config.riskSymbol })}
      />
      <Stat
        label="Value of the risk asset (TWAP)"
        value={snapshot === undefined || config === undefined ? undefined : formatAmount((snapshot.totalRisk * snapshot.twapWad) / config.priceScale, config.safeDecimals, 2)}
        {...(config === undefined ? {} : { unit: config.safeSymbol })}
      />
    </div>
  );
}
