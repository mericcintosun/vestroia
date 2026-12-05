// Checks that everything a run needs is in place: RPC, chain, deployment, roles, keys, scenario.
//
//   node services/ops/src/doctor.ts
//
// Output is Turkish (the operator's language on demo day). Exits with 1 when a check fails.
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

type Level = "TAMAM" | "UYARI" | "HATA";
let failures = 0;
let warnings = 0;

function say(level: Level, text: string): void {
  if (level === "HATA") failures++;
  if (level === "UYARI") warnings++;
  process.stdout.write(`[${level}] ${text}\n`);
}

function firstLine(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).split("\n")[0] ?? "";
}

async function attempt(name: string, check: () => Promise<void>): Promise<void> {
  try {
    await check();
  } catch (error) {
    say("HATA", `${name}: ${firstLine(error)}`);
  }
}

async function checkChain(client: PublicClient, chainId: number, rpcUrl: string): Promise<bigint> {
  const remoteId = await client.getChainId();
  if (remoteId !== chainId) throw new Error(`RPC ${rpcUrl} zincir ${remoteId} bildiriyor, CHAIN_ID ${chainId}`);
  say("TAMAM", `RPC erişilebilir: ${rpcUrl} (zincir ${chainId})`);

  const latest = await client.getBlock();
  const span = latest.number < BLOCK_TIME_SAMPLE ? latest.number : BLOCK_TIME_SAMPLE;
  if (span >= 20n) {
    const earlier = await client.getBlock({ blockNumber: latest.number - span });
    const milliseconds = ((latest.timestamp - earlier.timestamp) * 1000n) / span;
    say("TAMAM", `Blok süresi: ${milliseconds} ms (son ${span} blok ortalaması), güncel blok ${latest.number}`);
  } else {
    say("UYARI", `Blok süresi ölçülemedi: zincirde yalnızca ${latest.number} blok var`);
  }
  const gasPrice = await client.getGasPrice();
  say("TAMAM", `Taban ücret ${formatFixed(latest.baseFeePerGas ?? 0n, 9, 2)} gwei, gas fiyatı ${formatFixed(gasPrice, 9, 2)} gwei`);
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
    if (code === undefined || code === "0x") say("HATA", `${name} ${address}: bu adreste kod yok`);
    else say("TAMAM", `${name} ${address}: kod var (${(code.length - 2) / 2} bayt)`);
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
  if (wired) say("TAMAM", "Kasa doğru havuza ve doğru varlıklara bağlı");
  else say("HATA", "Kasanın bağlı olduğu havuz ya da varlıklar dağıtım dosyasıyla uyuşmuyor");
  say(
    "TAMAM",
    `Kasa ayarı: TWAP ${twapWindow} blok, bant %${formatFixed(BigInt(bandBps), 2, 2)}, en fazla sapma %${formatFixed(BigInt(deviationBps), 2, 2)}, taban %${formatFixed(BigInt(minFloor), 2, 0)}-%${formatFixed(BigInt(maxFloor), 2, 0)}, çarpan ${formatFixed(minMultiplier, 18, 1)}x-${formatFixed(maxMultiplier, 18, 1)}x`,
  );
  say("TAMAM", `Açık pozisyon: ${accountCount}, kasadaki güvenli varlık: ${formatFixed(totalSafe, decimals, 2)}`);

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
    "TAMAM",
    `Havuz: ${formatFixed(reserves[1], decimals, 0)} güvenli varlık / ${formatFixed(reserves[0], 18, 0)} riskli varlık, ücret %${formatFixed(BigInt(feeBps), 2, 2)}, anlık fiyat ${formatFixed(spot, 18, 6)}, TWAP ${formatFixed(twap, 18, 6)} (fark %${formatFixed(gapBps, 2, 2)})`,
  );
  if (shares === lockedShares) say("TAMAM", "Havuz paylarının tamamı kilitli adreste: likidite çekilemez");
  else say("UYARI", `Havuz paylarının ${shares - lockedShares} birimi kilitli değil: biri likidite eklemiş`);

  const [safeOwner, riskOwner, operatorMintsSafe, operatorMintsRisk] = await Promise.all([
    client.readContract({ ...safe, functionName: "owner" }),
    client.readContract({ ...risk, functionName: "owner" }),
    client.readContract({ ...safe, functionName: "isMinter", args: [deployment.operator] }),
    client.readContract({ ...risk, functionName: "isMinter", args: [deployment.operator] }),
  ]);
  const admin = deployment.admin.toLowerCase();
  if (safeOwner.toLowerCase() === admin && riskOwner.toLowerCase() === admin) say("TAMAM", `Test tokenlarının sahibi yönetici adres: ${deployment.admin}`);
  else say("HATA", "Test tokenlarının sahibi dağıtım dosyasındaki yönetici adres değil");
  if (operatorMintsSafe && operatorMintsRisk) say("TAMAM", `Operatör iki tokenı da basabiliyor: ${deployment.operator}`);
  else say("HATA", `Operatör ${deployment.operator} token basamıyor: fiyat oynatılamaz`);
}

async function checkKeys(client: PublicClient, env: EnvReader, chainId: number, gasPrice: bigint, deployment: Deployment | undefined): Promise<void> {
  const roles: [string, string, boolean][] = [
    ["DEPLOYER_PRIVATE_KEY", "dağıtıcı", false],
    ["OPERATOR_PRIVATE_KEY", "operatör (fiyat oynatıcı)", true],
    ["KEEPER_PRIVATE_KEY", "keeper", true],
    ["USER_PRIVATE_KEY", "kullanıcı", false],
  ];
  for (const [variable, role, required] of roles) {
    const raw = env.optionalString(variable);
    if (raw === undefined) {
      say(required ? "HATA" : "UYARI", `${variable} tanımlı değil (${role})`);
      continue;
    }
    // The value itself is never printed: it is a secret.
    if (!isHex(raw, { strict: true }) || raw.length !== 66) {
      say("HATA", `${variable} 0x ile başlayan 32 baytlık bir anahtar değil`);
      continue;
    }
    const address = privateKeyToAccount(raw).address;
    const balance = await client.getBalance({ address });
    const affordable = gasPrice === 0n ? 0n : balance / (TYPICAL_GAS * gasPrice);
    const text = `${role} ${address}: ${formatFixed(balance, 18, 4)} MON (yaklaşık ${affordable} işlem)`;
    if (balance === 0n) say(required ? "HATA" : "UYARI", `${text}: bakiye yok`);
    else if (chainId === MONAD_TESTNET_CHAIN_ID && balance < FULL_THROUGHPUT_BALANCE_WEI) say("UYARI", `${text}: 10 MON altında, yaklaşık 3 blokta 1 işlem gönderebilir`);
    else say("TAMAM", text);
    if (variable === "OPERATOR_PRIVATE_KEY" && deployment !== undefined && address.toLowerCase() !== deployment.operator.toLowerCase()) {
      say("HATA", `OPERATOR_PRIVATE_KEY adresi ${address}, dağıtımdaki operatör ${deployment.operator}: bu anahtar token basamaz`);
    }
  }
}

function checkScenario(env: EnvReader): void {
  const configured = env.optionalString("SCENARIO_FILE");
  if (configured === undefined) {
    say("UYARI", "SCENARIO_FILE tanımlı değil: fiyat oynatıcı senaryo dosyası ister");
    return;
  }
  const file = isAbsolute(configured) ? configured : repoPath(configured);
  if (!existsSync(file)) {
    say("HATA", `Senaryo dosyası yok: ${file}`);
    return;
  }
  const scenario = JSON.parse(readFileSync(file, "utf8")) as { name?: string; points?: [number, string][] };
  const points = scenario.points ?? [];
  const first = points[0];
  const last = points[points.length - 1];
  if (first === undefined || last === undefined) {
    say("HATA", `Senaryo dosyasında fiyat noktası yok: ${file}`);
    return;
  }
  const hours = ((last[0] - first[0]) / 3600).toFixed(1);
  say("TAMAM", `Senaryo "${scenario.name ?? "?"}": ${points.length} nokta, ${hours} saat, fiyat ${first[1]} -> ${last[1]}`);
}

async function main(): Promise<void> {
  loadDotEnv();
  const env = new EnvReader();
  const base = readBaseEnv(env);
  env.assertValid();
  const resolved = resolveBaseChain(base);
  const client = createReadClient(resolved, { aggregateReads: true });
  process.stdout.write(`Vestroia doktor: zincir ${base.chainId} (${resolved.chain.name})\n`);

  let gasPrice = 0n;
  await attempt("RPC", async () => {
    gasPrice = await checkChain(client, base.chainId, resolved.rpcUrl);
  });

  let deployment: Deployment | undefined;
  if (existsSync(deploymentPath(base.chainId))) {
    await attempt("Dağıtım", async () => {
      deployment = loadDeployment(base.chainId);
      say("TAMAM", `Dağıtım dosyası okundu: ${deploymentPath(base.chainId)}`);
      await checkDeployment(client, deployment);
    });
  } else {
    say("HATA", `Dağıtım dosyası yok: ${deploymentPath(base.chainId)} (önce dağıtım komutunu çalıştır)`);
  }

  await attempt("Anahtarlar", () => checkKeys(client, env, base.chainId, gasPrice, deployment));
  await attempt("Senaryo", async () => checkScenario(env));

  process.stdout.write(`\nSonuç: ${failures} hata, ${warnings} uyarı\n`);
  if (failures > 0) process.exitCode = 1;
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
