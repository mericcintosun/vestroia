import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { repoPath } from "./paths.ts";

export type LogLevel = "info" | "warn" | "error";
export type LogFields = Record<string, unknown>;

export interface Logger {
  info(msg: string, fields?: LogFields): void;
  warn(msg: string, fields?: LogFields): void;
  error(msg: string, fields?: LogFields): void;
}

/** JSON.stringify cannot encode bigint; amounts are logged as decimal strings. */
export function stringifyLine(value: unknown): string {
  return JSON.stringify(value, (_key, item) => (typeof item === "bigint" ? item.toString() : item));
}

export interface LoggerOptions {
  service: string;
  chainId: number;
  /** Also append every line to logs/<service>-<chainId>.jsonl under the repo root. */
  file?: boolean;
  /** Replaces stdout; used by tests. */
  write?: (line: string) => void;
}

export function createLogger(options: LoggerOptions): Logger {
  const filePath = options.file === true ? repoPath("logs", `${options.service}-${options.chainId}.jsonl`) : undefined;
  if (filePath !== undefined) mkdirSync(dirname(filePath), { recursive: true });
  const write = options.write ?? ((line: string) => process.stdout.write(`${line}\n`));

  const emit = (level: LogLevel, msg: string, fields: LogFields = {}): void => {
    const line = stringifyLine({ ts: new Date().toISOString(), level, service: options.service, msg, ...fields });
    write(line);
    if (filePath !== undefined) appendFileSync(filePath, `${line}\n`);
  };
  return {
    info: (msg, fields) => emit("info", msg, fields),
    warn: (msg, fields) => emit("warn", msg, fields),
    error: (msg, fields) => emit("error", msg, fields),
  };
}
