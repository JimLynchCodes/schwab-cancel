import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { App } from "./App";

describe("header contract", () => {
  it("shows one Schwab Cancel header and no old brand name", () => {
    const html = renderToStaticMarkup(createElement(App));
    const titles = html.match(/<h1>/g) ?? [];
    expect(titles).toHaveLength(1);
    expect(html).toContain("<h1>Schwab Cancel</h1>");
    expect(html).toContain(
      "—FINALLY— a fast and easy way to cancel your working orders in your Schwab brokerage account.",
    );
    expect(html).toContain("(open source software, not affiliated with Schwab, use at your own risk)");
    expect(html).not.toMatch(/order kill switch|kill switch|kill-switch|killswitch/i);
    expect(html).not.toContain('class="mark"');
    expect(html).toContain("Total orders cancelled");
    expect(html).toContain("Confirm before cancel");
    expect(html).toContain("Full summary");
    expect(html).toContain("Corner toast");
    expect(html).toContain("Cancel ALL open orders");
  });
});
