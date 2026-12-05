import { createWalletClient, decodeErrorResult, http, keccak256 } from "viem";
import type { Abi, Hash, PublicClient, TransactionReceipt } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sendRawTransactionSync } from "viem/actions";
import type { ResolvedChain } from "./chains.ts";
import { MONAD_TESTNET_CHAIN_ID, createReadClient } from "./chains.ts";
import type { Logger } from "./log.ts";
import { TxRevertedError, TxSender, isTransientError } from "./tx.ts";
import type { BackendReceipt, TxBackend, TxCall } from "./tx.ts";

/** How long the RPC may hold a synchronous send before it answers without a receipt. */
const SYNC_SEND_TIMEOUT_MS = 5_000;
/** A transaction that has no receipt after this long is reported as lost. */
const RECEIPT_TIMEOUT_MS = 30_000;
const RECEIPT_POLL_MS = 250;
/** Base and priority fee are reused for this long; the fee cap leaves room for the base fee to double. */
const FEE_CACHE_MS = 3_000;

const SYNC_WAIT_PATTERN = /timeout|timed out|not processed|wasn't processed|was not processed/i;
const ALREADY_SUBMITTED_PATTERN = /already known|already imported|known transaction|nonce (is )?too low|nonce has already been used/i;

function errorChainText(error: unknown): string {
  const parts: string[] = [];
  let current: unknown = error;
  for (let depth = 0; depth < 8 && current instanceof Error; depth++) {
    const extra = current as Error & { shortMessage?: string; details?: string };
    parts.push(current.name, current.message, extra.shortMessage ?? "", extra.details ?? "");
    current = current.cause;
  }
  return parts.join("\n");
}

function toBackendReceipt(receipt: TransactionReceipt): BackendReceipt {
  return {
    blockNumber: receipt.blockNumber,
    gasUsed: receipt.gasUsed,
    effectiveGasPrice: receipt.effectiveGasPrice,
    status: receipt.status,
    logs: receipt.logs,
  };
}

const REVERT_PATTERN = /revert/i;

/** Finds raw revert data on an error or any of its causes. */
function findRevertData(error: unknown): `0x${string}` | undefined {
  let current: unknown = error;
  for (let depth = 0; depth < 8 && typeof current === "object" && current !== null; depth++) {
    const data = (current as { data?: unknown }).data;
    if (typeof data === "string" && /^0x[0-9a-fA-F]{8,}$/.test(data)) return data as `0x${string}`;
    if (typeof data === "object" && data !== null) {
      const nested = (data as { data?: unknown }).data;
      if (typeof nested === "string" && /^0x[0-9a-fA-F]{8,}$/.test(nested)) return nested as `0x${string}`;
    }
    current = (current as { cause?: unknown }).cause;
  }
  return undefined;
}

export function isRevertError(error: unknown): boolean {
  if (findRevertData(error) !== undefined) return true;
  let current: unknown = error;
  for (let depth = 0; depth < 8 && current instanceof Error; depth++) {
    if (REVERT_PATTERN.test(current.message) || REVERT_PATTERN.test(current.name)) return true;
    current = current.cause;
  }
  return false;
}

/** Human-readable revert reason: a decoded custom error or Error(string) when possible. */
export function describeRevert(error: unknown, abi: Abi): string | undefined {
  const data = findRevertData(error);
  if (data !== undefined) {
    try {
      const decoded = decodeErrorResult({ abi, data });
      const args = (decoded.args ?? []).map((arg) => String(arg)).join(", ");
      return `${decoded.errorName}(${args})`;
    } catch {
      return `unrecognized revert data ${data}`;
    }
  }
  const root = error as { shortMessage?: string; message?: string } | undefined;
  return root?.shortMessage ?? root?.message;
}

export interface ViemBackendOptions {
  resolved: ResolvedChain;
  privateKey: `0x${string}`;
  /** ABI used to decode custom errors from the contracts the account talks to. */
  errorAbi: Abi;
  /**
   * Send with eth_sendRawTransactionSync, which answers with the receipt and needs no polling.
   * Defaults to on for Monad; TX_SYNC_SEND=1 or 0 in the environment overrides the default.
   */
  syncSend?: boolean;
}

function resolveSyncSend(options: ViemBackendOptions): boolean {
  if (options.syncSend !== undefined) return options.syncSend;
  const override = process.env.TX_SYNC_SEND?.trim();
  if (override === "1" || override === "0") return override === "1";
  return options.resolved.chain.id === MONAD_TESTNET_CHAIN_ID;
}

export function createViemBackend(options: ViemBackendOptions, publicClient: PublicClient): TxBackend {
  const account = privateKeyToAccount(options.privateKey);
  const wallet = createWalletClient({ account, chain: options.resolved.chain, transport: http(options.resolved.rpcUrl) });

  const chainId = options.resolved.chain.id;
  const syncSend = resolveSyncSend(options);
  // Monad's method takes the wait as a required second parameter; anvil's takes the transaction only.
  const syncTimeout = chainId === MONAD_TESTNET_CHAIN_ID ? SYNC_SEND_TIMEOUT_MS : undefined;
  /** Receipts that arrived with the send itself, waiting to be collected by waitForReceipt. */
  const syncReceipts = new Map<Hash, BackendReceipt>();
  let feeCache: { at: number; baseFeePerGas: bigint; maxPriorityFeePerGas: bigint } | undefined;

  return {
    address: account.address,
    getPendingNonce: () => publicClient.getTransactionCount({ address: account.address, blockTag: "pending" }),
    getBalance: () => publicClient.getBalance({ address: account.address }),
    async estimateGas(call: TxCall): Promise<bigint> {
      try {
        return await publicClient.estimateGas({ account, to: call.to, data: call.data, ...(call.value === undefined ? {} : { value: call.value }) });
      } catch (error) {
        if (isRevertError(error)) throw new TxRevertedError(describeRevert(error, options.errorAbi));
        throw error;
      }
    },
    async getFeeData() {
      if (feeCache !== undefined && Date.now() - feeCache.at < FEE_CACHE_MS) return feeCache;
      const [block, priority] = await Promise.all([publicClient.getBlock(), publicClient.estimateMaxPriorityFeePerGas()]);
      if (block.baseFeePerGas === null || block.baseFeePerGas === undefined) throw new Error("chain does not report a base fee (EIP-1559 required)");
      feeCache = { at: Date.now(), baseFeePerGas: block.baseFeePerGas, maxPriorityFeePerGas: priority };
      return feeCache;
    },
    async sendTransaction(request): Promise<Hash> {
      const transaction = {
        type: "eip1559" as const,
        to: request.to,
        data: request.data,
        gas: request.gas,
        nonce: request.nonce,
        maxFeePerGas: request.maxFeePerGas,
        maxPriorityFeePerGas: request.maxPriorityFeePerGas,
        ...(request.value === undefined ? {} : { value: request.value }),
      };
      if (!syncSend) return wallet.sendTransaction({ account, chain: options.resolved.chain, ...transaction });

      // Signed locally so the hash is known even when the answer to the send is lost.
      const serialized = await account.signTransaction({ chainId, ...transaction });
      const hash = keccak256(serialized);
      try {
        const receipt = await sendRawTransactionSync(wallet, { serializedTransaction: serialized, ...(syncTimeout === undefined ? {} : { timeout: syncTimeout }) });
        syncReceipts.set(hash, toBackendReceipt(receipt));
      } catch (error) {
        // A clear rejection (nonce, balance, malformed) goes to the caller. Anything else leaves the
        // outcome unknown: the same signed bytes are submitted again, which is idempotent, and the
        // receipt is then waited for by hash.
        const ambiguous = isTransientError(error) || SYNC_WAIT_PATTERN.test(errorChainText(error));
        if (!ambiguous) throw error;
        try {
          await publicClient.sendRawTransaction({ serializedTransaction: serialized });
        } catch (again) {
          if (!ALREADY_SUBMITTED_PATTERN.test(errorChainText(again))) throw again;
        }
      }
      return hash;
    },
    async waitForReceipt(hash: Hash): Promise<BackendReceipt> {
      const ready = syncReceipts.get(hash);
      if (ready !== undefined) {
        syncReceipts.delete(hash);
        return ready;
      }
      return toBackendReceipt(await publicClient.waitForTransactionReceipt({ hash, pollingInterval: RECEIPT_POLL_MS, timeout: RECEIPT_TIMEOUT_MS }));
    },
    async explainRevert(call: TxCall, blockNumber: bigint): Promise<string | undefined> {
      try {
        await publicClient.call({ account, to: call.to, data: call.data, blockNumber: blockNumber - 1n });
        return undefined;
      } catch (error) {
        return describeRevert(error, options.errorAbi);
      }
    },
  };
}

export interface AccountContextOptions extends ViemBackendOptions {
  gasBufferBps: bigint;
  logger: Logger;
}

/** Read client plus a ready-to-init sender for one account. */
export function createAccountContext(options: AccountContextOptions): { publicClient: PublicClient; sender: TxSender } {
  const publicClient = createReadClient(options.resolved);
  const sender = new TxSender(createViemBackend(options, publicClient), {
    chainId: options.resolved.chain.id,
    gasBufferBps: options.gasBufferBps,
    logger: options.logger,
  });
  return { publicClient, sender };
}
