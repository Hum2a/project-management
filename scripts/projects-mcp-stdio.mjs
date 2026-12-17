#!/usr/bin/env node
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";

const LIVE_ENDPOINT = "https://projects.humza.website/api/mcp";
const VERSIONS = new Set(["2025-11-25", "2025-06-18"]);
const METHODS = new Set(["initialize", "notifications/initialized", "notifications/cancelled", "ping", "tools/list", "tools/call"]);
const LIMIT = 256 * 1024;

export function endpoint(env) {
  const raw = env.PROJECTS_MCP_URL || LIVE_ENDPOINT;
  const url = new URL(raw);
  if (raw === LIVE_ENDPOINT) return url;
  if (
    env.PROJECTS_MCP_ALLOW_LOOPBACK === "1" && url.protocol === "http:" &&
    (url.hostname === "127.0.0.1" || url.hostname === "[::1]") &&
    url.pathname === "/api/mcp" && !url.search && !url.hash && !url.username && !url.password
  ) return url;
  throw new Error("Projects MCP URL is not allowed");
}

const error = (id, code, message) => ({ jsonrpc: "2.0", id, error: { code, message } });
const own = (value, key) => Object.hasOwn(value, key);

async function readResponse(response) {
  const reader = response.body?.getReader();
  if (!reader) throw new Error("missing body");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0;
  let data = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > LIMIT) throw new Error("response too large");
      data += decoder.decode(value, { stream: true });
    }
    return JSON.parse(data + decoder.decode());
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export function makeBridge(env, request = fetch) {
  const target = endpoint(env).href;
  const token = env.PROJECTS_MCP_TOKEN;
  if (!token || !/^[\x21-\x7e]{1,4096}$/.test(token)) throw new Error("Missing or invalid Projects MCP credential");
  let version;
  return async (line) => {
    let msg;
    try {
      if (Buffer.byteLength(line) > LIMIT) return error(null, -32600, "Request too large");
      msg = JSON.parse(line);
    } catch {
      return error(null, -32700, "Invalid JSON");
    }
    if (!msg || typeof msg !== "object" || Array.isArray(msg) || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") {
      return error(null, -32600, "Invalid request");
    }
    const hasId = own(msg, "id");
    if (hasId && !(typeof msg.id === "string" || Number.isSafeInteger(msg.id))) {
      return error(null, -32600, "Invalid request ID");
    }
    const fail = (code, message) => hasId ? error(msg.id, code, message) : undefined;
    if (!METHODS.has(msg.method)) return fail(-32601, "Method not supported by the bridge");
    if (!version && msg.method !== "initialize") return fail(-32000, "Initialize first");
    if (msg.method === "initialize" && !hasId) return undefined;
    try {
      const response = await request(target, {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(15_000),
        headers: {
          "Authorization": "Bearer " + token,
          "Content-Type": "application/json",
          "Accept": "application/json, text/event-stream",
          ...(version ? { "MCP-Protocol-Version": version } : {}),
        },
        body: JSON.stringify(msg),
      });
      if (!hasId) {
        await response.body?.cancel();
        return undefined;
      }
      if (response.status !== 200 || !/^application\/json(?:\s*;|$)/i.test(response.headers.get("content-type") ?? "")) {
        await response.body?.cancel();
        return fail(-32000, response.status === 401 || response.status === 403
          ? "Projects MCP rejected the credential or grant" : "Projects MCP unavailable");
      }
      const result = await readResponse(response);
      if (!result || result.jsonrpc !== "2.0" || result.id !== msg.id || own(result, "result") === own(result, "error")) {
        return fail(-32000, "Invalid response from Projects MCP");
      }
      if (msg.method === "initialize" && own(result, "result")) {
        const next = result.result?.protocolVersion;
        if (!VERSIONS.has(next)) return fail(-32000, "Unsupported Projects MCP protocol version");
        version = next;
      }
      return result;
    } catch {
      return fail(-32000, "Projects MCP unavailable");
    }
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const dispatch = makeBridge(process.env);
    const lines = createInterface({ input: process.stdin, crlfDelay: Infinity, terminal: false });
    for await (const line of lines) {
      if (!line.trim()) continue;
      const result = await dispatch(line);
      if (result) await new Promise((resolve, reject) => process.stdout.write(JSON.stringify(result) + "\n", (err) => err ? reject(err) : resolve()));
    }
  } catch {
    process.stderr.write("Projects MCP bridge could not start or transport closed.\n");
    process.exitCode = 1;
  }
}
