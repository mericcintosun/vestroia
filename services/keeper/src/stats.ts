export interface KeeperSummary {
  blocksChecked: number;
  callsMade: number;
  callsFailed: number;
  rebalancesExecuted: number;
  deferred: number;
  floorBreaches: number;
  totalFeePaidWei: bigint;
  avgLatencyBlocks: string;
  maxLatencyBlocks: number;
}

export class KeeperStats {
  blocksChecked = 0;
  callsMade = 0;
  callsFailed = 0;
  rebalancesExecuted = 0;
  deferred = 0;
  floorBreaches = 0;
  totalFeePaidWei = 0n;
  #latencySum = 0;
  #latencyCount = 0;
  #latencyMax = 0;

  recordLatency(blocks: number): void {
    this.#latencySum += blocks;
    this.#latencyCount++;
    this.#latencyMax = Math.max(this.#latencyMax, blocks);
  }

  summary(): KeeperSummary {
    const average = this.#latencyCount === 0 ? 0 : this.#latencySum / this.#latencyCount;
    return {
      blocksChecked: this.blocksChecked,
      callsMade: this.callsMade,
      callsFailed: this.callsFailed,
      rebalancesExecuted: this.rebalancesExecuted,
      deferred: this.deferred,
      floorBreaches: this.floorBreaches,
      totalFeePaidWei: this.totalFeePaidWei,
      avgLatencyBlocks: average.toFixed(2), // display only
      maxLatencyBlocks: this.#latencyMax,
    };
  }
}
