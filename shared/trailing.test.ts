import { describe, expect, it } from "vitest";
import { formatChildDetail, formatTrailingStop } from "./trailing";

describe("formatTrailingStop", () => {
  it("formats a dollar trail off a basis, with the live stop", () => {
    expect(
      formatTrailingStop({
        orderType: "TRAILING_STOP",
        stopPriceOffset: 0.5,
        stopPriceLinkType: "VALUE",
        stopPriceLinkBasis: "LAST",
        stopType: "STANDARD",
        stopPrice: 123.45,
      }),
    ).toBe("Trail $0.50 off LAST · stop $123.45");
  });

  it("formats a percent trail and a tick trail", () => {
    expect(
      formatTrailingStop({
        orderType: "TRAILING_STOP",
        stopPriceOffset: 5,
        stopPriceLinkType: "PERCENT",
        stopPriceLinkBasis: "MARK",
      }),
    ).toBe("Trail 5% off MARK");
    expect(
      formatTrailingStop({
        orderType: "trailing stop",
        stopPriceOffset: "1",
        stopPriceLinkType: "TICK",
        stopPriceLinkBasis: "BID",
      }),
    ).toBe("Trail 1 tick off BID");
    expect(
      formatTrailingStop({
        orderType: "TRAILING_STOP",
        stopPriceOffset: 3,
        stopPriceLinkType: "TICK",
      }),
    ).toBe("Trail 3 ticks");
  });

  it("keeps a fractional percent and a fractional tick clean", () => {
    expect(
      formatTrailingStop({
        orderType: "TRAILING_STOP",
        stopPriceOffset: 2.5,
        stopPriceLinkType: "PERCENT",
        stopPriceLinkBasis: "ASK",
      }),
    ).toBe("Trail 2.5% off ASK");
    expect(
      formatTrailingStop({
        orderType: "TRAILING_STOP",
        stopPriceOffset: 1.5,
        stopPriceLinkType: "TICK",
        stopPriceLinkBasis: "ASK_BID",
      }),
    ).toBe("Trail 1.5 ticks off ASK/BID");
  });

  it("adds a stop-limit offset and the limit price", () => {
    expect(
      formatTrailingStop({
        orderType: "TRAILING_STOP_LIMIT",
        stopPriceOffset: 0.75,
        stopPriceLinkType: "VALUE",
        stopPriceLinkBasis: "LAST",
        stopPrice: "120.1",
        priceOffset: 0.05,
        priceLinkType: "VALUE",
        priceLinkBasis: "MARK",
        price: 119.5,
      }),
    ).toBe("Trail $0.75 off LAST · stop $120.10 · limit $0.05 off MARK · limit $119.50");
  });

  it("names a non-standard stop type and an activation price", () => {
    expect(
      formatTrailingStop({
        orderType: "TRAILING_STOP",
        stopPriceOffset: 1,
        stopPriceLinkType: "VALUE",
        stopPriceLinkBasis: "LAST",
        stopType: "BID",
        activationPrice: 20,
      }),
    ).toBe("Trail $1.00 off LAST · triggers on BID · activates $20.00");
  });

  it("omits a stop type that repeats the link basis", () => {
    expect(
      formatTrailingStop({
        orderType: "TRAILING_STOP",
        stopPriceOffset: 0.5,
        stopPriceLinkType: "VALUE",
        stopPriceLinkBasis: "LAST",
        stopType: "LAST",
      }),
    ).toBe("Trail $0.50 off LAST");
  });

  it("omits missing, blank, undefined, and NaN fields", () => {
    expect(
      formatTrailingStop({
        orderType: "TRAILING_STOP",
        stopPriceOffset: undefined,
        stopPriceLinkType: undefined,
        stopPriceLinkBasis: "  ",
        stopType: "undefined",
        stopPrice: Number.NaN,
        activationPrice: "nan",
      }),
    ).toBeNull();
    expect(
      formatTrailingStop({
        orderType: "TRAILING_STOP",
        stopPriceLinkBasis: "MARK",
        stopPrice: "nope",
        activationPrice: "",
      }),
    ).toBe("Trail off MARK");
    expect(formatTrailingStop({ orderType: "TRAILING_STOP", stopPriceOffset: 0, stopPriceLinkType: "VALUE" })).toBe(
      "Trail $0.00",
    );
    expect(formatTrailingStop({ orderType: "TRAILING_STOP", stopPrice: 0, stopPriceLinkBasis: "LAST" })).toBe(
      "Trail off LAST",
    );
  });

  it("ignores orders that are not trailing stops", () => {
    expect(formatTrailingStop({ orderType: "LIMIT", price: 10, stopPriceOffset: 1, stopPriceLinkType: "VALUE" })).toBe(
      null,
    );
    expect(formatTrailingStop({ orderType: "STOP", stopPrice: 8 })).toBeNull();
    expect(formatTrailingStop({})).toBeNull();
  });

  it("shows an offset with no unit when the link type is missing", () => {
    expect(formatTrailingStop({ orderType: "TRAILING_STOP", stopPriceOffset: 0.5 })).toBe("Trail 0.5");
  });
});

describe("formatChildDetail", () => {
  it("puts the trail on a trailing child and prices on an ordinary child", () => {
    expect(
      formatChildDetail({
        orderType: "TRAILING_STOP",
        stopPriceOffset: 0.5,
        stopPriceLinkType: "VALUE",
        stopPriceLinkBasis: "LAST",
        stopPrice: 123.45,
      }),
    ).toBe("TRAILING_STOP · Trail $0.50 off LAST · stop $123.45");
    expect(formatChildDetail({ orderType: "LIMIT", price: 22 })).toBe("LIMIT · limit $22.00");
    expect(formatChildDetail({ orderType: "STOP", stopPrice: 390 })).toBe("STOP · stop $390.00");
    expect(formatChildDetail({ orderType: "STOP_LIMIT", price: 41, stopPrice: 40 })).toBe(
      "STOP_LIMIT · limit $41.00 · stop $40.00",
    );
  });

  it("returns null when a child has no type and no price", () => {
    expect(formatChildDetail({ price: undefined, stopPrice: "undefined" })).toBeNull();
  });
});
