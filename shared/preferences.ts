export type ConfirmSetting = "on" | "off";
export type ResultsSetting = "summary" | "toast";

export interface UiPreferences {
  confirmBeforeCancel: ConfirmSetting;
  results: ResultsSetting;
}

export const DEFAULT_PREFERENCES: UiPreferences = {
  confirmBeforeCancel: "on",
  results: "summary",
};

export const CONFIRM_STORAGE_KEY = "killswitch-confirm";
export const RESULTS_STORAGE_KEY = "killswitch-results";

export type CancelTarget = "global-all" | "scoped" | "row";

export interface CancelFlow {
  /** Show a confirm dialog (bulk) or a second click (row) before sending. */
  confirm: boolean;
  /** Extra checkbox. Only global Cancel ALL, and only while confirm is on. */
  requireAck: boolean;
  /** Row Cancel becomes Confirm on the first click. */
  armRow: boolean;
  results: ResultsSetting;
}

export interface ResultCounts {
  cancelled: number;
  failed: number;
  uncertain: number;
  /** Compact line such as "7 cancelled, 1 failed". */
  headline: string;
}

export interface StorageLike {
  getItem(key: string): string | null;
}

export function parseConfirmSetting(raw: string | null | undefined): ConfirmSetting {
  return raw === "off" ? "off" : "on";
}

export function parseResultsSetting(raw: string | null | undefined): ResultsSetting {
  return raw === "toast" ? "toast" : "summary";
}

export function readPreferences(storage: StorageLike): UiPreferences {
  try {
    return {
      confirmBeforeCancel: parseConfirmSetting(storage.getItem(CONFIRM_STORAGE_KEY)),
      results: parseResultsSetting(storage.getItem(RESULTS_STORAGE_KEY)),
    };
  } catch {
    return { ...DEFAULT_PREFERENCES };
  }
}

/** What a click should do for this target under the saved toggles. */
export function cancelFlow(prefs: UiPreferences, target: CancelTarget): CancelFlow {
  const confirm = prefs.confirmBeforeCancel === "on";
  return {
    confirm,
    requireAck: confirm && target === "global-all",
    armRow: confirm && target === "row",
    results: prefs.results === "toast" ? "toast" : "summary",
  };
}

export function progressHeadline(done: number, total: number): string {
  const current = Math.min(Math.max(done, 0) + 1, Math.max(total, 1));
  return `Cancelling ${current} of ${total}…`;
}

export function summarizeResults(rows: ReadonlyArray<{ ok: boolean; uncertain?: boolean }>): ResultCounts {
  let cancelled = 0;
  let failed = 0;
  let uncertain = 0;
  for (const row of rows) {
    if (row.ok) cancelled += 1;
    else if (row.uncertain) uncertain += 1;
    else failed += 1;
  }
  const parts = [`${cancelled} cancelled`];
  if (failed > 0) parts.push(`${failed} failed`);
  if (uncertain > 0) parts.push(`${uncertain} uncertain`);
  return { cancelled, failed, uncertain, headline: parts.join(", ") };
}
