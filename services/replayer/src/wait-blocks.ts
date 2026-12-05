import type { PublicClient } from "viem";
import type { Logger } from "@vestroia/core";

const POLL_MS = 100;
const TIMEOUT_MS = 120_000;

/** Resolves once `count` blocks have been mined after the call. */
export async function waitForBlocks(client: PublicClient, count: number, logger: Logger, signal: AbortSignal): Promise<void> {
  if (count <= 0) return;
  const target = (await client.getBlockNumber()) + BigInt(count);
  const deadline = Date.now() + TIMEOUT_MS;
  for (;;) {
    const current = await client.getBlockNumber();
    if (current >= target) return;
    if (signal.aborted) return;
    if (Date.now() > deadline) {
      throw new Error(`block ${target} not reached after ${TIMEOUT_MS / 1000}s (at ${current}); does the chain mine blocks without transactions? For anvil use --block-time`);
    }
    logger.info("waiting for TWAP to settle", { block: current, target });
    await new Promise((resolve) => setTimeout(resolve, POLL_MS * 10));
  }
}
