import { describe, expect, it } from "vitest";
import { marksFromSchwabQuoteResponse, quoteForSymbol } from "./quotes";

describe("Schwab quote marks", () => {
  it("prefers mark, then last, then the bid/ask midpoint", () => {
    const marks = marksFromSchwabQuoteResponse({
      AAPL: { quote: { mark: 190.15, lastPrice: 190, bidPrice: 189, askPrice: 191 } },
      MSFT: { quote: { lastPrice: 420.5, bidPrice: 420, askPrice: 421 } },
      NVDA: { quote: { bidPrice: 130, askPrice: 132 } },
      BAD: { quote: { mark: 0 } },
      errors: { invalidSymbols: ["BAD"] },
    });
    expect(marks).toEqual({ AAPL: 190.15, MSFT: 420.5, NVDA: 131 });
  });

  it("reads regularMarketLastPrice and matches option symbols ignoring spaces", () => {
    const marks = marksFromSchwabQuoteResponse({
      "SPY   260320C00580000": { regular: { regularMarketLastPrice: 4.65 } },
    });
    expect(quoteForSymbol("SPY   260320C00580000", marks)).toBe(4.65);
    expect(quoteForSymbol("SPY260320C00580000", marks)).toBe(4.65);
  });
});
