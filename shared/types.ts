/** Schwab Trader API shapes we read. Field names follow the Accounts and Trading OpenAPI schema. */

export interface SchwabInstrument {
  assetType?: string;
  cusip?: string;
  symbol?: string;
  description?: string;
  underlyingSymbol?: string;
  putCall?: string;
  /** Present on account option instruments. Standard equity options are 100. */
  optionMultiplier?: number;
  /** Present on some non-equity instruments (for example futures). */
  multiplier?: number;
}

export interface SchwabOrderLeg {
  orderLegType?: string;
  legId?: number;
  instrument?: SchwabInstrument;
  instruction?: string;
  positionEffect?: string;
  quantity?: number;
}

/**
 * Order object returned by GET /trader/v1/accounts/{accountNumber}/orders
 * and nested under childOrderStrategies. `accountNumber` in the path is the
 * encrypted hash from /accounts/accountNumbers, not this field.
 */
export interface SchwabOrder {
  session?: string;
  duration?: string;
  orderType?: string;
  complexOrderStrategyType?: string;
  quantity?: number;
  filledQuantity?: number;
  remainingQuantity?: number;
  price?: number | string;
  stopPrice?: number | string;
  /** Trailing stop: distance from the link basis. VALUE is dollars, PERCENT, or TICK. */
  stopPriceOffset?: number | string;
  stopPriceLinkType?: string;
  stopPriceLinkBasis?: string;
  /** STANDARD, BID, ASK, LAST, or MARK. Which quote fires the stop. */
  stopType?: string;
  activationPrice?: number | string;
  /** Trailing stop limit: offset of the limit from its link basis. */
  priceOffset?: number | string;
  priceLinkType?: string;
  priceLinkBasis?: string;
  orderLegCollection?: SchwabOrderLeg[];
  orderStrategyType?: string;
  orderId?: number | string;
  cancelable?: boolean;
  editable?: boolean;
  status?: string;
  enteredTime?: string;
  closeTime?: string;
  statusDescription?: string;
  accountNumber?: number | string;
  childOrderStrategies?: SchwabOrder[];
}

export interface AccountContext {
  accountHash: string;
  accountLabel: string;
}

export interface AccountSummary {
  hashValue: string;
  /** Masked account number, for example ••••1234. */
  label: string;
  /** Schwab securitiesAccount.type, such as MARGIN or CASH, when the account payload included it. */
  type?: string | null;
  /** Nickname from the account payload, when Schwab sent one. */
  nickname?: string | null;
}

export type QuoteMap = Record<string, number>;

export type ValueSource =
  | "limit"
  | "stop"
  | "net"
  | "quote"
  | "strategy-oco-max"
  | "strategy-sum"
  | "unknown";

export interface OrderValue {
  /** Absolute dollar exposure, or null when it cannot be priced. Rounded to cents. */
  amount: number | null;
  source: ValueSource;
  /**
   * Contract multiplier applied to a single package price.
   * 1 when the amount already includes per-leg multipliers (quote sums, strategy rollups).
   */
  multiplier: number;
  estimated: boolean;
}

/**
 * Buy/sell to open or to close. UNKNOWN means the leg is a buy or sell
 * whose open/close could not be decided. Null on the leg means it is not
 * a buy or a sell.
 */
export type OpenClose = "BUY_TO_OPEN" | "BUY_TO_CLOSE" | "SELL_TO_OPEN" | "SELL_TO_CLOSE" | "UNKNOWN";

export interface NormalizedLeg {
  instruction: string;
  quantity: number;
  symbol: string;
  assetType: string;
  underlying: string;
  positionEffect: string | null;
  openClose: OpenClose | null;
}

export interface ChildSummary {
  orderId: number | null;
  status: string;
  orderType: string;
  price: number | null;
  stopPrice: number | null;
  instructions: string[];
  description: string;
  /** Order type, limit/stop, and trail line. Null when the child has none of those. */
  detail: string | null;
}

/** One Schwab order id we would DELETE. Strategy children are attached, not separate rows. */
export interface NormalizedOrder {
  orderId: number;
  accountHash: string;
  accountLabel: string;
  status: string;
  orderType: string;
  duration: string;
  session: string;
  orderStrategyType: string;
  complexOrderStrategyType: string;
  price: number | null;
  stopPrice: number | null;
  quantity: number;
  remainingQuantity: number;
  filledQuantity: number;
  enteredTime: string | null;
  legs: NormalizedLeg[];
  /** Unique instructions across this order and descendant strategy orders. */
  instructions: string[];
  underlyingSymbols: string[];
  isMultiLeg: boolean;
  isStrategy: boolean;
  strategyLabel: string | null;
  description: string;
  /** Trail line when this order itself is a trailing stop. Null otherwise. */
  trail: string | null;
  children: ChildSummary[];
  /** Descendant order ids cancelled as part of this parent, not via their own DELETE. */
  childOrderIds: number[];
  value: OrderValue;
}

export interface OrderFilters {
  /**
   * Empty means every instruction.
   * Otherwise an order matches when any of its instructions is in the list (OR).
   */
  instructions: string[];
  minValue: number | null;
  maxValue: number | null;
  /**
   * When min or max is set, unknown-value orders are excluded unless this is true.
   * Ignored when both bounds are empty.
   */
  includeUnknownValue: boolean;
}

export const EMPTY_FILTERS: OrderFilters = {
  instructions: [],
  minValue: null,
  maxValue: null,
  includeUnknownValue: false,
};

export const BULK_ACTIONS = [
  "ALL",
  "BUY",
  "SELL",
  "BUY_TO_OPEN",
  "BUY_TO_CLOSE",
  "SELL_TO_OPEN",
  "SELL_TO_CLOSE",
] as const;

export type BulkAction = (typeof BULK_ACTIONS)[number];

export const ACTION_LABELS: Record<BulkAction, string> = {
  ALL: "Cancel ALL open orders",
  BUY: "Cancel ALL buy orders",
  SELL: "Cancel ALL sell orders",
  BUY_TO_OPEN: "Cancel ALL buy-to-open",
  BUY_TO_CLOSE: "Cancel ALL buy-to-close",
  SELL_TO_OPEN: "Cancel ALL sell-to-open",
  SELL_TO_CLOSE: "Cancel ALL sell-to-close",
};

export const ACTION_SHORT: Record<BulkAction, string> = {
  ALL: "All",
  BUY: "Buys",
  SELL: "Sells",
  BUY_TO_OPEN: "BTO",
  BUY_TO_CLOSE: "BTC",
  SELL_TO_OPEN: "STO",
  SELL_TO_CLOSE: "STC",
};

export const INSTRUCTION_FILTERS = [
  "BUY",
  "SELL",
  "SELL_SHORT",
  "SELL_SHORT_EXEMPT",
  "BUY_TO_COVER",
  "BUY_TO_OPEN",
  "BUY_TO_CLOSE",
  "SELL_TO_OPEN",
  "SELL_TO_CLOSE",
  "EXCHANGE",
] as const;

export type InstructionFilter = (typeof INSTRUCTION_FILTERS)[number];

/** Equity and option instructions that the Buys button includes. */
export const BUY_INSTRUCTIONS = new Set([
  "BUY",
  "BUY_TO_OPEN",
  "BUY_TO_CLOSE",
  "BUY_TO_COVER",
]);

/** Equity and option instructions that the Sells button includes. */
export const SELL_INSTRUCTIONS = new Set([
  "SELL",
  "SELL_SHORT",
  "SELL_SHORT_EXEMPT",
  "SELL_TO_OPEN",
  "SELL_TO_CLOSE",
]);

export interface TickerGroup {
  symbol: string;
  orders: NormalizedOrder[];
  totalKnownValue: number;
  unknownCount: number;
}
