import { describe, expect, it } from "vitest";
import {
  DEFAULT_AUTH_BASE_URL,
  DEFAULT_MARKET_DATA_BASE_URL,
  DEFAULT_TRADER_BASE_URL,
  buildConfig,
  describeMissingLiveSettings,
  missingLiveSettings,
} from "./env";

describe("backend env", () => {
  it("starts with official Schwab hosts and names every missing live setting", () => {
    const { config, errors } = buildConfig({});
    expect(errors).toEqual([]);
    expect(config.authBaseUrl).toBe(DEFAULT_AUTH_BASE_URL);
    expect(config.traderBaseUrl).toBe(DEFAULT_TRADER_BASE_URL);
    expect(config.marketDataBaseUrl).toBe(DEFAULT_MARKET_DATA_BASE_URL);
    expect(config.missingLive).toEqual(["SCHWAB_CLIENT_ID", "SCHWAB_CLIENT_SECRET", "SCHWAB_CALLBACK_URL"]);
    expect(config.port).toBe(3001);
    expect(config.appOrigin).toBe("http://127.0.0.1:5173");
  });

  it("does not echo secret values when reporting what is missing", () => {
    const secret = "super-secret-value";
    const missing = missingLiveSettings({ SCHWAB_CLIENT_SECRET: secret });
    const message = describeMissingLiveSettings(missing);
    expect(missing).toEqual(["SCHWAB_CLIENT_ID", "SCHWAB_CALLBACK_URL"]);
    expect(message).toContain("SCHWAB_CLIENT_ID");
    expect(message).toContain("SCHWAB_CALLBACK_URL");
    expect(message).not.toContain(secret);
    expect(message).toContain("Demo mode does not need them");
  });

  it("accepts a full live configuration and strips trailing slashes from bases", () => {
    const { config, errors } = buildConfig({
      SCHWAB_CLIENT_ID: "app-key",
      SCHWAB_CLIENT_SECRET: "app-secret",
      SCHWAB_CALLBACK_URL: "https://127.0.0.1:3001/api/auth/callback/",
      SCHWAB_AUTH_BASE_URL: "https://api.schwabapi.com/v1/oauth/",
      SCHWAB_TRADER_BASE_URL: "https://api.schwabapi.com/trader/v1/",
      SCHWAB_MARKET_DATA_BASE_URL: "https://api.schwabapi.com/marketdata/v1/",
      APP_ORIGIN: "http://127.0.0.1:5173/",
      SERVER_PORT: "4000",
      TOKEN_STORE_PATH: "./data/tokens.json",
    });
    expect(errors).toEqual([]);
    expect(config.missingLive).toEqual([]);
    expect(config.clientId).toBe("app-key");
    expect(config.callbackUrl).toBe("https://127.0.0.1:3001/api/auth/callback/");
    expect(config.authBaseUrl).toBe(DEFAULT_AUTH_BASE_URL);
    expect(config.traderBaseUrl).toBe(DEFAULT_TRADER_BASE_URL);
    expect(config.marketDataBaseUrl).toBe(DEFAULT_MARKET_DATA_BASE_URL);
    expect(config.appOrigin).toBe("http://127.0.0.1:5173");
    expect(config.port).toBe(4000);
  });

  it("names each invalid setting instead of crashing with a generic error", () => {
    const { errors } = buildConfig({
      SCHWAB_CLIENT_ID: "key",
      SCHWAB_CLIENT_SECRET: "secret",
      SCHWAB_CALLBACK_URL: "http://127.0.0.1:3001/api/auth/callback",
      SCHWAB_TRADER_BASE_URL: "not a url",
      SCHWAB_MARKET_DATA_BASE_URL: "http://example.com/marketdata/v1",
      APP_ORIGIN: "ftp://files.example",
      SERVER_PORT: "eighty",
      SCHWAB_MAX_REQUESTS_PER_MINUTE: "500",
    });
    expect(errors).toEqual([
      "SCHWAB_TRADER_BASE_URL is not a valid URL",
      "SCHWAB_MARKET_DATA_BASE_URL must be HTTPS",
      "APP_ORIGIN must be http or https",
      "SCHWAB_CALLBACK_URL must be HTTPS",
      "SERVER_PORT must be an integer",
      "SCHWAB_MAX_REQUESTS_PER_MINUTE must be between 1 and 120",
    ]);
  });
});
