import assert from "node:assert/strict";
import { test } from "node:test";
import { encodeAbiParameters, encodeEventTopics } from "viem";
import type { Address, Log } from "viem";
import { applySwap, poolAbi, spotPriceWad } from "@vestroia/core";
import type { LogFields, Logger, Reserves } from "@vestroia/core";
import { reservesFromSync } from "../src/chain-port.ts";
import { decideSwap } from "../src/decide.ts";
import { ReplayEngine } from "../src/engine.ts";
import type { PoolPort } from "../src/engine.ts";
import { ensureInventory } from "../src/inventory.ts";
import type { InventoryPort, TokenSpec } from "../src/inventory.ts";
import { VirtualClock, runReplay } from "../src/loop.ts";
import { overlayFlags, readReplayerConfig } from "../src/config.ts";
import { EnvReader } from "@vestroia/core";
import { loadScenario } from "../src/scenario.ts";
import { createSimulatedPool, dryRunReserves, DRY_RUN } from "../src/simulated-pool.ts";
import { ReplayStats } from "../src/stats.ts";
import { fileURLToPath } from "node:url";

const SCALE = 10n ** 30n;
const reserves: Reserves = { reserveRisk: 10n ** 25n, reserveSafe: 1_152n * 10n ** 8n * 100n }; // 1e25 risk, 115,200 safe-token pool

function collectingLogger() {
  const lines: Array<{ msg: string; fields: LogFields }> = [];
  const log = (msg: string, fields: LogFields = {}) => void lines.push({ msg, fields });
  const logger: Logger = { info: log, warn: log, error: log };
  return { logger, lines };
}

test("decideSwap skips inside the tolerance and swaps outside it", () => {
  const spot = spotPriceWad(reserves, SCALE);
  const base = { reserves, feeBps: 30n, priceScale: SCALE, minMoveBps: 2n };
  // 1 bp away is inside the 2 bp tolerance.
  assert.equal(decideSwap({ ...base, targetPriceWad: spot + spot / 10_000n }).kind, "skip");
  assert.equal(decideSwap({ ...base, targetPriceWad: spot }).kind, "skip");
  const up = decideSwap({ ...base, targetPriceWad: spot + (spot * 5n) / 10_000n });
  assert.equal(up.kind === "swap" && up.plan.tokenIn, "safe");
  const down = decideSwap({ ...base, targetPriceWad: spot - (spot * 5n) / 10_000n });
  assert.equal(down.kind === "swap" && down.plan.tokenIn, "risk");
  // Zero tolerance still skips an exact match.
  assert.equal(decideSwap({ ...base, minMoveBps: 0n, targetPriceWad: spot }).kind, "skip");
});

test("decideSwap skips moves that would pay out nothing", () => {
  const tiny: Reserves = { reserveRisk: 10n ** 30n, reserveSafe: 10n ** 12n };
  const spot = spotPriceWad(tiny, SCALE);
  const decision = decideSwap({ reserves: tiny, feeBps: 30n, priceScale: SCALE, targetPriceWad: spot - 1n, minMoveBps: 0n });
  assert.deepEqual(decision.kind === "skip" && decision.reason, "dust");
});

test("a full dry-run replay tracks the scenario with exact math", async () => {
  const scenario = loadScenario(fileURLToPath(new URL("./fixtures/synthetic-fixture-scenario.json", import.meta.url)));
  const { logger, lines } = collectingLogger();
  const stats = new ReplayStats();
  const startPrice = scenario.points[0]?.priceWad as bigint;
  const port = createSimulatedPool(dryRunReserves(startPrice), DRY_RUN.feeBps);
  const engine = new ReplayEngine({ port, logger, stats, feeBps: DRY_RUN.feeBps, priceScale: DRY_RUN.priceScale, minMoveBps: 2n, dryRun: true });

  await engine.moveTo(startPrice, "reset");
  // 600 scenario seconds at 60x with 1 s ticks: 10 wall seconds -> ticks at 0..10 s.
  await runReplay({ scenario, engine, stats, logger, clock: new VirtualClock(), speedMilli: 60_000n, tickMs: 1000, signal: new AbortController().signal });

  const summary = stats.summary();
  assert.equal(summary.ticks, 11);
  assert.equal(summary.firstPrice, "0.01152");
  assert.equal(summary.lastPrice, "0.0114");
  assert.equal(summary.minPrice, "0.0095");
  assert.equal(summary.maxPrice, "0.01152");
  assert.ok(summary.swapsSent >= 9, `swaps ${summary.swapsSent}`);
  // Right after a swap the spot sits within a hair of the target (exact solver).
  assert.ok(Number(summary.maxTrackingErrorBps) < 0.01, `tracking error ${summary.maxTrackingErrorBps} bps`);
  const lastTick = lines.filter((line) => line.msg === "tick").at(-1);
  assert.equal(lastTick?.fields.scenarioTime, "2023-11-14T22:23:20.000Z");
});

test("ticks that overrun are skipped and the next one targets the newest price", async () => {
  const scenario = loadScenario(fileURLToPath(new URL("./fixtures/synthetic-fixture-scenario.json", import.meta.url)));
  const clock = new VirtualClock();
  const slowPort: PoolPort = {
    async getReserves() {
      return reserves;
    },
    async swap(plan) {
      await clock.sleepUntil(clock.now() + 3500); // a swap takes 3.5 ticks
      const result = applySwap(reserves, 30n, plan.tokenIn, plan.amountIn);
      return { reserves: result, amountOut: result.amountOut, feePaidWei: 7n };
    },
  };
  const { logger, lines } = collectingLogger();
  const stats = new ReplayStats();
  const engine = new ReplayEngine({ port: slowPort, logger, stats, feeBps: 30n, priceScale: SCALE, minMoveBps: 2n, dryRun: false });
  await runReplay({ scenario, engine, stats, logger, clock, speedMilli: 60_000n, tickMs: 1000, signal: new AbortController().signal });
  assert.ok(stats.skippedTicks > 0);
  assert.ok(stats.ticks < 11);
  assert.equal(lines.filter((line) => line.msg === "tick").length, stats.ticks);
});

test("an aborted replay stops after the current tick", async () => {
  const scenario = loadScenario(fileURLToPath(new URL("./fixtures/synthetic-fixture-scenario.json", import.meta.url)));
  const { logger } = collectingLogger();
  const stats = new ReplayStats();
  const controller = new AbortController();
  const port = createSimulatedPool(dryRunReserves(scenario.points[0]?.priceWad as bigint), 30n);
  const engine = new ReplayEngine({ port, logger, stats, feeBps: 30n, priceScale: SCALE, minMoveBps: 2n, dryRun: true });
  controller.abort();
  await runReplay({ scenario, engine, stats, logger, clock: new VirtualClock(), speedMilli: 60_000n, tickMs: 1000, signal: controller.signal });
  assert.equal(stats.ticks, 0);
});

function inventoryPort(options: { balances: Record<string, bigint>; minter: boolean; allowance?: bigint }) {
  const calls: string[] = [];
  const port: InventoryPort = {
    balanceOf: async (token) => options.balances[token] ?? 0n,
    allowance: async () => options.allowance ?? 0n,
    isMinter: async () => options.minter,
    mint: async (token, amount) => void calls.push(`mint ${token} ${amount}`),
    approveMax: async (token) => void calls.push(`approve ${token}`),
  };
  return { port, calls };
}

const RISK: Address = "0x00000000000000000000000000000000000000a1";
const SAFE: Address = "0x00000000000000000000000000000000000000a2";
const OPERATOR: Address = "0x00000000000000000000000000000000000000b1";
const tokens: TokenSpec[] = [
  { label: "risk", address: RISK, targetBalance: 1000n },
  { label: "safe", address: SAFE, targetBalance: 500n },
];

test("ensureInventory mints only the shortfall and approves when allowance is short", async () => {
  const { port, calls } = inventoryPort({ balances: { [RISK]: 400n, [SAFE]: 500n }, minter: true, allowance: 100n });
  const report = await ensureInventory(port, tokens, OPERATOR);
  assert.deepEqual(calls, [`mint ${RISK} 600`, `approve ${RISK}`, `approve ${SAFE}`]);
  assert.deepEqual(report.map((r) => r.minted), [600n, 0n]);
});

test("ensureInventory does nothing when stocked and approved", async () => {
  const { port, calls } = inventoryPort({ balances: { [RISK]: 2000n, [SAFE]: 900n }, minter: false, allowance: 10n ** 30n });
  await ensureInventory(port, tokens, OPERATOR);
  assert.deepEqual(calls, []);
});

test("ensureInventory fails clearly when short and not a minter", async () => {
  const { port } = inventoryPort({ balances: { [RISK]: 1n }, minter: false });
  await assert.rejects(ensureInventory(port, tokens, OPERATOR), /not a minter.*REPLAY_MIN_RISK_INVENTORY/);
});

test("reservesFromSync reads the last Sync event of the pool", () => {
  const pool: Address = "0x00000000000000000000000000000000000000cc";
  const sync = (risk: bigint, safe: bigint, address: Address = pool): Log =>
    ({ address, topics: encodeEventTopics({ abi: poolAbi, eventName: "Sync" }), data: encodeAbiParameters([{ type: "uint128" }, { type: "uint128" }], [risk, safe]) }) as unknown as Log;
  assert.deepEqual(reservesFromSync([sync(1n, 2n), sync(3n, 4n), sync(9n, 9n, RISK)], pool), { reserveRisk: 3n, reserveSafe: 4n });
  assert.throws(() => reservesFromSync([], pool), /no Sync event/);
});

test("replayer config: flags override env, dry run needs no keys or chain id, errors are collected", () => {
  const dry = new EnvReader(overlayFlags({}, { scenario: "x.json", speed: "60", "tick-ms": "250" }));
  const config = readReplayerConfig(dry, { "dry-run": true });
  dry.assertValid();
  assert.deepEqual([config.scenarioFile, config.speedMilli, config.tickMs, config.base.chainId, config.operatorKey], ["x.json", 60_000n, 250, 31337, undefined]);
  assert.deepEqual([config.minMoveBps, config.settleBlocks, config.minRiskInventoryWhole, config.minSafeInventoryWhole], [2n, 12, 1_000_000_000n, 100_000_000n]);

  const live = new EnvReader(overlayFlags({ REPLAY_SPEED: "480", SCENARIO_FILE: "env.json" }, { speed: "0" }));
  readReplayerConfig(live, {});
  assert.throws(
    () => live.assertValid(),
    (error: Error) => /CHAIN_ID/.test(error.message) && /OPERATOR_PRIVATE_KEY/.test(error.message) && /REPLAY_SPEED/.test(error.message),
  );
});
