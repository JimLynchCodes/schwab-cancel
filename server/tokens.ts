import fs from "node:fs";
import path from "node:path";

export interface StoredTokens {
  accessToken: string;
  refreshToken: string;
  accessExpiresAt: number;
  /** When the current refresh-token string was first stored. Schwab's guide says 7 days. */
  refreshObtainedAt: number;
  scope?: string;
  tokenType?: string;
}

const REFRESH_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;

export class TokenStore {
  constructor(private readonly filePath: string) {}

  load(): StoredTokens | null {
    let raw: string;
    try {
      raw = fs.readFileSync(this.filePath, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      console.error("Could not read the token file. Sign in again.");
      return null;
    }
    try {
      const parsed = JSON.parse(raw) as Partial<StoredTokens>;
      if (typeof parsed.accessToken !== "string" || typeof parsed.refreshToken !== "string") return null;
      if (typeof parsed.accessExpiresAt !== "number" || typeof parsed.refreshObtainedAt !== "number") return null;
      return {
        accessToken: parsed.accessToken,
        refreshToken: parsed.refreshToken,
        accessExpiresAt: parsed.accessExpiresAt,
        refreshObtainedAt: parsed.refreshObtainedAt,
        scope: typeof parsed.scope === "string" ? parsed.scope : undefined,
        tokenType: typeof parsed.tokenType === "string" ? parsed.tokenType : undefined,
      };
    } catch {
      console.error("Token file was not valid JSON. Sign in again.");
      return null;
    }
  }

  save(tokens: StoredTokens): void {
    const directory = path.dirname(this.filePath);
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    const temporary = `${this.filePath}.${process.pid}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify(tokens), { mode: 0o600 });
    fs.renameSync(temporary, this.filePath);
    fs.chmodSync(this.filePath, 0o600);
  }

  clear(): void {
    try {
      fs.unlinkSync(this.filePath);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
}

export function refreshExpiresAt(tokens: StoredTokens): number {
  return tokens.refreshObtainedAt + REFRESH_LIFETIME_MS;
}
