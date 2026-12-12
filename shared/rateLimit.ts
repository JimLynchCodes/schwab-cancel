export interface RequestPacerOptions {
  /** Maximum starts allowed inside one rolling window. */
  maxPerWindow: number;
  windowMs: number;
  /** Minimum gap between the start of two requests. */
  minIntervalMs: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

/**
 * Serializes async work so Schwab calls stay under the published throttle.
 * Order DELETE limits are per account (0–120/minute, chosen when the app is
 * registered). Non-order calls are 120/minute per app. Callers keep one pacer
 * per account for cancels and one shared pacer for reads.
 */
export class RequestPacer {
  private stamps: number[] = [];
  private tail: Promise<void> = Promise.resolve();
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(private readonly options: RequestPacerOptions) {
    if (options.maxPerWindow < 1) throw new Error("maxPerWindow must be at least 1");
    if (options.windowMs < 1) throw new Error("windowMs must be at least 1");
    if (options.minIntervalMs < 0) throw new Error("minIntervalMs cannot be negative");
    this.now = options.now ?? Date.now;
    this.sleep =
      options.sleep ??
      ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  schedule<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.tail.then(async () => {
      await this.waitForSlot();
      return fn();
    });
    this.tail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private async waitForSlot(): Promise<void> {
    for (;;) {
      const now = this.now();
      this.stamps = this.stamps.filter((stamp) => now - stamp < this.options.windowMs);
      const last = this.stamps[this.stamps.length - 1];
      const intervalWait =
        last == null ? 0 : Math.max(0, this.options.minIntervalMs - (now - last));
      const oldest = this.stamps[0];
      const windowWait =
        this.stamps.length >= this.options.maxPerWindow && oldest != null
          ? Math.max(0, this.options.windowMs - (now - oldest) + 1)
          : 0;
      const wait = Math.max(intervalWait, windowWait);
      if (wait <= 0) {
        this.stamps.push(this.now());
        return;
      }
      await this.sleep(wait);
    }
  }
}
