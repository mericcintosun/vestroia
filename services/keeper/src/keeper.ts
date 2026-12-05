import { encodeFunctionData } from "viem";
import type { Address } from "viem";
import { TxRevertedError, vaultAbi } from "@vestroia/core";
import type { Logger, TxResult, TxSenderLike } from "@vestroia/core";
import { decodeVaultEvents } from "./events.ts";
import type { VaultEvent } from "./events.ts";
import { PendingBook, collectPending } from "./pending.ts";
import type { VaultReader } from "./pending.ts";
import type { KeeperStats } from "./stats.ts";

export interface KeeperDeps {
  vault: Address;
  reader: VaultReader;
  sender: TxSenderLike;
  logger: Logger;
  stats: KeeperStats;
  batchSize: number;
  /** Gas limit floor of one rebalanceMany: `minGasBase + minGasPerAccount * accounts`. */
  minGasBase: bigint;
  minGasPerAccount: bigint;
}

export class Keeper {
  readonly #deps: KeeperDeps;
  readonly #book = new PendingBook();
  readonly #transactions = new Set<Promise<void>>();

  constructor(deps: KeeperDeps) {
    this.#deps = deps;
  }

  /**
   * Looks for due positions at `block` and dispatches one rebalanceMany per page that has any.
   * Dispatch does not wait for the receipt, so later blocks keep being checked while a
   * transaction is pending; the book keeps their accounts from being sent twice.
   */
  async checkBlock(block: bigint): Promise<{ due: number; dispatched: number }> {
    const { stats, batchSize, reader } = this.#deps;
    stats.blocksChecked++;
    const pages = await collectPending(reader, batchSize);
    this.#book.observe(block, pages.flat());

    let dispatched = 0;
    for (const page of pages) {
      const accounts = this.#book.unclaimed(page);
      if (accounts.length === 0) continue;
      this.#book.claim(accounts);
      const transaction = this.#rebalance(accounts, block).finally(() => this.#transactions.delete(transaction));
      this.#transactions.add(transaction);
      dispatched++;
    }
    return { due: pages.reduce((sum, page) => sum + page.length, 0), dispatched };
  }

  /** Waits for every transaction dispatched so far. */
  async drain(): Promise<void> {
    while (this.#transactions.size > 0) await Promise.allSettled([...this.#transactions]);
  }

  async #rebalance(accounts: Address[], seenAtBlock: bigint): Promise<void> {
    const { sender, logger, stats, vault, minGasBase, minGasPerAccount } = this.#deps;
    const firstSeen = new Map(accounts.map((account) => [account.toLowerCase(), this.#book.firstSeen(account) ?? seenAtBlock]));
    const data = encodeFunctionData({ abi: vaultAbi, functionName: "rebalanceMany", args: [accounts] });
    // Whether an account trades is decided at inclusion. An estimate taken on a state where one of
    // them was not due yet, or could not fill, is too low for the block where it does trade.
    const minGas = minGasBase + minGasPerAccount * BigInt(accounts.length);
    try {
      const result = await sender.send({ to: vault, data, minGas });
      stats.callsMade++;
      stats.totalFeePaidWei += result.feePaidWei;
      this.#report(result, accounts, firstSeen);
    } catch (error) {
      stats.callsFailed++;
      if (error instanceof TxRevertedError && error.result !== undefined) {
        stats.callsMade++;
        stats.totalFeePaidWei += error.result.feePaidWei;
      }
      logger.error("rebalanceMany failed", {
        accounts,
        error: error instanceof Error ? error.message : String(error),
        ...(error instanceof TxRevertedError ? { reason: error.reason } : {}),
      });
    } finally {
      this.#book.release(accounts);
    }
  }

  #report(result: TxResult, accounts: Address[], firstSeen: Map<string, bigint>): void {
    const { logger, stats, vault } = this.#deps;
    const events = decodeVaultEvents(result.logs, vault);
    const txFields = {
      txHash: result.hash,
      inclusionBlock: result.blockNumber,
      gasLimit: result.gasLimit,
      gasUsed: result.gasUsed,
      effectiveGasPrice: result.effectiveGasPrice,
      feePaidWei: result.feePaidWei,
    };
    logger.info("rebalanceMany mined", { ...txFields, accounts: accounts.length, events: events.length });
    for (const event of events) {
      const seen = firstSeen.get(event.account.toLowerCase());
      const latency = seen === undefined ? undefined : Number(result.blockNumber - seen);
      if (event.kind === "Rebalanced") {
        stats.rebalancesExecuted++;
        if (latency !== undefined) stats.recordLatency(latency);
      } else if (event.kind === "RebalanceDeferred") stats.deferred++;
      else stats.floorBreaches++;
      logger.info(event.kind, { ...eventFields(event), firstSeenBlock: seen, latencyBlocks: latency, ...txFields });
    }
  }
}

function eventFields(event: VaultEvent): Record<string, unknown> {
  const { kind: _kind, ...fields } = event;
  return fields;
}
