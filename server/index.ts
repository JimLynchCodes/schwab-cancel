import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import path from "node:path";
import { fileURLToPath } from "node:url";
import crypto from "node:crypto";
import express, { type NextFunction, type Request, type Response } from "express";
import { credentialsConfigured, describeMissingLiveSettings, loadConfig } from "./env";
import { SchwabClient, SchwabRequestError } from "./schwab";

const config = loadConfig();
if (config.missingLive.length > 0) {
  console.warn(describeMissingLiveSettings(config.missingLive));
}
const schwab = new SchwabClient(config);
const pendingStates = new Map<string, number>();
const STATE_TTL_MS = 10 * 60 * 1000;

const app = express();
app.disable("x-powered-by");
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (typeof origin === "string" && origin === config.appOrigin) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  }
  if (req.method === "OPTIONS") {
    res.status(204).end();
    return;
  }
  next();
});
app.use((_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Cache-Control", "no-store");
  next();
});
app.use((req, res, next) => {
  res.on("finish", () => {
    const loggedPath = req.path.startsWith("/api/auth/callback") ? "/api/auth/callback" : req.path;
    console.log(`${req.method} ${loggedPath} ${res.statusCode}`);
  });
  next();
});

app.get("/api/health", (_req, res) => {
  res.json({ ok: true });
});

app.get("/api/auth/status", (_req, res) => {
  res.json(schwab.authStatus());
});

app.get("/api/auth/login", (_req, res) => {
  if (!credentialsConfigured(config)) {
    redirectToApp(res, { authError: describeMissingLiveSettings(config.missingLive) });
    return;
  }
  pruneStates();
  const state = crypto.randomBytes(16).toString("hex");
  pendingStates.set(state, Date.now() + STATE_TTL_MS);
  res.redirect(schwab.authorizationUrl(state));
});

app.get("/api/auth/callback", async (req, res, next) => {
  try {
    const oauthError = singleQuery(req.query.error);
    if (oauthError) {
      const description = singleQuery(req.query.error_description) ?? oauthError;
      redirectToApp(res, { authError: description });
      return;
    }
    const state = singleQuery(req.query.state);
    const code = singleQuery(req.query.code);
    const expiry = state ? pendingStates.get(state) : undefined;
    if (state) pendingStates.delete(state);
    if (!state || expiry == null || expiry < Date.now()) {
      redirectToApp(res, { authError: "Login session expired. Start the Schwab sign-in again." });
      return;
    }
    if (!code) {
      redirectToApp(res, { authError: "Schwab did not return an authorization code." });
      return;
    }
    await schwab.exchangeCode(code);
    redirectToApp(res, { connected: "1" });
  } catch (error) {
    if (error instanceof SchwabRequestError) {
      redirectToApp(res, { authError: error.message });
      return;
    }
    next(error);
  }
});

app.post("/api/auth/logout", (_req, res) => {
  schwab.logout();
  res.json({ ok: true });
});

app.get("/api/snapshot", async (req, res, next) => {
  try {
    const accountHash = singleQuery(req.query.accountHash);
    res.json(await schwab.snapshot(accountHash));
  } catch (error) {
    next(error);
  }
});

app.delete("/api/accounts/:accountHash/orders/:orderId", async (req, res, next) => {
  try {
    const orderId = Number(req.params.orderId);
    if (!Number.isSafeInteger(orderId) || orderId <= 0) {
      res.status(400).json({ error: "Invalid order id" });
      return;
    }
    const outcome = await schwab.cancelOrder(req.params.accountHash, orderId);
    res.status(outcome.ok ? 200 : outcome.status || 502).json(outcome);
  } catch (error) {
    next(error);
  }
});

if (process.env.NODE_ENV === "production") {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const distDir = path.resolve(here, "../dist");
  app.use(express.static(distDir));
  app.use((req, res, next) => {
    if (req.method !== "GET" || req.path.startsWith("/api")) {
      next();
      return;
    }
    res.sendFile(path.join(distDir, "index.html"), (error) => {
      if (error) next();
    });
  });
}

app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (error instanceof SchwabRequestError) {
    const status = error.status >= 400 && error.status < 600 ? error.status : 502;
    res.status(status).json({ error: error.message });
    return;
  }
  console.error(error instanceof Error ? error.name : "request failed");
  res.status(500).json({ error: "Unexpected server error" });
});

function redirectToApp(res: Response, params: Record<string, string>): void {
  const url = new URL(config.appOrigin);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  res.redirect(url.toString());
}

function singleQuery(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function pruneStates(): void {
  const now = Date.now();
  for (const [state, expiry] of pendingStates) {
    if (expiry < now) pendingStates.delete(state);
  }
}

function listen(): void {
  const onListening = () => {
    const scheme = config.sslCertPath && config.sslKeyPath ? "https" : "http";
    console.log(`API listening on ${scheme}://${config.host}:${config.port}`);
  };
  if (config.sslCertPath && config.sslKeyPath) {
    const server = https.createServer(
      {
        cert: fs.readFileSync(config.sslCertPath),
        key: fs.readFileSync(config.sslKeyPath),
      },
      app,
    );
    server.listen(config.port, config.host, onListening);
    return;
  }
  http.createServer(app).listen(config.port, config.host, onListening);
}

listen();
