import assert from "node:assert/strict";
import { test } from "node:test";
import type { Address } from "viem";
import { PendingBook, collectPending } from "../src/pending.ts";
import type { VaultReader } from "../src/pending.ts";

const addr = (n: number): Address => `0x${n.toString(16).padStart(40, "0")}`;

function fakeVault(total: number, due: Set<number>) {
  const calls: Array<[bigint, bigint]> = [];
  const reader: VaultReader = {
    accountCount: async () => BigInt(total),
    async accountsPending(start, count) {
      calls.push([start, count]);
      const result: Address[] = [];
      for (let i = Number(start); i < Math.min(total, Number(start + count)); i++) if (due.has(i)) result.push(addr(i + 1));
      return result;
    },
  };
  return { reader, calls };
}

test("collectPending pages over accountCount in batches and drops empty pages", async () => {
  const { reader, calls } = fakeVault(7, new Set([0, 1, 5]));
  const pages = await collectPending(reader, 3);
  assert.deepEqual(calls, [[0n, 3n], [3n, 3n], [6n, 3n]]);
  assert.deepEqual(pages, [[addr(1), addr(2)], [addr(6)]]);
});

test("collectPending with no accounts makes no paging call", async () => {
  const { reader, calls } = fakeVault(0, new Set());
  assert.deepEqual(await collectPending(reader, 50), []);
  assert.equal(calls.length, 0);
});

test("collectPending covers an exact multiple of the batch size once", async () => {
  const { reader, calls } = fakeVault(6, new Set([0, 3]));
  await collectPending(reader, 3);
  assert.equal(calls.length, 2);
});

test("PendingBook remembers the first block an account was seen due", () => {
  const book = new PendingBook();
  book.observe(10n, [addr(1)]);
  book.observe(11n, [addr(1), addr(2)]);
  assert.equal(book.firstSeen(addr(1)), 10n);
  assert.equal(book.firstSeen(addr(2)), 11n);
});

test("PendingBook forgets accounts that stopped being due, unless they are in flight", () => {
  const book = new PendingBook();
  book.observe(10n, [addr(1), addr(2)]);
  book.claim([addr(2)]);
  book.observe(11n, []);
  assert.equal(book.firstSeen(addr(1)), undefined);
  assert.equal(book.firstSeen(addr(2)), 10n);
});

test("claimed accounts are not sent again until released", () => {
  const book = new PendingBook();
  const page = [addr(1), addr(2), addr(3)];
  assert.deepEqual(book.unclaimed(page), page);
  book.claim([addr(1), addr(3)]);
  assert.deepEqual(book.unclaimed(page), [addr(2)]);
  assert.equal(book.inFlightCount, 2);
  book.release([addr(1), addr(3)]);
  assert.deepEqual(book.unclaimed(page), page);
  assert.equal(book.inFlightCount, 0);
});

test("PendingBook ignores address case", () => {
  const book = new PendingBook();
  book.claim(["0xABCDEFabcdefABCDEFabcdefABCDEFabcdefABCD"]);
  assert.deepEqual(book.unclaimed(["0xabcdefabcdefabcdefabcdefabcdefabcdefabcd"]), []);
});
