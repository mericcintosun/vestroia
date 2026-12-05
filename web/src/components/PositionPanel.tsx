"use client";

import { useState } from "react";
import type { ReactNode } from "react";
import { parseUnits } from "viem";
import { useConnection } from "wagmi";
import { testTokenAbi } from "@/generated/abi/testToken.ts";
import { vaultAbi } from "@/generated/abi/vault.ts";
import { fallBound } from "@/lib/bound.ts";
import { explorerTx } from "@/lib/chain.ts";
import { deployment } from "@/lib/deployment.ts";
import { ablativeSuffix, formatPercentTr, formatUnitsTr, ratio } from "@/lib/format.ts";
import type { Snapshot, UserState, VaultConfig } from "@/lib/reads.ts";
import { useTx } from "./useTx.ts";
import type { TxState } from "./useTx.ts";
import { useVaultData } from "./VaultData.tsx";
import { ConnectButton, SwitchChainButton, useWrongChain } from "./Wallet.tsx";

const WAD = 10n ** 18n;
/** withdraw() accepts at most 3% less than the TWAP value of the share. */
const WITHDRAW_TOLERANCE_BPS = 300n;

function Card({ title, children, aside }: { title: string; children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="rounded-2xl border border-rule bg-panel p-6">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-lg font-semibold">{title}</h3>
        {aside}
      </div>
      {children}
    </div>
  );
}

function Row({ label, value, tone = "text-text" }: { label: string; value: string; tone?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4 border-b border-rule/60 py-2 last:border-b-0">
      <span className="text-sm text-muted">{label}</span>
      <span className={`num text-lg ${tone}`}>{value}</span>
    </div>
  );
}

function Button({ children, onClick, disabled, tone = "accent" }: { children: ReactNode; onClick: () => void; disabled?: boolean; tone?: "accent" | "plain" | "risk" }) {
  const style = tone === "accent" ? "bg-accent text-white" : tone === "risk" ? "bg-risk text-ink" : "border border-rule bg-panel-2 text-text";
  return (
    <button type="button" onClick={onClick} disabled={disabled} className={`rounded-lg px-4 py-2.5 text-sm font-semibold hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40 ${style}`}>
      {children}
    </button>
  );
}

function TxLine({ tx }: { tx: TxState | undefined }) {
  if (tx === undefined) return null;
  const phase = {
    estimating: "Gaz tahmin ediliyor…",
    signing: "Cüzdanda onay bekleniyor…",
    pending: "Zincirde onay bekleniyor…",
    done: "Tamamlandı.",
    failed: "Başarısız.",
  }[tx.phase];
  return (
    <div className={`mt-4 rounded-lg border px-4 py-3 text-sm ${tx.phase === "failed" ? "border-breach/50 text-breach" : tx.phase === "done" ? "border-safe/40 text-safe" : "border-rule text-muted"}`}>
      <div>
        <span className="font-semibold">{tx.label}:</span> {phase} {tx.error}
      </div>
      {tx.gas !== undefined && (
        <div className="num mt-1 text-xs text-muted">
          Gaz limiti {formatUnitsTr(tx.gas, 0, 0)} (tahmin + %10; Monad limiti ücretlendirir)
          {tx.maxCostWei !== undefined && tx.maxCostWei > 0n && <> · en fazla {formatUnitsTr(tx.maxCostWei, 18, 5)} MON</>}
        </div>
      )}
      {tx.hash !== undefined && (
        <a href={explorerTx(tx.hash)} target="_blank" rel="noreferrer" className="mt-1 inline-block text-xs text-accent hover:underline">
          İşlemi gezginde gör ↗
        </a>
      )}
    </div>
  );
}

function parseAmount(text: string, decimals: number): bigint | undefined {
  const normalized = text.trim().replace(/\./g, "").replace(",", ".");
  if (normalized === "" || !/^\d*(\.\d*)?$/.test(normalized)) return undefined;
  try {
    return parseUnits(normalized, decimals);
  } catch {
    return undefined;
  }
}

function Faucet({ config, user, snapshot, send, busy }: { config: VaultConfig; user: UserState; snapshot: Snapshot; send: ReturnType<typeof useTx>["send"]; busy: boolean }) {
  const wait = user.nextFaucetAt > snapshot.timestamp ? Number(user.nextFaucetAt - snapshot.timestamp) : 0;
  const disabledFaucet = config.faucetAmount === 0n;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rule bg-panel-2 px-4 py-3">
      <div className="num text-sm text-muted">
        Cüzdan: <span className="text-text">{formatUnitsTr(user.safeBalance, config.safeDecimals, 2)}</span> {config.safeSymbol} ·{" "}
        <span className="text-text">{formatUnitsTr(user.nativeBalance, 18, 4)}</span> MON (gaz)
        {user.nativeBalance === 0n && <span className="ml-2 text-risk">Gaz için cüzdanda test MON olmalı.</span>}
      </div>
      <div className="flex items-center gap-3">
        {wait > 0 && (
          <span className="num text-xs text-dim">
            Musluk {Math.floor(wait / 60)} dk {wait % 60} sn sonra tekrar açılır
          </span>
        )}
        <Button
          tone="plain"
          disabled={busy || wait > 0 || disabledFaucet}
          onClick={() => void send(`Musluk: ${formatUnitsTr(config.faucetAmount, config.safeDecimals, 0)} ${config.safeSymbol}`, { address: deployment.safeAsset, abi: testTokenAbi, functionName: "faucet", args: [] })}
        >
          {disabledFaucet ? "Musluk kapalı" : `Test ${config.safeSymbol} al (${formatUnitsTr(config.faucetAmount, config.safeDecimals, 0)})`}
        </Button>
      </div>
    </div>
  );
}

function multiplierOptions(config: VaultConfig): number[] {
  const min = Number(config.minMultiplierWad) / 1e18;
  const max = Number(config.maxMultiplierWad) / 1e18;
  const options: number[] = [];
  for (let m = Math.ceil(min * 2) / 2; m <= max + 1e-9; m += 0.5) options.push(Math.round(m * 2) / 2);
  return options;
}

const multiplierWad = (m: number): bigint => (BigInt(Math.round(m * 2)) * WAD) / 2n;

function BoundSentence({ config, multiplier }: { config: VaultConfig; multiplier: number }) {
  const bound = Math.min(fallBound(config.rebalanceBandBps / 1e4, multiplier, config.maxDeviationBps / 1e4), 1);
  const shown = formatPercentTr(bound, 1);
  return (
    <p className="rounded-lg border border-accent/40 bg-accent-soft px-4 py-3 text-sm text-text">
      Bu çarpanla, iki dengeleme arasında fiyat yaklaşık <span className="num font-semibold">{shown}</span>
      {ablativeSuffix(shown)} az düştüğü sürece taban hedefi korunur.
      <span className="mt-1 block text-xs text-muted">
        Hesap: dengeleme bandı {formatPercentTr(config.rebalanceBandBps / 1e4, 0)}, kasanın kabul ettiği en kötü işlem maliyeti {formatPercentTr(config.maxDeviationBps / 1e4, 0)} (zincirden).
      </span>
    </p>
  );
}

function OpenForm({ config, user, snapshot }: { config: VaultConfig; user: UserState; snapshot: Snapshot }) {
  const { tx, busy, send } = useTx();
  const wrongChain = useWrongChain();
  const [amountText, setAmountText] = useState("100");
  const [floorBps, setFloorBps] = useState(() => Math.min(Math.max(9000, config.minFloorBps), config.maxFloorBps));
  const options = multiplierOptions(config);
  const [multiplier, setMultiplier] = useState(() => (options.includes(4) ? 4 : (options[0] ?? 1)));
  const amount = parseAmount(amountText, config.safeDecimals);
  const mWad = multiplierWad(multiplier);
  const floor = amount === undefined ? 0n : (amount * BigInt(floorBps)) / 10_000n;
  const exposure = amount === undefined ? 0n : (() => {
    const target = ((amount - floor) * mWad) / WAD;
    return target < amount ? target : amount;
  })();
  const problems: string[] = [];
  if (amount === undefined) problems.push("Geçerli bir tutar gir.");
  else {
    if (amount < config.minDeposit) problems.push(`En az ${formatUnitsTr(config.minDeposit, config.safeDecimals, 2)} ${config.safeSymbol} yatırılabilir.`);
    if (amount > user.safeBalance) problems.push(`Cüzdanda yeterli ${config.safeSymbol} yok; önce musluktan al.`);
  }
  const ok = problems.length === 0 && amount !== undefined && !wrongChain;
  const approved = amount !== undefined && user.allowance >= amount;
  const money = (v: bigint): string => `${formatUnitsTr(v, config.safeDecimals, 2)} ${config.safeSymbol}`;

  return (
    <Card title="Pozisyon aç" aside={wrongChain ? <SwitchChainButton /> : undefined}>
      <Faucet config={config} user={user} snapshot={snapshot} send={send} busy={busy} />
      <div className="mt-6 grid gap-8 lg:grid-cols-2">
        <div className="space-y-6">
          <label className="block">
            <span className="text-sm text-muted">Yatırılacak tutar ({config.safeSymbol})</span>
            <div className="mt-2 flex gap-2">
              <input
                value={amountText}
                onChange={(e) => setAmountText(e.target.value)}
                inputMode="decimal"
                className="num w-full rounded-lg border border-rule bg-ink px-4 py-3 text-2xl text-text outline-none focus:border-accent"
              />
              <Button tone="plain" onClick={() => setAmountText(formatUnitsTr(user.safeBalance, config.safeDecimals, 2).replace(/\./g, ""))}>
                Tümü
              </Button>
            </div>
          </label>
          <label className="block">
            <div className="flex items-baseline justify-between">
              <span className="text-sm text-muted">Taban: korunacak pay</span>
              <span className="num text-2xl font-semibold">{formatPercentTr(floorBps / 1e4, 0)}</span>
            </div>
            <input type="range" min={config.minFloorBps} max={config.maxFloorBps} step={100} value={floorBps} onChange={(e) => setFloorBps(Number(e.target.value))} className="mt-3 w-full" />
            <div className="num flex justify-between text-xs text-dim">
              <span>{formatPercentTr(config.minFloorBps / 1e4, 0)}</span>
              <span>{formatPercentTr(config.maxFloorBps / 1e4, 0)}</span>
            </div>
          </label>
          <div>
            <span className="text-sm text-muted">Çarpan</span>
            <div className="mt-2 flex flex-wrap gap-2">
              {options.map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMultiplier(m)}
                  className={`num rounded-lg border px-3 py-2 text-base ${m === multiplier ? "border-accent bg-accent text-white" : "border-rule bg-panel-2 text-muted hover:text-text"}`}
                >
                  {m.toLocaleString("tr-TR")}x
                </button>
              ))}
            </div>
          </div>
        </div>
        <div className="space-y-4">
          <div>
            <Row label="Korunan tutar (taban hedefi)" value={money(floor)} />
            <Row label="Başlangıçta riskli varlığa giden" value={money(exposure)} tone="text-risk" />
            <Row label="Başlangıçta güvenli varlıkta kalan" value={money(amount === undefined ? 0n : amount - exposure)} tone="text-safe" />
            <Row label="Riskli varlık payı" value={amount === undefined || amount === 0n ? "-" : formatPercentTr(ratio(exposure, amount), 1)} />
          </div>
          <BoundSentence config={config} multiplier={multiplier} />
          {problems.length > 0 && <div className="text-sm text-risk">{problems.join(" ")}</div>}
          <div className="flex flex-wrap gap-3">
            <Button
              tone="plain"
              disabled={!ok || approved || busy}
              onClick={() => amount !== undefined && void send(`Onay: ${money(amount)}`, { address: deployment.safeAsset, abi: testTokenAbi, functionName: "approve", args: [deployment.vault, amount] })}
            >
              {approved ? "1 · Onaylandı" : "1 · Tutarı onayla"}
            </Button>
            <Button
              disabled={!ok || !approved || busy}
              onClick={() => amount !== undefined && void send("Pozisyon aç", { address: deployment.vault, abi: vaultAbi, functionName: "open", args: [amount, floorBps, mWad] })}
            >
              2 · Pozisyonu aç
            </Button>
          </div>
          <p className="text-xs text-dim">Onay yalnızca bu tutar kadardır (sınırsız onay istenmez). Açılış işlemi, pozisyonu hedefine getiren dengelemeyi de aynı işlemde dener.</p>
          <TxLine tx={tx} />
        </div>
      </div>
    </Card>
  );
}

type Tab = "deposit" | "lock" | "withdraw" | "inkind";

function ShareChips({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  return (
    <div className="flex flex-wrap gap-2">
      {[2500, 5000, 7500, 10_000].map((bps) => (
        <button
          key={bps}
          type="button"
          onClick={() => onChange(bps)}
          className={`num rounded-lg border px-3 py-2 ${bps === value ? "border-accent bg-accent text-white" : "border-rule bg-panel-2 text-muted hover:text-text"}`}
        >
          {formatPercentTr(bps / 1e4, 0)}
        </button>
      ))}
    </div>
  );
}

function Manage({ config, user, snapshot }: { config: VaultConfig; user: UserState; snapshot: Snapshot }) {
  const { tx, busy, send } = useTx();
  const wrongChain = useWrongChain();
  const [tab, setTab] = useState<Tab>("withdraw");
  const [depositText, setDepositText] = useState("50");
  const [shareBps, setShareBps] = useState(10_000);
  const p = user.position;
  if (p === undefined) return null;
  const s = user.status;
  const value = s?.value ?? p.valueTwap;
  const floor = s?.floor ?? p.floor;
  const cushion = value > floor ? value - floor : 0n;
  const exposure = s?.exposure ?? p.exposureTwap;
  const target = s?.targetExposure ?? (() => {
    const t = (cushion * p.multiplierWad) / WAD;
    return t < value ? t : value;
  })();
  const money = (v: bigint): string => `${formatUnitsTr(v, config.safeDecimals, 2)} ${config.safeSymbol}`;
  const below = value < floor;
  const disabled = busy || wrongChain;

  const depositAmount = parseAmount(depositText, config.safeDecimals);
  const depositOk = depositAmount !== undefined && depositAmount > 0n && depositAmount <= user.safeBalance;
  const depositApproved = depositAmount !== undefined && user.allowance >= depositAmount;
  const lockedFloor = (value * BigInt(p.floorBps)) / 10_000n;
  const withdrawValue = (value * BigInt(shareBps)) / 10_000n;
  const minSafeOut = (withdrawValue * (10_000n - WITHDRAW_TOLERANCE_BPS)) / 10_000n;

  return (
    <Card
      title="Pozisyonum"
      aside={
        <div className="flex items-center gap-3">
          {wrongChain && <SwitchChainButton />}
          {p.needsRebalance && (
            <Button tone="risk" disabled={disabled} onClick={() => void send("Şimdi dengele", { address: deployment.vault, abi: vaultAbi, functionName: "rebalance", args: [user.account] })}>
              Şimdi dengele
            </Button>
          )}
        </div>
      }
    >
      <div className="grid gap-8 lg:grid-cols-[1fr_1.3fr]">
        <div>
          <div className="text-sm text-muted">Değer (TWAP ile)</div>
          <div className={`num text-5xl font-semibold ${below ? "text-breach" : "text-text"}`}>{formatUnitsTr(value, config.safeDecimals, 2)}</div>
          <div className="my-3 h-1 w-full rounded-sm bg-floor" />
          <div className="flex items-baseline justify-between">
            <span className="text-sm text-muted">Taban</span>
            <span className="num text-2xl text-text">{formatUnitsTr(floor, config.safeDecimals, 2)}</span>
          </div>
          <div className="mt-4">
            <Row label="Değer / taban" value={formatPercentTr(ratio(value, floor), 2)} tone={below ? "text-breach" : "text-text"} />
            <Row label="Yastık (değer − taban)" value={money(cushion)} />
            <Row label="Riskli varlık tutarı / hedef" value={`${formatUnitsTr(exposure, config.safeDecimals, 2)} / ${formatUnitsTr(target, config.safeDecimals, 2)}`} tone="text-risk" />
            <Row label="Güvenli varlık" value={money(p.safeBalance)} tone="text-safe" />
            <Row label="Riskli varlık" value={`${formatUnitsTr(p.riskBalance, config.riskDecimals, 2)} ${config.riskSymbol}`} tone="text-risk" />
            <Row label="Anapara (yatırılan − çekilen)" value={money(p.principal)} />
            <Row label="Çarpan · taban oranı" value={`${formatUnitsTr(p.multiplierWad, 18, 1)}x · ${formatPercentTr(p.floorBps / 1e4, 0)}`} />
          </div>
          <div className="mt-4">
            <BoundSentence config={config} multiplier={Number(p.multiplierWad) / 1e18} />
          </div>
        </div>
        <div>
          <Faucet config={config} user={user} snapshot={snapshot} send={send} busy={busy} />
          <div className="mt-5 flex flex-wrap gap-2 border-b border-rule pb-3">
            {(
              [
                ["withdraw", "Çek"],
                ["inkind", "Varlık olarak çek"],
                ["deposit", "Yatır"],
                ["lock", "Kazancı kilitle"],
              ] as const
            ).map(([key, label]) => (
              <button key={key} type="button" onClick={() => setTab(key)} className={`rounded-lg px-3 py-2 text-sm ${tab === key ? "bg-panel-2 text-text" : "text-muted hover:text-text"}`}>
                {label}
              </button>
            ))}
          </div>
          <div className="mt-4 space-y-4">
            {tab === "withdraw" && (
              <>
                <p className="text-sm text-muted">Payın riskli kısmı havuzda satılır, tamamı {config.safeSymbol} olarak ödenir. %100 pozisyonu kapatır.</p>
                <ShareChips value={shareBps} onChange={setShareBps} />
                <Row label="Payın TWAP değeri" value={money(withdrawValue)} />
                <Row label="Kabul edilen en düşük ödeme (%3 tolerans)" value={money(minSafeOut)} />
                <Button
                  disabled={disabled || minSafeOut === 0n}
                  onClick={() => void send(`Çek (${formatPercentTr(shareBps / 1e4, 0)})`, { address: deployment.vault, abi: vaultAbi, functionName: "withdraw", args: [shareBps, minSafeOut] })}
                >
                  {formatPercentTr(shareBps / 1e4, 0)} çek
                </Button>
              </>
            )}
            {tab === "inkind" && (
              <>
                <p className="text-sm text-muted">Takas yapmadan, iki varlığı da payın oranında cüzdana gönderir. Havuz kullanılamaz durumdayken de çalışır.</p>
                <ShareChips value={shareBps} onChange={setShareBps} />
                <Row label={`${config.safeSymbol} çıkışı`} value={money((p.safeBalance * BigInt(shareBps)) / 10_000n)} tone="text-safe" />
                <Row label={`${config.riskSymbol} çıkışı`} value={`${formatUnitsTr((p.riskBalance * BigInt(shareBps)) / 10_000n, config.riskDecimals, 2)} ${config.riskSymbol}`} tone="text-risk" />
                <Button
                  disabled={disabled}
                  onClick={() => void send(`Varlık olarak çek (${formatPercentTr(shareBps / 1e4, 0)})`, { address: deployment.vault, abi: vaultAbi, functionName: "withdrawInKind", args: [shareBps] })}
                >
                  {formatPercentTr(shareBps / 1e4, 0)} varlık olarak çek
                </Button>
              </>
            )}
            {tab === "deposit" && (
              <>
                <p className="text-sm text-muted">Pozisyona ekler; taban, eklenen tutarın {formatPercentTr(p.floorBps / 1e4, 0)} kadarı yükselir.</p>
                <input
                  value={depositText}
                  onChange={(e) => setDepositText(e.target.value)}
                  inputMode="decimal"
                  className="num w-full rounded-lg border border-rule bg-ink px-4 py-3 text-xl text-text outline-none focus:border-accent"
                />
                {depositAmount !== undefined && <Row label="Taban artışı" value={money((depositAmount * BigInt(p.floorBps)) / 10_000n)} />}
                <div className="flex flex-wrap gap-3">
                  <Button
                    tone="plain"
                    disabled={disabled || !depositOk || depositApproved}
                    onClick={() => depositAmount !== undefined && void send(`Onay: ${money(depositAmount)}`, { address: deployment.safeAsset, abi: testTokenAbi, functionName: "approve", args: [deployment.vault, depositAmount] })}
                  >
                    {depositApproved ? "1 · Onaylandı" : "1 · Tutarı onayla"}
                  </Button>
                  <Button
                    disabled={disabled || !depositOk || !depositApproved}
                    onClick={() => depositAmount !== undefined && void send("Yatır", { address: deployment.vault, abi: vaultAbi, functionName: "deposit", args: [depositAmount] })}
                  >
                    2 · Yatır
                  </Button>
                </div>
                {depositAmount !== undefined && depositAmount > user.safeBalance && <div className="text-sm text-risk">Cüzdanda yeterli {config.safeSymbol} yok.</div>}
              </>
            )}
            {tab === "lock" && (
              <>
                <p className="text-sm text-muted">
                  Tabanı, pozisyonun şu anki değerinin aynı oranına ({formatPercentTr(p.floorBps / 1e4, 0)}) yükseltir. Fiyat yükseldiyse kazancın bir kısmı taban hedefine alınır; taban hiçbir zaman
                  düşürülmez.
                </p>
                <Row label="Şimdiki taban" value={money(floor)} />
                <Row label="Kilitlenince taban (yaklaşık)" value={money(lockedFloor)} tone={lockedFloor > floor ? "text-safe" : "text-muted"} />
                {lockedFloor <= floor && <div className="text-sm text-dim">Şu anki değerin {formatPercentTr(p.floorBps / 1e4, 0)} kadarı mevcut tabanın üstünde değil; kilitlenecek kazanç yok.</div>}
                <Button disabled={disabled || lockedFloor <= floor} onClick={() => void send("Kazancı kilitle", { address: deployment.vault, abi: vaultAbi, functionName: "lockGains", args: [] })}>
                  Kazancı kilitle
                </Button>
              </>
            )}
          </div>
          <TxLine tx={tx} />
        </div>
      </div>
    </Card>
  );
}

export function PositionPanel() {
  const { config, snapshot } = useVaultData();
  const { address } = useConnection();
  let body: ReactNode;
  if (address === undefined) {
    body = (
      <div className="flex flex-col items-center gap-4 rounded-2xl border border-dashed border-rule bg-panel px-6 py-12 text-center">
        <p className="max-w-xl text-muted">Pozisyon açmak ya da kendi pozisyonunu yönetmek için tarayıcı cüzdanını (MetaMask, Rabby…) bağla. Canlı izleme cüzdansız da çalışır.</p>
        <ConnectButton large />
      </div>
    );
  } else if (config === undefined || snapshot === undefined || snapshot.user === undefined || snapshot.user.account.toLowerCase() !== address.toLowerCase()) {
    body = <div className="rounded-2xl border border-rule bg-panel px-6 py-10 text-center text-muted">Hesabın zincirden okunuyor…</div>;
  } else if (snapshot.user.position === undefined) {
    body = <OpenForm config={config} user={snapshot.user} snapshot={snapshot} />;
  } else {
    body = <Manage config={config} user={snapshot.user} snapshot={snapshot} />;
  }
  return (
    <section id="pozisyon" className="py-8">
      {body}
    </section>
  );
}
