import { describe, expect, it } from "vitest";
import { EMPTY_FILTERS } from "../shared/types";
import { compareOrders, selectForBulk } from "../shared/orders";
import { demoBooks, demoWorkingOrders } from "./demoData";

function ids(action: Parameters<typeof selectForBulk>[1]): number[] {
  return selectForBulk(demoWorkingOrders(), action, EMPTY_FILTERS)
    .map((order) => order.orderId)
    .sort((a, b) => a - b);
}

describe("demo book", () => {
  const orders = demoWorkingOrders();

  it("hides terminal and in-flight orders, including a filled trigger parent", () => {
    const present = new Set(orders.map((order) => order.orderId));
    for (const hidden of [1030, 1031, 1032, 1033, 1034, 1035, 1038, 2100, 1013, 1014, 1021, 1091, 1092, 1093, 1094, 1095]) {
      expect(present.has(hidden), String(hidden)).toBe(false);
    }
    expect(present.has(1080)).toBe(true);
    expect(orders.every((order) => order.status !== "FILLED" && order.status !== "CANCELED")).toBe(true);
  });

  it("gives every bulk button a non-empty filtered set with the expected ids", () => {
    expect(ids("ALL")).toEqual([
      1001, 1002, 1003, 1004, 1005, 1006, 1007, 1008, 1009, 1010, 1011, 1012, 1020, 1036, 1037, 1040, 1041, 1042,
      1050, 1060, 1070, 1071, 1072, 1073, 1074, 1075, 1076, 1077, 1080, 1090, 1100, 2001, 2002, 2003, 2004,
    ]);
    expect(ids("BUY")).toEqual([
      1001, 1004, 1005, 1008, 1009, 1010, 1020, 1036, 1040, 1041, 1042, 1050, 1060, 1070, 1071, 1072, 1073, 1074,
      1077, 1090, 1100, 2001,
    ]);
    expect(ids("SELL")).toEqual([
      1002, 1003, 1006, 1007, 1009, 1011, 1012, 1020, 1037, 1050, 1060, 1075, 1076, 1080, 1090, 2002, 2003,
    ]);
    expect(ids("BUY_TO_OPEN")).toEqual([
      1001, 1005, 1009, 1010, 1020, 1036, 1040, 1041, 1042, 1050, 1060, 1070, 1071, 1072, 1073, 1074, 1077, 1090,
      1100,
    ]);
    expect(ids("BUY_TO_CLOSE")).toEqual([1004, 1008]);
    expect(ids("SELL_TO_OPEN")).toEqual([1003, 1007, 1009, 1020, 1037, 1050, 1060, 1075, 1076, 1080, 2003]);
    expect(ids("SELL_TO_CLOSE")).toEqual([1002, 1006, 1011, 1012, 1090, 2002]);
  });

  it("prices limits, spreads, OCO, triggers, quotes, and unknown markets", () => {
    const byId = new Map(orders.map((order) => [order.orderId, order]));
    expect(byId.get(1001)?.value.amount).toBe(38100);
    expect(byId.get(1002)?.value.amount).toBe(16800);
    expect(byId.get(1005)?.value).toMatchObject({ amount: 4650, multiplier: 100 });
    expect(byId.get(1008)?.underlyingSymbols).toEqual(["SPY"]);
    expect(byId.get(1009)?.value.amount).toBe(1880);
    expect(byId.get(1009)?.isMultiLeg).toBe(true);
    expect(byId.get(1010)?.value).toMatchObject({ source: "quote", estimated: true });
    expect(byId.get(1011)?.value.amount).toBeNull();
    expect(byId.get(1012)?.value.amount).toBe(21500);
    expect(byId.get(1012)?.childOrderIds).toEqual([1013, 1014]);
    expect(byId.get(1020)?.value.amount).toBe(6450);
    expect(byId.get(1020)?.instructions).toEqual(["BUY", "SELL"]);
    expect(byId.get(1050)?.value.amount).toBe(540);
    expect(byId.get(1060)?.value.source).toBe("quote");
    expect(byId.get(2004)?.instructions).toEqual(["EXCHANGE"]);
    expect(byId.get(1001)?.legs[0]?.openClose).toBe("BUY_TO_OPEN");
    expect(byId.get(1002)?.legs[0]?.openClose).toBe("SELL_TO_CLOSE");
    expect(byId.get(1003)?.legs[0]?.openClose).toBe("SELL_TO_OPEN");
    expect(byId.get(1004)?.legs[0]?.openClose).toBe("BUY_TO_CLOSE");
    expect(byId.get(1011)?.legs[0]?.openClose).toBe("SELL_TO_CLOSE");
    expect(byId.get(2001)?.legs[0]?.openClose).toBe("UNKNOWN");
    expect(byId.get(2004)?.legs[0]?.openClose).toBeNull();
    const trigger = byId.get(1090);
    expect(trigger?.description).toBe("BUY 5 SKHY");
    expect(trigger?.strategyLabel).toBe("TRIGGER");
    expect(trigger?.orderType).toBe("TRAILING_STOP");
    expect(trigger?.trail).toBeNull();
    expect(trigger?.children.map((child) => child.description)).toEqual([
      "SELL 1 SKHY",
      "SELL 1 SKHY",
      "SELL 1 SKHY",
      "SELL 1 SKHY",
      "SELL 1 SKHY",
    ]);
    expect(trigger?.children[0]?.detail).toBe("TRAILING_STOP · Trail $0.50 off LAST · stop $123.45");
    expect(trigger?.children[1]?.detail).toBe("TRAILING_STOP · Trail 5% off MARK");
    expect(trigger?.children[4]?.detail).toBe(
      "TRAILING_STOP_LIMIT · Trail $0.75 off LAST · limit $0.05 off MARK · limit $119.50",
    );
    expect(byId.get(1100)?.duration).toBe("GOOD_TILL_CANCEL");
    expect(byId.get(1036)?.status).toBe("PENDING_REPLACE");
    expect(byId.get(1037)?.status).toBe("PENDING_RECALL");
    const books = demoBooks();
    expect(books.map((book) => book.account.label)).toEqual(["••••4821", "••••9094"]);
    expect(books[0]?.orders.every((order) => order.accountHash === "demo-brokerage")).toBe(true);
    expect(books[1]?.orders.every((order) => order.accountHash === "demo-ira")).toBe(true);
    expect(books[0]?.orders.some((order) => order.orderId === 1100)).toBe(true);
    const sorted = [...orders].sort(compareOrders);
    expect(sorted[0]?.orderId).toBe(1001);
    expect(sorted[sorted.length - 1]?.orderId).toBe(1011);
    expect(sorted[sorted.length - 1]?.value.amount).toBeNull();
  });

  it("keeps per-ticker selection inside that underlying and both accounts in the global set", () => {
    const aapl = selectForBulk(orders, "ALL", EMPTY_FILTERS, "AAPL").map((order) => order.orderId);
    expect(aapl.sort((a, b) => a - b)).toEqual([1001, 1002, 1003, 1060]);
    const accounts = new Set(orders.map((order) => order.accountLabel));
    expect(accounts).toEqual(new Set(["••••4821", "••••9094"]));
  });
});
