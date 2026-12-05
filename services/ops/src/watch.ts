// Observes positions while the market moves and reports, per position, the lowest value it
// reached against its floor: at the vault's valuation price (TWAP) and at the pool's spot price.
//
//   node services/ops/src/watch.ts [--accounts 0x..,0x..] [--interval-ms 300] [--duration-s 120] [--label run]
//
// Every sample is one multicall, so the prices and the balances of a sample belong to the same
// state, and the sample is labelled with the block that state belongs to. Stops on SIGINT/SIGTERM or after --duration-s and prints a summary;
// samples go to logs/watch-<label>-<chainId>.jsonl, the summary next to it as .summary.json.
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { poolAbi, repoPath, stringifyLine, testTokenAbi, vaultAbi } from "@vestroia/core";
import { getAddress, isAddress } from "viem";
import type { Address } from "viem";
import { loadContext, needsDeploylessMulticall } from "./context.ts";
import { formatBps, formatChange, formatFixed, table } from "./format.ts";
import { PositionTracker, valueAt } from "./tracker.ts";
import type { PositionSample } from "./tracker.ts";

interface PositionView {
  safeBalance: bigint;
  riskBalance: bigint;
  floor: bigint;
  principal: bigint;
  multiplierWad: bigint;
  floorBps: number;
  lastRebalanceBlock: bigint;
  checkpointCount: number;
}

/** Multicall3 reports the block its own call runs in; viem's bundled ABI carries aggregate3 only. */
const blockNumberAbi = [
  { type: "function", name: "getBlockNumber", stateMutability: "view", inputs: [], outputs: [{ name: "blockNumber", type: "uint256" }] },
] as const;

interface Watched {
  tracker: PositionTracker;
  multiplierWad: bigint;
  floorBps: number;
}

function parseAccounts(text: string | undefined): Address[] | undefined {
  if (text === undefined) return undefined;
  return text.split(",").map((item) => {
    const trimmed = item.trim();
    if (!isAddress(trimmed, { strict: false })) throw new Error(`--accounts: ${JSON.stringify(trimmed)} is not an address`);
    return getAddress(trimmed);
  });
}

function positiveInteger(name: string, text: string): number {
  const value = Number(text);
  if (!Number.isInteger(value) || value <= 0) throw new Error(`--${name} must be a positive integer`);
  return value;
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      accounts: { type: "string" },
      "interval-ms": { type: "string", default: "300" },
      "duration-s": { type: "string" },
      label: { type: "string", default: "run" },
      quiet: { type: "boolean", default: false },
    },
  });
  const intervalMs = positiveInteger("interval-ms", values["interval-ms"]);
  const durationMs = values["duration-s"] === undefined ? undefined : positiveInteger("duration-s", values["duration-s"]) * 1000;
  if (!/^[a-z0-9-]+$/.test(values.label)) throw new Error("--label may contain lowercase letters, digits and dashes only");
  const fixedAccounts = parseAccounts(values.accounts);

  const context = loadContext();
  context.env.assertValid();
  const { publicClient, deployment, chainId } = context;
  const deployless = needsDeploylessMulticall(context.resolved);
  const vault = { address: deployment.vault, abi: vaultAbi } as const;
  const pool = { address: deployment.pool, abi: poolAbi } as const;

  const [priceScale, twapWindow, decimals] = await Promise.all([
    publicClient.readContract({ ...vault, functionName: "priceScale" }),
    publicClient.readContract({ ...vault, functionName: "twapWindow" }),
    publicClient.readContract({ address: deployment.safeAsset, abi: testTokenAbi, functionName: "decimals" }),
  ]);
  const money = (value: bigint): string => formatFixed(value, decimals, 2);
  const price = (wad: bigint): string => formatFixed(wad, 18, 6);

  const samplesFile = repoPath("logs", `watch-${values.label}-${chainId}.jsonl`);
  const summaryFile = repoPath("logs", `watch-${values.label}-${chainId}.summary.json`);
  mkdirSync(repoPath("logs"), { recursive: true });
  writeFileSync(samplesFile, "");

  const watched = new Map<Address, Watched>();
  let accounts: Address[] = fixedAccounts ?? [];
  let knownAccountCount = -1n;
  let lastBlock = -1n;
  let failedSamples = 0;
  let lastError: string | undefined;
  const startedAt = Date.now();

  const listAccounts = async (count: bigint, blockNumber: bigint): Promise<Address[]> => {
    if (count === 0n) return [];
    const calls = Array.from({ length: Number(count) }, (_unused, index) => ({ ...vault, functionName: "accountAt" as const, args: [BigInt(index)] as const }));
    return (await publicClient.multicall({ contracts: calls, allowFailure: false, blockNumber, deployless })) as Address[];
  };

  const multicall3 = context.resolved.chain.contracts?.multicall3?.address;

  const sample = async (): Promise<void> => {
    const positions = accounts.map((account) => ({ ...vault, functionName: "positionOf" as const, args: [account] as const }));
    const head = [
      { ...pool, functionName: "spotPrice" as const },
      { ...pool, functionName: "twapPrice" as const, args: [twapWindow] as const },
      { ...vault, functionName: "accountCount" as const },
    ];
    let block: bigint;
    let results: unknown[];
    if (multicall3 === undefined) {
      // No Multicall3 on this chain (a fresh anvil): read the block number, then pin the reads to it.
      block = await publicClient.getBlockNumber();
      if (block === lastBlock) return;
      results = (await publicClient.multicall({ contracts: [...head, ...positions], allowFailure: false, blockNumber: block, deployless })) as unknown[];
    } else {
      // Multicall3 reports the block its own call ran in: one request gives the state and its block.
      const blockCall = { address: multicall3, abi: blockNumberAbi, functionName: "getBlockNumber" as const };
      const all = (await publicClient.multicall({ contracts: [...head, ...positions, blockCall], allowFailure: false })) as unknown[];
      block = all[all.length - 1] as bigint;
      if (block === lastBlock) return;
      results = all;
    }
    const spotWad = results[0] as bigint;
    const twapWad = results[1] as bigint;
    const accountCount = results[2] as bigint;
    lastBlock = block;

    const line: { t: number; block: bigint; spotWad: bigint; twapWad: bigint; positions: unknown[] } = { t: Date.now(), block, spotWad, twapWad, positions: [] };
    accounts.forEach((account, index) => {
      const view = results[head.length + index] as PositionView;
      if (view.multiplierWad === 0n) return; // not open (yet, or any more)
      let entry = watched.get(account);
      if (entry === undefined) {
        entry = { tracker: new PositionTracker(priceScale), multiplierWad: view.multiplierWad, floorBps: view.floorBps };
        watched.set(account, entry);
      }
      const point: PositionSample = {
        block,
        spotWad,
        twapWad,
        safeBalance: view.safeBalance,
        riskBalance: view.riskBalance,
        floor: view.floor,
        checkpointCount: view.checkpointCount,
      };
      entry.tracker.add(point);
      line.positions.push({
        account,
        safe: view.safeBalance,
        risk: view.riskBalance,
        floor: view.floor,
        valueTwap: valueAt(point, twapWad, priceScale),
        valueSpot: valueAt(point, spotWad, priceScale),
      });
    });
    appendFileSync(samplesFile, `${stringifyLine(line)}\n`);

    // Without an explicit list, follow every open position; the list is re-read when it changes.
    if (fixedAccounts === undefined && accountCount !== knownAccountCount) {
      accounts = await listAccounts(accountCount, block);
      knownAccountCount = accountCount;
    }
  };

  const report = (): void => {
    const rows: string[][] = [
      ["account", "mult", "floor", "start", "end@twap", "end@spot", "low/floor@twap", "low/floor@spot", "below", "hold end", "hold low", "points"],
    ];
    const summaries: unknown[] = [];
    let market: { startSpotWad: bigint; endSpotWad: bigint; lowestSpotWad: bigint; firstBlock: bigint; lastBlock: bigint; samples: number } | undefined;
    for (const [account, entry] of watched) {
      const summary = entry.tracker.summary();
      if (summary === undefined) continue;
      market ??= { startSpotWad: summary.startSpotWad, endSpotWad: summary.endSpotWad, lowestSpotWad: summary.lowestSpotWad, firstBlock: summary.firstBlock, lastBlock: summary.lastBlock, samples: summary.samples };
      summaries.push({ account, multiplierWad: entry.multiplierWad, floorBps: entry.floorBps, ...summary });
      rows.push([
        `${account.slice(0, 6)}..${account.slice(-4)}`,
        `${formatFixed(entry.multiplierWad, 18, 1)}x`,
        money(summary.floor),
        money(summary.startValue),
        money(summary.endValue),
        money(summary.endValueAtSpot),
        `${formatBps(summary.lowest.overFloorBps)}% (${money(summary.lowest.value)})`,
        `${formatBps(summary.lowestAtSpot.overFloorBps)}% (${money(summary.lowestAtSpot.value)})`,
        String(summary.samplesBelowFloor),
        money(summary.holdEndValue),
        money(summary.holdLowestValue),
        String(summary.checkpoints),
      ]);
    }
    const elapsedMs = Date.now() - startedAt;
    const output = { label: values.label, chainId, vault: deployment.vault, intervalMs, elapsedMs, failedSamples, lastError, market, positions: summaries };
    writeFileSync(summaryFile, `${JSON.stringify(JSON.parse(stringifyLine(output)), null, 2)}\n`);

    const lines = [`watch "${values.label}" on chain ${chainId}: ${market?.samples ?? 0} samples in ${(elapsedMs / 1000).toFixed(1)} s, ${failedSamples} failed reads`];
    if (market !== undefined) {
      lines.push(
        `blocks ${market.firstBlock}..${market.lastBlock}; spot ${price(market.startSpotWad)} -> ${price(market.endSpotWad)} (${formatChange(market.startSpotWad, market.endSpotWad)}%), lowest ${price(market.lowestSpotWad)} (${formatChange(market.startSpotWad, market.lowestSpotWad)}%)`,
      );
      lines.push(table(rows));
      lines.push('"below" counts samples whose spot value was under the floor; "hold" is the start value kept entirely in the risk asset; "points" are history points written (executed rebalances).');
    }
    if (lastError !== undefined) lines.push(`last failed read: ${lastError}`);
    lines.push(`samples: ${samplesFile}`, `summary: ${summaryFile}`);
    process.stdout.write(`${lines.join("\n")}\n`);
    // A run that measured nothing is a failure, whatever the reason.
    if (market === undefined) process.exitCode = 1;
  };

  let stopping = false;
  const stop = (): void => {
    stopping = true;
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  if (!values.quiet) process.stdout.write(`watching vault ${deployment.vault} every ${intervalMs} ms (TWAP window ${twapWindow} blocks)\n`);

  while (!stopping && (durationMs === undefined || Date.now() - startedAt < durationMs)) {
    const tickStarted = Date.now();
    try {
      await sample();
    } catch (error) {
      failedSamples++;
      lastError = error instanceof Error ? (error.message.split("\n")[0] ?? error.name) : String(error);
      if (!values.quiet) process.stderr.write(`sample failed: ${lastError}\n`);
    }
    const wait = intervalMs - (Date.now() - tickStarted);
    if (wait > 0 && !stopping) await new Promise((resolve) => setTimeout(resolve, wait));
  }
  report();
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
