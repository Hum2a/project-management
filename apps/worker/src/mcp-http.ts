import { PROJECTS_MCP_TOOLS } from "./mcp-tool-definitions.ts";

/**
 * The MCP SDK is loaded lazily, on the first MCP request, never at
 * Worker startup: its zod schemas evaluate at module scope, and in the
 * bundled Worker that ran before zod's classic constructors initialised
 * ("Class2 is not a constructor", Cloudflare validation error 10021),
 * which blocked every production deploy. ErrorCode values are inlined
 * for the pre-load parse/batch responses.
 */
const ErrorCode = { ParseError: -32700, InvalidRequest: -32600, InvalidParams: -32602 } as const;

async function loadMcpSdk() {
  const [{ Server }, { WebStandardStreamableHTTPServerTransport }, types] = await Promise.all([
    import("@modelcontextprotocol/sdk/server/index.js"),
    import("@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js"),
    import("@modelcontextprotocol/sdk/types.js"),
  ]);
  return {
    Server,
    WebStandardStreamableHTTPServerTransport,
    CallToolRequestSchema: types.CallToolRequestSchema,
    ListToolsRequestSchema: types.ListToolsRequestSchema,
    McpError: types.McpError,
  };
}

type McpTools = { call(name: string, args: Record<string, unknown>): Promise<unknown> };
type McpHttpOptions = {
  enabled: boolean;
  siteOrigin?: string;
  authorize(request: Request): Promise<McpTools | null>;
};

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
  } catch {
    return problem(503, "MCP unavailable");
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
      return Response.json({ jsonrpc: "2.0", id: null, error: { code: ErrorCode.InvalidRequest, message: "Batch requests are not supported" } },
        { status: 400, headers: PRIVATE });
    }
  } catch {
    return Response.json({ jsonrpc: "2.0", id: null, error: { code: ErrorCode.ParseError, message: "Parse error" } },
      { status: 400, headers: PRIVATE });
  }

  const { Server, WebStandardStreamableHTTPServerTransport, CallToolRequestSchema, ListToolsRequestSchema, McpError } =
    await loadMcpSdk();
  const server = new Server({ name: "projects-mcp", version: "0.1.0" }, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: PROJECTS_MCP_TOOLS }));
  server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
    if (!PROJECTS_MCP_TOOLS.some((tool) => tool.name === params.name)) {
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
  try {
    await server.connect(transport);
    const response = await transport.handleRequest(request, { parsedBody });
    const headers = new Headers(response.headers);
    for (const [name, value] of Object.entries(PRIVATE)) headers.set(name, value);
    return new Response(response.body, { status: response.status, headers });
  } catch {
    return problem(503, "MCP unavailable");
  } finally {
    await server.close().catch(() => {});
  }
}
