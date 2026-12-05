import { EnvReader, readBaseEnv } from "@vestroia/core";
import type { BaseEnv } from "@vestroia/core";
import type { Hex } from "viem";

export interface KeeperConfig {
  base: BaseEnv;
  privateKey: Hex;
  batchSize: number;
  gasBufferBps: bigint;
  /** Gas limit floor of one rebalanceMany: `minGasBase + minGasPerAccount * accounts`. */
  minGasBase: bigint;
  minGasPerAccount: bigint;
}

/** Reads the keeper's variables into `reader`; the caller runs `reader.assertValid()`. */
export function readKeeperConfig(reader: EnvReader): KeeperConfig {
  return {
    base: readBaseEnv(reader),
    privateKey: reader.privateKey("KEEPER_PRIVATE_KEY"),
    batchSize: reader.integer("KEEPER_BATCH_SIZE", { default: 50, min: 1, max: 1000 }),
    gasBufferBps: BigInt(reader.integer("KEEPER_GAS_BUFFER_BPS", { default: 2000, min: 0, max: 100_000 })),
    // Measured on Monad testnet: one account that trades needs up to 222,000 gas, each further one
    // about 80,000; the defaults leave room for a fill that has to be halved.
    minGasBase: BigInt(reader.integer("KEEPER_MIN_GAS_BASE", { default: 150_000, min: 0, max: 30_000_000 })),
    minGasPerAccount: BigInt(reader.integer("KEEPER_MIN_GAS_PER_ACCOUNT", { default: 90_000, min: 0, max: 30_000_000 })),
  };
}
