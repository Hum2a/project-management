import assert from "node:assert/strict";
import test from "node:test";
import { endpoint, makeBridge } from "./projects-mcp-stdio.mjs";

const env = { PROJECTS_MCP_TOKEN: "fixture-only" };
const rpc = (method, id) => JSON.stringify({ jsonrpc: "2.0", method, id });
const init = (id) => Response.json({ jsonrpc: "2.0", id, result: { protocolVersion: "2025-11-25" } });

test("only production endpoint or explicit loopback dev endpoint is permitted", () => {
  assert.equal(endpoint(env).href, "https://projects.humza.website/api/mcp");
  for (const url of ["https://projects.humza.website/api/tickets", "https://example.com/api/mcp",
    "https://projects.humza.website/api/mcp?token=x", "http://127.0.0.1:8787/api/mcp"]) {
    assert.throws(() => endpoint({ PROJECTS_MCP_URL: url }));
  }
  assert.equal(endpoint({ PROJECTS_MCP_URL: "http://127.0.0.1:8787/api/mcp", PROJECTS_MCP_ALLOW_LOOPBACK: "1" }).hostname, "127.0.0.1");
  assert.throws(() => makeBridge({ PROJECTS_MCP_TOKEN: "x\nX-Header: y" }));
});

test("negotiates MCP version, forwards only protocol methods, and emits no response for notifications", async () => {
  let calls = 0;
  const call = makeBridge(env, async (url, req) => {
    calls++;
    assert.equal(url, endpoint(env).href);
    assert.equal(req.redirect, "error");
    assert.equal(req.method, "POST");
    assert.equal(req.headers.Authorization, "Bearer fixture-only");
    const msg = JSON.parse(req.body);
    if (msg.method === "initialize") return init(msg.id);
    assert.equal(req.headers["MCP-Protocol-Version"], "2025-11-25");
    if (msg.method === "notifications/initialized") return new Response(null, { status: 202 });
    return Response.json({ jsonrpc: "2.0", id: msg.id, result: { tools: [] } });
  });
  assert.equal((await call(rpc("tools/list", 1))).error.code, -32000);
  assert.equal((await call(rpc("initialize", 2))).result.protocolVersion, "2025-11-25");
  assert.equal(await call(rpc("notifications/initialized")), undefined);
  assert.deepEqual((await call(rpc("tools/list", 3))).result.tools, []);
  assert.equal((await call(rpc("resources/list", 4))).error.code, -32601);
  assert.equal(calls, 3);
});

test("does not forward upstream error details or accept mismatched response IDs", async () => {
  const call = makeBridge(env, async (_url, req) => {
    const msg = JSON.parse(req.body);
    if (msg.method === "initialize") return init(msg.id);
    if (msg.id === 2) return new Response("private upstream detail", { status: 403 });
    return Response.json({ jsonrpc: "2.0", id: "other", result: {} });
  });
  await call(rpc("initialize", 1));
  assert.doesNotMatch(JSON.stringify(await call(rpc("tools/list", 2))), /private upstream detail/);
  assert.equal((await call(rpc("tools/list", 3))).error.message, "Invalid response from Projects MCP");
});
