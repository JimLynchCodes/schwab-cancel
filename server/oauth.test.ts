import { describe, expect, it } from "vitest";
import { appReturnUrl, authHints, buildAuthorizeUrl, decideCallback, maskAuthorizeUrl, viteProxySecure } from "./oauth";

const redirectUri = "https://127.0.0.1:3001/api/auth/callback";

describe("authorize URL", () => {
  it("encodes the callback once and keeps Schwab's parameter order", () => {
    const url = new URL(
      buildAuthorizeUrl({
        authBaseUrl: "https://api.schwabapi.com/v1/oauth/",
        clientId: "app-key",
        redirectUri,
        state: "abc123",
      }),
    );
    expect(`${url.origin}${url.pathname}`).toBe("https://api.schwabapi.com/v1/oauth/authorize");
    expect([...url.searchParams.keys()]).toEqual(["client_id", "redirect_uri", "response_type", "state"]);
    expect(url.searchParams.get("client_id")).toBe("app-key");
    expect(url.searchParams.get("redirect_uri")).toBe(redirectUri);
    expect(url.searchParams.get("response_type")).toBe("code");
    expect(url.searchParams.get("state")).toBe("abc123");
    expect(url.search).not.toContain("%253A");
    expect(url.searchParams.get("scope")).toBeNull();
  });

  it("preserves a trailing slash on the callback instead of rewriting it", () => {
    const withSlash = "https://127.0.0.1:3001/api/auth/callback/";
    const url = new URL(
      buildAuthorizeUrl({
        authBaseUrl: "https://api.schwabapi.com/v1/oauth",
        clientId: "app-key",
        redirectUri: withSlash,
        state: "abc",
      }),
    );
    expect(url.searchParams.get("redirect_uri")).toBe(withSlash);
  });

  it("masks the client id and state for logs", () => {
    const raw = buildAuthorizeUrl({
      authBaseUrl: "https://api.schwabapi.com/v1/oauth",
      clientId: "abcdefghijklmnop",
      redirectUri,
      state: "secret-state",
    });
    const masked = maskAuthorizeUrl(raw);
    expect(masked).not.toContain("abcdefghijklmnop");
    expect(masked).not.toContain("secret-state");
    expect(masked).toContain(encodeURIComponent(redirectUri));
    expect(new URL(masked).searchParams.get("client_id")).toBe("ab…op");
  });
});

describe("callback decision", () => {
  const expected = new Set(["good-state"]);

  it("surfaces Schwab's error parameter", () => {
    const decision = decideCallback({
      error: "access_denied",
      errorDescription: "user cancelled",
      expectedStates: expected,
    });
    expect(decision.kind).toBe("error");
    if (decision.kind === "error") expect(decision.message).toContain("user cancelled");
  });

  it("accepts a state this server issued", () => {
    expect(decideCallback({ state: "good-state", code: "the-code", expectedStates: expected })).toEqual({
      kind: "ok",
      code: "the-code",
      state: "good-state",
    });
  });

  it("rejects a missing or mismatched state and a missing code", () => {
    expect(decideCallback({ state: "nope", code: "c", expectedStates: expected }).kind).toBe("error");
    expect(decideCallback({ code: "c", expectedStates: expected }).kind).toBe("error");
    expect(decideCallback({ state: "good-state", expectedStates: expected }).kind).toBe("error");
  });
});

describe("post-login redirect", () => {
  it("always returns the browser to APP_ORIGIN", () => {
    expect(appReturnUrl("http://127.0.0.1:5173", { connected: "1" })).toBe(
      "http://127.0.0.1:5173/?connected=1",
    );
    expect(appReturnUrl("http://127.0.0.1:5173/", { authError: "Modification Pending" })).toBe(
      "http://127.0.0.1:5173/?authError=Modification+Pending",
    );
    const landed = new URL(appReturnUrl("http://127.0.0.1:5173", { connected: "1" }));
    expect(landed.host).toBe("127.0.0.1:5173");
    expect(landed.hostname).not.toBe("localhost");
  });
});

describe("dev proxy TLS", () => {
  it("skips certificate checks only for loopback HTTPS", () => {
    expect(viteProxySecure("https://127.0.0.1:3001")).toBe(false);
    expect(viteProxySecure("https://localhost:3001")).toBe(false);
    expect(viteProxySecure("http://127.0.0.1:3001")).toBe(true);
    expect(viteProxySecure("https://api.example.com")).toBe(true);
  });
});

describe("auth hints", () => {
  it("mentions the login-one-step loop and a localhost callback", () => {
    const hints = authHints({
      callbackUrl: "https://localhost:3001/api/auth/callback",
      missing: [],
      httpsEnabled: true,
      appOrigin: "http://127.0.0.1:5173",
    });
    expect(hints.some((hint) => hint.includes("Modification Pending"))).toBe(true);
    expect(hints.some((hint) => hint.includes("127.0.0.1"))).toBe(true);
    expect(hints.some((hint) => hint.includes("mkcert"))).toBe(true);
  });
});
