import { asOrderId, WORKING_STATUSES } from "./orders";
import type { SchwabOrder } from "./types";

/** Schwab rejects a from/to span wider than about 60 days. Used only when a long status query returns 400. */
export const ORDER_WINDOW_MS = 59 * 24 * 60 * 60 * 1000;
/** GTC working orders can be most of a year old. One status query asks for this whole span first. */
export const ORDER_LOOKBACK_MS = 364 * 24 * 60 * 60 * 1000;
export const ORDER_PAGE_SIZE = 3000;
/** Status queries in flight at once. The read pacer still caps the minute total. */
export const STATUS_QUERY_CONCURRENCY = 4;
const MIN_WINDOW_MS = 60 * 60 * 1000;

export interface TimeWindow {
  fromMs: number;
  toMs: number;
}

export interface OrderPage {
  ok: boolean;
  status: number;
  orders: SchwabOrder[];
  message: string;
}

export type FetchOrderPage = (query: { fromIso: string; toIso: string; status: string }) => Promise<OrderPage>;

export interface OrderLoadResult {
  orders: SchwabOrder[];
  truncated: boolean;
  warnings: string[];
  succeeded: number;
  failed: number;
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

/** Query string for GET /accounts/{hash}/orders. Status is required so filled history is not downloaded. */
export function orderListQuery(
  fromIso: string,
  toIso: string,
  status: string,
  maxResults = ORDER_PAGE_SIZE,
): string {
  return new URLSearchParams({
    fromEnteredTime: fromIso,
    toEnteredTime: toIso,
    maxResults: String(maxResults),
    status,
  }).toString();
}

/**
 * Load working orders one status at a time. Each status is first requested for
 * the full lookback. A 400 falls back to 59-day chunks for that status only.
 * A failed status or chunk does not discard orders already loaded.
 */
export async function collectOrdersByStatus(
  fetchPage: FetchOrderPage,
  nowMs: number,
  options?: {
    lookbackMs?: number;
    windowMs?: number;
    maxResults?: number;
    statuses?: readonly string[];
    concurrency?: number;
  },
): Promise<OrderLoadResult> {
  const lookbackMs = options?.lookbackMs ?? ORDER_LOOKBACK_MS;
  const windowMs = options?.windowMs ?? ORDER_WINDOW_MS;
  const maxResults = options?.maxResults ?? ORDER_PAGE_SIZE;
  const statuses = options?.statuses ?? WORKING_STATUSES;
  const concurrency = options?.concurrency ?? STATUS_QUERY_CONCURRENCY;
  const fromMs = nowMs - lookbackMs;
  const byId = new Map<number, SchwabOrder>();
  const withoutId: SchwabOrder[] = [];
  const warnings: string[] = [];
  let truncated = false;
  let succeeded = 0;
  let failed = 0;

  const remember = (order: SchwabOrder) => {
    const id = asOrderId(order.orderId);
    if (id == null) {
      withoutId.push(order);
      return;
    }
    const existing = byId.get(id);
    if (!existing) {
      byId.set(id, order);
      return;
    }
    const existingKids = existing.childOrderStrategies?.length ?? 0;
    const incomingKids = order.childOrderStrategies?.length ?? 0;
    if (incomingKids > existingKids) byId.set(id, order);
  };

  const loadWindow = async (status: string, window: TimeWindow): Promise<void> => {
    let page: OrderPage;
    try {
      page = await fetchPage({
        fromIso: new Date(window.fromMs).toISOString(),
        toIso: new Date(window.toMs).toISOString(),
        status,
      });
    } catch (error) {
      failed += 1;
      warnings.push(queryWarning(status, error instanceof Error ? error.message : "request failed"));
      return;
    }
    if (!page.ok) {
      failed += 1;
      warnings.push(queryWarning(status, page.message || `HTTP ${page.status}`));
      return;
    }
    if (page.orders.length >= maxResults) {
      const halves = splitTimeWindow(window);
      if (halves) {
        await loadWindow(status, halves[0]);
        await loadWindow(status, halves[1]);
        return;
      }
      truncated = true;
    }
    succeeded += 1;
    for (const order of page.orders) remember(order);
  };

  await mapPool([...statuses], concurrency, async (status) => {
    let first: OrderPage;
    try {
      first = await fetchPage({
        fromIso: new Date(fromMs).toISOString(),
        toIso: new Date(nowMs).toISOString(),
        status,
      });
    } catch (error) {
      failed += 1;
      warnings.push(queryWarning(status, error instanceof Error ? error.message : "request failed"));
      return;
    }
    if (!first.ok && first.status === 400) {
      for (const window of orderLookbackWindows(nowMs, lookbackMs, windowMs)) {
        await loadWindow(status, window);
      }
      return;
    }
    if (!first.ok) {
      failed += 1;
      warnings.push(queryWarning(status, first.message || `HTTP ${first.status}`));
      return;
    }
    if (first.orders.length >= maxResults) {
      const halves = splitTimeWindow({ fromMs, toMs: nowMs });
      if (halves) {
        await loadWindow(status, halves[0]);
        await loadWindow(status, halves[1]);
        return;
      }
      truncated = true;
    }
    succeeded += 1;
    for (const order of first.orders) remember(order);
  });

  return {
    orders: [...byId.values(), ...withoutId],
    truncated,
    warnings,
    succeeded,
    failed,
  };
}

export async function mapPool<T>(items: T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(limit, items.length || 1)) }, async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      const item = items[index];
      if (item !== undefined) await fn(item);
    }
  });
  await Promise.all(workers);
}

function queryWarning(status: string, detail: string): string {
  return `${status} orders: ${detail}`;
}
