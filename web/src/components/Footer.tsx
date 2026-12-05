import Image from "next/image";
import taban from "@/assets/brand/taban-sit.png";
import { explorerAddress } from "@/lib/chain.ts";
import { deployment } from "@/lib/deployment.ts";

const contracts: Array<[string, string]> = [
  ["Vault (VestroiaVault)", deployment.vault],
  ["Pool (ConstantProductPool)", deployment.pool],
  ["Risk asset (tMON)", deployment.riskAsset],
  ["Safe asset (tUSD)", deployment.safeAsset],
  ["Deployment (Bootstrap)", deployment.bootstrap],
];

export function Footer() {
  return (
    <footer className="mt-8 grid gap-10 border-t border-rule py-10 lg:grid-cols-2">
      <div>
        <h2 className="mb-3 text-lg font-semibold">Contracts · Monad testnet ({deployment.chainId})</h2>
        <ul className="space-y-2 text-sm">
          {contracts.map(([label, address]) => (
            <li key={address} className="flex flex-wrap items-baseline justify-between gap-2 border-b border-rule/60 pb-2">
              <span className="text-muted">{label}</span>
              <a href={explorerAddress(address)} target="_blank" rel="noreferrer" className="font-mono text-text hover:text-accent">
                {address}
              </a>
            </li>
          ))}
        </ul>
      </div>
      <div>
        <h2 className="mb-3 text-lg font-semibold">Known limits</h2>
        <ul className="list-disc space-y-2 pl-5 text-sm text-muted">
          <li>This is a testnet application; tUSD and tMON are test tokens with no value.</li>
          <li>Testnet has no market for MON, so an operator moves the pool price by replaying recorded real market data.</li>
          <li>
            The floor is a target: it holds while the price falls less than the bound shown for the chosen multiplier between two rebalances. In a sharper drop the value
            can end below the floor.
          </li>
          <li>A trade that is too large for the pool's depth waits until the market price is back inside the TWAP bound.</li>
          <li>The vault has no owner and its settings cannot be changed; only a position's owner can withdraw its funds, while anyone can trigger a rebalance.</li>
        </ul>
      </div>
      <div className="flex flex-wrap items-end justify-between gap-6 border-t border-rule pt-8 lg:col-span-2">
        <div className="flex items-end gap-4">
          <Image src={taban} alt="Taban, Vestroia's mascot" className="h-24 w-auto" sizes="96px" />
          <p className="pb-2 text-sm text-muted">
            <span className="block font-semibold text-text">Taban is on watch.</span>
            Vestroia was built at Monad Blitz Antalya.
          </p>
        </div>
        <a href="https://github.com/mericcintosun/vestroia" target="_blank" rel="noreferrer" className="rounded-lg border border-rule bg-panel px-4 py-2.5 text-sm font-semibold text-text transition hover:border-accent/60">
          Source code (GitHub)
        </a>
      </div>
    </footer>
  );
}
