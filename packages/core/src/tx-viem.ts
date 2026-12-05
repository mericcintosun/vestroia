import { createWalletClient, decodeErrorResult, http } from "viem";
import type { Abi, Hash, PublicClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import type { ResolvedChain } from "./chains.ts";
import { createReadClient } from "./chains.ts";
import type { Logger } from "./log.ts";
import { TxRevertedError, TxSender } from "./tx.ts";
import type { BackendReceipt, TxBackend, TxCall } from "./tx.ts";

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
}

export function createViemBackend(options: ViemBackendOptions, publicClient: PublicClient): TxBackend {
  const account = privateKeyToAccount(options.privateKey);
  const wallet = createWalletClient({ account, chain: options.resolved.chain, transport: http(options.resolved.rpcUrl) });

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
      const [block, priority] = await Promise.all([publicClient.getBlock(), publicClient.estimateMaxPriorityFeePerGas()]);
      if (block.baseFeePerGas === null || block.baseFeePerGas === undefined) throw new Error("chain does not report a base fee (EIP-1559 required)");
      return { baseFeePerGas: block.baseFeePerGas, maxPriorityFeePerGas: priority };
    },
    sendTransaction: (request): Promise<Hash> =>
      wallet.sendTransaction({
        account,
        chain: options.resolved.chain,
        type: "eip1559",
        to: request.to,
        data: request.data,
        gas: request.gas,
        nonce: request.nonce,
        maxFeePerGas: request.maxFeePerGas,
        maxPriorityFeePerGas: request.maxPriorityFeePerGas,
        ...(request.value === undefined ? {} : { value: request.value }),
      }),
    async waitForReceipt(hash: Hash): Promise<BackendReceipt> {
      const receipt = await publicClient.waitForTransactionReceipt({ hash, pollingInterval: 100 });
      return {
        blockNumber: receipt.blockNumber,
        gasUsed: receipt.gasUsed,
        effectiveGasPrice: receipt.effectiveGasPrice,
        status: receipt.status,
        logs: receipt.logs,
      };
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
