import { EnvReader, createReadClient, loadDeployment, loadDotEnv, readBaseEnv, resolveBaseChain } from "@vestroia/core";
import type { Deployment, ResolvedChain } from "@vestroia/core";
import type { PublicClient } from "viem";

export interface OpsContext {
  chainId: number;
  resolved: ResolvedChain;
  deployment: Deployment;
  publicClient: PublicClient;
  env: EnvReader;
}

/** Environment, chain and deployment shared by every tool. Throws with every problem listed. */
export function loadContext(): OpsContext {
  loadDotEnv();
  const env = new EnvReader();
  const base = readBaseEnv(env);
  env.assertValid();
  const resolved = resolveBaseChain(base);
  return { chainId: base.chainId, resolved, deployment: loadDeployment(base.chainId), publicClient: createReadClient(resolved, { aggregateReads: true }), env };
}

/** viem's deployless multicall works on chains without Multicall3 (a fresh anvil). */
export function needsDeploylessMulticall(resolved: ResolvedChain): boolean {
  return resolved.chain.contracts?.multicall3 === undefined;
}
