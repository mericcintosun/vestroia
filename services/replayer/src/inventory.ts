import type { Address } from "viem";

export interface TokenSpec {
  label: "risk" | "safe";
  address: Address;
  /** Balance the operator should hold, in raw units. */
  targetBalance: bigint;
}

/** Token access for the operator. Tests substitute a fake. */
export interface InventoryPort {
  balanceOf(token: Address): Promise<bigint>;
  allowance(token: Address): Promise<bigint>;
  isMinter(token: Address): Promise<boolean>;
  mint(token: Address, amount: bigint): Promise<void>;
  approveMax(token: Address): Promise<void>;
}

export interface InventoryReport {
  label: string;
  minted: bigint;
  approved: boolean;
}

/**
 * Tops the operator's balances up to their targets by minting, and approves the pool for both
 * tokens. Fails with an actionable message when a balance is short and minting is not allowed.
 */
export async function ensureInventory(port: InventoryPort, tokens: readonly TokenSpec[], operator: Address): Promise<InventoryReport[]> {
  const reports: InventoryReport[] = [];
  for (const token of tokens) {
    const balance = await port.balanceOf(token.address);
    let minted = 0n;
    if (balance < token.targetBalance) {
      const shortfall = token.targetBalance - balance;
      if (!(await port.isMinter(token.address))) {
        throw new Error(
          `operator ${operator} holds ${balance} of the ${token.label} token ${token.address} (needs ${token.targetBalance}) and is not a minter: ` +
            `fund it or have the token owner call setMinter(operator, true), or lower REPLAY_MIN_${token.label.toUpperCase()}_INVENTORY`,
        );
      }
      await port.mint(token.address, shortfall);
      minted = shortfall;
    }
    // Any single swap is bounded by the target balance, so that is the allowance worth having.
    const approved = (await port.allowance(token.address)) < token.targetBalance;
    if (approved) await port.approveMax(token.address);
    reports.push({ label: token.label, minted, approved });
  }
  return reports;
}
