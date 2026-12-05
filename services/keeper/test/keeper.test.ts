import assert from "node:assert/strict";
import { test } from "node:test";
import { encodeAbiParameters, encodeEventTopics, decodeFunctionData } from "viem";
import type { Address, Log } from "viem";
import { TxRevertedError, vaultAbi } from "@vestroia/core";
import type { LogFields, Logger, TxCall, TxResult, TxSenderLike } from "@vestroia/core";
import { decodeVaultEvents } from "../src/events.ts";
import { Keeper } from "../src/keeper.ts";
import type { VaultReader } from "../src/pending.ts";
import { KeeperStats } from "../src/stats.ts";

const VAULT: Address = "0x00000000000000000000000000000000000000aa";
const addr = (n: number): Address => `0x${n.toString(16).padStart(40, "0")}`;

function rebalancedLog(account: Address, action: 1 | 2): Log {
  const topics = encodeEventTopics({ abi: vaultAbi, eventName: "Rebalanced", args: { account } });
  const data = encodeAbiParameters(
    [{ type: "uint8" }, { type: "uint256" }, { type: "uint256" }, { type: "uint256" }, { type: "uint256" }, { type: "uint256" }, { type: "uint256" }],
    [action, 100n, 90n, 2n * 10n ** 18n, 1000n, 400n, 900n],
  );
  return { address: VAULT, topics, data } as unknown as Log;
}

function simpleLog(eventName: "RebalanceDeferred" | "FloorBreached", account: Address): Log {
  const topics = encodeEventTopics({ abi: vaultAbi, eventName, args: { account } });
  const data =
    eventName === "RebalanceDeferred"
      ? encodeAbiParameters([{ type: "uint8" }], [1])
      : encodeAbiParameters([{ type: "uint256" }, { type: "uint256" }], [80n, 90n]);
  return { address: VAULT, topics, data } as unknown as Log;
}

test("decodeVaultEvents decodes the three rebalance events and ignores other logs", () => {
  const a = addr(1);
  const foreign = { ...rebalancedLog(a, 1), address: addr(999) } as Log;
  const events = decodeVaultEvents([rebalancedLog(a, 2), simpleLog("RebalanceDeferred", a), simpleLog("FloorBreached", a), foreign], VAULT);
  assert.deepEqual(events, [
    { kind: "Rebalanced", account: a, action: "BuyRisk", amountIn: 100n, amountOut: 90n, priceWad: 2n * 10n ** 18n, value: 1000n, exposure: 400n, floor: 900n },
    { kind: "RebalanceDeferred", account: a, reason: "ZeroOutput" },
    { kind: "FloorBreached", account: a, value: 80n, floor: 90n },
  ]);
});

function result(blockNumber: bigint, logs: Log[]): TxResult {
  return { hash: "0xabc", blockNumber, gasLimit: 300_000n, gasUsed: 200_000n, effectiveGasPrice: 100n, feePaidWei: 20_000_000n, status: "success", logs };
}

function harness(options: { due: () => Address[]; send: (call: TxCall) => Promise<TxResult> }) {
  const lines: Array<{ msg: string; fields: LogFields }> = [];
  const logger: Logger = {
    info: (msg, fields = {}) => void lines.push({ msg, fields }),
    warn: (msg, fields = {}) => void lines.push({ msg, fields }),
    error: (msg, fields = {}) => void lines.push({ msg, fields }),
  };
  const sent: Address[][] = [];
  const minGas: Array<bigint | undefined> = [];
  const sender: TxSenderLike = {
    send: (call) => {
      const decoded = decodeFunctionData({ abi: vaultAbi, data: call.data });
      sent.push([...((decoded.args as [Address[]])[0])]);
      minGas.push(call.minGas);
      return options.send(call);
    },
  };
  const reader: VaultReader = {
    accountCount: async () => 4n,
    async accountsPending(start, count) {
      return options.due().filter((_, index) => index >= Number(start) && index < Number(start + count));
    },
  };
  const stats = new KeeperStats();
  const keeper = new Keeper({ vault: VAULT, reader, sender, logger, stats, batchSize: 2, minGasBase: 150_000n, minGasPerAccount: 90_000n });
  return { keeper, stats, lines, sent, minGas };
}

test("one rebalanceMany per page, events logged with latency and fees", async () => {
  const due = [addr(1), addr(2), addr(3)];
  const { keeper, stats, lines, sent, minGas } = harness({
    due: () => due,
    send: async () => result(12n, [rebalancedLog(addr(1), 1), simpleLog("RebalanceDeferred", addr(2)), simpleLog("FloorBreached", addr(3))]),
  });
  assert.deepEqual(await keeper.checkBlock(10n), { due: 3, dispatched: 2 });
  await keeper.drain();
  assert.deepEqual(sent, [[addr(1), addr(2)], [addr(3)]]);
  // The gas floor budgets for every account of the page trading: base + per account.
  assert.deepEqual(minGas, [330_000n, 240_000n]);
  const rebalanced = lines.find((line) => line.msg === "Rebalanced");
  assert.equal(rebalanced?.fields.firstSeenBlock, 10n);
  assert.equal(rebalanced?.fields.inclusionBlock, 12n);
  assert.equal(rebalanced?.fields.latencyBlocks, 2);
  assert.equal(rebalanced?.fields.action, "SellRisk");
  assert.equal(rebalanced?.fields.feePaidWei, 20_000_000n);
  const summary = stats.summary();
  assert.equal(summary.callsMade, 2);
  assert.equal(summary.rebalancesExecuted, 2); // the same fake receipt is returned for both pages
  assert.equal(summary.totalFeePaidWei, 40_000_000n);
  assert.equal(summary.maxLatencyBlocks, 2);
});

test("accounts in a transaction still in flight are not sent again on the next block", async () => {
  let release!: (value: TxResult) => void;
  const pending = new Promise<TxResult>((resolve) => (release = resolve));
  const { keeper, sent } = harness({ due: () => [addr(1)], send: () => pending });
  assert.deepEqual(await keeper.checkBlock(10n), { due: 1, dispatched: 1 });
  assert.deepEqual(await keeper.checkBlock(11n), { due: 1, dispatched: 0 });
  release(result(12n, [rebalancedLog(addr(1), 1)]));
  await keeper.drain();
  assert.equal(sent.length, 1);
  // Once confirmed and still reported due (for example deferred), it is sent again.
  const again = keeper.checkBlock(13n);
  assert.deepEqual(await again, { due: 1, dispatched: 1 });
});

test("a failed transaction is logged, counted and the accounts become sendable again", async () => {
  let fail = true;
  const { keeper, stats, lines } = harness({
    due: () => [addr(1)],
    send: async () => {
      if (fail) throw new TxRevertedError("NoPosition()", { hash: "0xdead", blockNumber: 5n, gasLimit: 1n, gasUsed: 1n, effectiveGasPrice: 10n, feePaidWei: 10n, logs: [] });
      return result(7n, []);
    },
  });
  await keeper.checkBlock(4n);
  await keeper.drain();
  assert.equal(stats.callsFailed, 1);
  assert.equal(stats.totalFeePaidWei, 10n);
  assert.equal(lines.at(-1)?.fields.reason, "NoPosition()");
  fail = false;
  assert.equal((await keeper.checkBlock(5n)).dispatched, 1);
  await keeper.drain();
  assert.equal(stats.callsMade, 2);
});

test("nothing due sends nothing", async () => {
  const { keeper, sent, stats } = harness({ due: () => [], send: async () => result(1n, []) });
  assert.deepEqual(await keeper.checkBlock(1n), { due: 0, dispatched: 0 });
  assert.equal(sent.length, 0);
  assert.equal(stats.summary().blocksChecked, 1);
});
