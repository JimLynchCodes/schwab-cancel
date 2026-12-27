import { describe, expect, it } from "vitest";
import { EMPTY_FILTERS } from "./types";
import type { AccountContext, NormalizedOrder, OrderFilters, SchwabOrder, SchwabOrderLeg } from "./types";
import {
  applyFilters,
  compareOrders,
  computeOrderValue,
  extractCancelTargets,
  groupByUnderlying,
  isCancelableOrder,
  matchesFilters,
  NON_CANCELABLE_STATUSES,
  orderMatchesAction,
  remainingQuantity,
  removeOrdersById,
  selectForBulk,
  symbolsNeedingQuotes,
  underlyingFromInstrument,
  WORKING_STATUSES,
} from "./orders";

const account: AccountContext = { accountHash: "hash-brokerage", accountLabel: "••••1111" };

function leg(
  instruction: string,
  quantity: number,
  symbol: string,
  assetType = "EQUITY",
  extra: SchwabOrderLeg["instrument"] = {},
): SchwabOrderLeg {
  return {
    instruction,
    quantity,
    orderLegType: assetType,
    instrument: { assetType, symbol, ...extra },
  };
}

function order(partial: SchwabOrder & { orderId: number }): SchwabOrder {
  return {
    status: "WORKING",
    cancelable: true,
    orderType: "LIMIT",
    orderStrategyType: "SINGLE",
    duration: "DAY",
    session: "NORMAL",
    quantity: 10,
    remainingQuantity: 10,
    price: 100,
    orderLegCollection: [leg("BUY", 10, "AAPL")],
    ...partial,
  };
}

function ids(orders: NormalizedOrder[]): number[] {
  return orders.map((item) => item.orderId);
}

describe("cancelable statuses", () => {
  it("includes every documented working status when cancelable is omitted", () => {
    for (const status of WORKING_STATUSES) {
      const row = order({ orderId: 1, status, cancelable: undefined });
      expect(isCancelableOrder(row), status).toBe(true);
    }
  });

  it("excludes terminal and in-flight statuses even when cancelable is true", () => {
    for (const status of NON_CANCELABLE_STATUSES) {
      const row = order({ orderId: 1, status, cancelable: true });
      expect(isCancelableOrder(row), status).toBe(false);
    }
  });

  it("keeps replace and recall orders, and any other non-terminal status", () => {
    expect(isCancelableOrder(order({ orderId: 1, status: "PENDING_REPLACE", cancelable: true }))).toBe(true);
    expect(isCancelableOrder(order({ orderId: 1, status: "PENDING_RECALL" }))).toBe(true);
    expect(isCancelableOrder(order({ orderId: 1, status: "AWAITING_CONDITION", cancelable: undefined }))).toBe(true);
    expect(isCancelableOrder(order({ orderId: 1, status: "PENDING_REPLACE", cancelable: false }))).toBe(false);
  });

  it("still groups an order whose symbol is not a plain ticker", () => {
    const rows = extractCancelTargets(
      [
        order({
          orderId: 1,
          orderLegCollection: [leg("BUY", 10, "SWVXX", "MUTUAL_FUND")],
        }),
        order({
          orderId: 2,
          orderLegCollection: [leg("BUY_TO_OPEN", 1, "NOTANOPTION", "OPTION")],
        }),
      ],
      account,
    );
    const groups = groupByUnderlying(rows);
    expect(groups.map((group) => group.symbol).sort()).toEqual(["NOTANOPTION", "SWVXX"]);
    expect(groups.every((group) => group.orders.length === 1)).toBe(true);
  });

  it("honors an explicit cancelable false on a working order", () => {
    expect(isCancelableOrder(order({ orderId: 1, status: "WORKING", cancelable: false }))).toBe(false);
  });

  it("drops non-cancelable orders from the target list", () => {
    const targets = extractCancelTargets(
      [
        order({ orderId: 1, status: "WORKING" }),
        order({ orderId: 2, status: "FILLED", cancelable: true }),
        order({ orderId: 3, status: "CANCELED" }),
        order({ orderId: 4, status: "REJECTED" }),
        order({ orderId: 5, status: "EXPIRED" }),
        order({ orderId: 6, status: "PENDING_CANCEL" }),
        order({ orderId: 7, status: "QUEUED", cancelable: undefined }),
      ],
      account,
    );
    expect(ids(targets)).toEqual([1, 7]);
  });
});

describe("dollar value", () => {
  it("prices an equity limit from remaining quantity", () => {
    const value = computeOrderValue(
      order({
        orderId: 1,
        quantity: 100,
        filledQuantity: 40,
        remainingQuantity: 60,
        price: 10,
        orderLegCollection: [leg("BUY", 100, "AAPL")],
      }),
    );
    expect(value).toMatchObject({ amount: 600, source: "limit", multiplier: 1, estimated: false });
  });

  it("falls back to quantity minus filled when remainingQuantity is absent", () => {
    const row = order({
      orderId: 1,
      quantity: 10,
      filledQuantity: 4,
      remainingQuantity: undefined,
      price: 5,
    });
    expect(remainingQuantity(row)).toBe(6);
    expect(computeOrderValue(row).amount).toBe(30);
  });

  it("uses the single leg quantity when the order quantity is absent", () => {
    const value = computeOrderValue(
      order({
        orderId: 1,
        quantity: undefined,
        remainingQuantity: undefined,
        price: 2,
        orderLegCollection: [leg("BUY", 7, "AAPL")],
      }),
    );
    expect(value.amount).toBe(14);
  });

  it("applies the default option multiplier of 100 once for a spread", () => {
    const value = computeOrderValue(
      order({
        orderId: 1,
        orderType: "NET_DEBIT",
        price: 1.2,
        quantity: 3,
        remainingQuantity: 3,
        complexOrderStrategyType: "VERTICAL",
        orderLegCollection: [
          leg("BUY_TO_OPEN", 3, "TSLA  260116C00400000", "OPTION", { underlyingSymbol: "TSLA" }),
          leg("SELL_TO_OPEN", 3, "TSLA  260116C00420000", "OPTION", { underlyingSymbol: "TSLA" }),
        ],
      }),
    );
    expect(value).toMatchObject({ amount: 360, source: "net", multiplier: 100, estimated: false });
  });

  it("uses an explicit optionMultiplier", () => {
    const value = computeOrderValue(
      order({
        orderId: 1,
        price: 1.5,
        quantity: 2,
        remainingQuantity: 2,
        orderLegCollection: [
          leg("BUY_TO_OPEN", 2, "SPY   260320C00580000", "OPTION", {
            underlyingSymbol: "SPY",
            optionMultiplier: 50,
          }),
        ],
      }),
    );
    expect(value).toMatchObject({ amount: 150, multiplier: 50, source: "limit" });
  });

  it("prices NET_CREDIT with the absolute price and NET_ZERO as zero", () => {
    const credit = computeOrderValue(
      order({
        orderId: 1,
        orderType: "NET_CREDIT",
        price: -1.25,
        quantity: 4,
        remainingQuantity: 4,
        orderLegCollection: [
          leg("SELL_TO_OPEN", 4, "QQQ   260320C00500000", "OPTION", { underlyingSymbol: "QQQ" }),
          leg("BUY_TO_OPEN", 4, "QQQ   260320C00520000", "OPTION", { underlyingSymbol: "QQQ" }),
        ],
      }),
    );
    expect(credit).toMatchObject({ amount: 500, source: "net" });
    const zero = computeOrderValue(
      order({
        orderId: 2,
        orderType: "NET_ZERO",
        price: 0,
        quantity: 1,
        remainingQuantity: 1,
        orderLegCollection: [
          leg("BUY_TO_OPEN", 1, "QQQ   260320C00500000", "OPTION", { underlyingSymbol: "QQQ" }),
          leg("SELL_TO_OPEN", 1, "QQQ   260320P00480000", "OPTION", { underlyingSymbol: "QQQ" }),
        ],
      }),
    );
    expect(zero).toMatchObject({ amount: 0, source: "net", estimated: false });
  });

  it("uses the limit on a stop-limit and the stop on a stop", () => {
    const stopLimit = computeOrderValue(
      order({ orderId: 1, orderType: "STOP_LIMIT", price: 41, stopPrice: 40, quantity: 5, remainingQuantity: 5 }),
    );
    expect(stopLimit).toMatchObject({ amount: 205, source: "limit", estimated: false });
    const stop = computeOrderValue(
      order({
        orderId: 2,
        orderType: "STOP",
        price: undefined,
        stopPrice: 40,
        quantity: 5,
        remainingQuantity: 5,
      }),
    );
    expect(stop).toMatchObject({ amount: 200, source: "stop", estimated: true });
  });

  it("prices a market order from a quote and leaves it unknown without one", () => {
    const row = order({
      orderId: 1,
      orderType: "MARKET",
      price: undefined,
      quantity: 10,
      remainingQuantity: 10,
      orderLegCollection: [leg("BUY", 10, "QQQ")],
    });
    expect(computeOrderValue(row, { QQQ: 20 }).amount).toBe(200);
    expect(computeOrderValue(row, { QQQ: 20 }).source).toBe("quote");
    expect(computeOrderValue(row, { QQQ: 20 }).estimated).toBe(true);
    expect(computeOrderValue(row).amount).toBeNull();
    expect(computeOrderValue(row).source).toBe("unknown");
  });

  it("ignores a stray price on a market order", () => {
    const value = computeOrderValue(
      order({
        orderId: 1,
        orderType: "MARKET",
        price: 1,
        quantity: 10,
        remainingQuantity: 10,
      }),
      { AAPL: 20 },
    );
    expect(value).toMatchObject({ amount: 200, source: "quote" });
  });

  it("does not invent a package value for a mixed equity and option order", () => {
    const row = order({
      orderId: 1,
      orderType: "LIMIT",
      price: 180,
      quantity: 1,
      remainingQuantity: 1,
      complexOrderStrategyType: "COVERED",
      orderLegCollection: [
        leg("BUY", 100, "AAPL"),
        leg("SELL_TO_OPEN", 1, "AAPL  260116C00240000", "OPTION", { underlyingSymbol: "AAPL" }),
      ],
    });
    expect(computeOrderValue(row).amount).toBeNull();
    const quoted = computeOrderValue(row, { AAPL: 100, "AAPL  260116C00240000": 2 });
    expect(quoted).toMatchObject({ amount: 10200, source: "quote", estimated: true });
  });

  it("uses the parent price for a trigger and does not add the child", () => {
    const value = computeOrderValue(
      order({
        orderId: 1,
        orderType: "STOP",
        orderStrategyType: "TRIGGER",
        price: undefined,
        stopPrice: 215,
        quantity: 30,
        remainingQuantity: 30,
        orderLegCollection: [leg("BUY", 30, "IWM")],
        childOrderStrategies: [
          order({
            orderId: 2,
            status: "AWAITING_PARENT_ORDER",
            orderType: "LIMIT",
            price: 240,
            quantity: 30,
            remainingQuantity: 30,
            orderLegCollection: [leg("SELL", 30, "IWM")],
          }),
        ],
      }),
    );
    expect(value).toMatchObject({ amount: 6450, source: "stop" });
  });

  it("prices an OCO shell as the max child, and unknown if any child is unknown", () => {
    const oco = (second: SchwabOrder): SchwabOrder =>
      order({
        orderId: 1,
        orderType: undefined,
        price: undefined,
        quantity: undefined,
        remainingQuantity: undefined,
        orderStrategyType: "OCO",
        orderLegCollection: [],
        childOrderStrategies: [
          order({
            orderId: 2,
            orderType: "LIMIT",
            price: 10,
            quantity: 5,
            remainingQuantity: 5,
            orderLegCollection: [leg("SELL", 5, "MSFT")],
          }),
          second,
        ],
      });
    const known = computeOrderValue(
      oco(
        order({
          orderId: 3,
          orderType: "STOP",
          price: undefined,
          stopPrice: 8,
          quantity: 5,
          remainingQuantity: 5,
          orderLegCollection: [leg("SELL", 5, "MSFT")],
        }),
      ),
    );
    expect(known).toMatchObject({ amount: 50, source: "strategy-oco-max", estimated: true });
    const unknown = computeOrderValue(
      oco(
        order({
          orderId: 3,
          orderType: "MARKET",
          price: undefined,
          quantity: 5,
          remainingQuantity: 5,
          orderLegCollection: [leg("SELL", 5, "MSFT")],
        }),
      ),
    );
    expect(unknown.amount).toBeNull();
  });

  it("rounds fractional notionals to cents", () => {
    const value = computeOrderValue(
      order({
        orderId: 1,
        price: 190.555,
        quantity: 1,
        remainingQuantity: 1,
        orderLegCollection: [leg("BUY", 1, "AAPL")],
      }),
    );
    expect(value.amount).toBe(190.56);
  });
});

describe("underlying symbols", () => {
  it("prefers underlyingSymbol and parses a space-padded option symbol", () => {
    expect(
      underlyingFromInstrument({
        assetType: "OPTION",
        symbol: "SPY   260320C00580000",
        underlyingSymbol: "SPY",
      }),
    ).toBe("SPY");
    expect(
      underlyingFromInstrument({
        assetType: "OPTION",
        symbol: "XYZ   210115C00050000",
      }),
    ).toBe("XYZ");
    expect(underlyingFromInstrument({ assetType: "EQUITY", symbol: "BRK.B" })).toBe("BRK.B");
  });
});

describe("strategy extraction", () => {
  const trigger = order({
    orderId: 10,
    orderStrategyType: "TRIGGER",
    orderType: "LIMIT",
    price: 50,
    quantity: 1,
    remainingQuantity: 1,
    orderLegCollection: [leg("BUY", 1, "MSFT")],
    childOrderStrategies: [
      order({
        orderId: 11,
        status: "AWAITING_PARENT_ORDER",
        orderType: "LIMIT",
        price: 60,
        orderLegCollection: [leg("SELL", 1, "MSFT")],
      }),
    ],
  });

  it("cancels a working trigger parent once and classifies both legs", () => {
    const [target] = extractCancelTargets([trigger], account);
    expect(target?.orderId).toBe(10);
    expect(target?.instructions).toEqual(["BUY", "SELL"]);
    expect(target?.isStrategy).toBe(true);
    expect(target?.childOrderIds).toEqual([11]);
    expect(target?.isMultiLeg).toBe(false);
    expect(extractCancelTargets([trigger], account)).toHaveLength(1);
  });

  it("does not emit a child that is also present at the top of the payload", () => {
    const child = trigger.childOrderStrategies?.[0] as SchwabOrder;
    const targets = extractCancelTargets([child, trigger], account);
    expect(ids(targets)).toEqual([10]);
  });

  it("cancels a working child when the parent has already filled", () => {
    const filledParent = order({
      orderId: 1,
      status: "FILLED",
      cancelable: false,
      orderStrategyType: "TRIGGER",
      orderLegCollection: [leg("BUY", 5, "INTC")],
      childOrderStrategies: [
        order({
          orderId: 2,
          status: "WORKING",
          cancelable: true,
          orderStrategyType: "OCO",
          orderType: undefined,
          price: undefined,
          quantity: undefined,
          remainingQuantity: undefined,
          orderLegCollection: [],
          childOrderStrategies: [
            order({
              orderId: 3,
              orderType: "LIMIT",
              price: 10,
              quantity: 5,
              remainingQuantity: 5,
              orderLegCollection: [leg("SELL", 5, "INTC")],
            }),
            order({
              orderId: 4,
              orderType: "STOP",
              price: undefined,
              stopPrice: 8,
              quantity: 5,
              remainingQuantity: 5,
              orderLegCollection: [leg("SELL", 5, "INTC")],
            }),
          ],
        }),
      ],
    });
    const targets = extractCancelTargets([filledParent, filledParent.childOrderStrategies![0]!.childOrderStrategies![0]!], account);
    expect(ids(targets)).toEqual([2]);
    expect(targets[0]?.value).toMatchObject({ amount: 50, source: "strategy-oco-max" });
    expect(targets[0]?.instructions).toEqual(["SELL"]);
    expect(targets[0]?.childOrderIds).toEqual([3, 4]);
  });

  it("cancels each child when the parent itself is not cancelable", () => {
    const shell = order({
      orderId: 1,
      status: "WORKING",
      cancelable: false,
      orderStrategyType: "OCO",
      orderLegCollection: [],
      childOrderStrategies: [
        order({ orderId: 2, orderLegCollection: [leg("SELL", 1, "MSFT")], price: 10 }),
        order({ orderId: 3, orderType: "STOP", price: undefined, stopPrice: 8, orderLegCollection: [leg("SELL", 1, "MSFT")] }),
      ],
    });
    expect(ids(extractCancelTargets([shell], account))).toEqual([2, 3]);
  });

  it("labels a multi-leg spread and matches either leg", () => {
    const [target] = extractCancelTargets(
      [
        order({
          orderId: 9,
          orderType: "NET_DEBIT",
          price: 2.35,
          quantity: 8,
          remainingQuantity: 8,
          complexOrderStrategyType: "VERTICAL",
          orderLegCollection: [
            leg("BUY_TO_OPEN", 8, "TSLA  260116C00400000", "OPTION", { underlyingSymbol: "TSLA" }),
            leg("SELL_TO_OPEN", 8, "TSLA  260116C00420000", "OPTION", { underlyingSymbol: "TSLA" }),
          ],
        }),
      ],
      account,
    );
    expect(target?.isMultiLeg).toBe(true);
    expect(target?.strategyLabel).toBe("VERTICAL");
    expect(orderMatchesAction(target!, "BUY_TO_OPEN")).toBe(true);
    expect(orderMatchesAction(target!, "SELL_TO_OPEN")).toBe(true);
    expect(orderMatchesAction(target!, "BUY_TO_CLOSE")).toBe(false);
    expect(orderMatchesAction(target!, "BUY")).toBe(true);
    expect(orderMatchesAction(target!, "SELL")).toBe(true);
  });
});

describe("filtering and sorting", () => {
  const book = extractCancelTargets(
    [
      order({ orderId: 1, price: 10, quantity: 1, remainingQuantity: 1, orderLegCollection: [leg("BUY", 1, "AAPL")] }),
      order({ orderId: 2, price: 50, quantity: 1, remainingQuantity: 1, orderLegCollection: [leg("SELL", 1, "MSFT")] }),
      order({
        orderId: 3,
        orderType: "MARKET",
        price: undefined,
        orderLegCollection: [leg("BUY", 1, "META")],
      }),
      order({ orderId: 4, price: 0, quantity: 1, remainingQuantity: 1, orderType: "NET_ZERO", orderLegCollection: [leg("BUY_TO_OPEN", 1, "SPY   260320C00580000", "OPTION", { underlyingSymbol: "SPY" })] }),
    ],
    account,
  );

  it("sorts known values descending and unknowns last, with zero before unknown", () => {
    const sorted = [...book].sort(compareOrders);
    expect(ids(sorted)).toEqual([2, 1, 4, 3]);
    expect(sorted[2]?.value.amount).toBe(0);
    expect(sorted[3]?.value.amount).toBeNull();
  });

  it("applies instruction OR filters and inclusive min/max bounds", () => {
    const filters: OrderFilters = { ...EMPTY_FILTERS, instructions: ["BUY_TO_OPEN", "SELL"] };
    expect(ids(applyFilters(book, filters))).toEqual([2, 4]);
    const min: OrderFilters = { ...EMPTY_FILTERS, minValue: 10, maxValue: 50 };
    expect(ids(applyFilters(book, min)).sort()).toEqual([1, 2]);
    const unknownExcluded: OrderFilters = { ...EMPTY_FILTERS, minValue: 0 };
    expect(matchesFilters(book.find((row) => row.orderId === 3)!, unknownExcluded)).toBe(false);
    expect(
      matchesFilters(book.find((row) => row.orderId === 3)!, {
        ...unknownExcluded,
        includeUnknownValue: true,
      }),
    ).toBe(true);
  });

  it("matches nothing when min is greater than max", () => {
    expect(applyFilters(book, { ...EMPTY_FILTERS, minValue: 20, maxValue: 10 })).toEqual([]);
  });

  it("groups by underlying, largest total first, and lists a multi-underlying order twice", () => {
    const paired = extractCancelTargets(
      [
        order({
          orderId: 8,
          price: 5,
          quantity: 2,
          remainingQuantity: 2,
          orderLegCollection: [leg("BUY", 1, "AAPL"), leg("BUY", 1, "MSFT")],
        }),
      ],
      account,
    );
    const groups = groupByUnderlying([...book, ...paired]);
    const symbols = groups.map((group) => group.symbol);
    expect(symbols[0]).toBe("MSFT");
    expect(groups.find((group) => group.symbol === "AAPL")?.orders.some((row) => row.orderId === 8)).toBe(true);
    expect(groups.find((group) => group.symbol === "MSFT")?.orders.some((row) => row.orderId === 8)).toBe(true);
  });
});

describe("bulk selection", () => {
  function book(): NormalizedOrder[] {
    return extractCancelTargets(
      [
        order({ orderId: 1, orderLegCollection: [leg("BUY", 10, "AAPL")] }),
        order({ orderId: 2, orderLegCollection: [leg("SELL", 10, "AAPL")] }),
        order({ orderId: 3, orderLegCollection: [leg("SELL_SHORT", 10, "AAPL")] }),
        order({ orderId: 4, orderLegCollection: [leg("BUY_TO_COVER", 10, "NVDA")] }),
        order({
          orderId: 5,
          orderLegCollection: [leg("BUY_TO_OPEN", 1, "SPY   260320C00580000", "OPTION", { underlyingSymbol: "SPY" })],
        }),
        order({
          orderId: 6,
          orderLegCollection: [leg("BUY_TO_CLOSE", 1, "SPY   260320P00500000", "OPTION", { underlyingSymbol: "SPY" })],
        }),
        order({
          orderId: 7,
          orderLegCollection: [leg("SELL_TO_OPEN", 1, "SPY   260320C00600000", "OPTION", { underlyingSymbol: "SPY" })],
        }),
        order({
          orderId: 8,
          orderLegCollection: [leg("SELL_TO_CLOSE", 1, "SPY   260320P00480000", "OPTION", { underlyingSymbol: "SPY" })],
        }),
        order({
          orderId: 9,
          orderType: "LIMIT",
          price: 1,
          orderLegCollection: [leg("EXCHANGE", 10, "SWVXX", "MUTUAL_FUND")],
        }),
        order({
          orderId: 10,
          orderType: "NET_DEBIT",
          price: 1,
          quantity: 1,
          remainingQuantity: 1,
          orderLegCollection: [
            leg("BUY_TO_OPEN", 1, "TSLA  260116C00400000", "OPTION", { underlyingSymbol: "TSLA" }),
            leg("SELL_TO_OPEN", 1, "TSLA  260116C00420000", "OPTION", { underlyingSymbol: "TSLA" }),
          ],
        }),
        order({
          orderId: 11,
          orderStrategyType: "OCO",
          orderType: undefined,
          price: undefined,
          quantity: undefined,
          remainingQuantity: undefined,
          orderLegCollection: [],
          childOrderStrategies: [
            order({ orderId: 12, price: 40, orderLegCollection: [leg("SELL", 1, "MSFT")] }),
            order({
              orderId: 13,
              orderType: "STOP",
              price: undefined,
              stopPrice: 30,
              orderLegCollection: [leg("SELL", 1, "MSFT")],
            }),
          ],
        }),
        order({
          orderId: 14,
          orderStrategyType: "TRIGGER",
          orderLegCollection: [leg("BUY", 1, "IWM")],
          childOrderStrategies: [
            order({
              orderId: 15,
              status: "AWAITING_PARENT_ORDER",
              orderLegCollection: [leg("SELL", 1, "IWM")],
            }),
          ],
        }),
        order({ orderId: 16, status: "FILLED", orderLegCollection: [leg("BUY", 1, "AAPL")] }),
        order({
          orderId: 17,
          orderLegCollection: [leg("SELL_SHORT_EXEMPT", 1, "RIVN")],
        }),
      ],
      account,
    );
  }

  it("selects the right orders for every bulk button", () => {
    const rows = book();
    expect(ids(selectForBulk(rows, "ALL", EMPTY_FILTERS)).sort((a, b) => a - b)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 14, 17,
    ]);
    expect(ids(selectForBulk(rows, "BUY", EMPTY_FILTERS)).sort((a, b) => a - b)).toEqual([
      1, 4, 5, 6, 10, 14,
    ]);
    expect(ids(selectForBulk(rows, "SELL", EMPTY_FILTERS)).sort((a, b) => a - b)).toEqual([
      2, 3, 7, 8, 10, 11, 14, 17,
    ]);
    expect(ids(selectForBulk(rows, "BUY_TO_OPEN", EMPTY_FILTERS)).sort((a, b) => a - b)).toEqual([5, 10]);
    expect(ids(selectForBulk(rows, "BUY_TO_CLOSE", EMPTY_FILTERS)).sort((a, b) => a - b)).toEqual([4, 6]);
    expect(ids(selectForBulk(rows, "SELL_TO_OPEN", EMPTY_FILTERS)).sort((a, b) => a - b)).toEqual([3, 7, 10, 17]);
    expect(ids(selectForBulk(rows, "SELL_TO_CLOSE", EMPTY_FILTERS))).toEqual([8]);
  });

  it("keeps EXCHANGE on All only, and classifies buy-to-cover as buy to close", () => {
    const rows = book();
    const exchange = rows.find((row) => row.orderId === 9)!;
    expect(orderMatchesAction(exchange, "ALL")).toBe(true);
    expect(orderMatchesAction(exchange, "BUY")).toBe(false);
    expect(orderMatchesAction(exchange, "SELL")).toBe(false);
    expect(exchange.legs[0]?.openClose).toBeNull();
    const cover = rows.find((row) => row.orderId === 4)!;
    expect(orderMatchesAction(cover, "BUY")).toBe(true);
    expect(orderMatchesAction(cover, "SELL")).toBe(false);
    expect(orderMatchesAction(cover, "BUY_TO_CLOSE")).toBe(true);
    expect(orderMatchesAction(cover, "BUY_TO_OPEN")).toBe(false);
    const plainBuy = rows.find((row) => row.orderId === 1)!;
    expect(plainBuy.legs[0]?.openClose).toBe("UNKNOWN");
    expect(orderMatchesAction(plainBuy, "BUY")).toBe(true);
    expect(orderMatchesAction(plainBuy, "BUY_TO_OPEN")).toBe(false);
  });

  it("classifies equity buys and sells from position effect and from a loaded position book", () => {
    const positions = {
      AAPL: { longQuantity: 0, shortQuantity: 25 },
      MSFT: { longQuantity: 40, shortQuantity: 0 },
    };
    const rows = extractCancelTargets(
      [
        order({
          orderId: 1,
          orderLegCollection: [{ ...leg("BUY", 10, "NVDA"), positionEffect: "OPENING" }],
        }),
        order({
          orderId: 2,
          orderLegCollection: [{ ...leg("SELL", 10, "NVDA"), positionEffect: "CLOSING" }],
        }),
        order({
          orderId: 3,
          orderLegCollection: [{ ...leg("BUY", 10, "AAPL"), positionEffect: "AUTOMATIC" }],
        }),
        order({ orderId: 4, orderLegCollection: [leg("SELL", 10, "MSFT")] }),
        order({ orderId: 5, orderLegCollection: [leg("BUY", 10, "QQQ")] }),
        order({
          orderId: 6,
          orderLegCollection: [
            { ...leg("BUY", 100, "AAPL"), positionEffect: "OPENING" },
            leg("SELL_TO_OPEN", 1, "AAPL  260116C00240000", "OPTION", { underlyingSymbol: "AAPL" }),
          ],
        }),
      ],
      account,
      {},
      positions,
    );
    expect(rows.find((row) => row.orderId === 1)?.legs[0]?.openClose).toBe("BUY_TO_OPEN");
    expect(rows.find((row) => row.orderId === 2)?.legs[0]?.openClose).toBe("SELL_TO_CLOSE");
    expect(rows.find((row) => row.orderId === 3)?.legs[0]?.openClose).toBe("BUY_TO_CLOSE");
    expect(rows.find((row) => row.orderId === 4)?.legs[0]?.openClose).toBe("SELL_TO_CLOSE");
    expect(rows.find((row) => row.orderId === 5)?.legs[0]?.openClose).toBe("BUY_TO_OPEN");
    expect(ids(selectForBulk(rows, "BUY_TO_OPEN", EMPTY_FILTERS)).sort((a, b) => a - b)).toEqual([1, 5, 6]);
    expect(ids(selectForBulk(rows, "BUY_TO_CLOSE", EMPTY_FILTERS))).toEqual([3]);
    expect(ids(selectForBulk(rows, "SELL_TO_CLOSE", EMPTY_FILTERS)).sort((a, b) => a - b)).toEqual([2, 4]);
    expect(ids(selectForBulk(rows, "SELL_TO_OPEN", EMPTY_FILTERS))).toEqual([6]);
    const openFilter = selectForBulk(rows, "ALL", { ...EMPTY_FILTERS, instructions: ["BUY_TO_OPEN"] });
    expect(ids(openFilter).sort((a, b) => a - b)).toEqual([1, 5, 6]);
    const rawBuy = selectForBulk(rows, "ALL", { ...EMPTY_FILTERS, instructions: ["BUY"] });
    expect(ids(rawBuy).sort((a, b) => a - b)).toEqual([1, 3, 5, 6]);
  });

  it("limits per-ticker buttons to that underlying and dedupes a global action", () => {
    const rows = book();
    expect(ids(selectForBulk(rows, "ALL", EMPTY_FILTERS, "AAPL")).sort((a, b) => a - b)).toEqual([1, 2, 3]);
    expect(ids(selectForBulk(rows, "SELL", EMPTY_FILTERS, "MSFT"))).toEqual([11]);
    const duplicated = [...rows, ...rows];
    expect(selectForBulk(duplicated, "ALL", EMPTY_FILTERS)).toHaveLength(rows.length);
  });

  it("applies filters to bulk selection", () => {
    const rows = book();
    const filtered = selectForBulk(rows, "BUY", { ...EMPTY_FILTERS, minValue: 500 });
    expect(filtered.every((row) => (row.value.amount ?? 0) >= 500)).toBe(true);
    expect(filtered.some((row) => row.orderId === 1)).toBe(true);
    const onlySell = selectForBulk(rows, "ALL", { ...EMPTY_FILTERS, instructions: ["SELL_SHORT"] });
    expect(ids(onlySell)).toEqual([3]);
  });

  it("asks quotes only for orders that lack a usable price", () => {
    const symbols = symbolsNeedingQuotes([
      order({ orderId: 1, orderType: "LIMIT", price: 10, orderLegCollection: [leg("BUY", 1, "AAPL")] }),
      order({
        orderId: 2,
        orderType: "MARKET",
        price: undefined,
        orderLegCollection: [leg("SELL", 2, "META")],
      }),
    ]);
    expect(symbols).toEqual(["META"]);
  });
});

describe("trailing stop lines", () => {
  it("keeps the parent trail empty when only the children are trailing stops", () => {
    const [target] = extractCancelTargets(
      [
        order({
          orderId: 1,
          orderType: "TRAILING_STOP",
          orderStrategyType: "TRIGGER",
          price: 18.25,
          quantity: 5,
          remainingQuantity: 5,
          orderLegCollection: [leg("BUY", 5, "SKHY")],
          childOrderStrategies: [
            order({
              orderId: 2,
              status: "AWAITING_PARENT_ORDER",
              orderType: "TRAILING_STOP",
              quantity: 1,
              remainingQuantity: 1,
              price: undefined,
              stopPriceOffset: 0.5,
              stopPriceLinkType: "VALUE",
              stopPriceLinkBasis: "LAST",
              stopPrice: 123.45,
              orderLegCollection: [leg("SELL", 1, "SKHY")],
            }),
            order({
              orderId: 3,
              status: "AWAITING_PARENT_ORDER",
              orderType: "TRAILING_STOP",
              quantity: 1,
              remainingQuantity: 1,
              price: undefined,
              stopPriceOffset: 5,
              stopPriceLinkType: "PERCENT",
              stopPriceLinkBasis: "MARK",
              orderLegCollection: [leg("SELL", 1, "SKHY")],
            }),
          ],
        }),
      ],
      account,
    );
    expect(target?.trail).toBeNull();
    expect(target?.children[0]?.detail).toBe("TRAILING_STOP · Trail $0.50 off LAST · stop $123.45");
    expect(target?.children[1]?.detail).toBe("TRAILING_STOP · Trail 5% off MARK");
    const [solo] = extractCancelTargets(
      [
        order({
          orderId: 9,
          orderType: "TRAILING_STOP",
          price: undefined,
          stopPriceOffset: 1,
          stopPriceLinkType: "VALUE",
          stopPriceLinkBasis: "BID",
          orderLegCollection: [leg("SELL", 1, "SKHY")],
        }),
      ],
      account,
    );
    expect(solo?.trail).toBe("Trail $1.00 off BID");
  });
});

describe("status query payloads", () => {
  it("keeps a working child when the filled parent was not in the status response", () => {
    const child = order({
      orderId: 2,
      status: "WORKING",
      orderLegCollection: [leg("SELL", 1, "SKHY")],
    });
    const targets = extractCancelTargets([child], account);
    expect(ids(targets)).toEqual([2]);
  });

  it("does not list a working child twice when the status query also returns it beside the parent", () => {
    const child = order({
      orderId: 2,
      status: "AWAITING_PARENT_ORDER",
      orderLegCollection: [leg("SELL", 1, "SKHY")],
    });
    const parent = order({
      orderId: 1,
      status: "WORKING",
      orderStrategyType: "TRIGGER",
      orderLegCollection: [leg("BUY", 1, "SKHY")],
      childOrderStrategies: [child],
    });
    const targets = extractCancelTargets([parent, child], account);
    expect(ids(targets)).toEqual([1]);
    expect(targets[0]?.childOrderIds).toEqual([2]);
  });
});

describe("removeOrdersById", () => {
  it("removes a strategy parent and can remove a single nested child", () => {
    const parent = order({
      orderId: 1,
      childOrderStrategies: [order({ orderId: 2 }), order({ orderId: 3 })],
    });
    expect(removeOrdersById([parent], new Set([1]))).toEqual([]);
    const kept = removeOrdersById([parent], new Set([2]));
    expect(kept).toHaveLength(1);
    expect(kept[0]?.childOrderStrategies?.map((child) => child.orderId)).toEqual([3]);
  });
});
