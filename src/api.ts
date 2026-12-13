import type { PositionBook } from "../shared/openClose";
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
  books: Array<{ account: AccountSummary; orders: SchwabOrder[]; error?: string | null }>;
  quotes: Record<string, number>;
  /**
   * Positions per account hash. Null for an account means they did not load,
   * so plain BUY/SELL legs stay unclassified. Missing entirely is the same.
   */
  positions?: Record<string, PositionBook | null>;
  warnings: string[];
  fetchedAt: string;
}

export interface LoadedBook {
  account: AccountSummary;
  orders: NormalizedOrder[];
  error: string | null;
}

export interface CancelOutcome {
  ok: boolean;
  uncertain: boolean;
  status: number;
  message: string;
}

export function normalizeSnapshot(snapshot: Snapshot): LoadedBook[] {
  return snapshot.books.map((book) => ({
    account: book.account,
    error: book.error ?? null,
    orders: extractCancelTargets(
      book.orders,
      { accountHash: book.account.hashValue, accountLabel: book.account.label },
      snapshot.quotes,
      snapshot.positions?.[book.account.hashValue] ?? null,
    ),
  }));
}

export async function fetchAuthStatus(signal?: AbortSignal): Promise<AuthStatus> {
  let response: Response;
  try {
    response = await fetch(apiUrl("/api/auth/status"), { signal });
  } catch {
    throw new Error(
      "Could not read sign-in status. The page could not reach the API. Open http://127.0.0.1:5173 and keep npm run dev running.",
    );
  }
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
