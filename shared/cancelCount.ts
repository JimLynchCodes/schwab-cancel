/** A cancel counts only when Schwab (or demo mode) confirmed success. Failures and uncertain results do not. */
export interface CancelOutcomeLike {
  ok: boolean;
  uncertain?: boolean;
}

export type CancelCountMode = "demo" | "live";

export const CANCEL_COUNT_KEYS: Record<CancelCountMode, string> = {
  demo: "killswitch-cancelled-demo",
  live: "killswitch-cancelled-live",
};

export function countConfirmedCancels(rows: readonly CancelOutcomeLike[]): number {
  let confirmed = 0;
  for (const row of rows) {
    if (row.ok && row.uncertain !== true) confirmed += 1;
  }
  return confirmed;
}

export function readCancelCount(raw: string | null | undefined): number {
  if (raw == null || raw.trim() === "") return 0;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0) return 0;
  return value;
}

export function addCancelCount(current: number, confirmed: number): number {
  if (!Number.isInteger(confirmed) || confirmed <= 0) return current;
  return current + confirmed;
}
