import { extractCancelTargets } from "../shared/orders";
import type { AccountSummary, NormalizedOrder, SchwabOrder } from "../shared/types";
import { apiUrl } from "./publicConfig";

export interface AuthStatus {
  configured: boolean;
  missing?: string[];
  authenticated: boolean;
  accessExpiresAt: number | null;
  refreshExpiresAt: number | null;
}

export interface Snapshot {
  accounts: AccountSummary[];
  books: Array<{ account: AccountSummary; orders: SchwabOrder[] }>;
  quotes: Record<string, number>;
  warnings: string[];
  fetchedAt: string;
}

export interface CancelOutcome {
  ok: boolean;
  uncertain: boolean;
  status: number;
  message: string;
}

export function normalizeSnapshot(snapshot: Snapshot): NormalizedOrder[] {
  return snapshot.books.flatMap((book) =>
    extractCancelTargets(
      book.orders,
      { accountHash: book.account.hashValue, accountLabel: book.account.label },
      snapshot.quotes,
    ),
  );
}

export async function fetchAuthStatus(signal?: AbortSignal): Promise<AuthStatus> {
  const response = await fetch(apiUrl("/api/auth/status"), { signal });
  if (!response.ok) throw new Error("Could not read sign-in status");
  return (await response.json()) as AuthStatus;
}

export async function fetchSnapshot(signal?: AbortSignal): Promise<Snapshot> {
  const response = await fetch(apiUrl("/api/snapshot"), { signal });
  const body = (await response.json().catch(() => ({}))) as { error?: string };
  if (!response.ok) throw new Error(body.error || `Could not load orders (${response.status})`);
  return body as Snapshot;
}

export async function cancelLiveOrder(accountHash: string, orderId: number): Promise<CancelOutcome> {
  const response = await fetch(
    apiUrl(`/api/accounts/${encodeURIComponent(accountHash)}/orders/${orderId}`),
    { method: "DELETE" },
  );
  const body = (await response.json().catch(() => null)) as CancelOutcome | { error?: string } | null;
  if (body && "ok" in body && typeof body.ok === "boolean") return body;
  const message = body && "error" in body && body.error ? body.error : `HTTP ${response.status}`;
  return { ok: false, uncertain: response.status >= 500 || response.status === 0, status: response.status, message };
}

export async function logoutLive(): Promise<void> {
  const response = await fetch(apiUrl("/api/auth/logout"), { method: "POST" });
  if (!response.ok) throw new Error("Could not sign out");
}
