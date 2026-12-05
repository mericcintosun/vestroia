"use client";

import { useConnect, useConnection, useDisconnect, useSwitchChain } from "wagmi";
import { EXPLORER_URL, monadTestnet, RPC_URL } from "@/lib/chain.ts";
import { shortAddress } from "@/lib/format.ts";

/** wallet_addEthereumChain data for a wallet that does not know Monad testnet yet. */
const addChainParameter = {
  chainName: "Monad Testnet",
  nativeCurrency: { name: "Testnet MON", symbol: "MON", decimals: 18 },
  rpcUrls: [RPC_URL],
  blockExplorerUrls: [EXPLORER_URL],
};

export function useWrongChain(): boolean {
  const { address, chainId } = useConnection();
  return address !== undefined && chainId !== monadTestnet.id;
}

export function SwitchChainButton({ className = "" }: { className?: string }) {
  const { mutate: switchChain, isPending, error } = useSwitchChain();
  return (
    <span className="inline-flex flex-col items-end gap-1">
      <button
        type="button"
        disabled={isPending}
        onClick={() => switchChain({ chainId: monadTestnet.id, addEthereumChainParameter: addChainParameter })}
        className={`rounded-lg bg-risk px-4 py-2 text-sm font-semibold text-ink hover:brightness-110 disabled:opacity-60 ${className}`}
      >
        {isPending ? "Switching network…" : "Switch to Monad Testnet"}
      </button>
      {error !== null && <span className="max-w-64 text-xs text-breach">{error.message.split("\n")[0]}</span>}
    </span>
  );
}

export function ConnectButton({ large = false }: { large?: boolean }) {
  const { address, status } = useConnection();
  const { mutate: connect, connectors, isPending, error } = useConnect();
  const { mutate: disconnect } = useDisconnect();
  const wrongChain = useWrongChain();
  const size = large ? "px-6 py-3 text-base" : "px-4 py-2 text-sm";

  if (address !== undefined) {
    return (
      <span className="inline-flex items-center gap-3">
        {wrongChain && <SwitchChainButton />}
        <span className="rounded-lg border border-rule bg-panel px-3 py-2 font-mono text-sm text-text">{shortAddress(address)}</span>
        <button type="button" onClick={() => disconnect()} className="text-sm text-muted hover:text-text">
          Disconnect
        </button>
      </span>
    );
  }
  const connector = connectors[0];
  return (
    <span className="inline-flex flex-col items-end gap-1">
      <button
        type="button"
        disabled={connector === undefined || isPending || status === "connecting" || status === "reconnecting"}
        onClick={() => connector !== undefined && connect({ connector, chainId: monadTestnet.id })}
        className={`rounded-lg bg-accent font-semibold text-white hover:brightness-110 disabled:opacity-60 ${size}`}
      >
        {isPending || status === "connecting" ? "Connecting…" : "Connect wallet"}
      </button>
      {error !== null && <span className="max-w-72 text-right text-xs text-breach">{error.message.split("\n")[0]}</span>}
    </span>
  );
}
