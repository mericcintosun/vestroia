// Closes the position of the account behind a private-key variable.
//
//   node services/ops/src/close.ts [--key-env USER_PRIVATE_KEY] [--tolerance-bps 300] [--in-kind]
//
// By default the risk asset is sold at the pool and everything is paid out in the safe asset; the
// call reverts when the payout would be more than --tolerance-bps below the position's value at
// the TWAP. --in-kind pays both assets out as they are and never touches the market.
import { parseArgs } from "node:util";
import { createAccountContext, createLogger, poolAbi, testTokenAbi, vaultAbi } from "@vestroia/core";
import { encodeFunctionData } from "viem";
import { loadContext } from "./context.ts";
import { formatFixed } from "./format.ts";

const FULL_SHARE_BPS = 10_000;

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      "key-env": { type: "string", default: "USER_PRIVATE_KEY" },
      "tolerance-bps": { type: "string", default: "300" },
      "in-kind": { type: "boolean", default: false },
    },
  });
  const toleranceBps = Number(values["tolerance-bps"]);
  if (!Number.isInteger(toleranceBps) || toleranceBps < 0 || toleranceBps >= 10_000) throw new Error("--tolerance-bps must be an integer in [0, 10000)");

  const context = loadContext();
  const privateKey = context.env.privateKey(values["key-env"]);
  const gasBufferBps = BigInt(context.env.integer("OPS_GAS_BUFFER_BPS", { default: 1000, min: 0, max: 100_000 }));
  context.env.assertValid();

  const { deployment, resolved } = context;
  const logger = createLogger({ service: "ops-close", chainId: context.chainId });
  const { publicClient, sender } = createAccountContext({ resolved, privateKey, errorAbi: [...vaultAbi, ...poolAbi, ...testTokenAbi], gasBufferBps, logger });
  const account = sender.address;
  const vault = { address: deployment.vault, abi: vaultAbi } as const;

  const position = await publicClient.readContract({ ...vault, functionName: "positionOf", args: [account] });
  if (position.multiplierWad === 0n) {
    logger.info("no position to close", { account });
    return;
  }
  await sender.init();
  const decimals = await publicClient.readContract({ address: deployment.safeAsset, abi: testTokenAbi, functionName: "decimals" });
  const status = await publicClient.readContract({ ...vault, functionName: "statusOf", args: [account] });

  let data: `0x${string}`;
  let minSafeOut = 0n;
  if (values["in-kind"]) {
    data = encodeFunctionData({ abi: vaultAbi, functionName: "withdrawInKind", args: [FULL_SHARE_BPS] });
  } else {
    // Never sell without a bound: a withdrawal is the one trade the vault does not bound by itself.
    minSafeOut = (status.value * BigInt(10_000 - toleranceBps)) / 10_000n;
    data = encodeFunctionData({ abi: vaultAbi, functionName: "withdraw", args: [FULL_SHARE_BPS, minSafeOut] });
  }
  const result = await sender.send({ to: vault.address, data });
  logger.info("closed", {
    account,
    hash: result.hash,
    block: result.blockNumber,
    gasLimit: result.gasLimit,
    feePaidWei: result.feePaidWei,
    inKind: values["in-kind"],
    valueAtTwap: formatFixed(status.value, decimals, 2),
    minSafeOut: formatFixed(minSafeOut, decimals, 2),
  });
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
