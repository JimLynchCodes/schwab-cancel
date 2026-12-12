import type { AccountSummary } from "./types";

export interface AccountNumberRow {
  accountNumber: string;
  hashValue: string;
}

/** Last-four mask. The full account number is never returned to the browser. */
export function maskAccountNumber(accountNumber: string): string {
  const compact = accountNumber.replace(/\s+/g, "");
  const tail = compact.slice(-4);
  return `••••${tail || "????"}`;
}

/**
 * Labels are the masked account number. If two accounts share the same last four,
 * the last four of the hash are appended so the selector can tell them apart.
 * The plaintext account number prefix is not included.
 */
export function labelAccounts(rows: AccountNumberRow[]): AccountSummary[] {
  const masked = rows.map((row) => maskAccountNumber(row.accountNumber));
  const counts = new Map<string, number>();
  for (const label of masked) counts.set(label, (counts.get(label) ?? 0) + 1);
  return rows.map((row, index) => {
    const base = masked[index] ?? "••••????";
    const collision = (counts.get(base) ?? 0) > 1;
    const hashTail = row.hashValue.slice(-4);
    return {
      hashValue: row.hashValue,
      label: collision ? `${base} · ${hashTail}` : base,
    };
  });
}
