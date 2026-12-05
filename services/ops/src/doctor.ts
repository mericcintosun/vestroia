// Checks that everything a run needs is in place: RPC, chain, deployment, roles, keys, scenario.
//
//   node services/ops/src/doctor.ts
//
// Exits with 1 when a check fails.
import { existsSync, readFileSync } from "node:fs";
import { isAbsolute } from "node:path";
import {
  EnvReader,
  FULL_THROUGHPUT_BALANCE_WEI,
  MONAD_TESTNET_CHAIN_ID,
  createReadClient,
  deploymentPath,
  loadDeployment,
  loadDotEnv,
  poolAbi,
  readBaseEnv,
  repoPath,
  resolveBaseChain,
  testTokenAbi,
  vaultAbi,
} from "@vestroia/core";
import type { Deployment } from "@vestroia/core";
import { isHex } from "viem";
import type { Address, PublicClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { formatFixed } from "./format.ts";

const LOCKED_SHARES_HOLDER = "0x000000000000000000000000000000000000dEaD";
const BLOCK_TIME_SAMPLE = 2000n;
/** Gas of a typical rebalance or price swap, used only to express a balance as a number of transactions. */
const TYPICAL_GAS = 250_000n;

type Level = "OK" | "WARN" | "FAIL";
let failures = 0;
let warnings = 0;

function say(level: Level, text: string): void {
  if (level === "FAIL") failures++;
  if (level === "WARN") warnings++;
  process.stdout.write(`[${level}] ${text}\n`);
}

function firstLine(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).split("\n")[0] ?? "";
}

async function attempt(name: string, check: () => Promise<void>): Promise<void> {
  try {
    await check();
  } catch (error) {
    say("FAIL", `${name}: ${firstLine(error)}`);
  }
}

async function checkChain(client: PublicClient, chainId: number, rpcUrl: string): Promise<bigint> {
  const remoteId = await client.getChainId();
  if (remoteId !== chainId) throw new Error(`RPC ${rpcUrl} reports chain ${remoteId}, CHAIN_ID is ${chainId}`);
  say("OK", `RPC reachable: ${rpcUrl} (chain ${chainId})`);

  const latest = await client.getBlock();
  const span = latest.number < BLOCK_TIME_SAMPLE ? latest.number : BLOCK_TIME_SAMPLE;
  if (span >= 20n) {
    const earlier = await client.getBlock({ blockNumber: latest.number - span });
    const milliseconds = ((latest.timestamp - earlier.timestamp) * 1000n) / span;
    say("OK", `Block time: ${milliseconds} ms (average over the last ${span} blocks), latest block ${latest.number}`);
  } else {
    say("WARN", `Block time could not be measured: the chain has only ${latest.number} blocks`);
  }
  const gasPrice = await client.getGasPrice();
  say("OK", `Base fee ${formatFixed(latest.baseFeePerGas ?? 0n, 9, 2)} gwei, gas price ${formatFixed(gasPrice, 9, 2)} gwei`);
  return gasPrice;
}

async function checkDeployment(client: PublicClient, deployment: Deployment): Promise<void> {
  const contracts: [string, Address][] = [
    ["vault", deployment.vault],
    ["pool", deployment.pool],
    ["safeAsset", deployment.safeAsset],
    ["riskAsset", deployment.riskAsset],
    ["bootstrap", deployment.bootstrap],
  ];
  for (const [name, address] of contracts) {
    const code = await client.getCode({ address });
    if (code === undefined || code === "0x") say("FAIL", `${name} ${address}: no code at this address`);
    else say("OK", `${name} ${address}: has code (${(code.length - 2) / 2} bytes)`);
  }

  const vault = { address: deployment.vault, abi: vaultAbi } as const;
  const pool = { address: deployment.pool, abi: poolAbi } as const;
  const safe = { address: deployment.safeAsset, abi: testTokenAbi } as const;
  const risk = { address: deployment.riskAsset, abi: testTokenAbi } as const;

  const [market, vaultSafe, vaultRisk, twapWindow, bandBps, deviationBps, minFloor, maxFloor, minMultiplier, maxMultiplier, accountCount, totalSafe, decimals] =
    await Promise.all([
      client.readContract({ ...vault, functionName: "market" }),
      client.readContract({ ...vault, functionName: "safeAsset" }),
      client.readContract({ ...vault, functionName: "riskAsset" }),
      client.readContract({ ...vault, functionName: "twapWindow" }),
      client.readContract({ ...vault, functionName: "rebalanceBandBps" }),
      client.readContract({ ...vault, functionName: "maxDeviationBps" }),
      client.readContract({ ...vault, functionName: "minFloorBps" }),
      client.readContract({ ...vault, functionName: "maxFloorBps" }),
      client.readContract({ ...vault, functionName: "minMultiplierWad" }),
      client.readContract({ ...vault, functionName: "maxMultiplierWad" }),
      client.readContract({ ...vault, functionName: "accountCount" }),
      client.readContract({ ...vault, functionName: "totalSafe" }),
      client.readContract({ ...safe, functionName: "decimals" }),
    ]);
  const wired = market.toLowerCase() === deployment.pool.toLowerCase() && vaultSafe.toLowerCase() === deployment.safeAsset.toLowerCase() && vaultRisk.toLowerCase() === deployment.riskAsset.toLowerCase();
  if (wired) say("OK", "Vault is wired to the right pool and the right assets");
  else say("FAIL", "The pool or assets the vault is wired to do not match the deployment file");
  say(
    "OK",
    `Vault config: TWAP ${twapWindow} blocks, band ${formatFixed(BigInt(bandBps), 2, 2)}%, max deviation ${formatFixed(BigInt(deviationBps), 2, 2)}%, floor ${formatFixed(BigInt(minFloor), 2, 0)}%-${formatFixed(BigInt(maxFloor), 2, 0)}%, multiplier ${formatFixed(minMultiplier, 18, 1)}x-${formatFixed(maxMultiplier, 18, 1)}x`,
  );
  say("OK", `Open positions: ${accountCount}, safe asset in the vault: ${formatFixed(totalSafe, decimals, 2)}`);

  const [reserves, spot, twap, feeBps, shares, lockedShares] = await Promise.all([
    client.readContract({ ...pool, functionName: "getReserves" }),
    client.readContract({ ...pool, functionName: "spotPrice" }),
    client.readContract({ ...pool, functionName: "twapPrice", args: [twapWindow] }),
    client.readContract({ ...pool, functionName: "feeBps" }),
    client.readContract({ ...pool, functionName: "totalSupply" }),
    client.readContract({ ...pool, functionName: "balanceOf", args: [LOCKED_SHARES_HOLDER] }),
  ]);
  const gapBps = twap === 0n ? 0n : ((spot - twap) * 10_000n) / twap;
  say(
    "OK",
    `Pool: ${formatFixed(reserves[1], decimals, 0)} safe asset / ${formatFixed(reserves[0], 18, 0)} risk asset, fee ${formatFixed(BigInt(feeBps), 2, 2)}%, spot price ${formatFixed(spot, 18, 6)}, TWAP ${formatFixed(twap, 18, 6)} (gap ${formatFixed(gapBps, 2, 2)}%)`,
  );
  if (shares === lockedShares) say("OK", "All pool shares are at the lock address: liquidity cannot be withdrawn");
  else say("WARN", `${shares - lockedShares} units of pool shares are not locked: someone has added liquidity`);

  const [safeOwner, riskOwner, operatorMintsSafe, operatorMintsRisk] = await Promise.all([
    client.readContract({ ...safe, functionName: "owner" }),
    client.readContract({ ...risk, functionName: "owner" }),
    client.readContract({ ...safe, functionName: "isMinter", args: [deployment.operator] }),
    client.readContract({ ...risk, functionName: "isMinter", args: [deployment.operator] }),
  ]);
  const admin = deployment.admin.toLowerCase();
  if (safeOwner.toLowerCase() === admin && riskOwner.toLowerCase() === admin) say("OK", `The test tokens are owned by the admin address: ${deployment.admin}`);
  else say("FAIL", "The test tokens are not owned by the admin address in the deployment file");
  if (operatorMintsSafe && operatorMintsRisk) say("OK", `The operator can mint both tokens: ${deployment.operator}`);
  else say("FAIL", `Operator ${deployment.operator} cannot mint tokens: the price cannot be replayed`);
}

async function checkKeys(client: PublicClient, env: EnvReader, chainId: number, gasPrice: bigint, deployment: Deployment | undefined): Promise<void> {
  const roles: [string, string, boolean][] = [
    ["DEPLOYER_PRIVATE_KEY", "deployer", false],
    ["OPERATOR_PRIVATE_KEY", "operator (price replayer)", true],
    ["KEEPER_PRIVATE_KEY", "keeper", true],
    ["USER_PRIVATE_KEY", "user", false],
  ];
  for (const [variable, role, required] of roles) {
    const raw = env.optionalString(variable);
    if (raw === undefined) {
      say(required ? "FAIL" : "WARN", `${variable} is not set (${role})`);
      continue;
    }
    // The value itself is never printed: it is a secret.
    if (!isHex(raw, { strict: true }) || raw.length !== 66) {
      say("FAIL", `${variable} is not a 32-byte key starting with 0x`);
      continue;
    }
    const address = privateKeyToAccount(raw).address;
    const balance = await client.getBalance({ address });
    const affordable = gasPrice === 0n ? 0n : balance / (TYPICAL_GAS * gasPrice);
    const text = `${role} ${address}: ${formatFixed(balance, 18, 4)} MON (about ${affordable} transactions)`;
    if (balance === 0n) say(required ? "FAIL" : "WARN", `${text}: no balance`);
    else if (chainId === MONAD_TESTNET_CHAIN_ID && balance < FULL_THROUGHPUT_BALANCE_WEI) say("WARN", `${text}: under 10 MON, can send about 1 transaction every 3 blocks`);
    else say("OK", text);
    if (variable === "OPERATOR_PRIVATE_KEY" && deployment !== undefined && address.toLowerCase() !== deployment.operator.toLowerCase()) {
      say("FAIL", `OPERATOR_PRIVATE_KEY address ${address} is not the deployment's operator ${deployment.operator}: this key cannot mint tokens`);
    }
  }
}

function checkScenario(env: EnvReader): void {
  const configured = env.optionalString("SCENARIO_FILE");
  if (configured === undefined) {
    say("WARN", "SCENARIO_FILE is not set: the price replayer needs a scenario file");
    return;
  }
  const file = isAbsolute(configured) ? configured : repoPath(configured);
  if (!existsSync(file)) {
    say("FAIL", `Scenario file not found: ${file}`);
    return;
  }
  const scenario = JSON.parse(readFileSync(file, "utf8")) as { name?: string; points?: [number, string][] };
  const points = scenario.points ?? [];
  const first = points[0];
  const last = points[points.length - 1];
  if (first === undefined || last === undefined) {
    say("FAIL", `Scenario file has no price points: ${file}`);
    return;
  }
  const hours = ((last[0] - first[0]) / 3600).toFixed(1);
  say("OK", `Scenario "${scenario.name ?? "?"}": ${points.length} points, ${hours} hours, price ${first[1]} -> ${last[1]}`);
}

async function main(): Promise<void> {
  loadDotEnv();
  const env = new EnvReader();
  const base = readBaseEnv(env);
  env.assertValid();
  const resolved = resolveBaseChain(base);
  const client = createReadClient(resolved, { aggregateReads: true });
  process.stdout.write(`Vestroia doctor: chain ${base.chainId} (${resolved.chain.name})\n`);

  let gasPrice = 0n;
  await attempt("RPC", async () => {
    gasPrice = await checkChain(client, base.chainId, resolved.rpcUrl);
  });

  let deployment: Deployment | undefined;
  if (existsSync(deploymentPath(base.chainId))) {
    await attempt("Deployment", async () => {
      deployment = loadDeployment(base.chainId);
      say("OK", `Deployment file read: ${deploymentPath(base.chainId)}`);
      await checkDeployment(client, deployment);
    });
  } else {
    say("FAIL", `Deployment file not found: ${deploymentPath(base.chainId)} (run the deploy command first)`);
  }

  await attempt("Keys", () => checkKeys(client, env, base.chainId, gasPrice, deployment));
  await attempt("Scenario", async () => checkScenario(env));

  process.stdout.write(`\nResult: ${failures} errors, ${warnings} warnings\n`);
  if (failures > 0) process.exitCode = 1;
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
