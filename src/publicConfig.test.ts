import { describe, expect, it } from "vitest";
import { joinApiUrl, parseDemoModeDefault } from "./publicConfig";

describe("frontend public config", () => {
  it("defaults the first visit to demo mode", () => {
    expect(parseDemoModeDefault(undefined)).toBe("demo");
    expect(parseDemoModeDefault("")).toBe("demo");
    expect(parseDemoModeDefault("DEMO")).toBe("demo");
    expect(parseDemoModeDefault("live")).toBe("live");
    expect(parseDemoModeDefault(" Live ")).toBe("live");
  });

  it("joins the backend base without dropping the /api path", () => {
    expect(joinApiUrl(undefined, "/api/auth/status")).toBe("/api/auth/status");
    expect(joinApiUrl("", "api/snapshot")).toBe("/api/snapshot");
    expect(joinApiUrl("http://127.0.0.1:3001/", "/api/auth/login")).toBe("http://127.0.0.1:3001/api/auth/login");
  });
});
