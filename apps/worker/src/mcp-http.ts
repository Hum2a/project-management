import type { Tool } from "@modelcontextprotocol/sdk/types.js";
import { PROJECTS_MCP_TOOLS } from "./mcp-tool-definitions.ts";

type McpTools = { call(name: string, args: Record<string, unknown>): Promise<unknown> };
type McpHttpOptions = {
  enabled: boolean;
  siteOrigin?: string;
  /** Explicit independent registry; omitted only by existing legacy transport. */
  tools?: Tool[];
  serverName?: string;
  authorize(request: Request): Promise<McpTools | null>;
};

const PARSE_ERROR = -32700;
const INVALID_REQUEST = -32600;
const MAX_REQUEST_BYTES = 32_768;
const PRIVATE = { "cache-control": "private, no-store", "x-content-type-options": "nosniff" };

function problem(status: number, error: string, headers: Record<string, string> = {}): Response {
  return Response.json({ error }, { status, headers: { ...PRIVATE, ...headers } });
}

async function boundedBody(request: Request): Promise<string | null> {
  if (Number(request.headers.get("content-length")) > MAX_REQUEST_BYTES) return null;
  const reader = request.body?.getReader();
  if (!reader) return "";
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false });
  let size = 0;
  let value = "";
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) return value + decoder.decode();
      size += part.value.byteLength;
      if (size > MAX_REQUEST_BYTES) {
        void reader.cancel().catch(() => {});
        return null;
      }
      value += decoder.decode(part.value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
}

export async function handleProjectsMcp(request: Request, options: McpHttpOptions): Promise<Response> {
  if (!options.enabled) return problem(404, "not found");
  const origin = request.headers.get("origin");
  if (origin !== null && (!options.siteOrigin || origin !== options.siteOrigin)) {
    return problem(403, "origin not allowed");
  }
  if (request.method !== "POST") return problem(405, "method not allowed", { allow: "POST" });
  if (!request.headers.get("authorization")?.startsWith("Bearer ")) {
    return problem(401, "agent credential required", { "www-authenticate": 'Bearer realm="projects-mcp"' });
  }
  let executor: McpTools | null;
  try {
    executor = await options.authorize(request);
  } catch (error) {
    const stageName = error !== null && typeof error === "object" && "stage" in error
      ? String((error as { stage: unknown }).stage) : "authorize";
    console.error(JSON.stringify({ event: "mcp.authorize_failed", stage: stageName,
      name: error instanceof Error ? error.name : "unknown" }));
    return Response.json({ error: "MCP unavailable", code: `mcp_${stageName.replace(/-/g, "_")}_failed` },
      { status: 503, headers: PRIVATE });
  }
  if (!executor) return problem(401, "invalid agent credential", { "www-authenticate": 'Bearer realm="projects-mcp"' });

  let parsedBody: unknown;
  try {
    const raw = await boundedBody(request);
    if (raw === null) return problem(413, "request too large");
    parsedBody = JSON.parse(raw);
    // Current Streamable HTTP sends one request or notification per POST.
    // A transport-level rate limit must not be multiplied by JSON-RPC batches.
    if (Array.isArray(parsedBody)) {
      return Response.json({ jsonrpc: "2.0", id: null, error: { code: INVALID_REQUEST, message: "Batch requests are not supported" } },
        { status: 400, headers: PRIVATE });
    }
  } catch {
    return Response.json({ jsonrpc: "2.0", id: null, error: { code: PARSE_ERROR, message: "Parse error" } },
      { status: 400, headers: PRIVATE });
  }

  let server: import("@modelcontextprotocol/sdk/server/index.js").Server | undefined;
  try {
    // Load the SDK after authorization, not during Worker boot. This also
    // defers Zod initialization in Wrangler's single-file bundle.
    const { Server } = await import("@modelcontextprotocol/sdk/server/index.js");
    const { WebStandardStreamableHTTPServerTransport } = await import("@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js");
    const { CallToolRequestSchema, ErrorCode, ListToolsRequestSchema, McpError } = await import("@modelcontextprotocol/sdk/types.js");
    const tools = options.tools ?? PROJECTS_MCP_TOOLS;
    server = new Server({ name: options.serverName ?? "projects-mcp", version: "0.1.0" }, { capabilities: { tools: {} } });
    server.setRequestHandler(ListToolsRequestSchema, () => ({ tools }));
    server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
      if (!tools.some((tool) => tool.name === params.name)) {
        throw new McpError(ErrorCode.InvalidParams, "Unknown tool");
      }
      try {
        const result = await executor.call(params.name, params.arguments ?? {});
        return { content: [{ type: "text" as const, text: JSON.stringify(result) }] };
      } catch (error) {
        const code = error !== null && typeof error === "object" && "code" in error ? error.code : undefined;
        const message = code === "invalid_arguments" ? "Invalid tool arguments"
          : code === "not_found" ? "Not found" : "Tool unavailable";
        return { isError: true, content: [{ type: "text" as const, text: message }] };
      }
    });
    const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true });
    await server.connect(transport);
    const response = await transport.handleRequest(request, { parsedBody });
    const headers = new Headers(response.headers);
    for (const [name, value] of Object.entries(PRIVATE)) headers.set(name, value);
    return new Response(response.body, { status: response.status, headers });
  } catch (error) {
    console.error(JSON.stringify({ event: "mcp.transport_failed",
      name: error instanceof Error ? error.name : "unknown" }));
    return Response.json({ error: "MCP unavailable", code: "mcp_transport_failed" },
      { status: 503, headers: PRIVATE });
  } finally {
    await server?.close().catch(() => {});
  }
}
