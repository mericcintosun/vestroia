"use client";

import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import type { Address, PublicClient } from "viem";
import { useConnection } from "wagmi";
import { deployment } from "@/lib/deployment.ts";
import { createReadClient, readAccounts, readConfig, readSnapshot } from "@/lib/reads.ts";
import type { Snapshot, VaultConfig } from "@/lib/reads.ts";

/** One poll per second: public endpoints allow 20 requests per second and the bots share them. */
export const POLL_MS = 1000;

interface VaultData {
  client: PublicClient;
  config: VaultConfig | undefined;
  snapshot: Snapshot | undefined;
  error: string | undefined;
  /** Bumped by a write so the next poll starts at once. */
  refresh: () => void;
  selected: Address | undefined;
  setSelected: (account: Address | undefined) => void;
}

const Context = createContext<VaultData | undefined>(undefined);

export function useVaultData(): VaultData {
  const value = useContext(Context);
  if (value === undefined) throw new Error("useVaultData outside VaultDataProvider");
  return value;
}

function message(error: unknown): string {
  if (error instanceof Error) {
    const short = (error as { shortMessage?: string }).shortMessage;
    return short ?? error.message.split("\n")[0] ?? error.name;
  }
  return String(error);
}

export function VaultDataProvider({ children }: { children: ReactNode }) {
  const client = useMemo(() => createReadClient(), []);
  const { address } = useConnection();
  const [config, setConfig] = useState<VaultConfig>();
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [error, setError] = useState<string>();
  const [selected, setSelected] = useState<Address>();
  const userRef = useRef<Address | undefined>(undefined);
  // Reads go through our own endpoint, so the account's state is shown whatever chain the wallet is on.
  userRef.current = address;
  const wakeRef = useRef<() => void>(() => {});

  // Configuration is immutable: read it once (retrying until the endpoint answers).
  useEffect(() => {
    let cancelled = false;
    const load = async (): Promise<void> => {
      while (!cancelled) {
        try {
          const loaded = await readConfig(client, deployment);
          if (!cancelled) setConfig(loaded);
          return;
        } catch (e) {
          if (!cancelled) setError(message(e));
          await new Promise((resolve) => setTimeout(resolve, 2000));
        }
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [client]);

  useEffect(() => {
    if (config === undefined) return;
    let cancelled = false;
    let accounts: Address[] = [];
    let knownCount = -1n;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let running = false;
    let wakeRequested = false;

    const tick = async (): Promise<void> => {
      running = true;
      wakeRequested = false;
      const started = Date.now();
      try {
        let snap = await readSnapshot(client, deployment, config, accounts, userRef.current);
        if (snap.accountCount !== knownCount) {
          // The open-position set changed: list it again (pinned to the same block), then re-read.
          accounts = await readAccounts(client, deployment, snap.accountCount, snap.block);
          knownCount = snap.accountCount;
          snap = await readSnapshot(client, deployment, config, accounts, userRef.current);
        }
        if (!cancelled) {
          setSnapshot(snap);
          setError(undefined);
        }
      } catch (e) {
        if (!cancelled) setError(message(e));
      }
      running = false;
      if (!cancelled) timer = setTimeout(() => void tick(), wakeRequested ? 0 : Math.max(0, POLL_MS - (Date.now() - started)));
    };
    wakeRef.current = () => {
      if (running) {
        wakeRequested = true;
        return;
      }
      if (timer !== undefined) clearTimeout(timer);
      timer = setTimeout(() => void tick(), 0);
    };
    void tick();
    return () => {
      cancelled = true;
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [client, config]);

  const value = useMemo<VaultData>(
    () => ({ client, config, snapshot, error, refresh: () => wakeRef.current(), selected, setSelected }),
    [client, config, snapshot, error, selected],
  );
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
