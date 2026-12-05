"use client";

import { formatAmount } from "@/lib/format.ts";
import { Logo } from "./Logo.tsx";
import { useVaultData } from "./VaultData.tsx";
import { ConnectButton } from "./Wallet.tsx";

const links: Array<[string, string]> = [
  ["#how-it-works", "How it works"],
  ["#try", "Try it"],
  ["#live", "Live"],
];

export function Header() {
  const { snapshot, error } = useVaultData();
  const healthy = snapshot !== undefined && error === undefined;
  return (
    <header className="sticky top-0 z-40 -mx-6 border-b border-rule/70 bg-ink/80 px-6 backdrop-blur-md lg:-mx-10 lg:px-10">
      <div className="flex min-h-16 flex-wrap items-center justify-between gap-x-6 gap-y-2 py-2.5">
        <a href="#top" aria-label="Vestroia, top of the page">
          <Logo />
        </a>
        <nav className="hidden items-center gap-1 md:flex" aria-label="Sections">
          {links.map(([href, label]) => (
            <a key={href} href={href} className="rounded-lg px-3 py-2 text-sm text-muted transition-colors hover:bg-panel hover:text-text">
              {label}
            </a>
          ))}
        </nav>
        <div className="flex items-center gap-3">
          <span className="hidden items-center gap-2 rounded-full border border-rule bg-panel px-3 py-1.5 text-xs text-muted lg:inline-flex">
            <span className={`live-dot h-2 w-2 rounded-full ${healthy ? "bg-safe" : "bg-breach"}`} />
            Monad Testnet
            {snapshot !== undefined && <span className="num text-text">block {formatAmount(snapshot.block, 0, 0)}</span>}
          </span>
          <ConnectButton />
        </div>
      </div>
      {error !== undefined && <div className="pb-2 text-sm text-breach">Read error: {error}</div>}
    </header>
  );
}
