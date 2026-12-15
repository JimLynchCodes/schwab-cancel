import { classifyLegOpenClose, type PositionBook } from "./openClose";
import { quoteForSymbol } from "./quotes";
import { formatChildDetail, formatTrailingStop } from "./trailing";
import type {
  AccountContext,
  BulkAction,
  ChildSummary,
  NormalizedLeg,
  NormalizedOrder,
  OrderFilters,
  OrderValue,
  QuoteMap,
  SchwabOrder,
  SchwabOrderLeg,
  TickerGroup,
} from "./types";
import { BUY_INSTRUCTIONS, SELL_INSTRUCTIONS } from "./types";

/**
 * Statuses that still represent a live order Schwab will accept a cancel for.
 * Source: apiOrderStatus / status enums in the Trader API Accounts and Trading spec,
 * plus the same list in schwab-py's Order.Status.
 *
 * Excluded on purpose:
 * - FILLED, CANCELED, REJECTED, EXPIRED, REPLACED (terminal)
 * - PENDING_CANCEL (a cancel is already in flight)
 * - UNKNOWN (Schwab's own unknown bucket; not treated as working)
 *
 * PENDING_REPLACE and PENDING_RECALL stay listed. The order is still live,
 * and Schwab can still accept a cancel.
 *
 * CANCELLED (two L's) is not in the spec. It is treated as terminal so a
 * misspelled payload cannot be cancelled again.
 */
export const WORKING_STATUSES = [
  "AWAITING_PARENT_ORDER",
  "AWAITING_CONDITION",
  "AWAITING_STOP_CONDITION",
  "AWAITING_MANUAL_REVIEW",
  "ACCEPTED",
  "AWAITING_UR_OUT",
  "PENDING_ACTIVATION",
  "QUEUED",
  "WORKING",
  "NEW",
  "AWAITING_RELEASE_TIME",
  "PENDING_ACKNOWLEDGEMENT",
  "PENDING_REPLACE",
  "PENDING_RECALL",
] as const;

export const NON_CANCELABLE_STATUSES = [
  "REJECTED",
  "PENDING_CANCEL",
  "CANCELED",
  "CANCELLED",
  "REPLACED",
  "FILLED",
  "EXPIRED",
  "UNKNOWN",
] as const;

const NON_CANCELABLE_STATUS_SET = new Set<string>(NON_CANCELABLE_STATUSES);

const LIMIT_PRICE_TYPES = new Set([
  "LIMIT",
  "STOP_LIMIT",
  "LIMIT_ON_CLOSE",
  "NON_MARKETABLE",
  "CABINET",
  "TRAILING_STOP_LIMIT",
]);

const NET_PRICE_TYPES = new Set(["NET_DEBIT", "NET_CREDIT", "NET_ZERO"]);

const STOP_PRICE_TYPES = new Set(["STOP", "TRAILING_STOP"]);

const MARKET_LIKE_TYPES = new Set(["MARKET", "MARKET_ON_CLOSE", "EXERCISE", "UNKNOWN", ""]);

const STRATEGY_TYPES = new Set([
  "OCO",
  "TRIGGER",
  "BLAST_ALL",
  "PAIR",
  "FLATTEN",
  "TWO_DAY_SWAP",
  "CANCEL",
  "RECALL",
]);

/** Official OCC-style Schwab option symbol after spaces are removed: ROOT + YYMMDD + C/P + 8 strike digits. */
const OPTION_SYMBOL = /^([A-Z]{1,6})(\d{6})([CP])(\d{8})$/;

export function isCancelableOrder(order: SchwabOrder): boolean {
  const status = (order.status ?? "").trim().toUpperCase();
  if (NON_CANCELABLE_STATUS_SET.has(status)) return false;
  // An explicit false from Schwab wins over a working-looking status.
  if (order.cancelable === false) return false;
  // An explicit true wins when the status is missing or still live.
  // Terminal statuses already returned above, so cancelable:true cannot revive a fill.
  if (order.cancelable === true) return true;
  // Field omitted: keep any non-terminal status, not only the ones named WORKING.
  // An empty status with no flag is not enough to cancel.
  return status !== "";
}

export function asOrderId(value: unknown): number | null {
  const numeric = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  if (typeof numeric !== "number" || !Number.isSafeInteger(numeric) || numeric <= 0) return null;
  return numeric;
}

export function remainingQuantity(order: SchwabOrder): number {
  const remaining = asNumber(order.remainingQuantity);
  if (remaining != null) return Math.max(0, remaining);
  const quantity = asNumber(order.quantity);
  const filled = asNumber(order.filledQuantity) ?? 0;
  if (quantity != null) return Math.max(0, quantity - filled);
  const legs = order.orderLegCollection ?? [];
  if (legs.length === 1) {
    const legQty = asNumber(legs[0]?.quantity);
    if (legQty != null) return Math.max(0, legQty);
  }
  return 0;
}

/**
 * Underlying used to group orders. Option instruments prefer `underlyingSymbol`.
 * Otherwise the Schwab option symbol is parsed (6-character root, space padded,
 * then YYMMDD, C/P, and an 8-digit strike). Equity symbols are returned as-is.
 */
export function underlyingFromInstrument(
  instrument: SchwabOrderLeg["instrument"],
  orderLegType?: string,
): string {
  const explicit = instrument?.underlyingSymbol?.trim();
  if (explicit) return explicit.toUpperCase();
  const symbol = instrument?.symbol?.trim();
  const asset = (instrument?.assetType ?? orderLegType ?? "").toUpperCase();
  if (!symbol) return "UNKNOWN";
  if (asset === "OPTION" || asset === "") {
    const compact = symbol.toUpperCase().replace(/\s+/g, "");
    const match = compact.match(OPTION_SYMBOL);
    if (match?.[1]) return match[1];
    if (asset === "OPTION") {
      const head = symbol.split(/\s+/)[0];
      return (head || symbol).toUpperCase();
    }
  }
  return symbol.toUpperCase();
}

export function computeOrderValue(order: SchwabOrder, quotes: QuoteMap = {}): OrderValue {
  const children = order.childOrderStrategies ?? [];
  const ownLegs = order.orderLegCollection ?? [];
  // A strategy shell (typical OCO) has the prices on the children, not the parent.
  if (children.length > 0 && ownLegs.length === 0) {
    return aggregateChildValues(order, children, quotes);
  }
  const own = computeOwnLegValue(order, quotes);
  if (own.amount != null || children.length === 0) return own;
  return aggregateChildValues(order, children, quotes);
}

export function symbolsNeedingQuotes(orders: SchwabOrder[]): string[] {
  const symbols = new Set<string>();
  const walk = (order: SchwabOrder) => {
    const legs = order.orderLegCollection ?? [];
    const mixed = classifyMultiplier(legs).mixed;
    const children = order.childOrderStrategies ?? [];
    const shell = children.length > 0 && legs.length === 0;
    if (!shell && (mixed || !hasUsableOwnPrice(order))) {
      for (const leg of legs) {
        const symbol = leg.instrument?.symbol?.trim();
        if (symbol) symbols.add(symbol);
      }
    }
    for (const child of children) walk(child);
  };
  for (const order of orders) walk(order);
  return [...symbols];
}

export function extractCancelTargets(
  rawOrders: SchwabOrder[],
  account: AccountContext,
  quotes: QuoteMap = {},
  positions: PositionBook | null = null,
): NormalizedOrder[] {
  // Descendants of a cancelable parent are cancelled with that parent.
  // Mark them before emitting so a child that also appears at the top level
  // (or earlier in the array) is not given its own DELETE.
  const coveredByParent = new Set<number>();
  for (const order of rawOrders) markCoveredByCancelableParent(order, coveredByParent);

  const targets: NormalizedOrder[] = [];
  const seen = new Set<number>();

  const consider = (order: SchwabOrder) => {
    const id = asOrderId(order.orderId);
    if (id != null && (coveredByParent.has(id) || seen.has(id))) return;
    if (id != null) seen.add(id);
    if (isCancelableOrder(order) && id != null) {
      targets.push(toNormalized(order, account, quotes, positions));
      return;
    }
    for (const child of order.childOrderStrategies ?? []) consider(child);
  };

  for (const order of rawOrders) consider(order);
  return targets;
}

function markCoveredByCancelableParent(order: SchwabOrder, covered: Set<number>): void {
  const id = asOrderId(order.orderId);
  if (isCancelableOrder(order) && id != null) {
    markDescendantIds(order, covered);
    return;
  }
  for (const child of order.childOrderStrategies ?? []) markCoveredByCancelableParent(child, covered);
}

function markDescendantIds(order: SchwabOrder, covered: Set<number>): void {
  for (const child of order.childOrderStrategies ?? []) {
    const id = asOrderId(child.orderId);
    if (id != null) covered.add(id);
    markDescendantIds(child, covered);
  }
}

export function removeOrdersById(orders: SchwabOrder[], ids: ReadonlySet<number>): SchwabOrder[] {
  const strip = (order: SchwabOrder): SchwabOrder | null => {
    const id = asOrderId(order.orderId);
    if (id != null && ids.has(id)) return null;
    const children = (order.childOrderStrategies ?? [])
      .map(strip)
      .filter((child): child is SchwabOrder => child != null);
    return { ...order, childOrderStrategies: children };
  };
  return orders.map(strip).filter((order): order is SchwabOrder => order != null);
}

export function orderMatchesAction(order: NormalizedOrder, action: BulkAction): boolean {
  if (action === "ALL") return true;
  if (action === "BUY" || action === "SELL") {
    const instructions = order.instructions.map((instruction) => instruction.toUpperCase());
    const set = action === "BUY" ? BUY_INSTRUCTIONS : SELL_INSTRUCTIONS;
    return instructions.some((instruction) => set.has(instruction));
  }
  return order.legs.some((leg) => leg.openClose === action);
}

/**
 * Explains why a side button included a multi-leg or strategy order.
 * Null when the order is a single matching leg and the action is obvious.
 */
export function matchNote(order: NormalizedOrder, action: BulkAction): string | null {
  const whole =
    order.isMultiLeg || order.isStrategy || order.instructions.length > 1 || order.childOrderIds.length > 0;
  if (!whole && action === "ALL") return null;
  if (action === "ALL") {
    if (order.childOrderIds.length > 0) {
      return `One cancel is sent for order ${order.orderId}. Child orders ${order.childOrderIds.join(", ")} are part of this strategy and are not cancelled separately.`;
    }
    if (order.isMultiLeg) return "Multi-leg order. The whole order is cancelled, not one leg.";
    return null;
  }
  const matchedLegs = legsForAction(order, action);
  const matched = unique(matchedLegs.map((leg) => leg.instruction).filter((instruction) => instruction !== "UNKNOWN"));
  const others = unique(
    order.legs
      .filter((leg) => !matchedLegs.includes(leg))
      .map((leg) => leg.instruction)
      .filter((instruction) => instruction !== "UNKNOWN" && !matched.includes(instruction)),
  );
  if (!whole && others.length === 0) return null;
  const matchedText = matched.join(", ") || action;
  const extra = others.length > 0 ? `, which also includes ${others.join(", ")}` : "";
  const child =
    order.childOrderIds.length > 0
      ? ` One cancel is sent for order ${order.orderId}; child orders ${order.childOrderIds.join(", ")} go with it.`
      : "";
  return `Included because a leg is ${matchedText}. The entire order is cancelled${extra}.${child}`;
}

export function matchesFilters(order: NormalizedOrder, filters: OrderFilters): boolean {
  if (
    filters.minValue != null &&
    filters.maxValue != null &&
    filters.minValue > filters.maxValue
  ) {
    return false;
  }
  if (filters.instructions.length > 0) {
    const wanted = new Set(filters.instructions.map((instruction) => instruction.toUpperCase()));
    const hit = order.legs.some((leg) => legMatchesInstruction(leg, wanted));
    if (!hit) return false;
  }
  const bounded = filters.minValue != null || filters.maxValue != null;
  if (!bounded) return true;
  const amount = order.value.amount;
  if (amount == null) return filters.includeUnknownValue;
  if (filters.minValue != null && amount < filters.minValue) return false;
  if (filters.maxValue != null && amount > filters.maxValue) return false;
  return true;
}

export function applyFilters(orders: NormalizedOrder[], filters: OrderFilters): NormalizedOrder[] {
  return orders.filter((order) => matchesFilters(order, filters));
}

/**
 * Orders a bulk button would cancel.
 * `ticker` limits the set to orders whose underlyings include that symbol.
 * Duplicate account+order pairs are removed so a multi-underlying order is cancelled once.
 * The result is sorted by dollar value, largest first, unknowns last.
 */
export function selectForBulk(
  orders: NormalizedOrder[],
  action: BulkAction,
  filters: OrderFilters,
  ticker?: string,
): NormalizedOrder[] {
  const seen = new Set<string>();
  const selected: NormalizedOrder[] = [];
  for (const order of orders) {
    if (ticker && !order.underlyingSymbols.includes(ticker)) continue;
    if (!matchesFilters(order, filters)) continue;
    if (!orderMatchesAction(order, action)) continue;
    const key = `${order.accountHash}:${order.orderId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    selected.push(order);
  }
  selected.sort(compareOrders);
  return selected;
}

/** Largest known dollar value first. Unknown values sort last. Ties break by symbol, then order id. */
export function compareOrders(a: NormalizedOrder, b: NormalizedOrder): number {
  const av = a.value.amount;
  const bv = b.value.amount;
  if (av == null && bv != null) return 1;
  if (av != null && bv == null) return -1;
  if (av != null && bv != null && av !== bv) return bv - av;
  const symbolA = a.underlyingSymbols[0] ?? "";
  const symbolB = b.underlyingSymbols[0] ?? "";
  const bySymbol = symbolA.localeCompare(symbolB);
  if (bySymbol !== 0) return bySymbol;
  return a.orderId - b.orderId;
}

/** Tickers for grouping. An order with no readable symbol still lands in UNKNOWN, not out of the list. */
export function tickersForOrder(order: NormalizedOrder): string[] {
  const named = order.underlyingSymbols.map((symbol) => symbol.trim().toUpperCase()).filter((symbol) => symbol && symbol !== "UNKNOWN");
  if (named.length > 0) return [...new Set(named)];
  const fromLegs = order.legs
    .map((leg) => {
      const underlying = leg.underlying.trim().toUpperCase();
      if (underlying && underlying !== "UNKNOWN") return underlying;
      return leg.symbol.trim().toUpperCase();
    })
    .filter((symbol) => symbol && symbol !== "UNKNOWN");
  if (fromLegs.length > 0) return [...new Set(fromLegs)];
  return ["UNKNOWN"];
}

export function groupByUnderlying(orders: NormalizedOrder[]): TickerGroup[] {
  const map = new Map<string, NormalizedOrder[]>();
  for (const order of orders) {
    const symbols = tickersForOrder(order);
    for (const symbol of symbols) {
      const list = map.get(symbol);
      if (list) list.push(order);
      else map.set(symbol, [order]);
    }
  }
  const groups: TickerGroup[] = [];
  for (const [symbol, list] of map) {
    const sorted = [...list].sort(compareOrders);
    let totalKnownValue = 0;
    let unknownCount = 0;
    for (const order of sorted) {
      if (order.value.amount == null) unknownCount += 1;
      else totalKnownValue = roundCents(totalKnownValue + order.value.amount);
    }
    groups.push({ symbol, orders: sorted, totalKnownValue, unknownCount });
  }
  groups.sort((a, b) => {
    if (a.totalKnownValue !== b.totalKnownValue) return b.totalKnownValue - a.totalKnownValue;
    return a.symbol.localeCompare(b.symbol);
  });
  return groups;
}

export function sumKnownValue(orders: NormalizedOrder[]): { total: number; unknown: number } {
  let total = 0;
  let unknown = 0;
  for (const order of orders) {
    if (order.value.amount == null) unknown += 1;
    else total = roundCents(total + order.value.amount);
  }
  return { total, unknown };
}

function toNormalized(
  order: SchwabOrder,
  account: AccountContext,
  quotes: QuoteMap,
  positions: PositionBook | null,
): NormalizedOrder {
  const orderId = asOrderId(order.orderId);
  if (orderId == null) throw new Error("toNormalized requires an order id");
  const legs = collectLegs(order, positions);
  const instructions = unique(
    legs.map((leg) => leg.instruction).filter((instruction) => instruction !== "UNKNOWN"),
  );
  const underlyings = unique(legs.map((leg) => leg.underlying).filter((symbol) => symbol !== "UNKNOWN"));
  const complex = (order.complexOrderStrategyType ?? "").toUpperCase();
  const strategy = (order.orderStrategyType ?? "").toUpperCase();
  const ownLegCount = order.orderLegCollection?.length ?? 0;
  const isMultiLeg = ownLegCount > 1 || (complex !== "" && complex !== "NONE");
  const isStrategy = (order.childOrderStrategies?.length ?? 0) > 0 || STRATEGY_TYPES.has(strategy);
  const children = (order.childOrderStrategies ?? []).map(summarizeChild);
  const childOrderIds = collectOrderIds(order.childOrderStrategies ?? []);
  const description = describeOrder(order);
  return {
    orderId,
    accountHash: account.accountHash,
    accountLabel: account.accountLabel,
    status: (order.status ?? "").toUpperCase(),
    orderType: (order.orderType ?? "").toUpperCase(),
    duration: (order.duration ?? "").toUpperCase(),
    session: (order.session ?? "").toUpperCase(),
    orderStrategyType: strategy,
    complexOrderStrategyType: complex,
    price: asNumber(order.price),
    stopPrice: asNumber(order.stopPrice),
    quantity: asNumber(order.quantity) ?? remainingQuantity(order),
    remainingQuantity: remainingQuantity(order),
    filledQuantity: asNumber(order.filledQuantity) ?? 0,
    enteredTime: order.enteredTime ?? null,
    legs,
    instructions,
    underlyingSymbols: underlyings.length > 0 ? underlyings : ["UNKNOWN"],
    isMultiLeg,
    isStrategy,
    strategyLabel: labelFor(strategy, complex, isMultiLeg, isStrategy),
    description,
    trail: formatTrailingStop(order),
    children,
    childOrderIds,
    value: computeOrderValue(order, quotes),
  };
}

function labelFor(
  strategy: string,
  complex: string,
  isMultiLeg: boolean,
  isStrategy: boolean,
): string | null {
  if (strategy && strategy !== "SINGLE" && strategy !== "NONE") return strategy;
  if (complex && complex !== "NONE") return complex;
  if (isMultiLeg) return "MULTI-LEG";
  if (isStrategy) return "STRATEGY";
  return null;
}

function collectLegs(order: SchwabOrder, positions: PositionBook | null): NormalizedLeg[] {
  const own = (order.orderLegCollection ?? []).map((leg) => normalizeLeg(leg, positions));
  const nested = (order.childOrderStrategies ?? []).flatMap((child) => collectLegs(child, positions));
  return [...own, ...nested];
}

function normalizeLeg(leg: SchwabOrderLeg, positions: PositionBook | null): NormalizedLeg {
  const instruction = leg.instruction?.trim().toUpperCase() || "UNKNOWN";
  const quantity = asNumber(leg.quantity) ?? 0;
  const symbol = leg.instrument?.symbol?.trim() || "UNKNOWN";
  const assetType = (leg.instrument?.assetType ?? leg.orderLegType ?? "").toUpperCase();
  const positionEffect = leg.positionEffect ? leg.positionEffect.toUpperCase() : null;
  return {
    instruction,
    quantity,
    symbol,
    assetType,
    underlying: underlyingFromInstrument(leg.instrument, leg.orderLegType),
    positionEffect,
    openClose: classifyLegOpenClose({ instruction, positionEffect, symbol }, positions),
  };
}

function summarizeChild(order: SchwabOrder): ChildSummary {
  const legs = collectLegs(order, null);
  const instructions = unique(
    legs.map((leg) => leg.instruction).filter((instruction) => instruction !== "UNKNOWN"),
  );
  return {
    orderId: asOrderId(order.orderId),
    status: (order.status ?? "").toUpperCase(),
    orderType: (order.orderType ?? order.orderStrategyType ?? "").toUpperCase(),
    price: asNumber(order.price),
    stopPrice: asNumber(order.stopPrice),
    instructions,
    description: describeOrder(order),
    detail: composeChildDetail(order),
  };
}

function composeChildDetail(order: SchwabOrder): string | null {
  const own = formatChildDetail(order);
  const nested = descendantTrails(order).filter((line) => !own?.includes(line));
  const parts = [own, ...nested].filter((part): part is string => part != null && part !== "");
  return parts.length > 0 ? parts.join(" · ") : null;
}

function descendantTrails(order: SchwabOrder): string[] {
  const lines: string[] = [];
  const walk = (child: SchwabOrder) => {
    const trail = formatTrailingStop(child);
    if (trail) lines.push(trail);
    for (const grand of child.childOrderStrategies ?? []) walk(grand);
  };
  for (const child of order.childOrderStrategies ?? []) walk(child);
  return lines;
}

function describeOrder(order: SchwabOrder): string {
  const own = (order.orderLegCollection ?? []).map((leg) => normalizeLeg(leg, null));
  if (own.length > 0) return own.map(legText).join(" · ");
  const childTexts = (order.childOrderStrategies ?? []).map(describeOrder).filter(Boolean);
  return childTexts.join(" / ");
}

function legText(leg: NormalizedLeg): string {
  return `${leg.instruction} ${formatQty(leg.quantity)} ${leg.symbol}`;
}

function collectOrderIds(orders: SchwabOrder[]): number[] {
  const ids: number[] = [];
  const walk = (order: SchwabOrder) => {
    const id = asOrderId(order.orderId);
    if (id != null) ids.push(id);
    for (const child of order.childOrderStrategies ?? []) walk(child);
  };
  for (const order of orders) walk(order);
  return uniqueNumbers(ids);
}

function legsForAction(order: NormalizedOrder, action: BulkAction): NormalizedLeg[] {
  if (action === "ALL") return order.legs;
  if (action === "BUY" || action === "SELL") {
    return order.legs.filter((leg) => instructionMatches(leg.instruction, action));
  }
  return order.legs.filter((leg) => leg.openClose === action);
}

function legMatchesInstruction(leg: NormalizedLeg, wanted: ReadonlySet<string>): boolean {
  if (wanted.has(leg.instruction.toUpperCase())) return true;
  return leg.openClose != null && leg.openClose !== "UNKNOWN" && wanted.has(leg.openClose);
}

function instructionMatches(instruction: string, action: BulkAction): boolean {
  if (action === "ALL") return true;
  if (action === "BUY") return BUY_INSTRUCTIONS.has(instruction);
  if (action === "SELL") return SELL_INSTRUCTIONS.has(instruction);
  return instruction === action;
}

function aggregateChildValues(order: SchwabOrder, children: SchwabOrder[], quotes: QuoteMap): OrderValue {
  if (children.length === 0) return unknownValue(1);
  const childValues = children.map((child) => computeOrderValue(child, quotes));
  if (childValues.some((value) => value.amount == null)) return unknownValue(1);
  const amounts = childValues.map((value) => value.amount as number);
  const estimated = childValues.some((value) => value.estimated);
  const strategy = (order.orderStrategyType ?? "").toUpperCase();
  if (strategy === "OCO") {
    return {
      amount: roundCents(Math.max(...amounts)),
      source: "strategy-oco-max",
      multiplier: 1,
      estimated,
    };
  }
  return {
    amount: roundCents(amounts.reduce((sum, amount) => sum + amount, 0)),
    source: "strategy-sum",
    multiplier: 1,
    estimated: true,
  };
}

function computeOwnLegValue(order: SchwabOrder, quotes: QuoteMap): OrderValue {
  const legs = order.orderLegCollection ?? [];
  const multiplierInfo = classifyMultiplier(legs);
  const quantity = remainingQuantity(order);
  const orderType = (order.orderType ?? "").toUpperCase();
  const price = asNumber(order.price);
  const stop = asNumber(order.stopPrice);

  // A covered call (or any equity+option package) is not safe to price as
  // quantity × package limit × 100. Price each leg from a quote, or leave it unknown.
  if (multiplierInfo.mixed) {
    return valueFromLegQuotes(legs, quotes, quantity) ?? unknownValue(1);
  }

  if (NET_PRICE_TYPES.has(orderType)) {
    if (orderType === "NET_ZERO" || price === 0) {
      return { amount: 0, source: "net", multiplier: multiplierInfo.multiplier, estimated: false };
    }
    if (price != null && Math.abs(price) > 0) {
      return priced(quantity, Math.abs(price), multiplierInfo.multiplier, "net", false);
    }
  }

  if (LIMIT_PRICE_TYPES.has(orderType) && isPositive(price)) {
    return priced(quantity, price, multiplierInfo.multiplier, "limit", false);
  }

  if (
    (STOP_PRICE_TYPES.has(orderType) || orderType === "STOP_LIMIT" || orderType === "TRAILING_STOP_LIMIT") &&
    isPositive(stop) &&
    !isPositive(price)
  ) {
    return priced(quantity, stop, multiplierInfo.multiplier, "stop", true);
  }

  if (STOP_PRICE_TYPES.has(orderType) && isPositive(stop)) {
    return priced(quantity, stop, multiplierInfo.multiplier, "stop", true);
  }

  // A positive price on an unspecified non-market type is treated as a limit.
  // MARKET and MARKET_ON_CLOSE ignore a stray price field and use a quote.
  if (!MARKET_LIKE_TYPES.has(orderType) && !NET_PRICE_TYPES.has(orderType) && isPositive(price)) {
    return priced(quantity, price, multiplierInfo.multiplier, "limit", false);
  }

  return valueFromLegQuotes(legs, quotes, quantity) ?? unknownValue(multiplierInfo.multiplier);
}

function hasUsableOwnPrice(order: SchwabOrder): boolean {
  const orderType = (order.orderType ?? "").toUpperCase();
  const price = asNumber(order.price);
  const stop = asNumber(order.stopPrice);
  if (NET_PRICE_TYPES.has(orderType)) {
    if (orderType === "NET_ZERO" || price === 0) return true;
    return price != null && Math.abs(price) > 0;
  }
  if (LIMIT_PRICE_TYPES.has(orderType) && isPositive(price)) return true;
  if (STOP_PRICE_TYPES.has(orderType) && isPositive(stop)) return true;
  if ((orderType === "STOP_LIMIT" || orderType === "TRAILING_STOP_LIMIT") && (isPositive(price) || isPositive(stop))) {
    return true;
  }
  if (!MARKET_LIKE_TYPES.has(orderType) && isPositive(price)) return true;
  return false;
}

function valueFromLegQuotes(
  legs: SchwabOrderLeg[],
  quotes: QuoteMap,
  orderQuantityFallback: number,
): OrderValue | null {
  if (legs.length === 0) return null;
  let sum = 0;
  for (const leg of legs) {
    const mark = quoteForSymbol(leg.instrument?.symbol, quotes);
    if (mark == null) return null;
    const quantity = asNumber(leg.quantity);
    const qty = quantity == null ? (legs.length === 1 ? orderQuantityFallback : null) : quantity;
    if (qty == null) return null;
    sum += Math.abs(qty * mark * legMultiplier(leg));
  }
  const multiplier = legs.length === 1 ? legMultiplier(legs[0] as SchwabOrderLeg) : 1;
  return {
    amount: roundCents(sum),
    source: "quote",
    multiplier,
    estimated: true,
  };
}

function classifyMultiplier(legs: SchwabOrderLeg[]): { multiplier: number; mixed: boolean } {
  if (legs.length === 0) return { multiplier: 1, mixed: false };
  const assets = legs.map((leg) => (leg.instrument?.assetType ?? leg.orderLegType ?? "EQUITY").toUpperCase());
  const hasOption = assets.some((asset) => asset === "OPTION");
  const hasOther = assets.some((asset) => asset !== "OPTION");
  if (hasOption && hasOther) return { multiplier: 1, mixed: true };
  if (hasOption) {
    const found = legs
      .map((leg) => asNumber(leg.instrument?.optionMultiplier))
      .find((value) => value != null && value > 0);
    return { multiplier: found ?? 100, mixed: false };
  }
  const found = legs
    .map((leg) => asNumber(leg.instrument?.multiplier))
    .find((value) => value != null && value > 0);
  return { multiplier: found ?? 1, mixed: false };
}

function legMultiplier(leg: SchwabOrderLeg): number {
  const asset = (leg.instrument?.assetType ?? leg.orderLegType ?? "").toUpperCase();
  const optionMultiplier = asNumber(leg.instrument?.optionMultiplier);
  const multiplier = asNumber(leg.instrument?.multiplier);
  if (asset === "OPTION") {
    if (optionMultiplier != null && optionMultiplier > 0) return optionMultiplier;
    return 100;
  }
  if (multiplier != null && multiplier > 0) return multiplier;
  return 1;
}

function priced(
  quantity: number,
  price: number,
  multiplier: number,
  source: OrderValue["source"],
  estimated: boolean,
): OrderValue {
  return {
    amount: roundCents(quantity * price * multiplier),
    source,
    multiplier,
    estimated,
  };
}

function unknownValue(multiplier: number): OrderValue {
  return { amount: null, source: "unknown", multiplier, estimated: false };
}

export function asNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function isPositive(value: number | null): value is number {
  return value != null && value > 0;
}

function roundCents(amount: number): number {
  return Math.round((amount + Number.EPSILON) * 100) / 100;
}

function formatQty(value: number): string {
  if (Number.isInteger(value)) return String(value);
  return String(roundCents(value));
}

function unique(values: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const value of values) {
    if (!value || seen.has(value)) continue;
    seen.add(value);
    out.push(value);
  }
  return out;
}

function uniqueNumbers(values: number[]): number[] {
  const out: number[] = [];
  const seen = new Set<number>();
  for (const value of values) {
    if (seen.has(value)) continue;
    seen.add(value);
    out.push(value);
  }
  return out;
}
