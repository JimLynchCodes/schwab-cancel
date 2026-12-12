import { describe, expect, it } from "vitest";
import {
  CONFIRM_STORAGE_KEY,
  DEFAULT_PREFERENCES,
  RESULTS_STORAGE_KEY,
  cancelFlow,
  parseConfirmSetting,
  parseResultsSetting,
  progressHeadline,
  readPreferences,
  summarizeResults,
} from "./preferences";

describe("preference parsing", () => {
  it("defaults to confirm on and the full summary", () => {
    expect(DEFAULT_PREFERENCES).toEqual({ confirmBeforeCancel: "on", results: "summary" });
    expect(parseConfirmSetting(null)).toBe("on");
    expect(parseConfirmSetting("")).toBe("on");
    expect(parseConfirmSetting("yes")).toBe("on");
    expect(parseResultsSetting(null)).toBe("summary");
    expect(parseResultsSetting("modal")).toBe("summary");
  });

  it("accepts only the off and toast values as the alternate settings", () => {
    expect(parseConfirmSetting("off")).toBe("off");
    expect(parseConfirmSetting("on")).toBe("on");
    expect(parseResultsSetting("toast")).toBe("toast");
    expect(parseResultsSetting("summary")).toBe("summary");
  });

  it("reads localStorage and falls back when storage throws", () => {
    const storage = {
      getItem(key: string) {
        if (key === CONFIRM_STORAGE_KEY) return "off";
        if (key === RESULTS_STORAGE_KEY) return "toast";
        return null;
      },
    };
    expect(readPreferences(storage)).toEqual({ confirmBeforeCancel: "off", results: "toast" });
    expect(readPreferences({ getItem: () => null })).toEqual(DEFAULT_PREFERENCES);
    expect(
      readPreferences({
        getItem() {
          throw new Error("denied");
        },
      }),
    ).toEqual(DEFAULT_PREFERENCES);
  });
});

describe("cancel flow from the toggles", () => {
  const onSummary = DEFAULT_PREFERENCES;
  const offToast = { confirmBeforeCancel: "off" as const, results: "toast" as const };

  it("keeps dialogs, the global checkbox, and the row second click while confirm is on", () => {
    expect(cancelFlow(onSummary, "global-all")).toEqual({
      confirm: true,
      requireAck: true,
      armRow: false,
      results: "summary",
    });
    expect(cancelFlow(onSummary, "scoped")).toMatchObject({ confirm: true, requireAck: false, armRow: false });
    expect(cancelFlow(onSummary, "row")).toMatchObject({ confirm: true, requireAck: false, armRow: true });
  });

  it("fires every target immediately when confirm is off, with no checkbox and no second click", () => {
    for (const target of ["global-all", "scoped", "row"] as const) {
      const flow = cancelFlow(offToast, target);
      expect(flow.confirm).toBe(false);
      expect(flow.requireAck).toBe(false);
      expect(flow.armRow).toBe(false);
      expect(flow.results).toBe("toast");
    }
  });

  it("chooses the results surface independently of confirmation", () => {
    expect(cancelFlow({ confirmBeforeCancel: "on", results: "toast" }, "scoped").results).toBe("toast");
    expect(cancelFlow({ confirmBeforeCancel: "off", results: "summary" }, "row").results).toBe("summary");
    expect(cancelFlow({ confirmBeforeCancel: "off", results: "summary" }, "global-all").confirm).toBe(false);
  });
});

describe("result headlines", () => {
  it("summarizes successes and keeps failures visible in the line", () => {
    expect(summarizeResults([{ ok: true }, { ok: true }, { ok: true }])).toEqual({
      cancelled: 3,
      failed: 0,
      uncertain: 0,
      headline: "3 cancelled",
    });
    expect(
      summarizeResults([
        { ok: true },
        { ok: true },
        { ok: true },
        { ok: true },
        { ok: true },
        { ok: true },
        { ok: true },
        { ok: false },
      ]).headline,
    ).toBe("7 cancelled, 1 failed");
  });

  it("counts uncertain cancels separately from hard failures", () => {
    expect(summarizeResults([{ ok: false, uncertain: true }, { ok: false }, { ok: true }])).toEqual({
      cancelled: 1,
      failed: 1,
      uncertain: 1,
      headline: "1 cancelled, 1 failed, 1 uncertain",
    });
  });

  it("describes in-flight progress", () => {
    expect(progressHeadline(0, 12)).toBe("Cancelling 1 of 12…");
    expect(progressHeadline(6, 12)).toBe("Cancelling 7 of 12…");
    expect(progressHeadline(12, 12)).toBe("Cancelling 12 of 12…");
  });
});
