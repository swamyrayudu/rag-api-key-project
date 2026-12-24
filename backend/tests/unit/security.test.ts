import { DrizzleQueryError } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { createLogger } from "../../src/utils/logger.ts";
import { parseEnv, reachableDatabaseUrl } from "../../src/config/env.ts";
import { safeNextPath } from "../../src/services/auth.service.ts";
import { TokenService } from "../../src/services/token.service.ts";

it("only redirects to pages on our own site after sign-in", () => {
  expect(safeNextPath("/chat/1?x=2")).toBe("/chat/1?x=2");
  for (const bad of ["https://evil.com", "//evil.com", "/\\evil.com", "/.//evil.com", "/\t/evil.com", "javascript:alert(1)", undefined, ["/a"]]) {
    expect(safeNextPath(bad)).toBe("/dashboard");
  }
});

describe("tokens", () => {
  const id = "7b0c9a52-3f0a-4f5e-9d53-0a8f6b1c2d3e";
  const tokens = new TokenService("a".repeat(32), 3600);

  it("cannot be used for another purpose, forged, or used after expiry", () => {
    expect(tokens.verifySession(tokens.signSession(id, 1))).toMatchObject({ sub: id, ver: 1 });
    const ticket = { sub: id, documentId: id, knowledgeBaseId: id, filename: "a", storagePath: "b" };
    expect(tokens.verifySession(tokens.signUploadTicket(ticket))).toBeNull();
    expect(new TokenService("b".repeat(32), 3600).verifySession(tokens.signSession(id, 1))).toBeNull();
    const expired = new TokenService("a".repeat(32), -10);
    expect(tokens.verifySession(expired.signSession(id, 1))).toBeNull();
  });
});

it("names missing settings without printing any values", () => {
  expect(() => parseEnv({ JWT_SECRET: "short-secret", GEMINI_API_KEY: "" })).toThrow(/JWT_SECRET: must be at least 32/);
  expect(() => parseEnv({ JWT_SECRET: "short-secret" })).not.toThrow(/short-secret/);
});

describe("database address", () => {
  const host = "region.pooler.supabase.com";

  it("switches the direct Supabase address to the pooler and keeps the password", () => {
    expect(reachableDatabaseUrl("postgresql://postgres:p%40ss@db.abc123.supabase.co:5432/postgres", host)).toBe(
      "postgresql://postgres.abc123:p%40ss@region.pooler.supabase.com:6543/postgres",
    );
  });

  it("leaves every other address alone", () => {
    for (const url of [
      "postgresql://postgres.abc:pw@other.pooler.supabase.com:6543/postgres",
      "postgres://user:pw@localhost:5432/app",
      "postgres://user:pw@db.abc.supabase.co.evil.com:5432/app",
    ]) {
      expect(reachableDatabaseUrl(url, host)).toBe(url);
    }
  });
});

it("the log never contains the values of a failed query, however deep the error is wrapped", () => {
  const lines: string[] = [];
  const logger = createLogger("info", { write: (line: string) => void lines.push(line) });
  const query = new DrizzleQueryError("select 1 where key = $1", ["secret-value"], new Error("no connection"));
  logger.error({ err: new Error("outer", { cause: new Error("middle", { cause: query }) }) }, "failed");
  expect(lines[0]).toContain("no connection");
  expect(lines[0]).toContain("outer");
  expect(lines[0]).not.toContain("secret-value");
});
