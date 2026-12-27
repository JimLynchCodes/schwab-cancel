import { accountProfileFromSchwab, labelAccounts, type AccountNumberRow } from "../shared/accounts";
import type { PositionBook } from "../shared/openClose";
import { collectOrdersByStatus, mapPool, orderListQuery } from "../shared/orderWindow";
import { symbolsNeedingQuotes } from "../shared/orders";
import { marksFromSchwabQuoteResponse } from "../shared/quotes";
import { RequestPacer } from "../shared/rateLimit";
import type { AccountSummary, QuoteMap, SchwabOrder } from "../shared/types";
import type { AppConfig } from "./env";
import { buildAuthorizeUrl } from "./oauth";
import { TokenStore, refreshExpiresAt, type StoredTokens } from "./tokens";

const QUOTE_BATCH = 50;
const ACCESS_REFRESH_BUFFER_MS = 90_000;

export class SchwabRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly uncertain = false,
  ) {
    super(message);
    this.name = "SchwabRequestError";
  }
}

export interface CancelOutcome {
  ok: boolean;
  uncertain: boolean;
  status: number;
  message: string;
}

export interface OrderBook {
  account: AccountSummary;
  orders: SchwabOrder[];
  /** Set when this account's order request failed. Other accounts are still returned. */
  error: string | null;
}

export interface Snapshot {
  accounts: AccountSummary[];
  books: OrderBook[];
  quotes: QuoteMap;
  /** Null for an account whose positions request failed. An empty book means Schwab returned none. */
  positions: Record<string, PositionBook | null>;
  warnings: string[];
  fetchedAt: string;
}

interface TokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  token_type?: string;
  scope?: string;
}

export class SchwabClient {
  private readonly store: TokenStore;
  private readonly readPacer: RequestPacer;
  private readonly orderPacers = new Map<string, RequestPacer>();
  private refreshing: Promise<void> | null = null;
  private accountCache: { at: number; rows: AccountSummary[] } | null = null;

  constructor(private readonly config: AppConfig) {
    this.store = new TokenStore(config.tokenStorePath);
    // Reads may burst. The minute cap stays at maxPerMinute; the cancel interval is separate.
    this.readPacer = this.createPacer(0);
  }

  authStatus(): {
    configured: boolean;
    missing: string[];
    authenticated: boolean;
    accessExpiresAt: number | null;
    refreshExpiresAt: number | null;
  } {
    const tokens = this.store.load();
    return {
      configured: this.config.missingLive.length === 0,
      missing: this.config.missingLive,
      authenticated: tokens != null,
      accessExpiresAt: tokens?.accessExpiresAt ?? null,
      refreshExpiresAt: tokens ? refreshExpiresAt(tokens) : null,
    };
  }

  authorizationUrl(state: string): string {
    return buildAuthorizeUrl({
      authBaseUrl: this.config.authBaseUrl,
      clientId: this.config.clientId,
      redirectUri: this.config.callbackUrl,
      state,
    });
  }

  async exchangeCode(code: string): Promise<void> {
    const payload = await this.tokenRequest({
      grant_type: "authorization_code",
      code,
      redirect_uri: this.config.callbackUrl,
    });
    this.persistTokenResponse(payload, null);
  }

  logout(): void {
    this.store.clear();
    this.accountCache = null;
  }

  async snapshot(accountHash?: string): Promise<Snapshot> {
    const accounts = await this.listAccounts();
    const selected = accountHash ? accounts.filter((account) => account.hashValue === accountHash) : accounts;
    if (accountHash && selected.length === 0) {
      throw new SchwabRequestError("Unknown account", 404);
    }
    const warnings: string[] = [];
    const books: OrderBook[] = new Array(selected.length);
    const positions: Record<string, PositionBook | null> = {};
    await mapPool(
      selected.map((account, index) => ({ account, index })),
      2,
      async ({ account, index }) => {
        let accountLoadFailed = false;
        const [loadedOrders, loadedAccount] = await Promise.all([
          this.listOrders(account.hashValue),
          this.listAccount(account.hashValue).catch((failure: unknown) => {
            accountLoadFailed = true;
            warnings.push(positionWarning(account.label, failure));
            return { type: null, nickname: null, positions: null };
          }),
        ]);
        for (const warning of loadedOrders.warnings) warnings.push(`${account.label}: ${warning}`);
        if (loadedOrders.truncated) {
          warnings.push(
            `${account.label} still hit the page size after the date window was split. Some orders in that slice may be missing.`,
          );
        }
        positions[account.hashValue] = loadedAccount.positions;
        if (!accountLoadFailed && loadedAccount.positions == null) warnings.push(positionWarning(account.label));
        const error =
          loadedOrders.succeeded === 0
            ? (loadedOrders.warnings[0] ?? "Could not load orders")
            : null;
        if (error) warnings.push(`${account.label}: ${error}`);
        books[index] = {
          account: { ...account, type: loadedAccount.type, nickname: loadedAccount.nickname },
          orders: loadedOrders.orders.map(stripAccountNumber),
          error,
        };
      },
    );
    const symbols = symbolsNeedingQuotes(books.flatMap((book) => book.orders));
    let quotes: QuoteMap = {};
    if (symbols.length > 0) {
      try {
        quotes = await this.getQuotes(symbols);
      } catch (error) {
        warnings.push(
          `Quotes failed (${error instanceof Error ? error.message : "unknown error"}). Market orders without a limit are marked unknown.`,
        );
      }
    }
    const tokens = this.store.load();
    if (tokens && refreshExpiresAt(tokens) - Date.now() < 24 * 60 * 60 * 1000) {
      warnings.push("The Schwab refresh token expires within 24 hours. Sign in again to keep access.");
    }
    return {
      accounts,
      books,
      quotes,
      positions,
      warnings,
      fetchedAt: new Date().toISOString(),
    };
  }

  async cancelOrder(accountHash: string, orderId: number): Promise<CancelOutcome> {
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(accountHash)) {
      throw new SchwabRequestError("Invalid account hash", 400);
    }
    const accounts = await this.listAccounts();
    if (!accounts.some((account) => account.hashValue === accountHash)) {
      throw new SchwabRequestError("Unknown account", 404);
    }
    const url = `${this.config.traderBaseUrl}/accounts/${encodeURIComponent(accountHash)}/orders/${orderId}`;
    let response: Response;
    try {
      response = await this.request(url, { method: "DELETE" }, "order", accountHash);
    } catch (error) {
      if (error instanceof SchwabRequestError) {
        return {
          ok: false,
          uncertain: error.uncertain,
          status: error.status,
          message: error.message,
        };
      }
      return {
        ok: false,
        uncertain: true,
        status: 0,
        message: "The cancel request did not finish. Refresh before trying that order again.",
      };
    }
    if (response.status >= 200 && response.status < 300) {
      return { ok: true, uncertain: false, status: response.status, message: "Cancelled" };
    }
    const message = await this.readErrorMessage(response);
    const uncertain = response.status >= 500;
    return {
      ok: false,
      uncertain,
      status: response.status,
      message: uncertain
        ? `${message} Schwab returned a server error, so this cancel may or may not have landed. Refresh before retrying.`
        : message,
    };
  }

  private async listAccounts(): Promise<AccountSummary[]> {
    if (this.accountCache && Date.now() - this.accountCache.at < 30_000) return this.accountCache.rows;
    const response = await this.request(`${this.config.traderBaseUrl}/accounts/accountNumbers`, { method: "GET" }, "read");
    if (!response.ok) {
      throw new SchwabRequestError(await this.readErrorMessage(response), response.status);
    }
    const body = (await response.json()) as unknown;
    if (!Array.isArray(body)) throw new SchwabRequestError("Account list was not an array", 502);
    const rows: AccountNumberRow[] = [];
    for (const item of body) {
      if (!item || typeof item !== "object") continue;
      const record = item as Record<string, unknown>;
      const accountNumber = record.accountNumber == null ? "" : String(record.accountNumber);
      const hashValue = record.hashValue == null ? "" : String(record.hashValue);
      if (!accountNumber || !hashValue) continue;
      rows.push({ accountNumber, hashValue });
    }
    const labeled = labelAccounts(rows);
    this.accountCache = { at: Date.now(), rows: labeled };
    return labeled;
  }

  private async listAccount(accountHash: string): Promise<ReturnType<typeof accountProfileFromSchwab>> {
    const url = `${this.config.traderBaseUrl}/accounts/${encodeURIComponent(accountHash)}?fields=positions`;
    const response = await this.request(url, { method: "GET" }, "read");
    if (!response.ok) {
      return { type: null, nickname: null, positions: null };
    }
    return accountProfileFromSchwab(await response.json());
  }

  private async listOrders(accountHash: string) {
    return collectOrdersByStatus(async ({ fromIso, toIso, status }) => {
      const url = `${this.config.traderBaseUrl}/accounts/${encodeURIComponent(accountHash)}/orders?${orderListQuery(fromIso, toIso, status)}`;
      try {
        const response = await this.request(url, { method: "GET" }, "read");
        if (!response.ok) {
          return {
            ok: false,
            status: response.status,
            orders: [],
            message: await this.readErrorMessage(response),
          };
        }
        const body = (await response.json()) as unknown;
        if (!Array.isArray(body)) {
          return { ok: false, status: 502, orders: [], message: "Order list was not an array" };
        }
        return { ok: true, status: response.status, orders: body as SchwabOrder[], message: "" };
      } catch (error) {
        const message = error instanceof Error ? error.message : "Could not load orders";
        const status = error instanceof SchwabRequestError ? error.status : 0;
        return { ok: false, status, orders: [], message };
      }
    }, Date.now());
  }

  private async getQuotes(symbols: string[]): Promise<QuoteMap> {
    const merged: QuoteMap = {};
    for (let index = 0; index < symbols.length; index += QUOTE_BATCH) {
      const batch = symbols.slice(index, index + QUOTE_BATCH);
      const symbolsQuery = batch.map((symbol) => encodeURIComponent(symbol)).join(",");
      const response = await this.request(
        `${this.config.marketDataBaseUrl}/quotes?symbols=${symbolsQuery}&fields=quote&indicative=false`,
        { method: "GET" },
        "read",
      );
      if (!response.ok) {
        throw new SchwabRequestError(await this.readErrorMessage(response), response.status);
      }
      Object.assign(merged, marksFromSchwabQuoteResponse(await response.json()));
    }
    return merged;
  }

  private async request(
    url: string,
    init: RequestInit,
    kind: "read" | "order",
    accountHash?: string,
  ): Promise<Response> {
    let attempt = 0;
    for (;;) {
      await this.ensureFreshAccessToken();
      const tokens = this.store.load();
      if (!tokens) throw new SchwabRequestError("Not signed in to Schwab", 401);
      const pacer = kind === "order" && accountHash ? this.orderPacer(accountHash) : this.readPacer;
      let response: Response;
      try {
        response = await pacer.schedule(() => this.fetchWithToken(url, init, tokens.accessToken));
      } catch (error) {
        const uncertain = kind === "order";
        throw new SchwabRequestError(this.redact(errorText(error)), 0, uncertain);
      }
      if (response.status === 401 && attempt < 1) {
        await this.forceRefresh();
        attempt += 1;
        continue;
      }
      if (response.status === 429 && attempt < 2) {
        const retryAfter = Number(response.headers.get("retry-after"));
        const waitMs = Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter * 1000, 60_000) : 5_000;
        await delay(waitMs);
        attempt += 1;
        continue;
      }
      return response;
    }
  }

  private async fetchWithToken(url: string, init: RequestInit, accessToken: string): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set("Authorization", `Bearer ${accessToken}`);
    headers.set("Accept", "application/json");
    return fetch(url, {
      ...init,
      headers,
      signal: AbortSignal.timeout(25_000),
    });
  }

  private async ensureFreshAccessToken(): Promise<void> {
    const tokens = this.store.load();
    if (!tokens) throw new SchwabRequestError("Not signed in to Schwab", 401);
    if (tokens.accessExpiresAt - Date.now() > ACCESS_REFRESH_BUFFER_MS) return;
    await this.forceRefresh();
  }

  private async forceRefresh(): Promise<void> {
    if (!this.refreshing) {
      this.refreshing = this.refresh().finally(() => {
        this.refreshing = null;
      });
    }
    await this.refreshing;
  }

  private async refresh(): Promise<void> {
    const existing = this.store.load();
    if (!existing) throw new SchwabRequestError("Not signed in to Schwab", 401);
    const payload = await this.tokenRequest({
      grant_type: "refresh_token",
      refresh_token: existing.refreshToken,
    });
    this.persistTokenResponse(payload, existing);
  }

  private async tokenRequest(fields: Record<string, string>): Promise<TokenResponse> {
    const body = new URLSearchParams(fields);
    const response = await this.readPacer.schedule(() =>
      fetch(`${this.config.authBaseUrl}/token`, {
        method: "POST",
        headers: {
          Authorization: `Basic ${Buffer.from(`${this.config.clientId}:${this.config.clientSecret}`).toString("base64")}`,
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/json",
        },
        body,
        signal: AbortSignal.timeout(25_000),
      }),
    );
    if (!response.ok) {
      const message = await this.readErrorMessage(response);
      if (response.status === 400 || response.status === 401) {
        if (fields.grant_type === "refresh_token") this.store.clear();
        throw new SchwabRequestError(message || "Schwab rejected the token request. Sign in again.", 401);
      }
      throw new SchwabRequestError(message || "Token request failed", response.status);
    }
    return (await response.json()) as TokenResponse;
  }

  private persistTokenResponse(payload: TokenResponse, previous: StoredTokens | null): void {
    if (!payload.access_token || typeof payload.expires_in !== "number" || !Number.isFinite(payload.expires_in)) {
      throw new SchwabRequestError("Schwab token response was missing access_token or expires_in", 502);
    }
    const refreshToken = payload.refresh_token || previous?.refreshToken;
    if (!refreshToken) {
      throw new SchwabRequestError("Schwab token response was missing a refresh token", 502);
    }
    const now = Date.now();
    const refreshRotated = previous != null && refreshToken !== previous.refreshToken;
    this.store.save({
      accessToken: payload.access_token,
      refreshToken,
      accessExpiresAt: now + payload.expires_in * 1000,
      refreshObtainedAt: previous == null || refreshRotated ? now : previous.refreshObtainedAt,
      scope: payload.scope ?? previous?.scope,
      tokenType: payload.token_type ?? previous?.tokenType,
    });
  }

  private async readErrorMessage(response: Response): Promise<string> {
    const text = await response.text();
    if (!text) return `Schwab responded HTTP ${response.status}`;
    try {
      const parsed = JSON.parse(text) as {
        message?: string;
        error?: string;
        error_description?: string;
        errors?: string[];
      };
      const parts = [parsed.message, parsed.error_description, parsed.error, ...(parsed.errors ?? [])].filter(
        (part): part is string => typeof part === "string" && part.length > 0,
      );
      if (parts.length > 0) return this.redact(parts.join("; ").slice(0, 400));
    } catch {
      // Schwab sometimes returns an empty or plain-text body.
    }
    return this.redact(text.slice(0, 300));
  }

  private redact(text: string): string {
    const tokens = this.store.load();
    let out = text;
    const secrets = [tokens?.accessToken, tokens?.refreshToken, this.config.clientSecret, this.config.clientId];
    for (const secret of secrets) {
      if (secret && secret.length > 0) out = out.split(secret).join("[redacted]");
    }
    return out;
  }

  private orderPacer(accountHash: string): RequestPacer {
    const existing = this.orderPacers.get(accountHash);
    if (existing) return existing;
    const created = this.createPacer();
    this.orderPacers.set(accountHash, created);
    return created;
  }

  private createPacer(minIntervalMs = this.config.minIntervalMs): RequestPacer {
    return new RequestPacer({
      maxPerWindow: this.config.maxPerMinute,
      windowMs: 60_000,
      minIntervalMs,
    });
  }
}

function positionWarning(label: string, error?: unknown): string {
  const detail = error instanceof Error && error.message ? ` (${error.message})` : "";
  return `${label} positions could not be loaded${detail}. Buy and sell orders without an opening or closing effect are left unclassified.`;
}

function stripAccountNumber(order: SchwabOrder): SchwabOrder {
  const rest: SchwabOrder = { ...order };
  delete rest.accountNumber;
  if (order.childOrderStrategies) {
    rest.childOrderStrategies = order.childOrderStrategies.map(stripAccountNumber);
  }
  return rest;
}

function errorText(error: unknown): string {
  if (error instanceof Error) {
    if (error.name === "TimeoutError" || error.name === "AbortError") {
      return "The request to Schwab timed out.";
    }
    return error.message;
  }
  return "Request to Schwab failed.";
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
