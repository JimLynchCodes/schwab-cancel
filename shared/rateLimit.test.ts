import { describe, expect, it } from "vitest";
import { RequestPacer } from "./rateLimit";

describe("RequestPacer", () => {
  it("spaces calls by the minimum interval and the rolling window", async () => {
    let now = 0;
    const sleeps: number[] = [];
    const pacer = new RequestPacer({
      maxPerWindow: 2,
      windowMs: 1_000,
      minIntervalMs: 100,
      now: () => now,
      sleep: async (ms) => {
        sleeps.push(ms);
        now += ms;
      },
    });
    const stamps: number[] = [];
    const run = () =>
      pacer.schedule(async () => {
        stamps.push(now);
      });
    await Promise.all([run(), run(), run()]);
    expect(stamps).toEqual([0, 100, 1_001]);
    expect(sleeps).toEqual([100, 901]);
  });
});
