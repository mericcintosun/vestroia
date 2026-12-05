// Copies what the web app needs from the rest of the repository into web/src/generated/, so the app
// builds on its own (for example on Vercel, with web/ as the project root):
//
//   - the generated ABIs           packages/core/src/abi/*.ts       -> src/generated/abi/
//   - the testnet deployment       contracts/deployments/10143.json -> src/generated/deployment.json
//   - the backtest summary         analysis/results/summary.json    -> src/generated/backtest-summary.json
//
// Run after a redeployment or a new backtest: pnpm --filter @vestroia/web sync
import { copyFileSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = resolve(webRoot, "..");
const out = join(webRoot, "src", "generated");
const chainId = process.env.WEB_CHAIN_ID ?? "10143";

mkdirSync(join(out, "abi"), { recursive: true });

const abiDir = join(repoRoot, "packages", "core", "src", "abi");
for (const file of readdirSync(abiDir).filter((name) => name.endsWith(".ts"))) {
  copyFileSync(join(abiDir, file), join(out, "abi", file));
  console.log(`abi        ${file}`);
}

const deploymentFile = join(repoRoot, "contracts", "deployments", `${chainId}.json`);
const deployment = JSON.parse(readFileSync(deploymentFile, "utf8"));
for (const key of ["chainId", "vault", "pool", "riskAsset", "safeAsset", "bootstrap", "deployedAtBlock"]) {
  if (deployment[key] === undefined) throw new Error(`${deploymentFile} has no "${key}"`);
}
copyFileSync(deploymentFile, join(out, "deployment.json"));
console.log(`deployment ${chainId}.json (vault ${deployment.vault}, block ${deployment.deployedAtBlock})`);

const summaryFile = join(repoRoot, "analysis", "results", "summary.json");
const summary = JSON.parse(readFileSync(summaryFile, "utf8"));
if (!Array.isArray(summary.runs)) throw new Error(`${summaryFile} has no "runs" array`);
copyFileSync(summaryFile, join(out, "backtest-summary.json"));
console.log(`backtest   summary.json (${summary.runs.length} runs, generated ${summary.generatedAt})`);
