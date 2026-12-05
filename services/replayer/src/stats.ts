import { formatDecimal } from "@vestroia/core";

export interface ReplaySummary {
  ticks: number;
  skippedTicks: number;
  swapsSent: number;
  firstPrice: string | null;
  lastPrice: string | null;
  minPrice: string | null;
  maxPrice: string | null;
  totalFeePaidWei: bigint;
  maxTrackingErrorBps: string | null;
}

export class ReplayStats {
  ticks = 0;
  skippedTicks = 0;
  swapsSent = 0;
  totalFeePaidWei = 0n;
  #first: bigint | undefined;
  #last: bigint | undefined;
  #min: bigint | undefined;
  #max: bigint | undefined;
  #maxErrorMicroBps = -1n;

  recordTarget(priceWad: bigint): void {
    this.ticks++;
    this.#first ??= priceWad;
    this.#last = priceWad;
    this.#min = this.#min === undefined || priceWad < this.#min ? priceWad : this.#min;
    this.#max = this.#max === undefined || priceWad > this.#max ? priceWad : this.#max;
  }

  recordSwap(feePaidWei: bigint, spotAfterWad: bigint, targetWad: bigint): void {
    this.swapsSent++;
    this.totalFeePaidWei += feePaidWei;
    const distance = spotAfterWad > targetWad ? spotAfterWad - targetWad : targetWad - spotAfterWad;
    const microBps = (distance * 10_000_000_000n) / targetWad;
    if (microBps > this.#maxErrorMicroBps) this.#maxErrorMicroBps = microBps;
  }

  summary(): ReplaySummary {
    const price = (value: bigint | undefined): string | null => (value === undefined ? null : formatDecimal(value, 18));
    return {
      ticks: this.ticks,
      skippedTicks: this.skippedTicks,
      swapsSent: this.swapsSent,
      firstPrice: price(this.#first),
      lastPrice: price(this.#last),
      minPrice: price(this.#min),
      maxPrice: price(this.#max),
      totalFeePaidWei: this.totalFeePaidWei,
      maxTrackingErrorBps: this.#maxErrorMicroBps < 0n ? null : formatDecimal(this.#maxErrorMicroBps, 6),
    };
  }
}
