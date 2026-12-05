// Runs the page's read functions (src/lib/reads.ts) against the live deployment in
// src/generated/deployment.json and prints what the page would show: proof that the reads decode.
//
//   node scripts/check-reads.ts            (NEXT_PUBLIC_RPC_URL overrides the read endpoint)
import { readFileSync } from "node:fs";
import { fallBound } from "../src/lib/bound.ts";
import { RPC_URL } from "../src/lib/chain.ts";
import { formatPercentTr, formatUnitsTr, ratio, shortAddress } from "../src/lib/format.ts";
import { createReadClient, readAccounts, readConfig, readEvents, readHistory, readSnapshot } from "../src/lib/reads.ts";
import type { Deployment } from "../src/lib/reads.ts";

const deployment = JSON.parse(readFileSync(new URL("../src/generated/deployment.json", import.meta.url), "utf8")) as Deployment;
const client = createReadClient();

const config = await readConfig(client, deployment);
const money = (v: bigint): string => formatUnitsTr(v, config.safeDecimals, 2);
const price = (v: bigint): string => formatUnitsTr(v, 18, 6);

console.log(`rpc ${RPC_URL}`);
console.log(`vault ${deployment.vault} (chain ${deployment.chainId})`);
console.log(
  `config: priceScale ${config.priceScale}, twap ${config.twapWindow} blocks, band ${config.rebalanceBandBps} bps, max deviation ${config.maxDeviationBps} bps, ` +
    `floor ${config.minFloorBps}-${config.maxFloorBps} bps, multiplier ${formatUnitsTr(config.minMultiplierWad, 18, 1)}x-${formatUnitsTr(config.maxMultiplierWad, 18, 1)}x, ` +
    `min deposit ${money(config.minDeposit)} ${config.safeSymbol}, history ${config.historyCapacity}, faucet ${money(config.faucetAmount)} ${config.safeSymbol} / ${config.faucetCooldown} s, ` +
    `${config.safeSymbol} ${config.safeDecimals} dec, ${config.riskSymbol} ${config.riskDecimals} dec`,
);

const first = await readSnapshot(client, deployment, config, []);
const accounts = await readAccounts(client, deployment, first.accountCount);
const snap = await readSnapshot(client, deployment, config, accounts, accounts[0]);
console.log(
  `block ${snap.block} (t=${snap.timestamp}): spot ${price(snap.spotWad)}, TWAP ${price(snap.twapWad)} ${config.safeSymbol}/${config.riskSymbol}; ` +
    `${snap.accountCount} open positions; vault holds ${money(snap.totalSafe)} ${config.safeSymbol} and ${formatUnitsTr(snap.totalRisk, config.riskDecimals, 2)} ${config.riskSymbol}`,
);
for (const p of snap.positions) {
  console.log(
    `  ${shortAddress(p.account)} ${formatUnitsTr(p.multiplierWad, 18, 1)}x floor ${money(p.floor)} value@twap ${money(p.valueTwap)} value@spot ${money(p.valueSpot)} ` +
      `value/floor ${formatPercentTr(ratio(p.valueTwap, p.floor))} risk share ${formatPercentTr(ratio(p.exposureTwap, p.valueTwap))} ` +
      `last rebalance ${p.lastRebalanceBlock} checkpoints ${p.checkpointCount}${p.needsRebalance ? " NEEDS REBALANCE" : ""}`,
  );
}
if (snap.user !== undefined) {
  const u = snap.user;
  console.log(
    `user view of ${shortAddress(u.account)}: status ${u.status === undefined ? "n/a" : `value ${money(u.status.value)} target ${money(u.status.targetExposure)} exposure ${money(u.status.exposure)}`}, ` +
      `${config.safeSymbol} ${money(u.safeBalance)}, MON ${formatUnitsTr(u.nativeBalance, 18, 3)}, allowance ${money(u.allowance)}, next faucet ${u.nextFaucetAt}`,
  );
  const history = await readHistory(client, deployment, u.account, 512n);
  const last = history.at(-1);
  console.log(`history of ${shortAddress(u.account)}: ${history.length} checkpoints${last === undefined ? "" : `, last at block ${last.blockNumber}: value ${money(last.value)}, risk share ${last.exposureBps} bps`}`);
}

const to = snap.block;
const from = to - 99n;
const events = await readEvents(client, deployment, from, to);
console.log(`events in blocks ${from}..${to}: ${events.length}`);
for (const e of events.slice(0, 5)) console.log(`  ${e.block} ${e.name} ${shortAddress(e.account)} ${e.txHash}`);

const m = 4;
console.log(
  `fall bound at band ${config.rebalanceBandBps} bps, f = ${config.maxDeviationBps} bps, m = ${m}: ${formatPercentTr(fallBound(config.rebalanceBandBps / 1e4, m, config.maxDeviationBps / 1e4))}`,
);
