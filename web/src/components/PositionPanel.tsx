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
import { formatAmount, formatPercent, ratio } from "@/lib/format.ts";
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
    estimating: "Estimating gas…",
    signing: "Waiting for approval in the wallet…",
    pending: "Waiting for confirmation on the chain…",
    done: "Done.",
    failed: "Failed.",
  }[tx.phase];
  return (
    <div className={`mt-4 rounded-lg border px-4 py-3 text-sm ${tx.phase === "failed" ? "border-breach/50 text-breach" : tx.phase === "done" ? "border-safe/40 text-safe" : "border-rule text-muted"}`}>
      <div>
        <span className="font-semibold">{tx.label}:</span> {phase} {tx.error}
      </div>
      {tx.gas !== undefined && (
        <div className="num mt-1 text-xs text-muted">
          Gas limit {formatAmount(tx.gas, 0, 0)} (estimate + 10%; Monad charges the limit)
          {tx.maxCostWei !== undefined && tx.maxCostWei > 0n && <> · at most {formatAmount(tx.maxCostWei, 18, 5)} MON</>}
        </div>
      )}
      {tx.hash !== undefined && (
        <a href={explorerTx(tx.hash)} target="_blank" rel="noreferrer" className="mt-1 inline-block text-xs text-accent hover:underline">
          View the transaction in the explorer ↗
        </a>
      )}
    </div>
  );
}

function parseAmount(text: string, decimals: number): bigint | undefined {
  const normalized = text.trim().replace(/,/g, "");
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
        Wallet: <span className="text-text">{formatAmount(user.safeBalance, config.safeDecimals, 2)}</span> {config.safeSymbol} ·{" "}
        <span className="text-text">{formatAmount(user.nativeBalance, 18, 4)}</span> MON (gas)
        {user.nativeBalance === 0n && <span className="ml-2 text-risk">The wallet needs test MON for gas.</span>}
      </div>
      <div className="flex items-center gap-3">
        {wait > 0 && (
          <span className="num text-xs text-dim">
            Faucet reopens in {Math.floor(wait / 60)} min {wait % 60} s
          </span>
        )}
        <Button
          tone="plain"
          disabled={busy || wait > 0 || disabledFaucet}
          onClick={() => void send(`Faucet: ${formatAmount(config.faucetAmount, config.safeDecimals, 0)} ${config.safeSymbol}`, { address: deployment.safeAsset, abi: testTokenAbi, functionName: "faucet", args: [] })}
        >
          {disabledFaucet ? "Faucet closed" : `Get test ${config.safeSymbol} (${formatAmount(config.faucetAmount, config.safeDecimals, 0)})`}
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
  const shown = formatPercent(bound, 1);
  return (
    <p className="rounded-lg border border-accent/40 bg-accent-soft px-4 py-3 text-sm text-text">
      With this multiplier, the floor target holds as long as the price falls by less than about <span className="num font-semibold">{shown}</span> between two rebalances.
      <span className="mt-1 block text-xs text-muted">
        Basis: rebalance band {formatPercent(config.rebalanceBandBps / 1e4, 0)}, worst trade cost the vault accepts {formatPercent(config.maxDeviationBps / 1e4, 0)} (read from the chain).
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
  if (amount === undefined) problems.push("Enter a valid amount.");
  else {
    if (amount < config.minDeposit) problems.push(`The minimum deposit is ${formatAmount(config.minDeposit, config.safeDecimals, 2)} ${config.safeSymbol}.`);
    if (amount > user.safeBalance) problems.push(`The wallet does not hold enough ${config.safeSymbol}; get some from the faucet first.`);
  }
  const ok = problems.length === 0 && amount !== undefined && !wrongChain;
  const approved = amount !== undefined && user.allowance >= amount;
  const money = (v: bigint): string => `${formatAmount(v, config.safeDecimals, 2)} ${config.safeSymbol}`;

  return (
    <Card title="Open a position" aside={wrongChain ? <SwitchChainButton /> : undefined}>
      <Faucet config={config} user={user} snapshot={snapshot} send={send} busy={busy} />
      <div className="mt-6 grid gap-8 lg:grid-cols-2">
        <div className="space-y-6">
          <label className="block">
            <span className="text-sm text-muted">Amount to deposit ({config.safeSymbol})</span>
            <div className="mt-2 flex gap-2">
              <input
                value={amountText}
                onChange={(e) => setAmountText(e.target.value)}
                inputMode="decimal"
                className="num w-full rounded-lg border border-rule bg-ink px-4 py-3 text-2xl text-text outline-none focus:border-accent"
              />
              <Button tone="plain" onClick={() => setAmountText(formatAmount(user.safeBalance, config.safeDecimals, 2).replace(/\./g, ""))}>
                Max
              </Button>
            </div>
          </label>
          <label className="block">
            <div className="flex items-baseline justify-between">
              <span className="text-sm text-muted">Floor: the share to protect</span>
              <span className="num text-2xl font-semibold">{formatPercent(floorBps / 1e4, 0)}</span>
            </div>
            <input type="range" min={config.minFloorBps} max={config.maxFloorBps} step={100} value={floorBps} onChange={(e) => setFloorBps(Number(e.target.value))} className="mt-3 w-full" />
            <div className="num flex justify-between text-xs text-dim">
              <span>{formatPercent(config.minFloorBps / 1e4, 0)}</span>
              <span>{formatPercent(config.maxFloorBps / 1e4, 0)}</span>
            </div>
          </label>
          <div>
            <span className="text-sm text-muted">Multiplier</span>
            <div className="mt-2 flex flex-wrap gap-2">
              {options.map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMultiplier(m)}
                  className={`num rounded-lg border px-3 py-2 text-base ${m === multiplier ? "border-accent bg-accent text-white" : "border-rule bg-panel-2 text-muted hover:text-text"}`}
                >
                  {m.toLocaleString("en-US")}x
                </button>
              ))}
            </div>
          </div>
        </div>
        <div className="space-y-4">
          <div>
            <Row label="Protected amount (floor target)" value={money(floor)} />
            <Row label="Initially sent to the risk asset" value={money(exposure)} tone="text-risk" />
            <Row label="Initially kept in the safe asset" value={money(amount === undefined ? 0n : amount - exposure)} tone="text-safe" />
            <Row label="Risk asset share" value={amount === undefined || amount === 0n ? "-" : formatPercent(ratio(exposure, amount), 1)} />
          </div>
          <BoundSentence config={config} multiplier={multiplier} />
          {problems.length > 0 && <div className="text-sm text-risk">{problems.join(" ")}</div>}
          <div className="flex flex-wrap gap-3">
            <Button
              tone="plain"
              disabled={!ok || approved || busy}
              onClick={() => amount !== undefined && void send(`Approve: ${money(amount)}`, { address: deployment.safeAsset, abi: testTokenAbi, functionName: "approve", args: [deployment.vault, amount] })}
            >
              {approved ? "1 · Approved" : "1 · Approve amount"}
            </Button>
            <Button
              disabled={!ok || !approved || busy}
              onClick={() => amount !== undefined && void send("Open a position", { address: deployment.vault, abi: vaultAbi, functionName: "open", args: [amount, floorBps, mWad] })}
            >
              2 · Open position
            </Button>
          </div>
          <p className="text-xs text-dim">The approval covers this amount only (no unlimited approval is requested). The opening transaction also attempts the rebalance that brings the position to its target.</p>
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
          {formatPercent(bps / 1e4, 0)}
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
  const money = (v: bigint): string => `${formatAmount(v, config.safeDecimals, 2)} ${config.safeSymbol}`;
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
      title="My position"
      aside={
        <div className="flex items-center gap-3">
          {wrongChain && <SwitchChainButton />}
          {p.needsRebalance && (
            <Button tone="risk" disabled={disabled} onClick={() => void send("Rebalance now", { address: deployment.vault, abi: vaultAbi, functionName: "rebalance", args: [user.account] })}>
              Rebalance now
            </Button>
          )}
        </div>
      }
    >
      <div className="grid gap-8 lg:grid-cols-[1fr_1.3fr]">
        <div>
          <div className="text-sm text-muted">Value (TWAP)</div>
          <div className={`num text-5xl font-semibold ${below ? "text-breach" : "text-text"}`}>{formatAmount(value, config.safeDecimals, 2)}</div>
          <div className="my-3 h-1 w-full rounded-sm bg-floor" />
          <div className="flex items-baseline justify-between">
            <span className="text-sm text-muted">Floor</span>
            <span className="num text-2xl text-text">{formatAmount(floor, config.safeDecimals, 2)}</span>
          </div>
          <div className="mt-4">
            <Row label="Value / floor" value={formatPercent(ratio(value, floor), 2)} tone={below ? "text-breach" : "text-text"} />
            <Row label="Cushion (value − floor)" value={money(cushion)} />
            <Row label="Risk asset amount / target" value={`${formatAmount(exposure, config.safeDecimals, 2)} / ${formatAmount(target, config.safeDecimals, 2)}`} tone="text-risk" />
            <Row label="Safe asset" value={money(p.safeBalance)} tone="text-safe" />
            <Row label="Risk asset" value={`${formatAmount(p.riskBalance, config.riskDecimals, 2)} ${config.riskSymbol}`} tone="text-risk" />
            <Row label="Principal (deposited − withdrawn)" value={money(p.principal)} />
            <Row label="Multiplier · floor share" value={`${formatAmount(p.multiplierWad, 18, 1)}x · ${formatPercent(p.floorBps / 1e4, 0)}`} />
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
                ["withdraw", "Withdraw"],
                ["inkind", "Withdraw in kind"],
                ["deposit", "Deposit"],
                ["lock", "Lock in gains"],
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
                <p className="text-sm text-muted">The risk part of your share is sold in the pool and everything is paid out in {config.safeSymbol}. 100% closes the position.</p>
                <ShareChips value={shareBps} onChange={setShareBps} />
                <Row label="TWAP value of the share" value={money(withdrawValue)} />
                <Row label="Lowest accepted payout (3% tolerance)" value={money(minSafeOut)} />
                <Button
                  disabled={disabled || minSafeOut === 0n}
                  onClick={() => void send(`Withdraw (${formatPercent(shareBps / 1e4, 0)})`, { address: deployment.vault, abi: vaultAbi, functionName: "withdraw", args: [shareBps, minSafeOut] })}
                >
                  Withdraw {formatPercent(shareBps / 1e4, 0)}
                </Button>
              </>
            )}
            {tab === "inkind" && (
              <>
                <p className="text-sm text-muted">Without a swap, sends both assets to your wallet in proportion to the share. It also works when the pool is unusable.</p>
                <ShareChips value={shareBps} onChange={setShareBps} />
                <Row label={`${config.safeSymbol} out`} value={money((p.safeBalance * BigInt(shareBps)) / 10_000n)} tone="text-safe" />
                <Row label={`${config.riskSymbol} out`} value={`${formatAmount((p.riskBalance * BigInt(shareBps)) / 10_000n, config.riskDecimals, 2)} ${config.riskSymbol}`} tone="text-risk" />
                <Button
                  disabled={disabled}
                  onClick={() => void send(`Withdraw in kind (${formatPercent(shareBps / 1e4, 0)})`, { address: deployment.vault, abi: vaultAbi, functionName: "withdrawInKind", args: [shareBps] })}
                >
                  Withdraw {formatPercent(shareBps / 1e4, 0)} in kind
                </Button>
              </>
            )}
            {tab === "deposit" && (
              <>
                <p className="text-sm text-muted">Adds to the position; the floor rises by {formatPercent(p.floorBps / 1e4, 0)} of the amount added.</p>
                <input
                  value={depositText}
                  onChange={(e) => setDepositText(e.target.value)}
                  inputMode="decimal"
                  className="num w-full rounded-lg border border-rule bg-ink px-4 py-3 text-xl text-text outline-none focus:border-accent"
                />
                {depositAmount !== undefined && <Row label="Floor increase" value={money((depositAmount * BigInt(p.floorBps)) / 10_000n)} />}
                <div className="flex flex-wrap gap-3">
                  <Button
                    tone="plain"
                    disabled={disabled || !depositOk || depositApproved}
                    onClick={() => depositAmount !== undefined && void send(`Onay: ${money(depositAmount)}`, { address: deployment.safeAsset, abi: testTokenAbi, functionName: "approve", args: [deployment.vault, depositAmount] })}
                  >
                    {depositApproved ? "1 · Approved" : "1 · Approve amount"}
                  </Button>
                  <Button
                    disabled={disabled || !depositOk || !depositApproved}
                    onClick={() => depositAmount !== undefined && void send("Deposit", { address: deployment.vault, abi: vaultAbi, functionName: "deposit", args: [depositAmount] })}
                  >
                    2 · Deposit
                  </Button>
                </div>
                {depositAmount !== undefined && depositAmount > user.safeBalance && <div className="text-sm text-risk">The wallet does not hold enough {config.safeSymbol}.</div>}
              </>
            )}
            {tab === "lock" && (
              <>
                <p className="text-sm text-muted">
                  Raises the floor to the same share ({formatPercent(p.floorBps / 1e4, 0)}) of the position's current value. If the price has risen, part of the gain is moved into the floor target; the floor is never
                  lowered.
                </p>
                <Row label="Current floor" value={money(floor)} />
                <Row label="Floor after locking (approximate)" value={money(lockedFloor)} tone={lockedFloor > floor ? "text-safe" : "text-muted"} />
                {lockedFloor <= floor && <div className="text-sm text-dim">{formatPercent(p.floorBps / 1e4, 0)} of the current value is not above the current floor; there are no gains to lock in.</div>}
                <Button disabled={disabled || lockedFloor <= floor} onClick={() => void send("Lock in gains", { address: deployment.vault, abi: vaultAbi, functionName: "lockGains", args: [] })}>
                  Lock in gains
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
        <p className="max-w-xl text-muted">Connect a browser wallet (MetaMask, Rabby…) to open a position or manage your own. Live works without a wallet.</p>
        <ConnectButton large />
      </div>
    );
  } else if (config === undefined || snapshot === undefined || snapshot.user === undefined || snapshot.user.account.toLowerCase() !== address.toLowerCase()) {
    body = <div className="rounded-2xl border border-rule bg-panel px-6 py-10 text-center text-muted">Reading your account from the chain…</div>;
  } else if (snapshot.user.position === undefined) {
    body = <OpenForm config={config} user={snapshot.user} snapshot={snapshot} />;
  } else {
    body = <Manage config={config} user={snapshot.user} snapshot={snapshot} />;
  }
  return (
    <section id="position" className="py-8">
      {body}
    </section>
  );
}
