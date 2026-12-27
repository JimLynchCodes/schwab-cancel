import { describe, expect, it } from "vitest";
import { WORKING_STATUSES } from "./orders";
import {
  ORDER_LOOKBACK_MS,
  ORDER_PAGE_SIZE,
  ORDER_WINDOW_MS,
  collectOrdersByStatus,
  orderListQuery,
  orderLookbackWindows,
  splitTimeWindow,
  type OrderPage,
} from "./orderWindow";
import type { SchwabOrder } from "./types";

const DAY = 24 * 60 * 60 * 1000;

function page(orders: SchwabOrder[], status = 200): OrderPage {
  return { ok: status >= 200 && status < 300, status, orders, message: status === 400 ? "date range too wide" : "" };
}

describe("order lookback windows", () => {
  const now = Date.UTC(2026, 11, 13, 15, 0, 0);

  it("covers 364 days in chunks no wider than the Schwab window, with no gaps", () => {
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

  it("sends the status filter with the date window", () => {
    const query = orderListQuery("2026-01-01T00:00:00.000Z", "2026-03-01T00:00:00.000Z", "WORKING");
    expect(query).toContain("fromEnteredTime=");
    expect(query).toContain("toEnteredTime=");
    expect(query).toContain(`maxResults=${ORDER_PAGE_SIZE}`);
    expect(query).toContain("status=WORKING");
  });
});

describe("collectOrdersByStatus", () => {
  const now = Date.UTC(2026, 11, 13);

  it("asks once per working status for the full lookback and dedupes order ids", async () => {
    const seen: string[] = [];
    const result = await collectOrdersByStatus(
      async (query) => {
        seen.push(query.status);
        const span = Date.parse(query.toIso) - Date.parse(query.fromIso);
        expect(span).toBe(ORDER_LOOKBACK_MS);
        if (query.status === "WORKING") return page([{ orderId: 7 } as SchwabOrder, { orderId: 8 } as SchwabOrder]);
        if (query.status === "QUEUED") return page([{ orderId: 7 } as SchwabOrder]);
        return page([]);
      },
      now,
      { statuses: ["WORKING", "QUEUED"], concurrency: 2 },
    );
    expect(seen.sort()).toEqual(["QUEUED", "WORKING"]);
    expect(result.orders.map((order) => order.orderId).sort((a, b) => Number(a) - Number(b))).toEqual([7, 8]);
    expect(result.failed).toBe(0);
    expect(result.succeeded).toBe(2);
  });

  it("falls back to 59-day chunks when the long status query returns 400", async () => {
    const spans: number[] = [];
    const result = await collectOrdersByStatus(
      async (query) => {
        const span = Date.parse(query.toIso) - Date.parse(query.fromIso);
        spans.push(span);
        if (span > ORDER_WINDOW_MS) return page([], 400);
        return page([{ orderId: Date.parse(query.fromIso) } as SchwabOrder]);
      },
      now,
      { statuses: ["WORKING"], lookbackMs: 80 * DAY, windowMs: ORDER_WINDOW_MS },
    );
    expect(spans[0]).toBe(80 * DAY);
    expect(spans.slice(1).every((span) => span <= ORDER_WINDOW_MS)).toBe(true);
    expect(spans.length).toBeGreaterThan(2);
    expect(result.orders.length).toBeGreaterThan(1);
    expect(new Set(result.orders.map((order) => order.orderId)).size).toBe(result.orders.length);
    expect(result.failed).toBe(0);
  });

  it("keeps orders from statuses that succeeded when another status times out", async () => {
    const result = await collectOrdersByStatus(
      async (query) => {
        if (query.status === "WORKING") {
          return { ok: false, status: 0, orders: [], message: "The request to Schwab timed out." };
        }
        return page([{ orderId: 4 } as SchwabOrder]);
      },
      now,
      { statuses: ["WORKING", "QUEUED"], concurrency: 2 },
    );
    expect(result.orders.map((order) => order.orderId)).toEqual([4]);
    expect(result.succeeded).toBe(1);
    expect(result.failed).toBe(1);
    expect(result.warnings.some((warning) => warning.includes("WORKING") && warning.includes("timed out"))).toBe(true);
  });

  it("keeps successful chunks when one fallback chunk fails", async () => {
    let chunks = 0;
    const result = await collectOrdersByStatus(
      async (query) => {
        const span = Date.parse(query.toIso) - Date.parse(query.fromIso);
        if (span > ORDER_WINDOW_MS) return page([], 400);
        chunks += 1;
        if (chunks === 1) {
          return { ok: false, status: 0, orders: [], message: "The request to Schwab timed out." };
        }
        return page([{ orderId: 11 } as SchwabOrder]);
      },
      now,
      { statuses: ["WORKING"], lookbackMs: 80 * DAY, windowMs: ORDER_WINDOW_MS },
    );
    expect(result.orders.map((order) => order.orderId)).toEqual([11]);
    expect(result.succeeded).toBeGreaterThan(0);
    expect(result.failed).toBe(1);
    expect(result.warnings[0]).toContain("timed out");
  });

  it("reports every status failed only when nothing loaded", async () => {
    const result = await collectOrdersByStatus(
      async () => ({ ok: false, status: 0, orders: [], message: "The request to Schwab timed out." }),
      now,
      { statuses: WORKING_STATUSES.slice(0, 2), concurrency: 2 },
    );
    expect(result.orders).toEqual([]);
    expect(result.succeeded).toBe(0);
    expect(result.failed).toBe(2);
  });

  it("keeps the copy of a duplicate order that still has its child strategies", async () => {
    const result = await collectOrdersByStatus(
      async (query) => {
        if (query.status === "WORKING") return page([{ orderId: 9 } as SchwabOrder]);
        return page([
          {
            orderId: 9,
            childOrderStrategies: [{ orderId: 10, status: "AWAITING_PARENT_ORDER" }],
          } as SchwabOrder,
        ]);
      },
      now,
      { statuses: ["WORKING", "AWAITING_PARENT_ORDER"], concurrency: 1 },
    );
    expect(result.orders).toHaveLength(1);
    expect(result.orders[0]?.childOrderStrategies).toHaveLength(1);
  });
});
