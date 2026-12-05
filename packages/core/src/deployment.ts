import { existsSync, readFileSync } from "node:fs";
import { isAddress } from "viem";
import type { Address } from "viem";
import { repoPath } from "./paths.ts";

export interface Deployment {
  chainId: number;
  deployedAtBlock: number;
  bootstrap: Address;
  vault: Address;
  pool: Address;
  safeAsset: Address;
  riskAsset: Address;
  admin: Address;
  operator: Address;
}

const ADDRESS_FIELDS = ["bootstrap", "vault", "pool", "safeAsset", "riskAsset", "admin", "operator"] as const;

export function deploymentPath(chainId: number): string {
  return repoPath("contracts", "deployments", `${chainId}.json`);
}

/** Validates parsed JSON; `expectedChainId` guards against pointing a service at the wrong file. */
export function parseDeployment(json: unknown, expectedChainId: number): Deployment {
  const problems: string[] = [];
  const record = typeof json === "object" && json !== null ? (json as Record<string, unknown>) : {};
  if (record.chainId !== expectedChainId) problems.push(`chainId is ${String(record.chainId)}, expected ${expectedChainId}`);
  if (!Number.isSafeInteger(record.deployedAtBlock) || (record.deployedAtBlock as number) < 0) {
    problems.push("deployedAtBlock must be a non-negative integer");
  }
  for (const field of ADDRESS_FIELDS) {
    const value = record[field];
    if (typeof value !== "string" || !isAddress(value, { strict: false })) problems.push(`${field} must be an address`);
  }
  if (problems.length > 0) throw new Error(`invalid deployment file:\n${problems.map((p) => `  - ${p}`).join("\n")}`);
  return record as unknown as Deployment;
}

export function loadDeployment(chainId: number): Deployment {
  const file = deploymentPath(chainId);
  if (!existsSync(file)) throw new Error(`deployment file not found: ${file} (run the deploy script for chain ${chainId})`);
  return parseDeployment(JSON.parse(readFileSync(file, "utf8")), chainId);
}
