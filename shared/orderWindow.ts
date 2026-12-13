import { asOrderId } from "./orders";
import type { SchwabOrder } from "./types";

/** Schwab rejects a from/to span wider than about 60 days, so a year is requested in chunks. */
export const ORDER_WINDOW_MS = 59 * 24 * 60 * 60 * 1000;
/** GTC orders can be a year old. Cover that whole lookback. */
export const ORDER_LOOKBACK_MS = 365 * 24 * 60 * 60 * 1000;
export const ORDER_PAGE_SIZE = 3000;
const MIN_WINDOW_MS = 60 * 60 * 1000;

export interface TimeWindow {
  fromMs: number;
  toMs: number;
}

/** Contiguous windows from `now - lookback` through `now`. Each span is at most `windowMs`. */
export function orderLookbackWindows(
  nowMs: number,
  lookbackMs = ORDER_LOOKBACK_MS,
  windowMs = ORDER_WINDOW_MS,
): TimeWindow[] {
  const start = nowMs - lookbackMs;
  const windows: TimeWindow[] = [];
  let cursor = start;
  while (cursor < nowMs) {
    const end = Math.min(cursor + windowMs, nowMs);
    windows.push({ fromMs: cursor, toMs: end });
    if (end === cursor) break;
    cursor = end;
  }
  return windows;
}

/** Split a window that came back full. Null when it is already too small to split. */
export function splitTimeWindow(window: TimeWindow, minMs = MIN_WINDOW_MS): [TimeWindow, TimeWindow] | null {
  const span = window.toMs - window.fromMs;
  if (span <= minMs) return null;
  const mid = window.fromMs + Math.floor(span / 2);
  if (mid <= window.fromMs || mid >= window.toMs) return null;
  return [
    { fromMs: window.fromMs, toMs: mid },
    { fromMs: mid, toMs: window.toMs },
  ];
}

/** Query string for GET /accounts/{hash}/orders. No status filter, so every status comes back. */
export function orderListQuery(fromIso: string, toIso: string, maxResults = ORDER_PAGE_SIZE): string {
  return new URLSearchParams({
    fromEnteredTime: fromIso,
    toEnteredTime: toIso,
    maxResults: String(maxResults),
  }).toString();
}

/**
 * Walk the lookback in windows. A window that returns `maxResults` orders is split
 * and fetched again, because Schwab has no page cursor. Orders are deduped by id.
 */
export async function collectAccountOrders(
  fetchWindow: (fromIso: string, toIso: string) => Promise<SchwabOrder[]>,
  nowMs: number,
  options?: { lookbackMs?: number; windowMs?: number; maxResults?: number },
): Promise<{ orders: SchwabOrder[]; truncated: boolean }> {
  const maxResults = options?.maxResults ?? ORDER_PAGE_SIZE;
  const queue = orderLookbackWindows(nowMs, options?.lookbackMs, options?.windowMs);
  const byId = new Map<number, SchwabOrder>();
  const withoutId: SchwabOrder[] = [];
  let truncated = false;
  while (queue.length > 0) {
    const window = queue.shift();
    if (!window) break;
    const page = await fetchWindow(new Date(window.fromMs).toISOString(), new Date(window.toMs).toISOString());
    if (page.length >= maxResults) {
      const halves = splitTimeWindow(window);
      if (halves) {
        queue.unshift(halves[0], halves[1]);
        continue;
      }
      truncated = true;
    }
    for (const order of page) {
      const id = asOrderId(order.orderId);
      if (id == null) {
        withoutId.push(order);
        continue;
      }
      if (!byId.has(id)) byId.set(id, order);
    }
  }
  return { orders: [...byId.values(), ...withoutId], truncated };
}
