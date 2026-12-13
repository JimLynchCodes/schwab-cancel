import { describe, expect, it } from "vitest";
import { classifyLegOpenClose, positionsFromSchwabAccount, type PositionBook } from "./openClose";

const none: PositionBook | null = null;
const empty: PositionBook = {};
const book: PositionBook = {
  AAPL: { longQuantity: 100, shortQuantity: 0 },
  NVDA: { longQuantity: 0, shortQuantity: 40 },
  MSFT: { longQuantity: 10, shortQuantity: 4 },
};

describe("classifyLegOpenClose", () => {
  it("uses an option-style instruction as itself", () => {
    expect(classifyLegOpenClose({ instruction: "BUY_TO_OPEN" }, none)).toBe("BUY_TO_OPEN");
    expect(classifyLegOpenClose({ instruction: "BUY_TO_CLOSE" }, none)).toBe("BUY_TO_CLOSE");
    expect(classifyLegOpenClose({ instruction: "SELL_TO_OPEN" }, none)).toBe("SELL_TO_OPEN");
    expect(classifyLegOpenClose({ instruction: "SELL_TO_CLOSE" }, none)).toBe("SELL_TO_CLOSE");
  });

  it("lets the option-style instruction win over a conflicting effect and position", () => {
    expect(
      classifyLegOpenClose(
        { instruction: "buy_to_open", positionEffect: "CLOSING", symbol: "NVDA" },
        book,
      ),
    ).toBe("BUY_TO_OPEN");
  });

  it("combines a plain BUY or SELL with OPENING or CLOSING", () => {
    expect(classifyLegOpenClose({ instruction: "BUY", positionEffect: "OPENING" }, none)).toBe("BUY_TO_OPEN");
    expect(classifyLegOpenClose({ instruction: "BUY", positionEffect: "CLOSING" }, none)).toBe("BUY_TO_CLOSE");
    expect(classifyLegOpenClose({ instruction: "SELL", positionEffect: "OPENING" }, none)).toBe("SELL_TO_OPEN");
    expect(classifyLegOpenClose({ instruction: "SELL", positionEffect: "CLOSING" }, none)).toBe("SELL_TO_CLOSE");
    expect(
      classifyLegOpenClose({ instruction: " BUY ", positionEffect: " opening ", symbol: "NVDA" }, book),
    ).toBe("BUY_TO_OPEN");
  });

  it("does not let a short position override an explicit opening buy", () => {
    expect(
      classifyLegOpenClose({ instruction: "BUY", positionEffect: "OPENING", symbol: "NVDA" }, book),
    ).toBe("BUY_TO_OPEN");
  });

  it("maps short sales to sell-to-open and buy-to-cover to buy-to-close", () => {
    expect(classifyLegOpenClose({ instruction: "SELL_SHORT" }, none)).toBe("SELL_TO_OPEN");
    expect(classifyLegOpenClose({ instruction: "SELL_SHORT", positionEffect: "CLOSING" }, none)).toBe("SELL_TO_OPEN");
    expect(classifyLegOpenClose({ instruction: "SELL_SHORT_EXEMPT" }, none)).toBe("SELL_TO_OPEN");
    expect(classifyLegOpenClose({ instruction: "BUY_TO_COVER" }, none)).toBe("BUY_TO_CLOSE");
    expect(classifyLegOpenClose({ instruction: "BUY_TO_COVER", positionEffect: "OPENING" }, none)).toBe(
      "BUY_TO_CLOSE",
    );
  });

  it("leaves a plain buy or sell unknown when positions were not loaded", () => {
    for (const effect of [undefined, "", "AUTOMATIC", "UNKNOWN"] as const) {
      expect(classifyLegOpenClose({ instruction: "BUY", positionEffect: effect, symbol: "AAPL" }, none)).toBe(
        "UNKNOWN",
      );
      expect(classifyLegOpenClose({ instruction: "SELL", positionEffect: effect, symbol: "AAPL" }, none)).toBe(
        "UNKNOWN",
      );
    }
  });

  it("infers open or close from long and short quantity when positions loaded", () => {
    expect(classifyLegOpenClose({ instruction: "BUY", symbol: "NVDA" }, book)).toBe("BUY_TO_CLOSE");
    expect(classifyLegOpenClose({ instruction: "BUY", positionEffect: "AUTOMATIC", symbol: "AAPL" }, book)).toBe(
      "BUY_TO_OPEN",
    );
    expect(classifyLegOpenClose({ instruction: "BUY", positionEffect: "UNKNOWN", symbol: "QQQ" }, book)).toBe(
      "BUY_TO_OPEN",
    );
    expect(classifyLegOpenClose({ instruction: "BUY", symbol: "MSFT" }, book)).toBe("BUY_TO_CLOSE");
    expect(classifyLegOpenClose({ instruction: "SELL", symbol: "AAPL" }, book)).toBe("SELL_TO_CLOSE");
    expect(classifyLegOpenClose({ instruction: "SELL", positionEffect: "AUTOMATIC", symbol: "NVDA" }, book)).toBe(
      "SELL_TO_OPEN",
    );
    expect(classifyLegOpenClose({ instruction: "SELL", symbol: "QQQ" }, empty)).toBe("SELL_TO_OPEN");
    expect(classifyLegOpenClose({ instruction: "BUY", symbol: "QQQ" }, empty)).toBe("BUY_TO_OPEN");
    expect(classifyLegOpenClose({ instruction: "SELL", symbol: "MSFT" }, book)).toBe("SELL_TO_CLOSE");
  });

  it("does not classify a non buy or sell leg", () => {
    expect(classifyLegOpenClose({ instruction: "EXCHANGE" }, book)).toBeNull();
    expect(classifyLegOpenClose({ instruction: "" }, book)).toBeNull();
    expect(classifyLegOpenClose({}, none)).toBeNull();
  });

  it("treats an unrecognized effect on a plain buy or sell as unknown", () => {
    expect(classifyLegOpenClose({ instruction: "BUY", positionEffect: "SOMETHING" }, book)).toBe("UNKNOWN");
  });
});

describe("positionsFromSchwabAccount", () => {
  it("reads positions nested under securitiesAccount", () => {
    const parsed = positionsFromSchwabAccount({
      securitiesAccount: {
        positions: [
          { longQuantity: 100, shortQuantity: 0, instrument: { symbol: "aapl", assetType: "EQUITY" } },
          { longQuantity: "0", shortQuantity: "15.5", instrument: { symbol: "NVDA" } },
          { longQuantity: 2, shortQuantity: 0, instrument: { symbol: "SPY   260320C00580000", assetType: "OPTION" } },
        ],
      },
    });
    expect(parsed?.AAPL).toEqual({ longQuantity: 100, shortQuantity: 0 });
    expect(parsed?.NVDA).toEqual({ longQuantity: 0, shortQuantity: 15.5 });
    expect(parsed?.["SPY   260320C00580000"]?.longQuantity).toBe(2);
    expect(parsed?.SPY260320C00580000?.longQuantity).toBe(2);
  });

  it("unwraps an account wrapper and sums duplicate symbols", () => {
    const parsed = positionsFromSchwabAccount({
      account: {
        securitiesAccount: {
          positions: [
            { longQuantity: 4, shortQuantity: 0, instrument: { symbol: "MSFT" } },
            { longQuantity: 6, shortQuantity: 1, symbol: "MSFT" },
          ],
        },
      },
    });
    expect(parsed?.MSFT).toEqual({ longQuantity: 10, shortQuantity: 1 });
  });

  it("returns an empty book when Schwab sends no positions, and null when the array is missing", () => {
    expect(positionsFromSchwabAccount({ securitiesAccount: { positions: [] } })).toEqual({});
    expect(positionsFromSchwabAccount({ securitiesAccount: {} })).toBeNull();
    expect(positionsFromSchwabAccount(null)).toBeNull();
  });
});
