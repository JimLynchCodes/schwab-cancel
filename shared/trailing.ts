/**
 * Schwab trailing-stop fields from the Trader API order object.
 * Offsets are VALUE (dollars), PERCENT, or TICK. The link basis is the
 * price the trail follows. stopType is which quote fires the stop.
 * A trailing stop limit also carries a limit offset (priceOffset / priceLink*).
 */
export interface TrailingFields {
  orderType?: string | null;
  price?: number | string | null;
  stopPrice?: number | string | null;
  stopPriceOffset?: number | string | null;
  stopPriceLinkType?: string | null;
  stopPriceLinkBasis?: string | null;
  stopType?: string | null;
  activationPrice?: number | string | null;
  priceOffset?: number | string | null;
  priceLinkType?: string | null;
  priceLinkBasis?: string | null;
}

const TRAILING_TYPES = new Set(["TRAILING_STOP", "TRAILING_STOP_LIMIT"]);

/**
 * Compact trail line, or null when this order is not a trailing stop or
 * Schwab sent none of the trail fields. Never includes undefined or NaN.
 *
 * "Trail $0.50 off LAST · stop $123.45"
 * "Trail 5% off MARK"
 * "Trail $0.50 off LAST · limit $0.05 off MARK"
 */
export function formatTrailingStop(order: TrailingFields): string | null {
  const orderType = normalizeType(order.orderType);
  if (!TRAILING_TYPES.has(orderType)) return null;

  const parts: string[] = [];
  const offset = formatOffset(order.stopPriceOffset, order.stopPriceLinkType);
  const basis = labelBasis(order.stopPriceLinkBasis);
  if (offset && basis) parts.push(`Trail ${offset} off ${basis}`);
  else if (offset) parts.push(`Trail ${offset}`);
  else if (basis) parts.push(`Trail off ${basis}`);

  const stopType = cleanToken(order.stopType);
  if (stopType && stopType !== "STANDARD" && stopType !== cleanToken(order.stopPriceLinkBasis)) {
    parts.push(`triggers on ${labelBasis(stopType)}`);
  }

  const stop = formatDollars(order.stopPrice, false);
  if (stop) parts.push(`stop ${stop}`);

  const activation = formatDollars(order.activationPrice, false);
  if (activation) parts.push(`activates ${activation}`);

  if (orderType === "TRAILING_STOP_LIMIT") {
    const limitOffset = formatOffset(order.priceOffset, order.priceLinkType);
    const limitBasis = labelBasis(order.priceLinkBasis);
    if (limitOffset && limitBasis) parts.push(`limit ${limitOffset} off ${limitBasis}`);
    else if (limitOffset) parts.push(`limit ${limitOffset}`);
    const limit = formatDollars(order.price, false);
    if (limit) parts.push(`limit ${limit}`);
  }

  return parts.length > 0 ? parts.join(" · ") : null;
}

/**
 * Child-row summary: order type, then the trail line, or limit and stop
 * prices when the child is an ordinary limit or stop.
 */
export function formatChildDetail(order: TrailingFields): string | null {
  const orderType = normalizeType(order.orderType);
  const trail = formatTrailingStop(order);
  const parts: string[] = [];
  if (orderType) parts.push(orderType);
  if (trail) {
    parts.push(trail);
    return parts.join(" · ");
  }
  const limit = formatDollars(order.price, false);
  const stop = formatDollars(order.stopPrice, false);
  if (limit) parts.push(`limit ${limit}`);
  if (stop) parts.push(`stop ${stop}`);
  return parts.length > 0 ? parts.join(" · ") : null;
}

function formatOffset(raw: unknown, linkType: unknown): string | null {
  const amount = asFinite(raw);
  if (amount == null) return null;
  const kind = normalizeType(typeof linkType === "string" ? linkType : null);
  if (kind === "VALUE") return formatDollars(amount, true);
  if (kind === "PERCENT") return formatPercent(amount);
  if (kind === "TICK") return formatTicks(amount);
  return formatPlain(amount);
}

function formatDollars(raw: unknown, allowZero: boolean): string | null {
  const amount = typeof raw === "number" ? raw : asFinite(raw);
  if (amount == null || !Number.isFinite(amount)) return null;
  if (amount < 0) return null;
  if (!allowZero && amount === 0) return null;
  return `$${Math.abs(amount).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function formatPercent(value: number): string {
  const rounded = Math.round(Math.abs(value) * 10000) / 10000;
  return `${rounded}%`;
}

function formatTicks(value: number): string {
  const rounded = Math.round(Math.abs(value) * 10000) / 10000;
  const noun = rounded === 1 ? "tick" : "ticks";
  return `${rounded} ${noun}`;
}

function formatPlain(value: number): string {
  const rounded = Math.round(Math.abs(value) * 10000) / 10000;
  return String(rounded);
}

function labelBasis(raw: unknown): string | null {
  const token = cleanToken(raw);
  if (!token) return null;
  if (token === "ASK_BID") return "ASK/BID";
  return token;
}

function normalizeType(raw: string | null | undefined): string {
  return cleanToken(raw)?.replace(/[\s-]+/g, "_") ?? "";
}

function cleanToken(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const text = raw.trim().toUpperCase();
  if (!text || text === "UNDEFINED" || text === "NULL" || text === "NAN") return null;
  return text;
}

function asFinite(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.toLowerCase() === "undefined" || trimmed.toLowerCase() === "nan") return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}
