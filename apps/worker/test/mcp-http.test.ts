import { describe, expect, it, vi } from "vitest";
import { handleProjectsMcp } from "../src/mcp-http.ts";

const url = "https://projects.example/api/mcp";
const headers = { authorization: "Bearer sample", accept: "application/json, text/event-stream",
  "content-type": "application/json", "mcp-protocol-version": "2025-11-25" };
const body = (method: string, params?: object, id: number | undefined = 1) =>
  JSON.stringify({ jsonrpc: "2.0", id, method, params });

describe("Projects MCP stateless HTTP", () => {
  const request = (payload: string, additions = {}) => new Request(url, { method: "POST", headers: { ...headers, ...additions }, body: payload });
  const enabled = true;
  const siteOrigin = "https://projects.example";

  it("initializes, handles notifications and discovers the six real tools", async () => {
    const authorize = async () => ({ call: vi.fn() });
    const options = { authorize, enabled, siteOrigin };
    const initialized = await handleProjectsMcp(request(body("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "wire-test", version: "1" } })), options);
    expect(initialized.status).toBe(200);
    expect(initialized.headers.get("mcp-session-id")).toBeNull();
    expect(initialized.headers.get("cache-control")).toBe("private, no-store");
    expect(await initialized.json()).toMatchObject({ result: { protocolVersion: "2025-11-25", capabilities: { tools: {} } } });

    const notification = await handleProjectsMcp(request(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })), options);
    expect(notification.status).toBe(202);
    const list = await handleProjectsMcp(request(body("tools/list")), options);
    expect(await list.json()).toMatchObject({ result: { tools: [
      { name: "projects_list_spaces" }, { name: "projects_get_work" }, { name: "projects_get_ticket" },
      { name: "projects_whoami" }, { name: "projects_list_endpoints" }, { name: "projects_call_endpoint" },
      { name: "projects_list_secrets" }, { name: "projects_get_secret" }, { name: "projects_set_secret" },
      { name: "projects_revoke_secret" },
    ] } });
  });

  it("initializes for Claude Code and Antigravity client shapes", async () => {
    const options = { authorize: async () => ({ call: vi.fn(async () => ({ ok: true })) }), enabled, siteOrigin };
    for (const [name, version] of [["claude-code", "2025-06-18"], ["antigravity", "2025-03-26"], ["claude-code", "2024-11-05"]] as const) {
      const res = await handleProjectsMcp(request(
        body("initialize", { protocolVersion: version, capabilities: { roots: { listChanged: true } }, clientInfo: { name, version: "1" } }),
        { "mcp-protocol-version": version },
      ), options);
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ result: { protocolVersion: version } });
      const list = await handleProjectsMcp(request(body("tools/list", {}), { "mcp-protocol-version": version }), options);
      expect(list.status).toBe(200);
    }
  });

  it("dispatches only named, authorized tools and masks operation errors", async () => {
    const call = vi.fn(async () => ({ tickets: [] }));
    const authorize = async () => ({ call });
    const options = { authorize, enabled, siteOrigin };
    const result = await handleProjectsMcp(request(body("tools/call", { name: "projects_get_work", arguments: { spaceId: "abc" } })), options);
    expect(await result.json()).toMatchObject({ result: { content: [{ type: "text", text: '{"tickets":[]}' }] } });
    expect(call).toHaveBeenCalledExactlyOnceWith("projects_get_work", { spaceId: "abc" });

    const batch = await handleProjectsMcp(request(`[${body("tools/call", { name: "projects_get_work" })}]`), options);
    expect(batch.status).toBe(400);
    expect(await batch.json()).toMatchObject({ error: { code: -32600 } });
    expect(call).toHaveBeenCalledTimes(1);

    const unknown = await handleProjectsMcp(request(body("tools/call", { name: "proxy", arguments: {} })), options);
    expect(await unknown.json()).toMatchObject({ error: { code: -32602 } });
    expect(call).toHaveBeenCalledTimes(1);
    call.mockRejectedValueOnce(new Error("private detail"));
    const error = await handleProjectsMcp(request(body("tools/call", { name: "projects_get_ticket" })), options);
    expect(await error.json()).toMatchObject({ result: { isError: true, content: [{ text: "Tool unavailable" }] } });
  });

  it("names the failing authorize stage in the 503 code without leaking detail", async () => {
    const authorize = async () => { throw Object.assign(new Error("secret detail"), { stage: "db-lookup" }); };
    const res = await handleProjectsMcp(request(body("tools/list")), { authorize, enabled, siteOrigin });
    expect(res.status).toBe(503);
    const payload = await res.json() as Record<string, unknown>;
    expect(payload).toMatchObject({ error: "MCP unavailable", code: "mcp_db_lookup_failed" });
    expect(JSON.stringify(payload)).not.toContain("secret detail");
  });

  it("rejects disabled and unauthorized requests, disallowed origins, and oversized bodies", async () => {
    const authorize = vi.fn(async () => null);
    const options = { enabled, authorize, siteOrigin };
    expect((await handleProjectsMcp(request(body("tools/list")), { ...options, enabled: false })).status).toBe(404);
    expect((await handleProjectsMcp(request(body("tools/list"), { origin: "https://wrong.example" }), options)).status).toBe(403);
    expect((await handleProjectsMcp(request(body("tools/list"), { authorization: "" }), options)).status).toBe(401);
    expect(authorize).not.toHaveBeenCalled();
    expect((await handleProjectsMcp(request(body("tools/list")), options)).status).toBe(401);
    expect((await handleProjectsMcp(request(" ".repeat(40_000)), { ...options, authorize: async () => ({ call: vi.fn() }) })).status).toBe(413);
  });
});
