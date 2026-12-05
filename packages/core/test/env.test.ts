import assert from "node:assert/strict";
import { test } from "node:test";
import { parseDeployment } from "../src/deployment.ts";
import { EnvReader, readBaseEnv, resolveBaseChain } from "../src/env.ts";
import { createLogger } from "../src/log.ts";
import { describeRevert } from "../src/tx-viem.ts";
import { vaultAbi } from "../src/abi/index.ts";
import { encodeErrorResult } from "viem";

const KEY = `0x${"11".repeat(32)}`;

test("EnvReader reports every problem at once", () => {
  const reader = new EnvReader({ CHAIN_ID: "abc", KEEPER_PRIVATE_KEY: "0x12", RPC_URL: "ftp://x", BATCH: "-3" });
  readBaseEnv(reader);
  reader.privateKey("KEEPER_PRIVATE_KEY");
  reader.privateKey("OPERATOR_PRIVATE_KEY");
  reader.integer("BATCH", { min: 1 });
  assert.throws(
    () => reader.assertValid(),
    (error: Error) => {
      for (const name of ["CHAIN_ID", "KEEPER_PRIVATE_KEY", "OPERATOR_PRIVATE_KEY", "RPC_URL", "BATCH"]) assert.match(error.message, new RegExp(name));
      assert.ok(!error.message.includes("0x12"), "secrets are never echoed");
      return true;
    },
  );
});

test("readBaseEnv resolves anvil and Monad testnet with overrides", () => {
  const reader = new EnvReader({ CHAIN_ID: "31337", WS_URL: "ws://127.0.0.1:8545" });
  const resolved = resolveBaseChain(readBaseEnv(reader));
  reader.assertValid();
  assert.equal(resolved.chain.id, 31337);
  assert.equal(resolved.rpcUrl, "http://127.0.0.1:8545");
  assert.equal(resolved.wsUrl, "ws://127.0.0.1:8545");
  const monad = resolveBaseChain(readBaseEnv(new EnvReader({ CHAIN_ID: "10143", RPC_URL: "https://example.org/rpc" })));
  assert.equal(monad.chain.id, 10143);
  assert.equal(monad.rpcUrl, "https://example.org/rpc");
  const unsupported = new EnvReader({ CHAIN_ID: "1" });
  readBaseEnv(unsupported);
  assert.throws(() => unsupported.assertValid(), /unsupported CHAIN_ID 1/);
});

test("EnvReader accepts valid values and defaults", () => {
  const reader = new EnvReader({ N: "7", BIG: "123456789012345678901", KEY });
  assert.equal(reader.integer("N", { min: 1, max: 10 }), 7);
  assert.equal(reader.integer("MISSING", { default: 50 }), 50);
  assert.equal(reader.bigint("BIG"), 123456789012345678901n);
  assert.equal(reader.bigint("MISSING_BIG", 5n), 5n);
  assert.equal(reader.privateKey("KEY"), KEY);
  reader.assertValid();
});

test("parseDeployment validates fields and chain id", () => {
  const address = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
  const good = { chainId: 31337, deployedAtBlock: 12, bootstrap: address, vault: address, pool: address, safeAsset: address, riskAsset: address, admin: address, operator: address };
  assert.equal(parseDeployment(good, 31337).vault, address);
  assert.throws(() => parseDeployment(good, 10143), /chainId/);
  assert.throws(() => parseDeployment({ ...good, vault: "0x123", deployedAtBlock: -1 }, 31337), /vault must be an address[\s\S]*|deployedAtBlock/);
});

test("logger writes JSON lines and encodes bigint as strings", () => {
  const lines: string[] = [];
  const logger = createLogger({ service: "test", chainId: 31337, write: (line) => lines.push(line) });
  logger.info("hello", { amount: 10n ** 20n });
  const parsed = JSON.parse(lines[0] as string);
  assert.equal(parsed.amount, "100000000000000000000");
  assert.equal(parsed.service, "test");
  assert.equal(parsed.level, "info");
});

test("describeRevert decodes custom errors from nested error data", () => {
  const data = encodeErrorResult({ abi: vaultAbi, errorName: "SlippageExceeded", args: [5n, 9n] });
  const error = new Error("outer", { cause: Object.assign(new Error("inner"), { data }) });
  assert.equal(describeRevert(error, vaultAbi), "SlippageExceeded(5, 9)");
  assert.equal(describeRevert(new Error("plain"), vaultAbi), "plain");
});
