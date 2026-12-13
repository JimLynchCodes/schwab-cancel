/**
 * Schwab's published authorize URL is
 * `https://api.schwabapi.com/v1/oauth/authorize?client_id={key}&redirect_uri={callback}`.
 * schwab-py also sends `response_type=code` and `state`, and those succeed when the
 * callback string is identical to the developer portal. A mismatch does not return
 * to the app: Schwab's consent "Done" stays on
 * https://sws-gateway.schwab.com/ui/host/#/login-one-step
 */

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);

export interface AuthorizeUrlInput {
  authBaseUrl: string;
  clientId: string;
  redirectUri: string;
  state: string;
}

export function buildAuthorizeUrl(input: AuthorizeUrlInput): string {
  const base = input.authBaseUrl.replace(/\/$/, "");
  const params = new URLSearchParams();
  // Order matches Schwab's sample (client_id, then redirect_uri). response_type and
  // state follow. Each value is encoded once by URLSearchParams.
  params.set("client_id", input.clientId);
  params.set("redirect_uri", input.redirectUri);
  params.set("response_type", "code");
  params.set("state", input.state);
  return `${base}/authorize?${params.toString()}`;
}

export function maskSecret(value: string): string {
  if (value.length <= 4) return "****";
  return `${value.slice(0, 2)}…${value.slice(-2)}`;
}

/** Safe to print. Replaces client_id and state. Leaves redirect_uri readable. */
export function maskAuthorizeUrl(authorizeUrl: string): string {
  const url = new URL(authorizeUrl);
  const clientId = url.searchParams.get("client_id");
  if (clientId) url.searchParams.set("client_id", maskSecret(clientId));
  if (url.searchParams.has("state")) url.searchParams.set("state", "redacted");
  return url.toString();
}

export function formatAuthorizeLog(input: Omit<AuthorizeUrlInput, "state">): string {
  const url = buildAuthorizeUrl({ ...input, state: "redacted" });
  return [
    `Schwab authorize URL (client id masked): ${maskAuthorizeUrl(url)}`,
    `redirect_uri sent to Schwab (must match the developer portal character for character): ${input.redirectUri}`,
  ].join("\n");
}

export function callbackWarnings(callbackUrl: string): string[] {
  if (!callbackUrl) return [];
  const warnings: string[] = [];
  let url: URL;
  try {
    url = new URL(callbackUrl);
  } catch {
    return [`SCHWAB_CALLBACK_URL is not a valid URL.`];
  }
  if (url.hostname === "localhost" || url.hostname === "::1") {
    warnings.push(
      "Schwab does not treat localhost as 127.0.0.1. Register and send https://127.0.0.1 with the same port and path.",
    );
  }
  if (url.protocol !== "https:") {
    warnings.push("Schwab requires the callback to be https. An http callback is rejected at the consent screen.");
  }
  if (callbackUrl.endsWith("/")) {
    warnings.push(
      "This callback ends with a slash. Schwab compares it exactly, so the portal entry must end with the same slash.",
    );
  }
  return warnings;
}

/** Browser location after Schwab returns. Always APP_ORIGIN, never a caller-supplied host. */
export function appReturnUrl(appOrigin: string, params: Record<string, string>): string {
  const url = new URL(appOrigin);
  url.pathname = "/";
  url.search = "";
  url.hash = "";
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return url.toString();
}

export interface CallbackInput {
  error?: string;
  errorDescription?: string;
  state?: string;
  code?: string;
  expectedStates: ReadonlySet<string>;
}

export type CallbackDecision =
  | { kind: "error"; message: string }
  | { kind: "ok"; code: string; state: string };

export function decideCallback(input: CallbackInput): CallbackDecision {
  if (input.error) {
    const detail = input.errorDescription?.trim() || input.error.trim();
    return {
      kind: "error",
      message: `Schwab returned an error instead of a code: ${detail}. App status must be Ready For Use. Modification Pending means Schwab will loop you back to its login page.`,
    };
  }
  const state = input.state?.trim() ?? "";
  if (!state || !input.expectedStates.has(state)) {
    return {
      kind: "error",
      message:
        "Login session expired or Schwab's state value did not match. Start Connect Schwab again from this app, and do not refresh the API process while the Schwab window is open.",
    };
  }
  const code = input.code?.trim() ?? "";
  if (!code) {
    return { kind: "error", message: "Schwab did not return an authorization code." };
  }
  return { kind: "ok", code, state };
}

/** Vite's proxy verifies upstream TLS unless this is false. Node does not trust a mkcert CA. */
export function viteProxySecure(target: string): boolean {
  try {
    const url = new URL(target);
    if (url.protocol === "https:" && LOOPBACK_HOSTS.has(url.hostname)) return false;
  } catch {
    return true;
  }
  return true;
}

export function authHints(input: {
  callbackUrl: string;
  missing: readonly string[];
  httpsEnabled: boolean;
  appOrigin: string;
}): string[] {
  const hints = [...callbackWarnings(input.callbackUrl)];
  if (input.missing.length > 0) {
    hints.push(
      `Live login is missing ${input.missing.join(", ")}. Demo mode does not need them.`,
    );
  }
  hints.push(
    "App status must be Ready For Use. Modification Pending means Schwab has not applied the callback yet, and Done sends you back to Schwab's login page (sws-gateway.schwab.com/ui/host/#/login-one-step) instead of this app. Callback edits are applied after market hours.",
  );
  if (input.httpsEnabled) {
    hints.push(
      "The API is serving HTTPS. The browser must trust that certificate (mkcert -install). The Vite dev proxy does not verify certificates for 127.0.0.1, localhost, or ::1.",
    );
  }
  hints.push(`After a successful login the browser returns to ${input.appOrigin} (or localhost on the same port). Open the app at that address.`);
  return hints;
}
