import { existsSync } from "node:fs";
import { isHex } from "viem";
import type { Hex } from "viem";
import { resolveChain } from "./chains.ts";
import type { ResolvedChain } from "./chains.ts";
import { repoPath } from "./paths.ts";

/** Loads <repo>/.env when it exists. Variables already in the process environment win. */
export function loadDotEnv(): void {
  const file = repoPath(".env");
  if (existsSync(file)) process.loadEnvFile(file);
}

export interface IntegerOptions {
  default?: number;
  min?: number;
  max?: number;
}

/**
 * Reads typed variables and collects every problem, so one run reports all of them at once.
 * Call `assertValid()` after reading; accessors return placeholders while problems are pending.
 */
export class EnvReader {
  readonly #env: Record<string, string | undefined>;
  readonly #problems: string[] = [];

  constructor(env: Record<string, string | undefined> = process.env) {
    this.#env = env;
  }

  #raw(name: string): string | undefined {
    const value = this.#env[name]?.trim();
    return value === undefined || value === "" ? undefined : value;
  }

  optionalString(name: string): string | undefined {
    return this.#raw(name);
  }

  string(name: string, fallback?: string): string {
    const value = this.#raw(name) ?? fallback;
    if (value === undefined) {
      this.#problems.push(`${name} is missing`);
      return "";
    }
    return value;
  }

  integer(name: string, options: IntegerOptions = {}): number {
    const raw = this.#raw(name);
    if (raw === undefined) {
      if (options.default !== undefined) return options.default;
      this.#problems.push(`${name} is missing`);
      return 0;
    }
    const parsed = Number(raw);
    const { min = Number.MIN_SAFE_INTEGER, max = Number.MAX_SAFE_INTEGER } = options;
    if (!/^-?\d+$/.test(raw) || !Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
      this.#problems.push(`${name} must be an integer in [${min}, ${max}], got ${JSON.stringify(raw)}`);
      return options.default ?? 0;
    }
    return parsed;
  }

  bigint(name: string, fallback?: bigint): bigint {
    const raw = this.#raw(name);
    if (raw === undefined) {
      if (fallback !== undefined) return fallback;
      this.#problems.push(`${name} is missing`);
      return 0n;
    }
    if (!/^\d+$/.test(raw)) {
      this.#problems.push(`${name} must be a non-negative integer, got ${JSON.stringify(raw)}`);
      return fallback ?? 0n;
    }
    return BigInt(raw);
  }

  privateKey(name: string): Hex {
    const raw = this.#raw(name);
    if (raw === undefined) {
      this.#problems.push(`${name} is missing`);
      return "0x";
    }
    if (!isHex(raw, { strict: true }) || raw.length !== 66) {
      // The value is deliberately not echoed: it is a secret.
      this.#problems.push(`${name} must be a 0x-prefixed 32-byte hex string`);
      return "0x";
    }
    return raw;
  }

  addProblem(problem: string): void {
    this.#problems.push(problem);
  }

  url(name: string, value: string | undefined, protocols: readonly string[]): void {
    if (value === undefined) return;
    if (!URL.canParse(value) || !protocols.includes(new URL(value).protocol)) {
      this.#problems.push(`${name} must be a valid ${protocols.join(" or ")} URL`);
    }
  }

  assertValid(): void {
    if (this.#problems.length > 0) {
      throw new Error(`invalid environment:\n${this.#problems.map((problem) => `  - ${problem}`).join("\n")}`);
    }
  }
}

export interface BaseEnv {
  chainId: number;
  rpcUrl: string | undefined;
  wsUrl: string | undefined;
}

/** CHAIN_ID, RPC_URL and WS_URL, shared by every service. Call `resolveBaseChain` after `assertValid`. */
export function readBaseEnv(reader: EnvReader, defaults: { chainId?: number } = {}): BaseEnv {
  const chainId = reader.integer("CHAIN_ID", { min: 1, ...(defaults.chainId === undefined ? {} : { default: defaults.chainId }) });
  const rpcUrl = reader.optionalString("RPC_URL");
  const wsUrl = reader.optionalString("WS_URL");
  reader.url("RPC_URL", rpcUrl, ["http:", "https:"]);
  reader.url("WS_URL", wsUrl, ["ws:", "wss:"]);
  if (chainId !== 0) {
    try {
      resolveChain(chainId);
    } catch (error) {
      reader.addProblem(error instanceof Error ? error.message : String(error));
    }
  }
  return { chainId, rpcUrl, wsUrl };
}

export function resolveBaseChain(base: BaseEnv): ResolvedChain {
  return resolveChain(base.chainId, { rpcUrl: base.rpcUrl, wsUrl: base.wsUrl });
}
