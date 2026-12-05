import { decodeEventLog } from "viem";
import type { Address, Log } from "viem";
import { vaultAbi } from "@vestroia/core";

export type VaultEvent =
  | {
      kind: "Rebalanced";
      account: Address;
      action: "SellRisk" | "BuyRisk";
      amountIn: bigint;
      amountOut: bigint;
      priceWad: bigint;
      value: bigint;
      exposure: bigint;
      floor: bigint;
    }
  | { kind: "RebalanceDeferred"; account: Address; reason: "ExecutionBelowTwapBound" | "ZeroOutput" }
  | { kind: "FloorBreached"; account: Address; value: bigint; floor: bigint };

// Enum order in IVestroiaVault.
const ACTIONS = ["None", "SellRisk", "BuyRisk"] as const;
const DEFER_REASONS = ["ExecutionBelowTwapBound", "ZeroOutput"] as const;

/** Decodes the rebalance-related events the vault emitted in a receipt; other logs are ignored. */
export function decodeVaultEvents(logs: readonly Log[], vault: Address): VaultEvent[] {
  const events: VaultEvent[] = [];
  for (const log of logs) {
    if (log.address.toLowerCase() !== vault.toLowerCase()) continue;
    let decoded;
    try {
      decoded = decodeEventLog({ abi: vaultAbi, data: log.data, topics: log.topics as [`0x${string}`, ...`0x${string}`[]] });
    } catch {
      continue;
    }
    if (decoded.eventName === "Rebalanced") {
      const args = decoded.args;
      const action = ACTIONS[args.action];
      if (action === undefined || action === "None") throw new Error(`Rebalanced event with invalid action ${args.action}`);
      events.push({ kind: "Rebalanced", account: args.account, action, amountIn: args.amountIn, amountOut: args.amountOut, priceWad: args.priceWad, value: args.value, exposure: args.exposure, floor: args.floor });
    } else if (decoded.eventName === "RebalanceDeferred") {
      const reason = DEFER_REASONS[decoded.args.reason];
      if (reason === undefined) throw new Error(`RebalanceDeferred event with unknown reason ${decoded.args.reason}`);
      events.push({ kind: "RebalanceDeferred", account: decoded.args.account, reason });
    } else if (decoded.eventName === "FloorBreached") {
      events.push({ kind: "FloorBreached", account: decoded.args.account, value: decoded.args.value, floor: decoded.args.floor });
    }
  }
  return events;
}
