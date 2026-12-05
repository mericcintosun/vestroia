"use client";

import { useState } from "react";
import type { Abi, Address, Hash } from "viem";
import { useConnection, useWalletClient } from "wagmi";
import { monadTestnet } from "@/lib/chain.ts";
import { useVaultData } from "./VaultData.tsx";

export interface TxState {
  label: string;
  phase: "estimating" | "signing" | "pending" | "done" | "failed";
  /** Gas limit sent with the transaction: the estimate plus 10%. Monad charges the limit. */
  gas?: bigint;
  /** gas limit x max fee per gas: the most the transaction can cost, in wei. */
  maxCostWei?: bigint;
  hash?: Hash;
  error?: string;
}

export interface WriteRequest {
  address: Address;
  abi: Abi;
  functionName: string;
  args: readonly unknown[];
}

/** Gas buffer on top of the RPC estimate, in percent (Monad charges the gas limit, not the gas used). */
const GAS_BUFFER_PERCENT = 110n;

function errorText(error: unknown): string {
  if (error instanceof Error) {
    const e = error as { shortMessage?: string; details?: string };
    return e.shortMessage ?? e.details ?? error.message.split("\n")[0] ?? error.name;
  }
  return String(error);
}

export function useTx() {
  const { client, refresh } = useVaultData();
  const { address } = useConnection();
  const { data: walletClient } = useWalletClient({ chainId: monadTestnet.id });
  const [tx, setTx] = useState<TxState>();
  const busy = tx !== undefined && (tx.phase === "estimating" || tx.phase === "signing" || tx.phase === "pending");

  async function send(label: string, request: WriteRequest): Promise<boolean> {
    if (walletClient === undefined || address === undefined) {
      setTx({ label, phase: "failed", error: "The wallet is not connected, or it is not on Monad testnet." });
      return false;
    }
    let state: TxState = { label, phase: "estimating" };
    setTx(state);
    try {
      const estimate = await client.estimateContractGas({ ...request, account: address } as never);
      const gas = (estimate * GAS_BUFFER_PERCENT) / 100n;
      const fees = await client.estimateFeesPerGas();
      state = { label, phase: "signing", gas, maxCostWei: gas * (fees.maxFeePerGas ?? 0n) };
      setTx(state);
      const hash = await walletClient.writeContract({ ...request, gas, account: address, chain: monadTestnet } as never);
      state = { ...state, phase: "pending", hash };
      setTx(state);
      const receipt = await client.waitForTransactionReceipt({ hash, pollingInterval: 500, timeout: 90_000 });
      if (receipt.status !== "success") {
        setTx({ ...state, phase: "failed", error: "The transaction reverted on the chain." });
        return false;
      }
      setTx({ ...state, phase: "done" });
      refresh();
      return true;
    } catch (error) {
      setTx({ ...state, phase: "failed", error: errorText(error) });
      return false;
    }
  }

  return { tx, busy, send, clear: () => setTx(undefined) };
}
