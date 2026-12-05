"use client";

import { formatUnitsTr } from "@/lib/format.ts";
import { Logo } from "./Logo.tsx";
import { useVaultData } from "./VaultData.tsx";
import { ConnectButton } from "./Wallet.tsx";

const links: Array<[string, string]> = [
  ["#nasil-calisir", "Nasıl çalışır"],
  ["#dene", "Kendin dene"],
  ["#canli-izleme", "Canlı izleme"],
  ["#pozisyon", "Pozisyon aç"],
  ["#geri-test", "Geri test"],
];

export function Header() {
  const { snapshot, error } = useVaultData();
  const healthy = snapshot !== undefined && error === undefined;
  return (
    <header className="sticky top-0 z-40 -mx-6 border-b border-rule/70 bg-ink/80 px-6 backdrop-blur-md lg:-mx-10 lg:px-10">
      <div className="flex min-h-16 flex-wrap items-center justify-between gap-x-6 gap-y-2 py-2.5">
        <a href="#top" aria-label="Vestroia, sayfanın başı">
          <Logo />
        </a>
        <nav className="hidden items-center gap-1 xl:flex" aria-label="Sayfa bölümleri">
          {links.map(([href, label]) => (
            <a key={href} href={href} className="rounded-lg px-3 py-2 text-sm text-muted transition-colors hover:bg-panel hover:text-text">
              {label}
            </a>
          ))}
        </nav>
        <div className="flex items-center gap-3">
          <span className="hidden items-center gap-2 rounded-full border border-rule bg-panel px-3 py-1.5 text-xs text-muted md:inline-flex">
            <span className={`live-dot h-2 w-2 rounded-full ${healthy ? "bg-safe" : "bg-breach"}`} />
            Monad Testnet · 10143
            {snapshot !== undefined && <span className="num text-text">blok {formatUnitsTr(snapshot.block, 0, 0)}</span>}
          </span>
          <ConnectButton />
        </div>
      </div>
      {error !== undefined && <div className="pb-2 text-sm text-breach">Okuma hatası: {error}</div>}
    </header>
  );
}
