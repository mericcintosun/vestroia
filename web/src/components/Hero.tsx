"use client";

import { formatUnitsTr } from "@/lib/format.ts";
import { useVaultData } from "./VaultData.tsx";

function Stat({ label, value, unit, hint }: { label: string; value: string | undefined; unit?: string; hint?: string }) {
  return (
    <div className="rounded-xl border border-rule bg-panel px-5 py-4">
      <div className="text-sm text-muted">{label}</div>
      <div className="num mt-1 text-3xl font-semibold text-text">
        {value ?? <span className="text-base font-normal text-dim">Zincirden okunuyor…</span>}
      </div>
      {value !== undefined && unit !== undefined && <div className="text-sm text-muted">{unit}</div>}
      {hint !== undefined && <div className="mt-1 text-xs text-dim">{hint}</div>}
    </div>
  );
}

export function Hero() {
  const { snapshot, config } = useVaultData();
  const pair = config === undefined ? undefined : `${config.safeSymbol} / ${config.riskSymbol}`;
  return (
    <section className="grid gap-8 py-10 lg:grid-cols-[1.1fr_1.4fr] lg:items-end">
      <div>
        <h1 className="max-w-2xl text-4xl font-semibold leading-tight tracking-tight text-text md:text-5xl">
          Paranın ne kadarını korumak istediğini seç; kasa, fiyat düşerken riskli varlığı satarak pozisyonu o tabanın üstünde tutmayı hedefler.
        </h1>
        <div className="mt-6 flex items-center gap-3 text-sm text-muted">
          <span className="h-0.5 w-10 bg-floor" />
          <span>
            Taban: korumak istediğin tutar. Kasa, riskli varlıkta <span className="text-text">çarpan × (değer − taban)</span> kadar tutar; kalanı{" "}
            <span className="text-safe">{config?.safeSymbol ?? "tUSD"}</span> olarak bekler.
          </span>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
        <Stat label="Havuz spot fiyatı" value={snapshot === undefined ? undefined : formatUnitsTr(snapshot.spotWad, 18, 6)} {...(pair === undefined ? {} : { unit: pair })} />
        <Stat
          label="TWAP (değerleme fiyatı)"
          value={snapshot === undefined ? undefined : formatUnitsTr(snapshot.twapWad, 18, 6)}
          {...(pair === undefined ? {} : { unit: pair })}
          {...(config === undefined ? {} : { hint: `son ${config.twapWindow} bloğun ortalaması` })}
        />
        <Stat label="Açık pozisyon" value={snapshot === undefined ? undefined : snapshot.accountCount.toString()} />
        <Stat
          label="Kasadaki güvenli varlık"
          value={snapshot === undefined || config === undefined ? undefined : formatUnitsTr(snapshot.totalSafe, config.safeDecimals, 2)}
          {...(config === undefined ? {} : { unit: config.safeSymbol })}
        />
        <Stat
          label="Kasadaki riskli varlık"
          value={snapshot === undefined || config === undefined ? undefined : formatUnitsTr(snapshot.totalRisk, config.riskDecimals, 2)}
          {...(config === undefined ? {} : { unit: config.riskSymbol })}
        />
        <Stat
          label="Riskli varlığın değeri (TWAP)"
          value={snapshot === undefined || config === undefined ? undefined : formatUnitsTr((snapshot.totalRisk * snapshot.twapWad) / config.priceScale, config.safeDecimals, 2)}
          {...(config === undefined ? {} : { unit: config.safeSymbol })}
        />
      </div>
    </section>
  );
}
