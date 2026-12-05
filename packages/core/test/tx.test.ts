import assert from "node:assert/strict";
import { test } from "node:test";
import {
  TxRevertedError,
  TxSender,
  bufferGas,
  computeFeePaid,
  computeFees,
  isNonceError,
  isTransientError,
} from "../src/tx.ts";
import type { BackendReceipt, TxBackend, TxRequest } from "../src/tx.ts";

const ADDRESS = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8" as const;
const CALL = { to: ADDRESS, data: "0x1234" } as const;

test("bufferGas adds the configured basis points", () => {
  assert.equal(bufferGas(100_000n, 2000n), 120_000n);
  assert.equal(bufferGas(100_000n, 0n), 100_000n);
  assert.equal(bufferGas(7n, 2000n), 8n);
});

test("computeFees caps at twice the base fee plus the tip", () => {
  assert.deepEqual(computeFees(100n * 10n ** 9n, 2n * 10n ** 9n), { maxFeePerGas: 202n * 10n ** 9n, maxPriorityFeePerGas: 2n * 10n ** 9n });
});

test("computeFeePaid bills the gas limit on Monad testnet and gas used elsewhere", () => {
  assert.equal(computeFeePaid(10143, 200_000n, 120_000n, 100n), 20_000_000n);
  assert.equal(computeFeePaid(31337, 200_000n, 120_000n, 100n), 12_000_000n);
});

test("error classifiers", () => {
  assert.ok(isNonceError(Object.assign(new Error("Nonce provided for the transaction (5) is lower than the current nonce"), { name: "NonceTooLowError" })));
  assert.ok(isNonceError(new Error("nonce too low: next nonce 7, tx nonce 5")));
  assert.ok(isNonceError(new Error("outer", { cause: new Error("Nonce too high.") })));
  assert.ok(isTransientError(new Error("fetch failed")));
  assert.ok(isTransientError(Object.assign(new Error("boom"), { name: "TimeoutError" })));
  assert.ok(!isTransientError(new Error("execution reverted")));
  assert.ok(!isTransientError(new TxRevertedError("timeout in message")));
});

interface FakeOptions {
  receiptStatus?: "success" | "reverted";
  sendFailures?: Error[];
  chainNonce?: number;
}

function fakeBackend(options: FakeOptions = {}) {
  const sent: TxRequest[] = [];
  const failures = [...(options.sendFailures ?? [])];
  let chainNonce = options.chainNonce ?? 5;
  let inFlight = 0;
  let maxInFlight = 0;
  const backend: TxBackend = {
    address: ADDRESS,
    getPendingNonce: async () => chainNonce,
    getBalance: async () => 10n ** 18n,
    estimateGas: async () => 100_000n,
    getFeeData: async () => ({ baseFeePerGas: 100n, maxPriorityFeePerGas: 2n }),
    async sendTransaction(request) {
      const failure = failures.shift();
      if (failure !== undefined) throw failure;
      sent.push(request);
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      return `0x${request.nonce.toString(16).padStart(64, "0")}`;
    },
    async waitForReceipt(): Promise<BackendReceipt> {
      await new Promise((resolve) => setTimeout(resolve, 5));
      inFlight--;
      return { blockNumber: 10n, gasUsed: 80_000n, effectiveGasPrice: 102n, status: options.receiptStatus ?? "success", logs: [] };
    },
    explainRevert: async () => "NoPosition()",
  };
  return {
    backend,
    sent,
    maxInFlight: () => maxInFlight,
    setChainNonce: (n: number) => {
      chainNonce = n;
    },
  };
}

test("send applies the gas buffer, fees, local nonce and reports the fee", async () => {
  const fake = fakeBackend();
  const sender = new TxSender(fake.backend, { chainId: 31337, gasBufferBps: 2000n });
  assert.deepEqual(await sender.init(), { nonce: 5, balanceWei: 10n ** 18n });
  const first = await sender.send(CALL);
  const second = await sender.send(CALL);
  assert.deepEqual(fake.sent.map((tx) => tx.nonce), [5, 6]);
  assert.equal(fake.sent[0]?.gas, 120_000n);
  assert.equal(fake.sent[0]?.maxFeePerGas, 202n);
  assert.equal(first.gasLimit, 120_000n);
  assert.equal(first.feePaidWei, 80_000n * 102n);
  assert.equal(second.status, "success");
});

test("a call's minimum gas replaces a lower buffered estimate and never a higher one", async () => {
  const fake = fakeBackend();
  const sender = new TxSender(fake.backend, { chainId: 10143, gasBufferBps: 1000n });
  await sender.init();
  const raised = await sender.send({ ...CALL, minGas: 150_000n });
  const kept = await sender.send({ ...CALL, minGas: 90_000n });
  assert.deepEqual(fake.sent.map((tx) => tx.gas), [150_000n, 110_000n]);
  assert.equal(raised.feePaidWei, 150_000n * 102n);
  assert.equal(kept.gasLimit, 110_000n);
  assert.ok(!("minGas" in (fake.sent[0] as object)));
});

test("concurrent send calls are serialized", async () => {
  const fake = fakeBackend();
  const sender = new TxSender(fake.backend, { chainId: 31337, gasBufferBps: 0n });
  await sender.init();
  await Promise.all([sender.send(CALL), sender.send(CALL), sender.send(CALL)]);
  assert.equal(fake.maxInFlight(), 1);
  assert.deepEqual(fake.sent.map((tx) => tx.nonce), [5, 6, 7]);
});

test("fee on chain 10143 is gasLimit * price", async () => {
  const fake = fakeBackend();
  const sender = new TxSender(fake.backend, { chainId: 10143, gasBufferBps: 2000n });
  await sender.init();
  assert.equal((await sender.send(CALL)).feePaidWei, 120_000n * 102n);
});

test("a nonce error triggers a resync and one retry", async () => {
  const fake = fakeBackend({ sendFailures: [new Error("nonce too low")] });
  const sender = new TxSender(fake.backend, { chainId: 31337, gasBufferBps: 0n });
  await sender.init();
  fake.setChainNonce(9);
  await sender.send(CALL);
  assert.equal(fake.sent[0]?.nonce, 9);
});

test("a transient send error is retried once, a second one is thrown", async () => {
  const once = fakeBackend({ sendFailures: [new Error("fetch failed")] });
  const sender = new TxSender(once.backend, { chainId: 31337, gasBufferBps: 0n });
  await sender.init();
  await sender.send(CALL);
  assert.equal(once.sent.length, 1);

  const twice = fakeBackend({ sendFailures: [new Error("fetch failed"), new Error("fetch failed")] });
  const failing = new TxSender(twice.backend, { chainId: 31337, gasBufferBps: 0n });
  await failing.init();
  await assert.rejects(failing.send(CALL), /fetch failed/);
  await failing.send(CALL); // the queue keeps working after a failure
  assert.equal(twice.sent.length, 1);
});

test("a reverted receipt throws TxRevertedError with the reason and the result", async () => {
  const fake = fakeBackend({ receiptStatus: "reverted" });
  const sender = new TxSender(fake.backend, { chainId: 31337, gasBufferBps: 0n });
  await sender.init();
  await assert.rejects(sender.send(CALL), (error: unknown) => {
    assert.ok(error instanceof TxRevertedError);
    assert.equal(error.reason, "NoPosition()");
    assert.equal(error.result?.gasUsed, 80_000n);
    return true;
  });
  // The reverted transaction consumed its nonce.
  await sender.send(CALL).catch(() => undefined);
  assert.deepEqual(fake.sent.map((tx) => tx.nonce), [5, 6]);
});
