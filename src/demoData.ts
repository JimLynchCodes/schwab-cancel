import type { PositionBook } from "../shared/openClose";
import { extractCancelTargets, removeOrdersById } from "../shared/orders";
import type { AccountSummary, NormalizedOrder, SchwabOrder, SchwabOrderLeg } from "../shared/types";

export const demoAccounts: AccountSummary[] = [
  { hashValue: "demo-brokerage", label: "••••4821", type: "MARGIN", nickname: "Brokerage" },
  { hashValue: "demo-ira", label: "••••9094", type: "IRA", nickname: "Retirement" },
];

export const demoQuotes: Record<string, number> = {
  AAPL: 228.42,
  "AAPL  260116C00240000": 6.4,
  QQQ: 512.3,
};

const brokerage = demoAccounts[0]!;
const ira = demoAccounts[1]!;

function equity(args: {
  id: number;
  symbol: string;
  instruction: string;
  quantity: number;
  remaining?: number;
  filled?: number;
  price?: number;
  stop?: number;
  type?: string;
  status?: string;
  cancelable?: boolean;
  duration?: string;
  entered?: string;
  strategy?: string;
  effect?: string;
  children?: SchwabOrder[];
}): SchwabOrder {
  return {
    orderId: args.id,
    status: args.status ?? "WORKING",
    cancelable: args.cancelable ?? true,
    orderType: args.type ?? "LIMIT",
    orderStrategyType: args.strategy ?? "SINGLE",
    duration: args.duration ?? "DAY",
    session: "NORMAL",
    quantity: args.quantity,
    filledQuantity: args.filled ?? 0,
    remainingQuantity: args.remaining ?? args.quantity,
    price: args.price,
    stopPrice: args.stop,
    enteredTime: args.entered ?? "2026-12-12T14:05:00.000Z",
    orderLegCollection: [stockLeg(args.instruction, args.quantity, args.symbol, "EQUITY", args.effect)],
    childOrderStrategies: args.children ?? [],
  };
}

function stockLeg(
  instruction: string,
  quantity: number,
  symbol: string,
  assetType = "EQUITY",
  positionEffect?: string,
): SchwabOrderLeg {
  return {
    instruction,
    quantity,
    orderLegType: assetType,
    ...(positionEffect ? { positionEffect } : {}),
    instrument: { assetType, symbol },
  };
}

function trailChild(args: {
  id: number;
  offset: number;
  linkType: string;
  basis: string;
  type?: string;
  stopType?: string;
  stopPrice?: number;
  activationPrice?: number;
  price?: number;
  priceOffset?: number;
  priceLinkType?: string;
  priceLinkBasis?: string;
}): SchwabOrder {
  return {
    orderId: args.id,
    status: "AWAITING_PARENT_ORDER",
    cancelable: true,
    orderType: args.type ?? "TRAILING_STOP",
    orderStrategyType: "SINGLE",
    duration: "GOOD_TILL_CANCEL",
    session: "NORMAL",
    quantity: 1,
    remainingQuantity: 1,
    stopPriceOffset: args.offset,
    stopPriceLinkType: args.linkType,
    stopPriceLinkBasis: args.basis,
    stopType: args.stopType,
    stopPrice: args.stopPrice,
    activationPrice: args.activationPrice,
    price: args.price,
    priceOffset: args.priceOffset,
    priceLinkType: args.priceLinkType,
    priceLinkBasis: args.priceLinkBasis,
    orderLegCollection: [stockLeg("SELL", 1, "SKHY", "EQUITY", "CLOSING")],
  };
}

function optionLeg(
  instruction: string,
  quantity: number,
  symbol: string,
  underlying?: string,
): SchwabOrderLeg {
  return {
    instruction,
    quantity,
    orderLegType: "OPTION",
    positionEffect: instruction.endsWith("OPEN") ? "OPENING" : "CLOSING",
    instrument: {
      assetType: "OPTION",
      symbol,
      ...(underlying ? { underlyingSymbol: underlying } : {}),
      putCall: symbol.replace(/\s+/g, "").includes("P") ? "PUT" : "CALL",
    },
  };
}

const brokerageOrders: SchwabOrder[] = [
  equity({
    id: 1001,
    symbol: "AAPL",
    instruction: "BUY",
    effect: "OPENING",
    quantity: 200,
    price: 190.5,
    entered: "2026-12-12T13:41:00.000Z",
  }),
  equity({
    id: 1002,
    symbol: "AAPL",
    instruction: "SELL",
    effect: "CLOSING",
    quantity: 100,
    remaining: 80,
    filled: 20,
    price: 210,
    duration: "GOOD_TILL_CANCEL",
    entered: "2026-12-10T15:12:00.000Z",
  }),
  equity({
    id: 1003,
    symbol: "AAPL",
    instruction: "SELL_SHORT",
    quantity: 25,
    price: 198.4,
    entered: "2026-12-12T14:22:00.000Z",
  }),
  equity({
    id: 1004,
    symbol: "NVDA",
    instruction: "BUY_TO_COVER",
    quantity: 15,
    price: 875,
    entered: "2026-12-12T12:02:00.000Z",
  }),
  {
    orderId: 1005,
    status: "WORKING",
    cancelable: true,
    orderType: "LIMIT",
    orderStrategyType: "SINGLE",
    duration: "DAY",
    session: "NORMAL",
    quantity: 10,
    remainingQuantity: 10,
    price: 4.65,
    enteredTime: "2026-12-12T14:11:00.000Z",
    orderLegCollection: [optionLeg("BUY_TO_OPEN", 10, "SPY   260320C00580000", "SPY")],
  },
  {
    orderId: 1006,
    status: "WORKING",
    cancelable: true,
    orderType: "LIMIT",
    orderStrategyType: "SINGLE",
    duration: "DAY",
    session: "NORMAL",
    quantity: 6,
    remainingQuantity: 6,
    price: 2.15,
    enteredTime: "2026-12-12T11:48:00.000Z",
    orderLegCollection: [optionLeg("SELL_TO_CLOSE", 6, "SPY   260320P00520000", "SPY")],
  },
  {
    orderId: 1007,
    status: "WORKING",
    cancelable: true,
    orderType: "LIMIT",
    orderStrategyType: "SINGLE",
    duration: "GOOD_TILL_CANCEL",
    session: "NORMAL",
    quantity: 4,
    remainingQuantity: 4,
    price: 1.4,
    enteredTime: "2026-12-11T18:05:00.000Z",
    orderLegCollection: [optionLeg("SELL_TO_OPEN", 4, "SPY   260320C00620000", "SPY")],
  },
  {
    orderId: 1008,
    status: "WORKING",
    cancelable: true,
    orderType: "LIMIT",
    orderStrategyType: "SINGLE",
    duration: "DAY",
    session: "NORMAL",
    quantity: 2,
    remainingQuantity: 2,
    price: 0.95,
    enteredTime: "2026-12-12T14:30:00.000Z",
    orderLegCollection: [optionLeg("BUY_TO_CLOSE", 2, "SPY   260320P00480000")],
  },
  {
    orderId: 1009,
    status: "WORKING",
    cancelable: true,
    orderType: "NET_DEBIT",
    orderStrategyType: "SINGLE",
    complexOrderStrategyType: "VERTICAL",
    duration: "DAY",
    session: "NORMAL",
    quantity: 8,
    remainingQuantity: 8,
    price: 2.35,
    enteredTime: "2026-12-12T13:55:00.000Z",
    orderLegCollection: [
      optionLeg("BUY_TO_OPEN", 8, "TSLA  260116C00400000", "TSLA"),
      optionLeg("SELL_TO_OPEN", 8, "TSLA  260116C00420000", "TSLA"),
    ],
  },
  equity({
    id: 1010,
    symbol: "QQQ",
    instruction: "BUY",
    effect: "AUTOMATIC",
    quantity: 40,
    type: "MARKET",
    price: undefined,
    entered: "2026-12-12T14:33:00.000Z",
  }),
  equity({
    id: 1011,
    symbol: "META",
    instruction: "SELL",
    quantity: 12,
    type: "MARKET",
    price: undefined,
    entered: "2026-12-12T14:34:00.000Z",
  }),
  {
    orderId: 1012,
    status: "WORKING",
    cancelable: true,
    orderStrategyType: "OCO",
    duration: "GOOD_TILL_CANCEL",
    session: "NORMAL",
    enteredTime: "2026-12-09T16:10:00.000Z",
    orderLegCollection: [],
    childOrderStrategies: [
      {
        orderId: 1013,
        status: "WORKING",
        cancelable: true,
        orderType: "LIMIT",
        orderStrategyType: "SINGLE",
        quantity: 50,
        remainingQuantity: 50,
        price: 430,
        orderLegCollection: [stockLeg("SELL", 50, "MSFT")],
      },
      {
        orderId: 1014,
        status: "WORKING",
        cancelable: true,
        orderType: "STOP",
        orderStrategyType: "SINGLE",
        quantity: 50,
        remainingQuantity: 50,
        stopPrice: 390,
        orderLegCollection: [stockLeg("SELL", 50, "MSFT")],
      },
    ],
  },
  {
    orderId: 1020,
    status: "WORKING",
    cancelable: true,
    orderType: "STOP",
    orderStrategyType: "TRIGGER",
    duration: "GOOD_TILL_CANCEL",
    session: "NORMAL",
    quantity: 30,
    remainingQuantity: 30,
    stopPrice: 215,
    enteredTime: "2026-12-08T14:00:00.000Z",
    orderLegCollection: [stockLeg("BUY", 30, "IWM")],
    childOrderStrategies: [
      {
        orderId: 1021,
        status: "AWAITING_PARENT_ORDER",
        cancelable: true,
        orderType: "LIMIT",
        orderStrategyType: "SINGLE",
        quantity: 30,
        remainingQuantity: 30,
        price: 240,
        orderLegCollection: [stockLeg("SELL", 30, "IWM")],
      },
    ],
  },
  equity({ id: 1030, symbol: "AAPL", instruction: "BUY", quantity: 10, price: 180, status: "FILLED", cancelable: false }),
  equity({ id: 1031, symbol: "AAPL", instruction: "SELL", quantity: 10, price: 200, status: "CANCELED", cancelable: false }),
  equity({ id: 1032, symbol: "NVDA", instruction: "BUY", quantity: 5, price: 900, status: "REJECTED", cancelable: false }),
  equity({ id: 1033, symbol: "AMD", instruction: "BUY", quantity: 5, price: 140, status: "EXPIRED", cancelable: false }),
  equity({ id: 1034, symbol: "AMD", instruction: "SELL", quantity: 5, price: 160, status: "PENDING_CANCEL", cancelable: true }),
  equity({ id: 1035, symbol: "AMD", instruction: "BUY", quantity: 5, price: 150, status: "REPLACED", cancelable: false }),
  equity({ id: 1036, symbol: "AMD", instruction: "BUY", quantity: 5, price: 151, status: "PENDING_REPLACE", cancelable: true }),
  equity({ id: 1037, symbol: "AMD", instruction: "SELL", quantity: 5, price: 170, status: "PENDING_RECALL", cancelable: true }),
  equity({ id: 1038, symbol: "AMD", instruction: "BUY", quantity: 5, price: 149, status: "UNKNOWN", cancelable: true }),
  equity({ id: 1040, symbol: "AMZN", instruction: "BUY", quantity: 10, price: 190, status: "QUEUED" }),
  equity({
    id: 1041,
    symbol: "GOOGL",
    instruction: "BUY",
    quantity: 12,
    type: "STOP",
    price: undefined,
    stop: 165,
    status: "PENDING_ACTIVATION",
  }),
  equity({ id: 1042, symbol: "DIS", instruction: "BUY", quantity: 40, price: 95, status: "AWAITING_RELEASE_TIME" }),
  {
    orderId: 1050,
    status: "WORKING",
    cancelable: true,
    orderType: "NET_CREDIT",
    orderStrategyType: "SINGLE",
    complexOrderStrategyType: "IRON_CONDOR",
    duration: "DAY",
    session: "NORMAL",
    quantity: 3,
    remainingQuantity: 3,
    price: 1.8,
    enteredTime: "2026-12-12T13:20:00.000Z",
    orderLegCollection: [
      optionLeg("SELL_TO_OPEN", 3, "QQQ   260320P00480000", "QQQ"),
      optionLeg("BUY_TO_OPEN", 3, "QQQ   260320P00460000", "QQQ"),
      optionLeg("SELL_TO_OPEN", 3, "QQQ   260320C00540000", "QQQ"),
      optionLeg("BUY_TO_OPEN", 3, "QQQ   260320C00560000", "QQQ"),
    ],
  },
  {
    orderId: 1060,
    status: "WORKING",
    cancelable: true,
    orderType: "LIMIT",
    orderStrategyType: "SINGLE",
    complexOrderStrategyType: "COVERED",
    duration: "DAY",
    session: "NORMAL",
    quantity: 1,
    remainingQuantity: 1,
    price: 185,
    enteredTime: "2026-12-12T10:15:00.000Z",
    orderLegCollection: [
      stockLeg("BUY", 100, "AAPL"),
      optionLeg("SELL_TO_OPEN", 1, "AAPL  260116C00240000", "AAPL"),
    ],
  },
  equity({ id: 1070, symbol: "BAC", instruction: "BUY", quantity: 60, price: 38, status: "ACCEPTED" }),
  equity({ id: 1071, symbol: "F", instruction: "BUY", quantity: 20, price: 12, status: "NEW" }),
  equity({ id: 1072, symbol: "KO", instruction: "BUY", quantity: 15, price: 62, status: "PENDING_ACKNOWLEDGEMENT" }),
  equity({ id: 1073, symbol: "XOM", instruction: "BUY", quantity: 10, price: 110, status: "AWAITING_CONDITION" }),
  equity({ id: 1074, symbol: "CVX", instruction: "BUY", quantity: 8, price: 150, status: "AWAITING_STOP_CONDITION" }),
  equity({ id: 1075, symbol: "PFE", instruction: "SELL", quantity: 40, price: 25, status: "AWAITING_MANUAL_REVIEW" }),
  equity({ id: 1076, symbol: "WFC", instruction: "SELL", quantity: 30, price: 55, status: "AWAITING_UR_OUT" }),
  equity({ id: 1077, symbol: "JPM", instruction: "BUY", quantity: 5, price: 210, status: "AWAITING_PARENT_ORDER" }),
  equity({
    id: 1100,
    symbol: "IBM",
    instruction: "BUY",
    effect: "OPENING",
    quantity: 10,
    price: 140,
    duration: "GOOD_TILL_CANCEL",
    entered: "2026-05-27T14:00:00.000Z",
  }),
  {
    orderId: 1090,
    status: "WORKING",
    cancelable: true,
    orderType: "TRAILING_STOP",
    orderStrategyType: "TRIGGER",
    duration: "GOOD_TILL_CANCEL",
    session: "NORMAL",
    quantity: 5,
    remainingQuantity: 5,
    price: 18.25,
    enteredTime: "2026-12-09T12:40:00.000Z",
    orderLegCollection: [stockLeg("BUY", 5, "SKHY", "EQUITY", "OPENING")],
    childOrderStrategies: [
      trailChild({ id: 1091, offset: 0.5, linkType: "VALUE", basis: "LAST", stopType: "LAST", stopPrice: 123.45 }),
      trailChild({ id: 1092, offset: 5, linkType: "PERCENT", basis: "MARK" }),
      trailChild({ id: 1093, offset: 1, linkType: "VALUE", basis: "BID" }),
      trailChild({ id: 1094, offset: 2.5, linkType: "PERCENT", basis: "ASK", activationPrice: 20 }),
      trailChild({
        id: 1095,
        type: "TRAILING_STOP_LIMIT",
        offset: 0.75,
        linkType: "VALUE",
        basis: "LAST",
        priceOffset: 0.05,
        priceLinkType: "VALUE",
        priceLinkBasis: "MARK",
        price: 119.5,
      }),
    ],
  },
  {
    orderId: 2100,
    status: "FILLED",
    cancelable: false,
    orderType: "LIMIT",
    orderStrategyType: "TRIGGER",
    quantity: 100,
    filledQuantity: 100,
    remainingQuantity: 0,
    price: 22,
    orderLegCollection: [stockLeg("BUY", 100, "INTC")],
    childOrderStrategies: [
      equity({
        id: 1080,
        symbol: "INTC",
        instruction: "SELL",
        quantity: 100,
        price: 22,
        status: "WORKING",
        entered: "2026-12-12T14:40:00.000Z",
      }),
    ],
  },
];

const iraOrders: SchwabOrder[] = [
  equity({
    id: 2001,
    symbol: "AMD",
    instruction: "BUY",
    quantity: 100,
    price: 155,
    duration: "GOOD_TILL_CANCEL",
    entered: "2026-12-11T17:45:00.000Z",
  }),
  {
    orderId: 2002,
    status: "WORKING",
    cancelable: true,
    orderType: "LIMIT",
    orderStrategyType: "SINGLE",
    duration: "DAY",
    session: "NORMAL",
    quantity: 5,
    remainingQuantity: 5,
    price: 3.1,
    enteredTime: "2026-12-12T13:02:00.000Z",
    orderLegCollection: [optionLeg("SELL_TO_CLOSE", 5, "TSM   260320C00200000", "TSM")],
  },
  equity({
    id: 2003,
    symbol: "RIVN",
    instruction: "SELL_SHORT_EXEMPT",
    quantity: 10,
    price: 14,
    entered: "2026-12-12T09:30:00.000Z",
  }),
  {
    orderId: 2004,
    status: "WORKING",
    cancelable: true,
    orderType: "LIMIT",
    orderStrategyType: "SINGLE",
    duration: "DAY",
    session: "NORMAL",
    quantity: 1000,
    remainingQuantity: 1000,
    price: 1,
    enteredTime: "2026-12-12T12:12:00.000Z",
    orderLegCollection: [stockLeg("EXCHANGE", 1000, "SWVXX", "MUTUAL_FUND")],
  },
];

/**
 * Brokerage positions are loaded, so a plain BUY/SELL can be classified.
 * The IRA book is null on purpose: its plain BUY stays unknown open/close.
 */
export const demoPositions: Record<string, PositionBook | null> = {
  "demo-brokerage": {
    AAPL: { longQuantity: 300, shortQuantity: 0 },
    NVDA: { longQuantity: 0, shortQuantity: 40 },
    MSFT: { longQuantity: 50, shortQuantity: 0 },
    META: { longQuantity: 12, shortQuantity: 0 },
  },
  "demo-ira": null,
};

export interface DemoBook {
  account: AccountSummary;
  orders: NormalizedOrder[];
  error: string | null;
}

export function demoBooks(removedIds: ReadonlySet<number> = new Set()): DemoBook[] {
  const sources = [
    { account: brokerage, orders: brokerageOrders },
    { account: ira, orders: iraOrders },
  ];
  return sources.map((source) => ({
    account: source.account,
    error: null,
    orders: extractCancelTargets(
      removeOrdersById(source.orders, removedIds),
      { accountHash: source.account.hashValue, accountLabel: source.account.label },
      demoQuotes,
      demoPositions[source.account.hashValue] ?? null,
    ),
  }));
}

export function demoWorkingOrders(removedIds: ReadonlySet<number> = new Set()): NormalizedOrder[] {
  return demoBooks(removedIds).flatMap((book) => book.orders);
}
