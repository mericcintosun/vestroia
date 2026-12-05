import type { Address } from "viem";

/** The slice of the vault the keeper reads. Tests substitute a fake. */
export interface VaultReader {
  accountCount(): Promise<bigint>;
  accountsPending(start: bigint, count: bigint): Promise<readonly Address[]>;
}

/**
 * Pages through every open position and returns the due accounts, grouped per page so each
 * page can become one rebalanceMany call. Pages with nothing due are dropped.
 */
export async function collectPending(reader: VaultReader, batchSize: number): Promise<Address[][]> {
  const count = await reader.accountCount();
  const size = BigInt(batchSize);
  const pages: Address[][] = [];
  for (let start = 0n; start < count; start += size) {
    const due = await reader.accountsPending(start, size);
    if (due.length > 0) pages.push([...due]);
  }
  return pages;
}

const key = (account: Address): string => account.toLowerCase();

/**
 * Remembers when each due account was first seen and which accounts already ride in an
 * unconfirmed transaction, so a later block never resends them.
 */
export class PendingBook {
  readonly #firstSeen = new Map<string, bigint>();
  readonly #inFlight = new Set<string>();

  /** Records the accounts due at `block`; accounts no longer due (and not in flight) are forgotten. */
  observe(block: bigint, due: readonly Address[]): void {
    const dueKeys = new Set(due.map(key));
    for (const known of this.#firstSeen.keys()) {
      if (!dueKeys.has(known) && !this.#inFlight.has(known)) this.#firstSeen.delete(known);
    }
    for (const account of dueKeys) if (!this.#firstSeen.has(account)) this.#firstSeen.set(account, block);
  }

  /** The accounts of `page` that are not already part of a transaction in flight. */
  unclaimed(page: readonly Address[]): Address[] {
    return page.filter((account) => !this.#inFlight.has(key(account)));
  }

  claim(accounts: readonly Address[]): void {
    for (const account of accounts) this.#inFlight.add(key(account));
  }

  release(accounts: readonly Address[]): void {
    for (const account of accounts) {
      this.#inFlight.delete(key(account));
      this.#firstSeen.delete(key(account));
    }
  }

  firstSeen(account: Address): bigint | undefined {
    return this.#firstSeen.get(key(account));
  }

  get inFlightCount(): number {
    return this.#inFlight.size;
  }
}
