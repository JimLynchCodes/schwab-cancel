/** Non-secret settings baked in by Vite. Only VITE_ variables are readable here. */

export type AppMode = "demo" | "live";

export function parseDemoModeDefault(raw: string | undefined): AppMode {
  return raw?.trim().toLowerCase() === "live" ? "live" : "demo";
}

/** Empty base means same-origin paths such as /api/snapshot. */
export function joinApiUrl(base: string | undefined, path: string): string {
  const suffix = path.startsWith("/") ? path : `/${path}`;
  const trimmed = (base ?? "").trim().replace(/\/$/, "");
  return `${trimmed}${suffix}`;
}

export function apiUrl(path: string): string {
  return joinApiUrl(import.meta.env.VITE_API_BASE_URL, path);
}

export function defaultAppMode(): AppMode {
  return parseDemoModeDefault(import.meta.env.VITE_DEMO_MODE_DEFAULT);
}
