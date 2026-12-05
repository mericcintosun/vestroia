import type { Logger } from "@vestroia/core";
import type { ReplayEngine } from "./engine.ts";
import { priceAt, scenarioTimeAt } from "./scenario.ts";
import type { Scenario } from "./scenario.ts";
import type { ReplayStats } from "./stats.ts";

export interface Clock {
  now(): number;
  sleepUntil(timeMs: number, signal: AbortSignal): Promise<void>;
}

export const systemClock: Clock = {
  now: () => Date.now(),
  sleepUntil(timeMs, signal) {
    return new Promise((resolve) => {
      const done = (): void => {
        clearTimeout(timer);
        signal.removeEventListener("abort", done);
        resolve();
      };
      const timer = setTimeout(done, Math.max(0, timeMs - Date.now()));
      signal.addEventListener("abort", done);
    });
  },
};

/** Time that only moves when someone sleeps: lets --dry-run and tests run a scenario instantly. */
export class VirtualClock implements Clock {
  #now: number;

  constructor(start = 0) {
    this.#now = start;
  }

  now(): number {
    return this.#now;
  }

  async sleepUntil(timeMs: number): Promise<void> {
    this.#now = Math.max(this.#now, timeMs);
  }
}

/** Tries per price update. */
const TICK_ATTEMPTS = 2;

export interface LoopParams {
  scenario: Scenario;
  engine: ReplayEngine;
  stats: ReplayStats;
  logger: Logger;
  clock: Clock;
  speedMilli: bigint;
  tickMs: number;
  signal: AbortSignal;
}

/**
 * Plays the scenario: every tick targets the latest real print at the current scenario time. One
 * swap at a time; when a tick overruns, the missed ticks are dropped and the next one targets the
 * newest price. The last tick lands exactly on the scenario's end time.
 */
export async function runReplay(params: LoopParams): Promise<void> {
  const { scenario, engine, stats, logger, clock, speedMilli, tickMs, signal } = params;
  const start = clock.now();
  let nextDue = start;
  while (!signal.aborted) {
    const reached = scenarioTimeAt(scenario.startTime, speedMilli, clock.now() - start);
    const scenarioTime = Math.min(reached, scenario.endTime);
    const targetPriceWad = priceAt(scenario.points, scenarioTime);
    stats.recordTarget(targetPriceWad);
    // A failed swap must not end the replay, and it must not drop the price update either: a
    // dropped update turns two steps into one step twice the size. The second try plans again
    // from fresh reserves.
    for (let attempt = 1; attempt <= TICK_ATTEMPTS; attempt++) {
      try {
        await engine.moveTo(targetPriceWad, "tick", { scenarioTime: new Date(scenarioTime * 1000).toISOString() });
        break;
      } catch (error) {
        logger.error("tick failed", { error: error instanceof Error ? error.message : String(error), scenarioTime, attempt });
      }
    }
    if (reached >= scenario.endTime) return;

    nextDue += tickMs;
    const now = clock.now();
    if (now > nextDue) {
      stats.skippedTicks += Math.floor((now - nextDue) / tickMs);
      nextDue = now;
    }
    await clock.sleepUntil(nextDue, signal);
  }
}
