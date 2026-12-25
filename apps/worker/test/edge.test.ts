import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { resetIsolationCheckForTests } from "../src/accounts/session.ts";
import * as database from "../src/db.ts";
import worker from "../src/index.ts";

const env = (extra: Record<string, unknown> = {}) =>
  ({
    SITE_ORIGIN: "https://projects.humza.website",
    ASSETS: {
      fetch: async () =>
        new Response("<html>shell</html>", { headers: { "content-type": "text/html" } }),
    },
    ...extra,
  }) as never;

const call = (request: Request, bindings = env()) =>
  worker.fetch(request, bindings, {} as ExecutionContext);

describe("edge headers and HTTPS (PRJ-718/719/720)", () => {
  it("redirects plain HTTP to HTTPS with 301", async () => {
    const response = await call(new Request("http://projects.humza.website/login?next=/desk", { headers: { "cf-ray": "test" } }));
    expect(response.status).toBe(301);
    expect(response.headers.get("location")).toBe("https://projects.humza.website/login?next=/desk");
  });

  it("serves SPA routes with HSTS, CSP without unsafe-inline script, and framing protection", async () => {
    for (const path of ["/", "/login"]) {
      const response = await call(new Request(`https://projects.humza.website${path}`));
      expect(response.status).toBe(200);
      expect(response.headers.get("strict-transport-security")).toContain("max-age=31536000");
      const csp = response.headers.get("content-security-policy") ?? "";
      expect(csp).toContain("script-src 'self';");
      expect(csp).not.toContain("script-src 'self' 'unsafe-inline'");
      expect(response.headers.get("x-frame-options")).toBe("DENY");
      expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    }
  });

  it("keeps the _headers fallback in step and the bootstrap external", () => {
    const headers = readFileSync(new URL("../../web/public/_headers", import.meta.url), "utf8");
    expect(headers).toContain("Strict-Transport-Security: max-age=31536000");
    expect(headers).toContain("script-src 'self';");
    const html = readFileSync(new URL("../../web/index.html", import.meta.url), "utf8");
    expect(html).toContain('<script src="/theme-bootstrap.js"></script>');
    expect(html).not.toMatch(/<script>\s*try/);
  });
});

describe("rate limits and payload caps (PRJ-725/726/727/729)", () => {
  it("uses the shared binding when present and returns 429 past the limit", async () => {
    let calls = 0;
    const bindings = env({
      RATE_LIMIT_10: {
        limit: async () => ({ success: ++calls <= 1 }),
      },
    });
    const first = await call(
      new Request("https://projects.humza.website/api/ask", { method: "POST", body: "{}" }),
      bindings,
    );
    expect(first.status).not.toBe(429);
    const second = await call(
      new Request("https://projects.humza.website/api/ask", { method: "POST", body: "{}" }),
      bindings,
    );
    expect(second.status).toBe(429);
    expect(await second.json()).toEqual({ error: "rate limited" });
  });

  it("rejects oversize write bodies by declared length and by streamed bytes", async () => {
    const declared = await call(
      new Request("https://projects.humza.website/api/ask", {
        method: "POST",
        headers: { "content-length": "9000000" },
        body: "{}",
      }),
    );
    expect(declared.status).toBe(413);
    // 300KB of multibyte text: byte count, not character count, decides.
    const streamed = await call(
      new Request("https://projects.humza.website/api/ask", {
        method: "POST",
        body: JSON.stringify({ question: "é".repeat(150_000) }),
      }),
    );
    expect(streamed.status).toBe(413);
  });
});

describe("generic 500s (PRJ-728)", () => {
  it("does not leak internal error detail after an authorized request reaches a failed read", async () => {
    // The auth gate is independently fail-closed. Give the route a valid
    // synthetic catalog result so this still exercises the generic 500
    // handler rather than relying on an accidentally cached no-DB decision.
    resetIsolationCheckForTests();
    vi.spyOn(database, "getSystemSql").mockReturnValue(
      (async () => [{ bypass: false, migrated: true, protected: true }]) as unknown as database.Sql,
    );
    vi.spyOn(database, "getSql").mockImplementation(() => { throw new Error("private fixture detail"); });
    try {
      const response = await call(
        new Request("https://projects.humza.website/api/tickets/PRJ-1"),
        env({ DATABASE_URL: "postgres://localhost/fixture" }),
      );
      expect(response.status).toBe(500);
      expect(await response.json()).toEqual({ error: "internal error" });
      expect(response.headers.get("x-request-id")).toBeTruthy();
    } finally {
      vi.restoreAllMocks();
      resetIsolationCheckForTests();
    }
  });

  it("fails closed when neither the isolation catalog nor the owner fallback can be checked", async () => {
    resetIsolationCheckForTests();
    vi.spyOn(database, "getSystemSql").mockReturnValue(
      (async () => { throw new Error("private fixture detail"); }) as unknown as database.Sql,
    );
    const getData = vi.spyOn(database, "getSql");
    try {
      const response = await call(
        new Request("https://projects.humza.website/api/tickets/PRJ-1"),
        env({ DATABASE_URL: "postgres://localhost/fixture" }),
      );
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({ error: "the database is unavailable, so account isolation could not be checked" });
      expect(getData).not.toHaveBeenCalled();
    } finally {
      vi.restoreAllMocks();
      resetIsolationCheckForTests();
    }
  });

  it.each([
    ["an unreachable database", async () => { throw new Error("private fixture detail"); }, "the database is unavailable, so account isolation could not be checked"],
    ["a role that bypasses isolation", async () => [{ bypass: true, migrated: true, protected: false }], "the database role can bypass account isolation"],
  ])("with sign-in on, denies and correctly names %s", async (_name, read, error) => {
    resetIsolationCheckForTests();
    vi.spyOn(database, "getSystemSql").mockReturnValue(read as unknown as database.Sql);
    const getData = vi.spyOn(database, "getSql");
    try {
      const response = await call(
        new Request("https://projects.humza.website/api/health"),
        env({ DATABASE_URL: "postgres://localhost/fixture", ACCOUNTS_ENABLED: "true", AUTH_SECRET: "x".repeat(32), SITE_ORIGIN: "https://projects.humza.website" }),
      );
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({ error });
      expect(getData).not.toHaveBeenCalled();
    } finally {
      vi.restoreAllMocks();
      resetIsolationCheckForTests();
    }
  });
});
