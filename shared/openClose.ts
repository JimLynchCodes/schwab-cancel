import type { OpenClose } from "./types";

/** Loaded positions for one account, keyed by uppercase symbol. An empty book means Schwab returned no positions. */
export type PositionBook = Readonly<Record<string, SymbolPosition>>;

export interface SymbolPosition {
  longQuantity: number;
  shortQuantity: number;
}

export interface ClassifiableLeg {
  instruction?: string | null;
  positionEffect?: string | null;
  symbol?: string | null;
}

const OPTION_INSTRUCTIONS = new Set(["BUY_TO_OPEN", "BUY_TO_CLOSE", "SELL_TO_OPEN", "SELL_TO_CLOSE"]);

/**
 * Classify one Schwab order leg as buy/sell to open or to close.
 *
 * Equity legs from the Trader API use BUY, SELL, SELL_SHORT, and BUY_TO_COVER.
 * Only option legs use BUY_TO_OPEN, BUY_TO_CLOSE, SELL_TO_OPEN, and SELL_TO_CLOSE.
 * `positionEffect` is OPENING, CLOSING, AUTOMATIC, or UNKNOWN.
 *
 * `positions === null` means the account's positions were not loaded. A plain
 * BUY or SELL is then left UNKNOWN instead of guessed. A loaded book that
 * simply has no row for the symbol is a flat position.
 *
 * Returns null when the leg is not a buy or a sell (for example EXCHANGE).
 */
export function classifyLegOpenClose(leg: ClassifiableLeg, positions: PositionBook | null): OpenClose | null {
  const instruction = (leg.instruction ?? "").trim().toUpperCase();
  const effect = (leg.positionEffect ?? "").trim().toUpperCase();

  if (OPTION_INSTRUCTIONS.has(instruction)) return instruction as OpenClose;

  if (instruction === "BUY" && (effect === "OPENING" || effect === "CLOSING")) {
    return effect === "OPENING" ? "BUY_TO_OPEN" : "BUY_TO_CLOSE";
  }
  if (instruction === "SELL" && (effect === "OPENING" || effect === "CLOSING")) {
    return effect === "OPENING" ? "SELL_TO_OPEN" : "SELL_TO_CLOSE";
  }

  if (instruction === "SELL_SHORT" || instruction === "SELL_SHORT_EXEMPT") return "SELL_TO_OPEN";
  if (instruction === "BUY_TO_COVER") return "BUY_TO_CLOSE";

  if (instruction === "BUY" || instruction === "SELL") {
    if (effect !== "" && effect !== "AUTOMATIC" && effect !== "UNKNOWN") return "UNKNOWN";
    if (positions == null) return "UNKNOWN";
    const held = lookupPosition(positions, leg.symbol);
    const longQuantity = held?.longQuantity ?? 0;
    const shortQuantity = held?.shortQuantity ?? 0;
    if (instruction === "BUY") return shortQuantity > 0 ? "BUY_TO_CLOSE" : "BUY_TO_OPEN";
    return longQuantity > 0 ? "SELL_TO_CLOSE" : "SELL_TO_OPEN";
  }

  return null;
}

export function lookupPosition(positions: PositionBook, symbol: string | null | undefined): SymbolPosition | null {
  const keys = positionKeys(symbol);
  for (const key of keys) {
    const found = positions[key];
    if (found) return found;
  }
  return null;
}

/** Pull positions out of GET /accounts/{hash}?fields=positions. Null when the payload has no positions array. */
export function positionsFromSchwabAccount(body: unknown): PositionBook | null {
  const list = extractPositionArray(body);
  if (list == null) return null;
  const out: Record<string, SymbolPosition> = {};
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    const symbol = positionSymbol(record);
    if (!symbol) continue;
    const next = {
      longQuantity: positiveQuantity(record.longQuantity),
      shortQuantity: positiveQuantity(record.shortQuantity),
    };
    for (const key of positionKeys(symbol)) {
      const existing = out[key];
      if (existing) {
        existing.longQuantity += next.longQuantity;
        existing.shortQuantity += next.shortQuantity;
      } else {
        out[key] = { ...next };
      }
    }
  }
  return out;
}

export function openCloseBadge(openClose: OpenClose): string {
  if (openClose === "UNKNOWN") return "Unknown open/close";
  if (openClose === "BUY_TO_OPEN") return "Buy to open";
  if (openClose === "BUY_TO_CLOSE") return "Buy to close";
  if (openClose === "SELL_TO_OPEN") return "Sell to open";
  return "Sell to close";
}

function extractPositionArray(body: unknown): unknown[] | null {
  if (Array.isArray(body)) {
    if (body.length === 0) return [];
    const nested = body.map(extractPositionArray);
    if (nested.every((item) => item == null)) return null;
    return nested.flatMap((item) => item ?? []);
  }
  if (!body || typeof body !== "object") return null;
  const record = body as Record<string, unknown>;
  if (Array.isArray(record.positions)) return record.positions;
  if (record.securitiesAccount && typeof record.securitiesAccount === "object") {
    return extractPositionArray(record.securitiesAccount);
  }
  if (record.account && typeof record.account === "object") {
    return extractPositionArray(record.account);
  }
  return null;
}

function positionSymbol(record: Record<string, unknown>): string | null {
  const instrument = record.instrument;
  if (instrument && typeof instrument === "object") {
    const symbol = (instrument as Record<string, unknown>).symbol;
    if (typeof symbol === "string" && symbol.trim() !== "") return symbol;
  }
  if (typeof record.symbol === "string" && record.symbol.trim() !== "") return record.symbol;
  return null;
}

function positiveQuantity(value: unknown): number {
  const numeric = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value) : NaN;
  if (!Number.isFinite(numeric) || numeric <= 0) return 0;
  return numeric;
}

function positionKeys(symbol: string | null | undefined): string[] {
  const upper = (symbol ?? "").trim().toUpperCase();
  if (!upper) return [];
  const collapsed = upper.replace(/\s+/g, "");
  return collapsed === upper ? [upper] : [upper, collapsed];
}
