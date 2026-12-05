import { parseDecimal, readBaseEnv } from "@vestroia/core";
import type { BaseEnv, EnvReader } from "@vestroia/core";
import type { Hex } from "viem";

export interface ReplayerConfig {
  base: BaseEnv;
  dryRun: boolean;
  reset: boolean;
  /** Move the pool to the scenario's start price, let the TWAP settle, and stop. */
  resetOnly: boolean;
  scenarioFile: string;
  /** Scenario seconds played per wall-clock second, times 1000. */
  speedMilli: bigint;
  tickMs: number;
  fromSeconds: number | undefined;
  toSeconds: number | undefined;
  operatorKey: Hex | undefined;
  gasBufferBps: bigint;
  /** Gas limit floor of a price-moving swap. */
  minSwapGas: bigint;
  minRiskInventoryWhole: bigint;
  minSafeInventoryWhole: bigint;
  minMoveBps: bigint;
  settleBlocks: number;
}

export interface CliFlags {
  scenario?: string | undefined;
  speed?: string | undefined;
  "tick-ms"?: string | undefined;
  from?: string | undefined;
  to?: string | undefined;
  "no-reset"?: boolean | undefined;
  "reset-only"?: boolean | undefined;
  "dry-run"?: boolean | undefined;
}

/** CLI flags override the environment; flag values are validated by the same reader. */
export function overlayFlags(env: Record<string, string | undefined>, flags: CliFlags): Record<string, string | undefined> {
  return {
    ...env,
    ...(flags.scenario === undefined ? {} : { SCENARIO_FILE: flags.scenario }),
    ...(flags.speed === undefined ? {} : { REPLAY_SPEED: flags.speed }),
    ...(flags["tick-ms"] === undefined ? {} : { REPLAY_TICK_MS: flags["tick-ms"] }),
    ...(flags.from === undefined ? {} : { REPLAY_FROM: flags.from }),
    ...(flags.to === undefined ? {} : { REPLAY_TO: flags.to }),
  };
}

/** Reads the replayer's variables into `reader`; the caller runs `reader.assertValid()`. */
export function readReplayerConfig(reader: EnvReader, flags: CliFlags): ReplayerConfig {
  const dryRun = flags["dry-run"] === true;
  if (flags["reset-only"] === true && flags["no-reset"] === true) reader.addProblem("--reset-only and --no-reset exclude each other");
  // A dry run touches no chain, so it needs neither a deployment nor keys.
  const base = readBaseEnv(reader, dryRun ? { chainId: 31337 } : {});
  const speedText = reader.string("REPLAY_SPEED", "480");
  let speedMilli = 0n;
  try {
    speedMilli = parseDecimal(speedText, 3);
    if (speedMilli <= 0n) throw new Error("must be positive");
  } catch (error) {
    reader.addProblem(`REPLAY_SPEED must be a positive decimal with at most 3 fractional digits, got ${JSON.stringify(speedText)} (${error instanceof Error ? error.message : ""})`);
  }
  const fromText = reader.optionalString("REPLAY_FROM");
  const toText = reader.optionalString("REPLAY_TO");
  return {
    base,
    dryRun,
    reset: flags["no-reset"] !== true,
    resetOnly: flags["reset-only"] === true,
    scenarioFile: reader.string("SCENARIO_FILE"),
    speedMilli,
    tickMs: reader.integer("REPLAY_TICK_MS", { default: 1000, min: 1 }),
    fromSeconds: fromText === undefined ? undefined : reader.integer("REPLAY_FROM", { min: 0 }),
    toSeconds: toText === undefined ? undefined : reader.integer("REPLAY_TO", { min: 1 }),
    operatorKey: dryRun ? undefined : reader.privateKey("OPERATOR_PRIVATE_KEY"),
    gasBufferBps: BigInt(reader.integer("REPLAY_GAS_BUFFER_BPS", { default: 2000, min: 0, max: 100_000 })),
    // Measured on Monad testnet: the first swap of a block writes a TWAP observation and needs about
    // 139,000 gas, a later one in the same block about 122,000. An estimate of the second kind is too
    // low when the swap lands first in its block.
    minSwapGas: BigInt(reader.integer("REPLAY_MIN_SWAP_GAS", { default: 155_000, min: 0, max: 30_000_000 })),
    minRiskInventoryWhole: reader.bigint("REPLAY_MIN_RISK_INVENTORY", 1_000_000_000n),
    minSafeInventoryWhole: reader.bigint("REPLAY_MIN_SAFE_INVENTORY", 100_000_000n),
    minMoveBps: reader.bigint("REPLAY_MIN_MOVE_BPS", 2n),
    settleBlocks: reader.integer("REPLAY_SETTLE_BLOCKS", { default: 12, min: 0 }),
  };
}
