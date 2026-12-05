/**
 * Runs `handler` for new block numbers one at a time. Blocks that arrive while the handler is
 * busy collapse into the newest one: a stale block is never worth processing late.
 */
export class LatestBlockQueue {
  readonly #handler: (block: bigint) => Promise<void>;
  readonly #onError: (error: unknown, block: bigint) => void;
  #waiting: bigint | undefined;
  #lastSeen = -1n;
  #running: Promise<void> | undefined;
  #stopped = false;

  constructor(handler: (block: bigint) => Promise<void>, onError: (error: unknown, block: bigint) => void) {
    this.#handler = handler;
    this.#onError = onError;
  }

  push(block: bigint): void {
    if (this.#stopped || block <= this.#lastSeen) return;
    this.#lastSeen = block;
    this.#waiting = block;
    this.#running ??= this.#drain();
  }

  stop(): void {
    this.#stopped = true;
    this.#waiting = undefined;
  }

  /** Resolves once nothing is being processed. */
  async idle(): Promise<void> {
    await this.#running;
  }

  async #drain(): Promise<void> {
    try {
      while (this.#waiting !== undefined) {
        const block = this.#waiting;
        this.#waiting = undefined;
        try {
          await this.#handler(block);
        } catch (error) {
          this.#onError(error, block);
        }
      }
    } finally {
      this.#running = undefined;
    }
  }
}
