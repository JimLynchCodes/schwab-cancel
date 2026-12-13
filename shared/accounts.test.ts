import { describe, expect, it } from "vitest";
import { accountProfileFromSchwab, groupOrdersByAccount, labelAccounts, maskAccountNumber } from "./accounts";
import type { NormalizedOrder } from "./types";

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

describe("account grouping", () => {
  const accounts = [
    { hashValue: "hash-a", label: "••••1111", type: "MARGIN", nickname: "Brokerage" },
    { hashValue: "hash-b", label: "••••2222", type: "IRA", nickname: null },
  ];

  function order(id: number, hash: string, label: string): NormalizedOrder {
    return { orderId: id, accountHash: hash, accountLabel: label } as NormalizedOrder;
  }

  it("keeps each account's orders together and still lists an empty account", () => {
    const groups = groupOrdersByAccount(
      [order(1, "hash-a", "••••1111"), order(2, "hash-b", "••••2222"), order(3, "hash-a", "••••1111")],
      accounts,
      { "hash-b": "Could not load orders" },
    );
    expect(groups.map((group) => group.accountHash)).toEqual(["hash-a", "hash-b"]);
    expect(groups[0]?.orders.map((row) => row.orderId)).toEqual([1, 3]);
    expect(groups[0]?.orders.every((row) => row.accountHash === "hash-a")).toBe(true);
    expect(groups[0]?.nickname).toBe("Brokerage");
    expect(groups[0]?.type).toBe("MARGIN");
    expect(groups[1]?.error).toBe("Could not load orders");
    expect(groups[1]?.orders.map((row) => row.orderId)).toEqual([2]);
    expect(groups[0]?.orders[0]).toMatchObject({ accountHash: "hash-a", orderId: 1 });
  });

  it("reads account type and nickname beside positions", () => {
    const profile = accountProfileFromSchwab({
      securitiesAccount: {
        type: "MARGIN",
        nickname: "Trading",
        positions: [{ longQuantity: 5, shortQuantity: 0, instrument: { symbol: "AAPL" } }],
      },
    });
    expect(profile.type).toBe("MARGIN");
    expect(profile.nickname).toBe("Trading");
    expect(profile.positions?.AAPL).toEqual({ longQuantity: 5, shortQuantity: 0 });
  });
});
