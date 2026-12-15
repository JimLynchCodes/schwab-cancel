import { describe, expect, it } from "vitest";
import {
  ORDER_LOOKBACK_MS,
  ORDER_PAGE_SIZE,
  ORDER_WINDOW_MS,
  collectAccountOrders,
  orderListQuery,
  orderLookbackWindows,
  splitTimeWindow,
} from "./orderWindow";
import type { SchwabOrder } from "./types";

const DAY = 24 * 60 * 60 * 1000;

describe("order lookback windows", () => {
  const now = Date.UTC(2026, 11, 13, 15, 0, 0);

  it("covers a year in chunks no wider than the Schwab window, with no gaps", () => {
    const windows = orderLookbackWindows(now);
    expect(windows.length).toBeGreaterThan(1);
    expect(windows[0]?.fromMs).toBe(now - ORDER_LOOKBACK_MS);
    expect(windows[windows.length - 1]?.toMs).toBe(now);
    for (let index = 0; index < windows.length; index += 1) {
      const window = windows[index];
      if (!window) continue;
      expect(window.toMs - window.fromMs).toBeLessThanOrEqual(ORDER_WINDOW_MS);
      expect(window.toMs).toBeGreaterThan(window.fromMs);
      const next = windows[index + 1];
      if (next) expect(next.fromMs).toBe(window.toMs);
    }
    const covered = (windows[windows.length - 1]?.toMs ?? 0) - (windows[0]?.fromMs ?? 0);
    expect(covered).toBe(ORDER_LOOKBACK_MS);
  });

  it("splits a full page and refuses to split an hour", () => {
    const halves = splitTimeWindow({ fromMs: 0, toMs: 10 * DAY });
    expect(halves?.[0]).toEqual({ fromMs: 0, toMs: 5 * DAY });
    expect(halves?.[1]).toEqual({ fromMs: 5 * DAY, toMs: 10 * DAY });
    expect(splitTimeWindow({ fromMs: 0, toMs: 30 * 60 * 1000 })).toBeNull();
  });

  it("does not send a status filter", () => {
    const query = orderListQuery("2026-01-01T00:00:00.000Z", "2026-03-01T00:00:00.000Z");
    expect(query).toContain("fromEnteredTime=");
    expect(query).toContain("toEnteredTime=");
    expect(query).toContain(`maxResults=${ORDER_PAGE_SIZE}`);
    expect(query.toLowerCase()).not.toContain("status=");
  });
});

describe("collectAccountOrders", () => {
  const now = Date.UTC(2026, 11, 13);

  it("splits a window that hits maxResults and dedupes orders on the boundary", async () => {
    const calls: number[] = [];
    const result = await collectAccountOrders(
      async (fromIso, toIso) => {
        const span = Date.parse(toIso) - Date.parse(fromIso);
        calls.push(span);
        if (span > 10 * DAY) {
          return Array.from({ length: 3000 }, (_, index) => ({ orderId: index + 1 }) as SchwabOrder);
        }
        return [{ orderId: 7 } as SchwabOrder, { orderId: 7 } as SchwabOrder, { orderId: 8 } as SchwabOrder];
      },
      now,
      { lookbackMs: 20 * DAY, windowMs: 20 * DAY, maxResults: 3000 },
    );
    expect(calls.length).toBeGreaterThan(1);
    expect(calls[0]).toBeGreaterThan(10 * DAY);
    expect(result.truncated).toBe(false);
    expect(result.orders.map((order) => order.orderId).sort((a, b) => Number(a) - Number(b))).toEqual([7, 8]);
  });

  it("keeps a full page when the window can no longer be split", async () => {
    const result = await collectAccountOrders(
      async () => Array.from({ length: 2 }, (_, index) => ({ orderId: index + 1 }) as SchwabOrder),
      now,
      { lookbackMs: 30 * 60 * 1000, windowMs: 30 * 60 * 1000, maxResults: 2 },
    );
    expect(result.truncated).toBe(true);
    expect(result.orders).toHaveLength(2);
  });
});
