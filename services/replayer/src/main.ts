import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import {
  EnvReader,
  createAccountContext,
  createLogger,
  formatDecimal,
  loadDeployment,
  loadDotEnv,
  poolAbi,
  repoPath,
  resolveBaseChain,
  testTokenAbi,
  wholeToRaw,
} from "@vestroia/core";
import type { Logger } from "@vestroia/core";
import { createChainInventory, createChainPool } from "./chain-port.ts";
import { overlayFlags, readReplayerConfig } from "./config.ts";
import { ReplayEngine } from "./engine.ts";
import type { PoolPort } from "./engine.ts";
import { ensureInventory } from "./inventory.ts";
import { VirtualClock, runReplay, systemClock } from "./loop.ts";
import { loadScenario, priceAt, sliceScenario } from "./scenario.ts";
import { createSimulatedPool, DRY_RUN, dryRunReserves } from "./simulated-pool.ts";
import { ReplayStats } from "./stats.ts";
import { waitForBlocks } from "./wait-blocks.ts";

interface PoolSetup {
  port: PoolPort;
  feeBps: bigint;
  priceScale: bigint;
  /** Resolves when the TWAP has had time to converge after the reset swap. */
  settle(signal: AbortSignal): Promise<void>;
}

function resolveScenarioPath(path: string): string {
  // Relative paths are tried against the working directory first, then the repo root (the .env.example form).
  return [resolve(path), repoPath(path)].find((candidate) => existsSync(candidate)) ?? resolve(path);
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      scenario: { type: "string" },
      speed: { type: "string" },
      "tick-ms": { type: "string" },
      from: { type: "string" },
      to: { type: "string" },
      "no-reset": { type: "boolean", default: false },
      "reset-only": { type: "boolean", default: false },
      "dry-run": { type: "boolean", default: false },
    },
  });
  loadDotEnv();
  const reader = new EnvReader(overlayFlags(process.env, values));
  const config = readReplayerConfig(reader, values);
  reader.assertValid();

  const scenarioPath = resolveScenarioPath(config.scenarioFile);
  const scenario = sliceScenario(loadScenario(scenarioPath), config.fromSeconds, config.toSeconds);
  const logger = createLogger({ service: "replayer", chainId: config.base.chainId, file: !config.dryRun });
  const stats = new ReplayStats();
  const abort = new AbortController();
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => abort.abort());

  logger.info("replayer started", {
    scenario: scenario.name,
    file: scenarioPath,
    points: scenario.points.length,
    startTime: new Date(scenario.startTime * 1000).toISOString(),
    endTime: new Date(scenario.endTime * 1000).toISOString(),
    speedMilli: config.speedMilli,
    tickMs: config.tickMs,
    dryRun: config.dryRun,
  });

  const startPriceWad = priceAt(scenario.points, scenario.startTime);
  const setup = config.dryRun ? dryRunSetup(startPriceWad) : await chainSetup(config, logger);
  const engine = new ReplayEngine({
    port: setup.port,
    logger,
    stats,
    feeBps: setup.feeBps,
    priceScale: setup.priceScale,
    minMoveBps: config.minMoveBps,
    dryRun: config.dryRun,
  });

  if (config.reset) {
    await engine.moveTo(startPriceWad, "reset");
    await setup.settle(abort.signal);
  }
  if (config.resetOnly) {
    // Positions are opened between this step and the replay, so they start at the scenario's first price.
    logger.info("reset complete", { startPrice: formatDecimal(startPriceWad, 18), ...stats.summary() });
    process.stdout.write("", () => process.exit(0));
    return;
  }
  await runReplay({
    scenario,
    engine,
    stats,
    logger,
    clock: config.dryRun ? new VirtualClock() : systemClock,
    speedMilli: config.speedMilli,
    tickMs: config.tickMs,
    signal: abort.signal,
  });
  logger.info(abort.signal.aborted ? "interrupted" : "scenario complete", { ...stats.summary() });
  process.stdout.write("", () => process.exit(0));
}

function dryRunSetup(startPriceWad: bigint): PoolSetup {
  return {
    port: createSimulatedPool(dryRunReserves(startPriceWad), DRY_RUN.feeBps),
    feeBps: DRY_RUN.feeBps,
    priceScale: DRY_RUN.priceScale,
    settle: async () => {},
  };
}

async function chainSetup(config: ReturnType<typeof readReplayerConfig>, logger: Logger): Promise<PoolSetup> {
  const deployment = loadDeployment(config.base.chainId);
  const resolved = resolveBaseChain(config.base);
  const { publicClient, sender } = createAccountContext({
    resolved,
    privateKey: config.operatorKey as `0x${string}`,
    errorAbi: [...poolAbi, ...testTokenAbi],
    gasBufferBps: config.gasBufferBps,
    logger,
  });
  await sender.init();
  const operator = sender.address;
  if (operator.toLowerCase() !== deployment.operator.toLowerCase()) {
    logger.warn("OPERATOR_PRIVATE_KEY does not belong to the deployment's operator", { key: operator, deployment: deployment.operator });
  }

  const pool = { address: deployment.pool, abi: poolAbi } as const;
  const [feeBps, priceScale, riskAsset, safeAsset] = await Promise.all([
    publicClient.readContract({ ...pool, functionName: "feeBps" }),
    publicClient.readContract({ ...pool, functionName: "priceScale" }),
    publicClient.readContract({ ...pool, functionName: "riskAsset" }),
    publicClient.readContract({ ...pool, functionName: "safeAsset" }),
  ]);
  if (riskAsset.toLowerCase() !== deployment.riskAsset.toLowerCase() || safeAsset.toLowerCase() !== deployment.safeAsset.toLowerCase()) {
    throw new Error("the pool's assets do not match the deployment file");
  }
  const [riskDecimals, safeDecimals] = await Promise.all([
    publicClient.readContract({ address: riskAsset, abi: testTokenAbi, functionName: "decimals" }),
    publicClient.readContract({ address: safeAsset, abi: testTokenAbi, functionName: "decimals" }),
  ]);
  logger.info("pool", { pool: deployment.pool, feeBps, priceScale, riskDecimals, safeDecimals, operator });

  const chainPort = { publicClient, sender, pool: deployment.pool, riskAsset, safeAsset, operator, minSwapGas: config.minSwapGas };
  const inventory = await ensureInventory(
    createChainInventory(chainPort),
    [
      { label: "risk", address: riskAsset, targetBalance: wholeToRaw(config.minRiskInventoryWhole, riskDecimals) },
      { label: "safe", address: safeAsset, targetBalance: wholeToRaw(config.minSafeInventoryWhole, safeDecimals) },
    ],
    operator,
  );
  logger.info("inventory ready", { tokens: inventory });

  return {
    port: createChainPool(chainPort),
    feeBps: BigInt(feeBps),
    priceScale,
    settle: (signal) => waitForBlocks(publicClient, config.settleBlocks, logger, signal),
  };
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
