import fs from "node:fs";
import path from "node:path";

export interface AppConfig {
  clientId: string;
  clientSecret: string;
  callbackUrl: string;
  appOrigin: string;
  host: string;
  port: number;
  sslCertPath: string;
  sslKeyPath: string;
  tokenStorePath: string;
  maxPerMinute: number;
  minIntervalMs: number;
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

export function loadConfig(): AppConfig {
  loadEnvFile();
  const appOrigin = (process.env.APP_ORIGIN?.trim() || "http://127.0.0.1:5173").replace(/\/$/, "");
  let parsedOrigin: URL;
  try {
    parsedOrigin = new URL(appOrigin);
  } catch {
    throw new Error(`APP_ORIGIN is not a valid URL: ${appOrigin}`);
  }
  if (parsedOrigin.protocol !== "http:" && parsedOrigin.protocol !== "https:") {
    throw new Error("APP_ORIGIN must be http or https");
  }
  return {
    clientId: process.env.SCHWAB_CLIENT_ID?.trim() ?? "",
    clientSecret: process.env.SCHWAB_CLIENT_SECRET?.trim() ?? "",
    callbackUrl:
      process.env.SCHWAB_CALLBACK_URL?.trim() || "https://127.0.0.1:3001/api/auth/callback",
    appOrigin,
    host: process.env.HOST?.trim() || "127.0.0.1",
    port: readInt("SERVER_PORT", 3001, 1, 65535),
    sslCertPath: process.env.SSL_CERT_PATH?.trim() ?? "",
    sslKeyPath: process.env.SSL_KEY_PATH?.trim() ?? "",
    tokenStorePath: path.resolve(process.env.TOKEN_STORE_PATH?.trim() || "./data/tokens.json"),
    maxPerMinute: readInt("SCHWAB_MAX_REQUESTS_PER_MINUTE", 100, 1, 120),
    minIntervalMs: readInt("SCHWAB_MIN_INTERVAL_MS", 600, 0, 60_000),
  };
}

export function credentialsConfigured(config: AppConfig): boolean {
  return config.clientId.length > 0 && config.clientSecret.length > 0;
}

function readInt(name: string, fallback: number, min: number, max: number): number {
  const raw = process.env[name];
  if (raw == null || raw.trim() === "") return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value)) throw new Error(`${name} must be an integer`);
  if (value < min || value > max) throw new Error(`${name} must be between ${min} and ${max}`);
  return value;
}
