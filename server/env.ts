import fs from "node:fs";
import path from "node:path";
import { callbackWarnings } from "./oauth";

/** Official Schwab hosts. Used only when the matching env var is unset. */
export const DEFAULT_AUTH_BASE_URL = "https://api.schwabapi.com/v1/oauth";
export const DEFAULT_TRADER_BASE_URL = "https://api.schwabapi.com/trader/v1";
export const DEFAULT_MARKET_DATA_BASE_URL = "https://api.schwabapi.com/marketdata/v1";
export const DEFAULT_APP_ORIGIN = "http://127.0.0.1:5173";
export const DEFAULT_HOST = "127.0.0.1";
export const DEFAULT_PORT = 3001;
export const DEFAULT_TOKEN_PATH = "./data/tokens.json";
export const DEFAULT_MAX_PER_MINUTE = 100;
export const DEFAULT_MIN_INTERVAL_MS = 600;

/** Required to sign in and call Schwab. Demo mode starts without them. */
export const LIVE_SETTING_NAMES = ["SCHWAB_CLIENT_ID", "SCHWAB_CLIENT_SECRET", "SCHWAB_CALLBACK_URL"] as const;

export type EnvMap = Record<string, string | undefined>;

export interface AppConfig {
  clientId: string;
  clientSecret: string;
  callbackUrl: string;
  /** Browser origin that may call this API and receive the OAuth redirect. */
  appOrigin: string;
  host: string;
  port: number;
  sslCertPath: string;
  sslKeyPath: string;
  tokenStorePath: string;
  maxPerMinute: number;
  minIntervalMs: number;
  /** OAuth base, without /authorize or /token. */
  authBaseUrl: string;
  traderBaseUrl: string;
  marketDataBaseUrl: string;
  /** Names of LIVE_SETTING_NAMES that are blank. Values are never included. */
  missingLive: string[];
  /** Plain-language callback problems. Does not include secrets. */
  callbackWarnings: string[];
}

export interface ConfigResult {
  config: AppConfig;
  errors: string[];
}

export function loadEnvFile(filePath = path.resolve(process.cwd(), ".env")): void {
  if (!fs.existsSync(filePath)) return;
  const text = fs.readFileSync(filePath, "utf8");
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

/** Trim, drop a BOM or CR, and remove one pair of wrapping quotes from a copied secret. */
export function cleanCredential(raw: string | undefined): string {
  let value = (raw ?? "").replace(/^\uFEFF/, "").replace(/\r/g, "").trim();
  if (
    (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
    (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
  ) {
    value = value.slice(1, -1).trim();
  }
  return value;
}

export function missingLiveSettings(env: EnvMap): string[] {
  const present = {
    SCHWAB_CLIENT_ID: cleanCredential(env.SCHWAB_CLIENT_ID),
    SCHWAB_CLIENT_SECRET: cleanCredential(env.SCHWAB_CLIENT_SECRET),
    SCHWAB_CALLBACK_URL: cleanCredential(env.SCHWAB_CALLBACK_URL),
  };
  return LIVE_SETTING_NAMES.filter((name) => present[name].length === 0);
}

export function describeMissingLiveSettings(missing: readonly string[]): string {
  return `Live Schwab login is missing required settings: ${missing.join(", ")}. Demo mode does not need them.`;
}

export function buildConfig(env: EnvMap): ConfigResult {
  const errors: string[] = [];
  const missingLive = missingLiveSettings(env);

  const authBaseUrl = httpsBase(env.SCHWAB_AUTH_BASE_URL, "SCHWAB_AUTH_BASE_URL", DEFAULT_AUTH_BASE_URL, errors);
  const traderBaseUrl = httpsBase(
    env.SCHWAB_TRADER_BASE_URL,
    "SCHWAB_TRADER_BASE_URL",
    DEFAULT_TRADER_BASE_URL,
    errors,
  );
  const marketDataBaseUrl = httpsBase(
    env.SCHWAB_MARKET_DATA_BASE_URL,
    "SCHWAB_MARKET_DATA_BASE_URL",
    DEFAULT_MARKET_DATA_BASE_URL,
    errors,
  );
  const appOrigin = httpOrigin(env.APP_ORIGIN, "APP_ORIGIN", DEFAULT_APP_ORIGIN, errors);
  const callbackRaw = cleanCredential(env.SCHWAB_CALLBACK_URL);
  let callbackUrl = "";
  if (callbackRaw) {
    const parsed = parseUrl(callbackRaw, "SCHWAB_CALLBACK_URL", true);
    if ("error" in parsed) errors.push(parsed.error);
    else callbackUrl = callbackRaw;
  }

  const port = readInt(env.SERVER_PORT, "SERVER_PORT", DEFAULT_PORT, 1, 65535, errors);
  const maxPerMinute = readInt(
    env.SCHWAB_MAX_REQUESTS_PER_MINUTE,
    "SCHWAB_MAX_REQUESTS_PER_MINUTE",
    DEFAULT_MAX_PER_MINUTE,
    1,
    120,
    errors,
  );
  const minIntervalMs = readInt(
    env.SCHWAB_MIN_INTERVAL_MS,
    "SCHWAB_MIN_INTERVAL_MS",
    DEFAULT_MIN_INTERVAL_MS,
    0,
    60_000,
    errors,
  );

  const config: AppConfig = {
    clientId: cleanCredential(env.SCHWAB_CLIENT_ID),
    clientSecret: cleanCredential(env.SCHWAB_CLIENT_SECRET),
    callbackUrl,
    appOrigin,
    host: env.HOST?.trim() || DEFAULT_HOST,
    port,
    sslCertPath: env.SSL_CERT_PATH?.trim() ?? "",
    sslKeyPath: env.SSL_KEY_PATH?.trim() ?? "",
    tokenStorePath: path.resolve(env.TOKEN_STORE_PATH?.trim() || DEFAULT_TOKEN_PATH),
    maxPerMinute,
    minIntervalMs,
    authBaseUrl,
    traderBaseUrl,
    marketDataBaseUrl,
    missingLive,
    callbackWarnings: callbackWarnings(callbackUrl),
  };
  return { config, errors };
}

export function loadConfig(): AppConfig {
  loadEnvFile();
  const { config, errors } = buildConfig(process.env);
  if (errors.length > 0) {
    throw new Error(errors.join("\n"));
  }
  return config;
}

export function credentialsConfigured(config: AppConfig): boolean {
  return config.missingLive.length === 0;
}

function httpsBase(raw: string | undefined, name: string, fallback: string, errors: string[]): string {
  const value = raw?.trim() || fallback;
  const parsed = parseUrl(value, name, true);
  if ("url" in parsed) return parsed.url;
  errors.push(parsed.error);
  return fallback;
}

function httpOrigin(raw: string | undefined, name: string, fallback: string, errors: string[]): string {
  const value = raw?.trim() || fallback;
  const parsed = parseUrl(value, name, false);
  if ("url" in parsed) return parsed.url;
  errors.push(parsed.error);
  return fallback;
}

function parseUrl(raw: string, name: string, httpsOnly: boolean): { url: string } | { error: string } {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { error: `${name} is not a valid URL` };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return { error: `${name} must be http or https` };
  }
  if (httpsOnly && url.protocol !== "https:") {
    return { error: `${name} must be HTTPS` };
  }
  const pathPart = url.pathname.replace(/\/$/, "");
  return { url: `${url.origin}${pathPart}${url.search}` };
}

function readInt(
  raw: string | undefined,
  name: string,
  fallback: number,
  min: number,
  max: number,
  errors: string[],
): number {
  if (raw == null || raw.trim() === "") return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value)) {
    errors.push(`${name} must be an integer`);
    return fallback;
  }
  if (value < min || value > max) {
    errors.push(`${name} must be between ${min} and ${max}`);
    return fallback;
  }
  return value;
}
