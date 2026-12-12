import { describe, expect, it } from "vitest";
import { labelAccounts, maskAccountNumber } from "./accounts";

describe("account labels", () => {
  it("masks everything but the last four digits", () => {
    expect(maskAccountNumber("12345678")).toBe("••••5678");
    const [labeled] = labelAccounts([{ accountNumber: "12345678", hashValue: "abc123def456" }]);
    expect(labeled?.label).toBe("••••5678");
    expect(labeled?.label.includes("1234")).toBe(false);
    expect(JSON.stringify(labeled)).not.toContain("12345678");
  });

  it("disambiguates colliding last-four values with the hash tail", () => {
    const labels = labelAccounts([
      { accountNumber: "11114821", hashValue: "aaaaaaaa1111" },
      { accountNumber: "22224821", hashValue: "bbbbbbbb2222" },
    ]);
    expect(labels.map((row) => row.label)).toEqual(["••••4821 · 1111", "••••4821 · 2222"]);
  });
});
