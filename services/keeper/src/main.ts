import { parseArgs } from "node:util";
import {
  EnvReader,
  createAccountContext,
  createLogger,
  createWatchClient,
  loadDeployment,
  loadDotEnv,
  poolAbi,
  resolveBaseChain,
  vaultAbi,
} from "@vestroia/core";
import { LatestBlockQueue } from "./block-queue.ts";
import { readKeeperConfig } from "./config.ts";
import { Keeper } from "./keeper.ts";
import { KeeperStats } from "./stats.ts";
import type { VaultReader } from "./pending.ts";

const SUMMARY_INTERVAL_MS = 30_000;
const POLL_INTERVAL_MS = 250;

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { once: { type: "boolean", default: false } } });
  loadDotEnv();
  const reader = new EnvReader();
  const config = readKeeperConfig(reader);
  reader.assertValid();

  const resolved = resolveBaseChain(config.base);
  const logger = createLogger({ service: "keeper", chainId: config.base.chainId, file: true });
  const deployment = loadDeployment(config.base.chainId);
  const { publicClient, sender } = createAccountContext({
    resolved,
    privateKey: config.privateKey,
    errorAbi: [...vaultAbi, ...poolAbi],
    gasBufferBps: config.gasBufferBps,
    logger,
  });
  await sender.init();

  const vaultReader: VaultReader = {
    accountCount: () => publicClient.readContract({ address: deployment.vault, abi: vaultAbi, functionName: "accountCount" }),
    accountsPending: (start, count) =>
      publicClient.readContract({ address: deployment.vault, abi: vaultAbi, functionName: "accountsPending", args: [start, count] }),
  };
  const stats = new KeeperStats();
  const keeper = new Keeper({ vault: deployment.vault, reader: vaultReader, sender, logger, stats, batchSize: config.batchSize });
  const printSummary = (): void => logger.info("summary", { ...stats.summary() });

  if (values.once) {
    const block = await publicClient.getBlockNumber();
    const checked = await keeper.checkBlock(block);
    await keeper.drain();
    logger.info("once", { block, ...checked });
    printSummary();
    if (stats.callsFailed > 0) process.exitCode = 1;
    return;
  }

  const queue = new LatestBlockQueue(
    async (block) => void (await keeper.checkBlock(block)),
    (error, block) => logger.error("block check failed", { block, error: error instanceof Error ? error.message : String(error) }),
  );
  const watchClient = createWatchClient(resolved);
  const unwatch = (watchClient ?? publicClient).watchBlockNumber({
    emitOnBegin: true,
    ...(watchClient === undefined ? { poll: true, pollingInterval: POLL_INTERVAL_MS } : {}),
    onBlockNumber: (block) => queue.push(block),
    onError: (error) => logger.error("block watch error", { error: error.message }),
  });
  logger.info("keeper started", {
    vault: deployment.vault,
    chainId: config.base.chainId,
    batchSize: config.batchSize,
    gasBufferBps: config.gasBufferBps,
    blockSource: watchClient === undefined ? `polling ${POLL_INTERVAL_MS}ms` : "websocket",
  });
  const timer = setInterval(printSummary, SUMMARY_INTERVAL_MS);

  let stopping = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (stopping) return;
    stopping = true;
    logger.info("shutting down", { signal });
    clearInterval(timer);
    unwatch();
    queue.stop();
    await queue.idle();
    await keeper.drain();
    printSummary();
    process.stdout.write("", () => process.exit(0));
  };
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
