import { describe, expect, it } from "vitest";
import { rememberPrincipal, type Principal } from "../src/accounts/session.ts";
import worker from "../src/index.ts";
import type { Env } from "../src/env.ts";

const origin = "https://projects.example.test";
const account = { id: "00000000-0000-4000-8000-000000000002", name: "Synthetic", role: "owner" as const };
const session: Principal = {
  kind: "session", account: account.id, accounts: [account], sessionId: "fixture-session",
  userId: "fixture-user", email: "example@example.test", name: "Test", role: "owner",
};

function request(path: string, method: string, requestOrigin: string | null, principal: Principal = session) {
  const headers = new Headers({ "content-type": "application/json" });
  if (requestOrigin !== null) headers.set("origin", requestOrigin);
  const req = new Request(origin + path, {
    method, headers, body: method === "GET" ? undefined : JSON.stringify({ account: account.id }),
  });
  // Simulate an already verified session: the restricted database suite also
  // exercises the guard through a real sign-in cookie.
  rememberPrincipal(req, principal);
  return worker.fetch(req, { SITE_ORIGIN: origin } as Env);
}

describe("cookie-authenticated API write origin", () => {
  it.each(["https://evil.example.test", "null", null])("rejects origin %s before account switch", async (foreign) => {
    const result = await request("/api/auth/switch", "POST", foreign);
    expect(result.status).toBe(403);
    expect(result.headers.get("set-cookie")).toBeNull();
    expect(result.headers.get("cache-control")).toBe("no-store");
  });
  it("allows the legitimate same-origin account switch", async () => {
    const result = await request("/api/auth/switch", "POST", origin);
    expect(result.status).toBe(200);
    expect(result.headers.get("set-cookie")).toContain(account.id);
  });
  it("also guards session principals without a selected account", async () => {
    const result = await request("/api/auth/switch", "POST", null, {
      kind: "session-without-account", sessionId: "fixture-session", userId: "fixture-user",
      email: "example@example.test", name: "Test",
    });
    expect(result.status).toBe(403);
  });
  it("does not impose browser origins on agent bearer principals", async () => {
    const result = await request("/api/nonexistent", "POST", null, { kind: "token", account: account.id });
    expect(result.status).toBe(404);
  });
});
