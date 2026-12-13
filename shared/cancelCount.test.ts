import { describe, expect, it } from "vitest";
import { addCancelCount, countConfirmedCancels, readCancelCount } from "./cancelCount";

describe("confirmed cancel counting", () => {
  it("counts only successful cancels, including a mix from a bulk run", () => {
    expect(
      countConfirmedCancels([
        { ok: true },
        { ok: true, uncertain: false },
        { ok: false, uncertain: false },
        { ok: false, uncertain: true },
        { ok: true, uncertain: true },
      ]),
    ).toBe(2);
  });

  it("counts a single confirmed cancel and ignores an empty run", () => {
    expect(countConfirmedCancels([{ ok: true }])).toBe(1);
    expect(countConfirmedCancels([])).toBe(0);
    expect(countConfirmedCancels([{ ok: false }])).toBe(0);
  });

  it("reads a saved total and rejects junk", () => {
    expect(readCancelCount(null)).toBe(0);
    expect(readCancelCount("12")).toBe(12);
    expect(readCancelCount("0")).toBe(0);
    expect(readCancelCount("-3")).toBe(0);
    expect(readCancelCount("1.5")).toBe(0);
    expect(readCancelCount("nope")).toBe(0);
  });

  it("adds only a positive whole number of new confirms", () => {
    expect(addCancelCount(4, 3)).toBe(7);
    expect(addCancelCount(4, 0)).toBe(4);
    expect(addCancelCount(4, -1)).toBe(4);
  });
});
