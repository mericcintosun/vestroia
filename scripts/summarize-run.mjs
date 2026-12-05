// Prints the last summary line of the replayer's and the keeper's JSON logs as plain text.
// Usage: node scripts/summarize-run.mjs <replayer.out> [keeper.out]
import { readFileSync } from "node:fs";

function lastRecord(file, messages) {
  const lines = readFileSync(file, "utf8").split("\n");
  for (let index = lines.length - 1; index >= 0; index--) {
    const line = lines[index];
    if (line === undefined || !line.startsWith("{")) continue;
    try {
      const record = JSON.parse(line);
      if (messages.includes(record.msg)) return record;
    } catch {
      // not a JSON line
    }
  }
  return undefined;
}

const native = (wei) => (Number(BigInt(wei)) / 1e18).toFixed(6);
const [replayerFile, keeperFile] = process.argv.slice(2);

const replay = lastRecord(replayerFile, ["scenario complete", "interrupted"]);
if (replay !== undefined) {
  console.log(
    `replayer: ${replay.swapsSent} price updates in ${replay.ticks} ticks (${replay.skippedTicks} skipped), price ${replay.firstPrice} -> ${replay.lastPrice}, ` +
      `largest tracking error ${replay.maxTrackingErrorBps} bps, fees ${native(replay.totalFeePaidWei)} native`,
  );
}
if (keeperFile !== undefined) {
  const keeper = lastRecord(keeperFile, ["summary"]);
  if (keeper !== undefined) {
    console.log(
      `keeper: ${keeper.rebalancesExecuted} rebalances in ${keeper.callsMade} transactions (${keeper.callsFailed} failed), ${keeper.deferred} deferred, ` +
        `${keeper.floorBreaches} floor breaches, latency ${keeper.avgLatencyBlocks} blocks on average (max ${keeper.maxLatencyBlocks}), fees ${native(keeper.totalFeePaidWei)} native`,
    );
  }
}
