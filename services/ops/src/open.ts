// Opens a position for the account behind a private-key variable, or adds to the one it has.
//
//   node services/ops/src/open.ts --amount 100 [--floor-bps 9000] [--multiplier 4] [--key-env USER_PRIVATE_KEY]
//
// The account pays with the test dollar: when its balance is short the public faucet is used.
import { parseArgs } from "node:util";
import { createAccountContext, createLogger, parseDecimal, poolAbi, testTokenAbi, vaultAbi } from "@vestroia/core";
import { encodeFunctionData } from "viem";
import { loadContext } from "./context.ts";
import { formatFixed } from "./format.ts";

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      amount: { type: "string" },
      "floor-bps": { type: "string", default: "9000" },
      multiplier: { type: "string", default: "4" },
      "key-env": { type: "string", default: "USER_PRIVATE_KEY" },
    },
  });
  if (values.amount === undefined) throw new Error("--amount is required (whole safe tokens, for example 100)");
  const floorBps = Number(values["floor-bps"]);
  if (!Number.isInteger(floorBps) || floorBps <= 0 || floorBps >= 10_000) throw new Error("--floor-bps must be an integer in (0, 10000)");

  const context = loadContext();
  const privateKey = context.env.privateKey(values["key-env"]);
  const gasBufferBps = BigInt(context.env.integer("OPS_GAS_BUFFER_BPS", { default: 1000, min: 0, max: 100_000 }));
  context.env.assertValid();

  const { deployment, resolved } = context;
  const logger = createLogger({ service: "ops-open", chainId: context.chainId });
  const { publicClient, sender } = createAccountContext({
    resolved,
    privateKey,
    errorAbi: [...vaultAbi, ...poolAbi, ...testTokenAbi],
    gasBufferBps,
    logger,
  });
  const account = sender.address;
  await sender.init();

  const safe = { address: deployment.safeAsset, abi: testTokenAbi } as const;
  const vault = { address: deployment.vault, abi: vaultAbi } as const;
  const decimals = await publicClient.readContract({ ...safe, functionName: "decimals" });
  const amount = parseDecimal(values.amount, decimals);
  const multiplierWad = parseDecimal(values.multiplier, 18);
  const money = (value: bigint): string => formatFixed(value, decimals, 2);

  let balance = await publicClient.readContract({ ...safe, functionName: "balanceOf", args: [account] });
  if (balance < amount) {
    const [faucetAmount, nextFaucetAt, block] = await Promise.all([
      publicClient.readContract({ ...safe, functionName: "faucetAmount" }),
      publicClient.readContract({ ...safe, functionName: "nextFaucetAt", args: [account] }),
      publicClient.getBlock(),
    ]);
    if (faucetAmount === 0n) throw new Error(`balance ${money(balance)} is below ${money(amount)} and the faucet is disabled`);
    if (block.timestamp < nextFaucetAt) {
      throw new Error(`balance ${money(balance)} is below ${money(amount)} and the faucet is on cooldown for ${nextFaucetAt - block.timestamp} more seconds`);
    }
    const result = await sender.send({ to: safe.address, data: encodeFunctionData({ abi: testTokenAbi, functionName: "faucet" }) });
    logger.info("faucet", { account, hash: result.hash, feePaidWei: result.feePaidWei });
    balance = await publicClient.readContract({ ...safe, functionName: "balanceOf", args: [account] });
    if (balance < amount) throw new Error(`balance ${money(balance)} is still below ${money(amount)} after the faucet`);
  }

  // The allowance covers exactly this deposit: nothing stays approved afterwards.
  const allowance = await publicClient.readContract({ ...safe, functionName: "allowance", args: [account, vault.address] });
  if (allowance < amount) {
    const data = encodeFunctionData({ abi: testTokenAbi, functionName: "approve", args: [vault.address, amount] });
    const result = await sender.send({ to: safe.address, data });
    logger.info("approve", { account, hash: result.hash, feePaidWei: result.feePaidWei });
  }

  const position = await publicClient.readContract({ ...vault, functionName: "positionOf", args: [account] });
  const exists = position.multiplierWad !== 0n;
  const data = exists
    ? encodeFunctionData({ abi: vaultAbi, functionName: "deposit", args: [amount] })
    : encodeFunctionData({ abi: vaultAbi, functionName: "open", args: [amount, floorBps, multiplierWad] });
  const result = await sender.send({ to: vault.address, data });

  const status = await publicClient.readContract({ ...vault, functionName: "statusOf", args: [account] });
  logger.info(exists ? "deposited" : "opened", {
    account,
    hash: result.hash,
    block: result.blockNumber,
    gasUsed: result.gasUsed,
    gasLimit: result.gasLimit,
    feePaidWei: result.feePaidWei,
    amount: money(amount),
    value: money(status.value),
    floor: money(status.floor),
    exposure: money(status.exposure),
    priceWad: status.priceWad,
  });
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
