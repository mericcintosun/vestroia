import assert from "node:assert/strict";
import { test } from "node:test";
import { LatestBlockQueue } from "../src/block-queue.ts";

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
}

test("blocks arriving while busy collapse into the latest one, never concurrently", async () => {
  const handled: bigint[] = [];
  let active = 0;
  let maxActive = 0;
  const gate = deferred();
  const queue = new LatestBlockQueue(
    async (block) => {
      active++;
      maxActive = Math.max(maxActive, active);
      if (block === 1n) await gate.promise;
      handled.push(block);
      active--;
    },
    () => assert.fail("no error expected"),
  );
  queue.push(1n);
  queue.push(2n);
  queue.push(3n);
  queue.push(4n);
  gate.resolve();
  await queue.idle();
  assert.deepEqual(handled, [1n, 4n]);
  assert.equal(maxActive, 1);
});

test("old and duplicate block numbers are ignored", async () => {
  const handled: bigint[] = [];
  const queue = new LatestBlockQueue(async (block) => void handled.push(block), () => {});
  queue.push(5n);
  await queue.idle();
  queue.push(5n);
  queue.push(4n);
  queue.push(6n);
  await queue.idle();
  assert.deepEqual(handled, [5n, 6n]);
});

test("a failing handler is reported and the queue keeps going", async () => {
  const errors: string[] = [];
  const handled: bigint[] = [];
  const queue = new LatestBlockQueue(
    async (block) => {
      if (block === 1n) throw new Error("rpc down");
      handled.push(block);
    },
    (error) => errors.push((error as Error).message),
  );
  queue.push(1n);
  await queue.idle();
  queue.push(2n);
  await queue.idle();
  assert.deepEqual(errors, ["rpc down"]);
  assert.deepEqual(handled, [2n]);
});

test("stop discards the waiting block but lets the running one finish", async () => {
  const handled: bigint[] = [];
  const gate = deferred();
  const queue = new LatestBlockQueue(
    async (block) => {
      await gate.promise;
      handled.push(block);
    },
    () => {},
  );
  queue.push(1n);
  queue.push(2n);
  queue.stop();
  queue.push(3n);
  gate.resolve();
  await queue.idle();
  assert.deepEqual(handled, [1n]);
});
