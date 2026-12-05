"use client";

import { formatUnitsTr } from "@/lib/format.ts";
import { useVaultData } from "./VaultData.tsx";
import { ConnectButton } from "./Wallet.tsx";

export function Header() {
  const { snapshot, error } = useVaultData();
  const healthy = snapshot !== undefined && error === undefined;
  return (
    <header className="flex flex-wrap items-center justify-between gap-4 border-b border-rule pb-5">
      <div className="flex items-center gap-4">
        <div className="flex items-end gap-1.5" aria-hidden>
          <span className="block h-5 w-1.5 rounded-sm bg-accent" />
          <span className="block h-7 w-1.5 rounded-sm bg-accent" />
          <span className="block h-4 w-1.5 rounded-sm bg-accent" />
        </div>
        <span className="text-2xl font-semibold tracking-tight">Vestroia</span>
        <span className="inline-flex items-center gap-2 rounded-full border border-rule bg-panel px-3 py-1 text-sm text-muted">
          <span className={`live-dot h-2 w-2 rounded-full ${healthy ? "bg-safe" : "bg-breach"}`} />
          Monad Testnet · 10143
          {snapshot !== undefined && <span className="num text-text">blok {formatUnitsTr(snapshot.block, 0, 0)}</span>}
        </span>
        {error !== undefined && <span className="text-sm text-breach">Okuma hatası: {error}</span>}
      </div>
      <ConnectButton />
    </header>
  );
}
