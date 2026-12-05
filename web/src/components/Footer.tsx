import Image from "next/image";
import taban from "@/assets/brand/taban-sit.png";
import { explorerAddress } from "@/lib/chain.ts";
import { deployment } from "@/lib/deployment.ts";

const contracts: Array<[string, string]> = [
  ["Kasa (VestroiaVault)", deployment.vault],
  ["Havuz (ConstantProductPool)", deployment.pool],
  ["Riskli varlık (tMON)", deployment.riskAsset],
  ["Güvenli varlık (tUSD)", deployment.safeAsset],
  ["Kurulum (Bootstrap)", deployment.bootstrap],
];

export function Footer() {
  return (
    <footer className="mt-8 grid gap-10 border-t border-rule py-10 lg:grid-cols-2">
      <div>
        <h2 className="mb-3 text-lg font-semibold">Sözleşmeler · Monad testnet ({deployment.chainId})</h2>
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
        <h2 className="mb-3 text-lg font-semibold">Bilinen sınırlar</h2>
        <ul className="list-disc space-y-2 pl-5 text-sm text-muted">
          <li>Bu bir test ağı uygulamasıdır; tUSD ve tMON değeri olmayan test token'larıdır.</li>
          <li>Test ağında MON için bir piyasa olmadığından havuz fiyatını, kaydedilmiş gerçek piyasa verisini yeniden oynatan bir operatör hareket ettirir.</li>
          <li>Taban bir hedeftir: fiyat iki dengeleme arasında, seçilen çarpan için gösterilen sınırdan daha az düştüğü sürece korunur. Daha sert bir sıçramada değer tabanın altına inebilir.</li>
          <li>Havuzun derinliğine göre fazla büyük bir işlem, piyasa fiyatı TWAP sınırına dönene kadar bekler.</li>
          <li>Kasanın sahibi yoktur, ayarları değiştirilemez; fonları yalnızca pozisyon sahibi çekebilir, dengelemeyi ise herkes tetikleyebilir.</li>
        </ul>
      </div>
      <div className="flex flex-wrap items-end justify-between gap-6 border-t border-rule pt-8 lg:col-span-2">
        <div className="flex items-end gap-4">
          <Image src={taban} alt="Taban, Vestroia'nın maskotu" className="h-24 w-auto" sizes="96px" />
          <p className="pb-2 text-sm text-muted">
            <span className="block font-semibold text-text">Taban nöbette.</span>
            Vestroia, Monad Blitz Antalya için yapıldı.
          </p>
        </div>
        <a href="https://github.com/mericcintosun/vestroia" target="_blank" rel="noreferrer" className="rounded-lg border border-rule bg-panel px-4 py-2.5 text-sm font-semibold text-text transition hover:border-accent/60">
          Kaynak kod (GitHub)
        </a>
      </div>
    </footer>
  );
}
