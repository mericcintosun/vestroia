import { EnvReader, readBaseEnv } from "@vestroia/core";
import type { BaseEnv } from "@vestroia/core";
import type { Hex } from "viem";

export interface KeeperConfig {
  base: BaseEnv;
  privateKey: Hex;
  batchSize: number;
  gasBufferBps: bigint;
}

/** Reads the keeper's variables into `reader`; the caller runs `reader.assertValid()`. */
export function readKeeperConfig(reader: EnvReader): KeeperConfig {
  return {
    base: readBaseEnv(reader),
    privateKey: reader.privateKey("KEEPER_PRIVATE_KEY"),
    batchSize: reader.integer("KEEPER_BATCH_SIZE", { default: 50, min: 1, max: 1000 }),
    gasBufferBps: BigInt(reader.integer("KEEPER_GAS_BUFFER_BPS", { default: 2000, min: 0, max: 100_000 })),
  };
}
