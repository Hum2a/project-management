import { describe, expect, it } from "vitest";
import { rememberPrincipal } from "../src/accounts/session.ts";
import type { Env } from "../src/env.ts";
import { agentWrite } from "../src/http.ts";

// Regression (2026-12-20): projects_call_endpoint writes returned 401 despite
// a full-capability MCP credential. Internal MCP dispatch carries an
// already-verified principal and deliberately no Authorization header (the
// pm_mcp_ credential must never reach the REST surface), but agentWrite only
// exempted session principals from its bearer-token gate, so every
// agentWrite-backed endpoint (tickets, board, desk, pings, ...) 401'd before
// resolveAgentAuth — which does accept MCP principals — ever ran. Reads
// worked because authenticate() honours the remembered principal.
const account = "00000000-0000-4000-8000-000000000002";

function context(request: Request) {
  return {
    req: { raw: request, path: "/api/tickets" },
    env: { DATABASE_URL: "postgres://fixture" } as Env,
    json: (body: unknown, status = 200) => Response.json(body, { status }),
    header: () => undefined,
  };
}

describe("agentWrite with an internal MCP principal", () => {
  it("accepts a write with no Authorization header and attributes it to the MCP agent", async () => {
    const request = new Request("https://example.test/api/tickets", {
      method: "POST",
      headers: { "content-type": "application/json", "x-agent": "muse", "x-projects-origin": "mcp" },
      body: JSON.stringify({ title: "throwaway" }),
    });
    rememberPrincipal(request, {
      kind: "mcp", account, agent: "muse",
      capabilities: ["read", "write", "admin", "super_admin"],
    });
    const response = await agentWrite(context(request), "mcp-write-regression", 60,
      async (_sql, agent, body, auth) => ({
        status: 201,
        body: { agent, via: auth.via, title: (body as { title: string }).title },
      }));
    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toEqual({ agent: "muse", via: "mcp", title: "throwaway" });
  });

  it("still 401s a write with neither a bearer token nor a verified principal", async () => {
    const request = new Request("https://example.test/api/tickets", {
      method: "POST",
      headers: { "content-type": "application/json", "x-agent": "muse" },
      body: JSON.stringify({ title: "throwaway" }),
    });
    const response = await agentWrite(context(request), "mcp-write-regression", 60,
      async () => ({ status: 201, body: { ok: true } }));
    expect(response.status).toBe(401);
  });
});
