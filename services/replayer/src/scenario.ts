import { readFileSync } from "node:fs";
import { parseDecimal } from "@vestroia/core";

export interface ScenarioPoint {
  /** Unix seconds. */
  time: number;
  priceWad: bigint;
}

export interface Scenario {
  name: string;
  description: string;
  startTime: number;
  endTime: number;
  points: ScenarioPoint[];
}

const PRICE_DECIMALS = 18;

function fail(problems: string[]): never {
  throw new Error(`invalid scenario:\n${problems.map((problem) => `  - ${problem}`).join("\n")}`);
}

/** Validates a parsed scenario file. Prices go through exact decimal parsing, never parseFloat. */
export function parseScenario(json: unknown): Scenario {
  const problems: string[] = [];
  const record = typeof json === "object" && json !== null ? (json as Record<string, unknown>) : {};
  const { name, description, startTime, endTime, points } = record;

  if (typeof name !== "string" || name === "") problems.push("name must be a non-empty string");
  if (!Number.isSafeInteger(startTime)) problems.push("startTime must be an integer (unix seconds)");
  if (!Number.isSafeInteger(endTime)) problems.push("endTime must be an integer (unix seconds)");
  if (Number.isSafeInteger(startTime) && Number.isSafeInteger(endTime) && (endTime as number) <= (startTime as number)) {
    problems.push("endTime must be after startTime");
  }

  const parsed: ScenarioPoint[] = [];
  if (!Array.isArray(points) || points.length === 0) {
    problems.push("points must be a non-empty array");
  } else {
    for (const [index, point] of points.entries()) {
      if (!Array.isArray(point) || point.length !== 2 || !Number.isSafeInteger(point[0]) || typeof point[1] !== "string") {
        problems.push(`points[${index}] must be [unixSeconds, priceDecimalString]`);
        continue;
      }
      let priceWad: bigint;
      try {
        priceWad = parseDecimal(point[1], PRICE_DECIMALS);
      } catch (error) {
        problems.push(`points[${index}]: ${error instanceof Error ? error.message : String(error)}`);
        continue;
      }
      if (priceWad <= 0n) problems.push(`points[${index}] price must be positive`);
      const previous = parsed.at(-1);
      if (previous !== undefined && point[0] <= previous.time) problems.push(`points[${index}] time ${point[0]} is not after ${previous.time}`);
      parsed.push({ time: point[0], priceWad });
    }
  }
  if (problems.length > 0) fail(problems);
  return {
    name: name as string,
    description: typeof description === "string" ? description : "",
    startTime: startTime as number,
    endTime: endTime as number,
    points: parsed,
  };
}

export function loadScenario(path: string): Scenario {
  return parseScenario(JSON.parse(readFileSync(path, "utf8")));
}

/**
 * Restricts playback to [startTime + fromSeconds, startTime + toSeconds]. Points are kept, so the
 * price in force at the new start is still the last real print before it.
 */
export function sliceScenario(scenario: Scenario, fromSeconds: number | undefined, toSeconds: number | undefined): Scenario {
  const startTime = fromSeconds === undefined ? scenario.startTime : scenario.startTime + fromSeconds;
  const endTime = toSeconds === undefined ? scenario.endTime : scenario.startTime + toSeconds;
  if (endTime <= startTime) throw new Error(`--from/--to leave an empty window (${startTime}..${endTime})`);
  return { ...scenario, startTime, endTime };
}

/** Price of the latest point at or before `time` (a step function; real prints are never interpolated). */
export function priceAt(points: readonly ScenarioPoint[], time: number): bigint {
  let low = 0;
  let high = points.length - 1;
  let found = 0; // before the first print, the first price is the best known one
  while (low <= high) {
    const mid = (low + high) >> 1;
    if ((points[mid] as ScenarioPoint).time <= time) {
      found = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return (points[found] as ScenarioPoint).priceWad;
}

/** Scenario time after `elapsedMs` of wall time at `speedMilli` (speed times 1000). Whole seconds. */
export function scenarioTimeAt(startTime: number, speedMilli: bigint, elapsedMs: number): number {
  return startTime + Number((BigInt(Math.max(0, Math.floor(elapsedMs))) * speedMilli) / 1_000_000n);
}
