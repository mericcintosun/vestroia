// Pure bookkeeping for one observed position: what was its lowest value against its floor, how
// did it compare with simply holding the risk asset, how often was it rebalanced.

const BPS = 10_000n;

export interface PositionSample {
  block: bigint;
  /** Pool spot price, whole safe tokens per whole risk token, scaled by 1e18. */
  spotWad: bigint;
  /** The vault's valuation price (pool TWAP), same scale. */
  twapWad: bigint;
  safeBalance: bigint;
  riskBalance: bigint;
  floor: bigint;
  checkpointCount: number;
}

export interface Extreme {
  value: bigint;
  floor: bigint;
  /** value / floor in basis points; 10_000 means exactly at the floor. */
  overFloorBps: bigint;
  block: bigint;
}

export interface TrackerSummary {
  samples: number;
  firstBlock: bigint;
  lastBlock: bigint;
  floor: bigint;
  startValue: bigint;
  endValue: bigint;
  endValueAtSpot: bigint;
  /** Lowest value seen, valued at the vault's TWAP. */
  lowest: Extreme;
  /** Lowest value seen, valued at the pool's spot price. */
  lowestAtSpot: Extreme;
  /** Samples in which the spot-valued position was below its floor. */
  samplesBelowFloor: number;
  startSpotWad: bigint;
  endSpotWad: bigint;
  lowestSpotWad: bigint;
  /** Value of the starting amount held entirely in the risk asset from the start. */
  holdEndValue: bigint;
  holdLowestValue: bigint;
  /** History points the vault wrote during the observation (executed rebalances, plus deposits). */
  checkpoints: number;
}

export function valueAt(sample: PositionSample, priceWad: bigint, priceScale: bigint): bigint {
  return sample.safeBalance + (sample.riskBalance * priceWad) / priceScale;
}

function overFloorBps(value: bigint, floor: bigint): bigint {
  return floor === 0n ? 0n : (value * BPS) / floor;
}

export class PositionTracker {
  readonly #priceScale: bigint;
  #first: PositionSample | undefined;
  #last: PositionSample | undefined;
  #samples = 0;
  #lowest: Extreme | undefined;
  #lowestAtSpot: Extreme | undefined;
  #samplesBelowFloor = 0;
  #lowestSpotWad = 0n;

  constructor(priceScale: bigint) {
    this.#priceScale = priceScale;
  }

  add(sample: PositionSample): void {
    this.#first ??= sample;
    this.#last = sample;
    this.#samples++;

    const atTwap = this.#extreme(sample, sample.twapWad);
    const atSpot = this.#extreme(sample, sample.spotWad);
    if (this.#lowest === undefined || atTwap.overFloorBps < this.#lowest.overFloorBps) this.#lowest = atTwap;
    if (this.#lowestAtSpot === undefined || atSpot.overFloorBps < this.#lowestAtSpot.overFloorBps) this.#lowestAtSpot = atSpot;
    if (atSpot.value < sample.floor) this.#samplesBelowFloor++;
    if (this.#lowestSpotWad === 0n || sample.spotWad < this.#lowestSpotWad) this.#lowestSpotWad = sample.spotWad;
  }

  get sampleCount(): number {
    return this.#samples;
  }

  summary(): TrackerSummary | undefined {
    const first = this.#first;
    const last = this.#last;
    if (first === undefined || last === undefined || this.#lowest === undefined || this.#lowestAtSpot === undefined) return undefined;

    const startValue = valueAt(first, first.spotWad, this.#priceScale);
    const hold = (spotWad: bigint): bigint => (first.spotWad === 0n ? 0n : (startValue * spotWad) / first.spotWad);
    return {
      samples: this.#samples,
      firstBlock: first.block,
      lastBlock: last.block,
      floor: last.floor,
      startValue,
      endValue: valueAt(last, last.twapWad, this.#priceScale),
      endValueAtSpot: valueAt(last, last.spotWad, this.#priceScale),
      lowest: this.#lowest,
      lowestAtSpot: this.#lowestAtSpot,
      samplesBelowFloor: this.#samplesBelowFloor,
      startSpotWad: first.spotWad,
      endSpotWad: last.spotWad,
      lowestSpotWad: this.#lowestSpotWad,
      holdEndValue: hold(last.spotWad),
      holdLowestValue: hold(this.#lowestSpotWad),
      checkpoints: last.checkpointCount - first.checkpointCount,
    };
  }

  #extreme(sample: PositionSample, priceWad: bigint): Extreme {
    const value = valueAt(sample, priceWad, this.#priceScale);
    return { value, floor: sample.floor, overFloorBps: overFloorBps(value, sample.floor), block: sample.block };
  }
}
