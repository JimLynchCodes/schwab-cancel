import type { QuoteMap } from "./types";

/**
 * Pull a positive mark from a Schwab Market Data quote payload.
 * GET /marketdata/v1/quotes returns a map keyed by symbol. Each value carries a
 * `quote` object. Field preference: quote.mark, quote.markPrice, quote.lastPrice,
 * then the bid/ask midpoint, then regular.regularMarketLastPrice.
 */
export function marksFromSchwabQuoteResponse(body: unknown): QuoteMap {
  if (!body || typeof body !== "object" || Array.isArray(body)) return {};
  const out: QuoteMap = {};
  for (const [symbol, payload] of Object.entries(body as Record<string, unknown>)) {
    if (symbol === "errors") continue;
    const mark = extractMark(payload);
    if (mark != null) out[symbol] = mark;
  }
  return out;
}

export function quoteForSymbol(symbol: string | undefined, quotes: QuoteMap): number | null {
  if (!symbol) return null;
  const compact = symbol.toUpperCase().replace(/\s+/g, "");
  const directKeys = [symbol, symbol.toUpperCase(), symbol.replace(/\s+/g, ""), compact];
  for (const key of directKeys) {
    const value = quotes[key];
    if (isPositive(value)) return value;
  }
  for (const [key, value] of Object.entries(quotes)) {
    if (key.toUpperCase().replace(/\s+/g, "") === compact && isPositive(value)) return value;
  }
  return null;
}

function extractMark(payload: unknown): number | null {
  if (!payload || typeof payload !== "object") return null;
  const obj = payload as Record<string, unknown>;
  const quote =
    obj.quote && typeof obj.quote === "object" ? (obj.quote as Record<string, unknown>) : obj;
  const candidates = [quote.mark, quote.markPrice, quote.lastPrice, obj.mark, obj.lastPrice];
  for (const candidate of candidates) {
    const value = asNumber(candidate);
    if (isPositive(value)) return value;
  }
  const bid = asNumber(quote.bidPrice);
  const ask = asNumber(quote.askPrice);
  if (isPositive(bid) && isPositive(ask)) return (bid + ask) / 2;
  if (isPositive(bid)) return bid;
  if (isPositive(ask)) return ask;
  if (obj.regular && typeof obj.regular === "object") {
    const last = asNumber((obj.regular as Record<string, unknown>).regularMarketLastPrice);
    if (isPositive(last)) return last;
  }
  return null;
}

function asNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function isPositive(value: number | null | undefined): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}
