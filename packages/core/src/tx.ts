import type { Address, Hash, Hex, Log } from "viem";
import { MONAD_TESTNET_CHAIN_ID } from "./chains.ts";
import type { Logger } from "./log.ts";

/** Below this balance Monad limits an account to one in-flight transaction per ~3 blocks. */
export const FULL_THROUGHPUT_BALANCE_WEI = 10n * 10n ** 18n;

export interface TxCall {
  to: Address;
  data: Hex;
  value?: bigint;
  /**
   * Lowest gas limit to send with. An estimate describes the state it ran against; when another
   * transaction lands first the call can take a costlier path, and on Monad a transaction that
   * runs out of gas still pays its whole limit. Callers set this for calls whose path can change.
   */
  minGas?: bigint;
}

export interface TxRequest {
  to: Address;
  data: Hex;
  value?: bigint;
  gas: bigint;
  nonce: number;
  maxFeePerGas: bigint;
  maxPriorityFeePerGas: bigint;
}

export interface BackendReceipt {
  blockNumber: bigint;
  gasUsed: bigint;
  effectiveGasPrice: bigint;
  status: "success" | "reverted";
  logs: readonly Log[];
}

/** Chain access for one account. Kept small so the sender's logic can be tested with a fake. */
export interface TxBackend {
  readonly address: Address;
  getPendingNonce(): Promise<number>;
  getBalance(): Promise<bigint>;
  /** Throws TxRevertedError when the call would revert. */
  estimateGas(call: TxCall): Promise<bigint>;
  getFeeData(): Promise<{ baseFeePerGas: bigint; maxPriorityFeePerGas: bigint }>;
  sendTransaction(request: TxRequest): Promise<Hash>;
  waitForReceipt(hash: Hash): Promise<BackendReceipt>;
  /** Best effort: replays the call just before `blockNumber` to recover the revert reason. */
  explainRevert(call: TxCall, blockNumber: bigint): Promise<string | undefined>;
}

export interface TxResult {
  hash: Hash;
  blockNumber: bigint;
  gasLimit: bigint;
  gasUsed: bigint;
  effectiveGasPrice: bigint;
  feePaidWei: bigint;
  status: "success";
  logs: readonly Log[];
}

export class TxRevertedError extends Error {
  readonly reason: string | undefined;
  readonly result: Omit<TxResult, "status"> | undefined;

  constructor(reason: string | undefined, result?: Omit<TxResult, "status">) {
    super(`transaction reverted${reason === undefined ? "" : `: ${reason}`}${result === undefined ? " (during gas estimation)" : ` (tx ${result.hash})`}`);
    this.name = "TxRevertedError";
    this.reason = reason;
    this.result = result;
  }
}

export interface TxSenderLike {
  send(call: TxCall): Promise<TxResult>;
}

/** Adds the safety buffer to an estimate. Monad charges the limit, so the buffer is kept small. */
export function bufferGas(estimate: bigint, bufferBps: bigint): bigint {
  return (estimate * (10_000n + bufferBps)) / 10_000n;
}

/** The price is only a cap (the account pays base + priority), so 2x base leaves room for growth. */
export function computeFees(baseFeePerGas: bigint, priorityFeePerGas: bigint): { maxFeePerGas: bigint; maxPriorityFeePerGas: bigint } {
  return { maxFeePerGas: 2n * baseFeePerGas + priorityFeePerGas, maxPriorityFeePerGas: priorityFeePerGas };
}

/** Monad bills gasLimit * price; every other chain bills gasUsed * price. */
export function computeFeePaid(chainId: number, gasLimit: bigint, gasUsed: bigint, effectiveGasPrice: bigint): bigint {
  return (chainId === MONAD_TESTNET_CHAIN_ID ? gasLimit : gasUsed) * effectiveGasPrice;
}

/** Flattens an error and its causes into one string for pattern matching. */
function errorText(error: unknown): string {
  const parts: string[] = [];
  let current: unknown = error;
  for (let depth = 0; depth < 8 && current instanceof Error; depth++) {
    const extra = current as Error & { shortMessage?: string; details?: string };
    parts.push(current.name, current.message, extra.shortMessage ?? "", extra.details ?? "");
    current = current.cause;
  }
  return parts.join("\n");
}

const NONCE_PATTERN = /NonceTooLowError|NonceTooHighError|nonce (is )?too (low|high)|nonce has already been used|invalid nonce|replacement transaction underpriced|already known/i;
const TRANSIENT_PATTERN =
  /HttpRequestError|TimeoutError|WebSocketRequestError|ETIMEDOUT|ECONNRESET|ECONNREFUSED|socket hang up|fetch failed|timed out|rate limit|too many requests|\b(429|502|503|504)\b|temporarily unavailable/i;

export function isNonceError(error: unknown): boolean {
  return NONCE_PATTERN.test(errorText(error));
}

export function isTransientError(error: unknown): boolean {
  return !(error instanceof TxRevertedError) && TRANSIENT_PATTERN.test(errorText(error));
}

export interface TxSenderOptions {
  chainId: number;
  gasBufferBps: bigint;
  logger?: Logger;
}

/**
 * Sends transactions for one account strictly one after another: a send starts only after the
 * previous receipt arrived. The nonce is tracked locally (one read at startup) because Monad
 * accounts holding under 10 MON cannot pipeline transactions anyway.
 */
export class TxSender implements TxSenderLike {
  readonly #backend: TxBackend;
  readonly #options: TxSenderOptions;
  #nonce: number | undefined;
  #tail: Promise<unknown> = Promise.resolve();

  constructor(backend: TxBackend, options: TxSenderOptions) {
    this.#backend = backend;
    this.#options = options;
  }

  get address(): Address {
    return this.#backend.address;
  }

  /** Reads the pending nonce and balance; warns when the balance limits Monad throughput. */
  async init(): Promise<{ nonce: number; balanceWei: bigint }> {
    const [nonce, balanceWei] = await Promise.all([this.#backend.getPendingNonce(), this.#backend.getBalance()]);
    this.#nonce = nonce;
    const fields = { address: this.address, nonce, balanceWei };
    this.#options.logger?.info("sender ready", fields);
    if (balanceWei < FULL_THROUGHPUT_BALANCE_WEI) {
      this.#options.logger?.warn("balance below 10 MON: one transaction in flight per ~3 blocks, and a freshly funded account must wait ~3 blocks", fields);
    }
    return { nonce, balanceWei };
  }

  send(call: TxCall): Promise<TxResult> {
    const run = this.#tail.then(() => this.#execute(call));
    this.#tail = run.catch(() => undefined);
    return run;
  }

  async #syncNonce(): Promise<void> {
    this.#nonce = await this.#backend.getPendingNonce();
  }

  async #execute(call: TxCall): Promise<TxResult> {
    if (this.#nonce === undefined) await this.#syncNonce();
    const estimate = await this.#retryTransient(() => this.#backend.estimateGas(call));
    const buffered = bufferGas(estimate, this.#options.gasBufferBps);
    const gasLimit = call.minGas !== undefined && call.minGas > buffered ? call.minGas : buffered;

    const hash = await this.#submit(call, gasLimit);
    let receipt: BackendReceipt;
    try {
      receipt = await this.#retryTransient(() => this.#backend.waitForReceipt(hash));
    } catch (error) {
      // The transaction may have been dropped; do not leave the local nonce ahead of the chain.
      await this.#syncNonce().catch(() => undefined);
      throw error;
    }

    const base = {
      hash,
      blockNumber: receipt.blockNumber,
      gasLimit,
      gasUsed: receipt.gasUsed,
      effectiveGasPrice: receipt.effectiveGasPrice,
      feePaidWei: computeFeePaid(this.#options.chainId, gasLimit, receipt.gasUsed, receipt.effectiveGasPrice),
      logs: receipt.logs,
    };
    if (receipt.status === "reverted") {
      const reason = await this.#backend.explainRevert(call, receipt.blockNumber).catch(() => undefined);
      throw new TxRevertedError(reason, base);
    }
    return { ...base, status: "success" };
  }

  /** Sends once; retries once after a nonce resync and once after a transient RPC error. */
  async #submit(call: TxCall, gas: bigint): Promise<Hash> {
    let resynced = false;
    let retriedTransient = false;
    for (;;) {
      try {
        const nonce = this.#nonce as number;
        const fee = await this.#backend.getFeeData();
        const hash = await this.#backend.sendTransaction({
          to: call.to,
          data: call.data,
          ...(call.value === undefined ? {} : { value: call.value }),
          gas,
          nonce,
          ...computeFees(fee.baseFeePerGas, fee.maxPriorityFeePerGas),
        });
        this.#nonce = nonce + 1;
        return hash;
      } catch (error) {
        if (!resynced && isNonceError(error)) {
          resynced = true;
          this.#options.logger?.warn("nonce error, resyncing", { nonce: this.#nonce });
          await this.#syncNonce();
        } else if (!retriedTransient && isTransientError(error)) {
          retriedTransient = true;
        } else {
          throw error;
        }
      }
    }
  }

  async #retryTransient<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      if (!isTransientError(error)) throw error;
      this.#options.logger?.warn("transient RPC error, retrying once", { error: error instanceof Error ? error.message : String(error) });
      return operation();
    }
  }
}
