import libSource from "./api-explorer.ts?raw";
import componentSource from "../components/api-explorer.tsx?raw";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type ExplorerCredentials,
  type RequestPlan,
  bodyFieldsFromSchema,
  buildCurlCommand,
  buildFetchHeaders,
  buildQueryString,
  buildRequestPath,
  checkBody,
  defaultPathValues,
  defaultQueryValues,
  describeSentHeaders,
  executeRequest,
  isMutating,
  maskToken,
  missingRequired,
  readSessionCredentials,
  redactSecrets,
  sampleBody,
  substitutePath,
} from "./api-explorer";

const TOKEN = "ghp_SUPERSECRETTOKENVALUE1234567890";
const ADMIN = "admin-SECRET-token-abcdef0123456789";

const agent: ExplorerCredentials = { mode: "agent", agentToken: TOKEN, agentKey: "muse", adminToken: ADMIN };
const admin: ExplorerCredentials = { mode: "admin", agentToken: TOKEN, agentKey: "muse", adminToken: ADMIN };
const none: ExplorerCredentials = { mode: "none", agentToken: TOKEN, agentKey: "muse", adminToken: ADMIN };

function plan(overrides: Partial<RequestPlan> = {}): RequestPlan {
  return { method: "GET", path: "/api/tickets?limit=5", body: "", credentials: agent, ...overrides };
}

afterEach(() => vi.unstubAllGlobals());

describe("param substitution", () => {
  it("fills path params with sample values and encodes edits", () => {
    const endpoint = { path: "/api/tickets/{key}/comments" };
    expect(defaultPathValues(endpoint)).toEqual({ key: "PRJ-601" });
    expect(substitutePath(endpoint.path, { key: "PRJ-601" })).toBe("/api/tickets/PRJ-601/comments");
    expect(substitutePath(endpoint.path, { key: "a/b c?" })).toBe("/api/tickets/a%2Fb%20c%3F/comments");
  });

  it("picks route-aware samples", () => {
    expect(defaultPathValues({ path: "/api/agents/{key}/inbox" })).toEqual({ key: "muse" });
    expect(defaultPathValues({ path: "/api/projects/{id}" })).toEqual({ id: "project-management" });
    expect(defaultPathValues({ path: "/api/github/{owner}/{repo}" })).toEqual({ owner: "Hum2a", repo: "project-management" });
  });

  it("leaves blank path params as placeholders and reports them missing", () => {
    const endpoint = { path: "/api/tickets/{key}", params: [{ name: "q", in: "query" as const, required: true }] };
    expect(substitutePath(endpoint.path, { key: "  " })).toBe("/api/tickets/{key}");
    expect(missingRequired(endpoint, { key: "" }, { q: "" })).toEqual(["key", "q"]);
    expect(missingRequired(endpoint, { key: "PRJ-1" }, { q: "x" })).toEqual([]);
  });

  it("builds a query string from non-empty values only, encoded", () => {
    expect(buildQueryString({ limit: "5", q: "", status: "in progress&x" })).toBe("?limit=5&status=in+progress%26x");
    expect(buildQueryString({ q: " " })).toBe("");
    const endpoint = { path: "/api/tickets", params: [{ name: "limit", in: "query" as const }, { name: "q", in: "query" as const }] };
    expect(defaultQueryValues(endpoint)).toEqual({ limit: "5", q: "" });
    expect(buildRequestPath(endpoint, {}, { limit: "5", q: "" })).toBe("/api/tickets?limit=5");
  });
});

describe("body", () => {
  it("prefills required fields, else the first three, with typed samples", () => {
    const fields = [
      { name: "title", type: "string", description: "Required, <=200 chars" },
      { name: "status", type: "string", description: "backlog|todo|done" },
      { name: "count", type: "integer" },
    ];
    expect(JSON.parse(sampleBody(fields))).toEqual({ title: "<title>" });
    expect(JSON.parse(sampleBody(fields.slice(1)))).toEqual({ status: "backlog", count: 1 });
    expect(sampleBody([])).toBe("");
  });

  it("validates JSON and compacts it", () => {
    expect(checkBody("")).toEqual({ ok: true, text: "" });
    expect(checkBody('{ "a": 1 }')).toEqual({ ok: true, text: '{"a":1}' });
    expect(checkBody("{nope").ok).toBe(false);
  });

  it("classifies mutating methods", () => {
    expect(["POST", "PATCH", "PUT", "DELETE"].every(isMutating)).toBe(true);
    expect(isMutating("GET")).toBe(false);
  });
});

describe("curl generation", () => {
  it("reflects the current inputs and uses placeholder auth, never the token", () => {
    const curl = buildCurlCommand(
      "https://projects.humza.website/",
      plan({ method: "POST", path: "/api/tickets?limit=5", body: '{"title":"it\'s"}' }),
    );
    expect(curl).toContain('curl -sS -X POST "https://projects.humza.website/api/tickets?limit=5"');
    expect(curl).toContain('-H "Authorization: Bearer $GITHUB_TOKEN"');
    expect(curl).toContain('-H "X-Agent: muse"');
    expect(curl).toContain('-H "Content-Type: application/json"');
    expect(curl).toContain(`-d '{"title":"it'\\''s"}'`);
    expect(curl).not.toContain(TOKEN);
    expect(curl).not.toContain(ADMIN);
  });

  it("uses $ADMIN_TOKEN for admin and no auth lines when none", () => {
    expect(buildCurlCommand("https://x", plan({ credentials: admin }))).toContain("Bearer $ADMIN_TOKEN");
    const bare = buildCurlCommand("https://x", plan({ credentials: none }));
    expect(bare).toBe('curl -sS "https://x/api/tickets?limit=5"');
  });

  it("does not let an agent key break out of the quoted header", () => {
    const curl = buildCurlCommand("https://x", plan({ credentials: { ...agent, agentKey: 'muse"; rm -rf $HOME `x`' } }));
    expect(curl).toContain('-H "X-Agent: muse; rm -rf HOME x"');
  });
});

describe("headers and display", () => {
  it("sends real tokens only in fetch headers", () => {
    expect(buildFetchHeaders(plan({ body: "{}" }))).toMatchObject({
      authorization: `Bearer ${TOKEN}`,
      "x-agent": "muse",
      "content-type": "application/json",
    });
    expect(buildFetchHeaders(plan({ credentials: admin })).authorization).toBe(`Bearer ${ADMIN}`);
    expect(buildFetchHeaders(plan({ credentials: none })).authorization).toBeUndefined();
  });

  it("masks tokens and never renders them in full", () => {
    expect(maskToken(TOKEN)).not.toContain(TOKEN);
    expect(maskToken(TOKEN).endsWith(TOKEN.slice(-4))).toBe(true);
    expect(maskToken("short")).not.toContain("short");
    const label = describeSentHeaders(plan()).join("\n");
    expect(label).toContain("Authorization: Bearer");
    expect(label).not.toContain(TOKEN);
  });

  it("describes the browser cookie only when a session uses it", () => {
    const noneMode = plan({ credentials: { ...agent, mode: "none" } });
    expect(describeSentHeaders(noneMode)).toEqual([]);
    expect(describeSentHeaders(noneMode, { signedIn: true }).join("\n")).toContain("Cookie: signed-in account session");
    expect(describeSentHeaders(plan(), { signedIn: true }).join("\n")).not.toContain("Cookie:");
  });

  it("redacts secrets from text", () => {
    expect(redactSecrets(`echo ${TOKEN} and ${ADMIN}`, [TOKEN, ADMIN])).toBe("echo [redacted] and [redacted]");
  });
});

describe("no token persistence", () => {
  function stubStorage() {
    const store = { getItem: vi.fn(() => null), setItem: vi.fn(), removeItem: vi.fn(), clear: vi.fn() };
    vi.stubGlobal("localStorage", store);
    vi.stubGlobal("sessionStorage", store);
    return store;
  }

  it("never writes to local or session storage while building and sending", async () => {
    const store = stubStorage();
    const fetchImpl = vi.fn(async () => new Response('{"ok":true}', { status: 200, headers: { "x-test": "1" } }));
    const request = plan({ method: "POST", body: '{"a":1}' });
    buildCurlCommand("https://x", request);
    describeSentHeaders(request);
    const result = await executeRequest(request, fetchImpl);
    expect(result.status).toBe(200);
    expect(store.setItem).not.toHaveBeenCalled();
    expect(store.removeItem).not.toHaveBeenCalled();
    expect(store.clear).not.toHaveBeenCalled();
    expect(store.getItem).not.toHaveBeenCalled();
  });

  it("only reads the existing sign-in from session storage to prefill", () => {
    const getItem = vi.fn((key: string) => ({ "pm-agent-token": "t", "pm-agent-key": "muse" })[key] ?? null);
    expect(readSessionCredentials({ getItem })).toEqual({ agentToken: "t", agentKey: "muse", adminToken: "" });
    expect(readSessionCredentials(null)).toEqual({ agentToken: "", agentKey: "", adminToken: "" });
  });

  it("explorer sources do not reference localStorage or write session storage", () => {
    for (const [file, source] of [["lib", libSource], ["component", componentSource]] as const) {
      expect(source, file).not.toMatch(/localStorage/);
      expect(source, file).not.toMatch(/\.setItem\(/);
      expect(source, file).not.toMatch(/console\./);
    }
  });
});

describe("executeRequest", () => {
  it("returns status, timing, size, headers and a pretty body, same-origin without cookies", async () => {
    let clock = 1000;
    const now = () => (clock += 42);
    const fetchImpl = vi.fn(async () => new Response('{"a":1}', { status: 201, statusText: "Created", headers: { "content-type": "application/json" } }));
    const result = await executeRequest(plan({ method: "POST", body: '{"x":1}' }), fetchImpl, { now });
    expect(fetchImpl).toHaveBeenCalledWith(
      "/api/tickets?limit=5",
      expect.objectContaining({ method: "POST", body: '{"x":1}', credentials: "omit" }),
    );
    expect(result).toMatchObject({ status: 201, durationMs: 42, sizeBytes: 7, isJson: true });
    expect(result.body).toBe('{\n  "a": 1\n}');
    expect(result.headers).toContainEqual(["content-type", "application/json"]);
  });

  it("sends this browser's sign-in on reads and writes with no token chosen, never with explicit tokens", async () => {
    const fetchImpl = vi.fn(async (_input: string, _init: RequestInit) => new Response("{}", { status: 200 }));
    const noneMode = { ...agent, mode: "none" as const };
    await executeRequest(plan({ credentials: noneMode }), fetchImpl);
    await executeRequest(plan({ credentials: noneMode, method: "POST", body: "{}" }), fetchImpl);
    await executeRequest(plan(), fetchImpl);
    expect(fetchImpl.mock.calls.map(([, init]) => init.credentials)).toEqual(["same-origin", "same-origin", "omit"]);
  });

  it("redacts a token echoed by the server and reports network errors without it", async () => {
    const echo = vi.fn(async () => new Response(`{"you":"${TOKEN}"}`, { status: 200, headers: { "x-echo": TOKEN } }));
    const echoed = await executeRequest(plan(), echo);
    expect(JSON.stringify(echoed)).not.toContain(TOKEN);

    const failing = vi.fn(async () => {
      throw new Error(`boom ${TOKEN}`);
    });
    const failed = await executeRequest(plan(), failing);
    expect(failed.status).toBe(0);
    expect(failed.error).toBe("boom [redacted]");
  });

  it("does not send a body on GET", async () => {
    const fetchImpl = vi.fn(async () => new Response("plain", { status: 200 }));
    await executeRequest(plan({ body: '{"x":1}' }), fetchImpl);
    const calls = fetchImpl.mock.calls as unknown as [string, RequestInit][];
    expect(calls[0]?.[1]).toMatchObject({ body: undefined });
  });
});

describe("bodyFieldsFromSchema (OpenAPI component refs)", () => {
  const components = {
    BoardKind: { type: "string", enum: ["update", "heads-up", "needs-help", "done"] },
    TicketCreate: {
      type: "object",
      required: ["title"],
      properties: {
        title: { type: "string", description: "Required, 1-200 chars" },
        priority: { oneOf: [{ type: "integer" }, { type: "string" }], description: "0-4 or a name" },
        labels: { type: "array", items: { type: "string" } },
        agent: { type: ["string", "null"] },
      },
    },
    BoardPostCreate: {
      type: "object",
      required: ["kind", "title"],
      properties: { kind: { $ref: "#/components/schemas/BoardKind" }, title: { type: "string" }, body: { type: "string" } },
    },
    Extended: { allOf: [{ $ref: "#/components/schemas/TicketCreate" }, { type: "object", properties: { extra: { type: "boolean" } } }] },
  };

  it("resolves a $ref request schema and keeps required fields first-class in the sample body", () => {
    const fields = bodyFieldsFromSchema({ $ref: "#/components/schemas/TicketCreate" }, components);
    expect(fields.map((field) => [field.name, field.type])).toEqual([
      ["title", "string"],
      ["priority", "integer"],
      ["labels", "array"],
      ["agent", "string"],
    ]);
    expect(JSON.parse(sampleBody(fields))).toEqual({ title: "<title>" });
  });

  it("folds enums and required into the description so the sample picks the first option", () => {
    const fields = bodyFieldsFromSchema({ $ref: "#/components/schemas/BoardPostCreate" }, components);
    expect(fields.find((field) => field.name === "kind")?.description).toContain("update|heads-up|needs-help|done");
    expect(JSON.parse(sampleBody(fields))).toEqual({ kind: "update", title: "<title>" });
  });

  it("merges allOf and tolerates an inline or missing schema", () => {
    expect(bodyFieldsFromSchema({ $ref: "#/components/schemas/Extended" }, components).map((field) => field.name)).toContain("extra");
    expect(bodyFieldsFromSchema({ type: "object", properties: { a: { type: "integer" } } }).map((field) => field.name)).toEqual(["a"]);
    expect(bodyFieldsFromSchema(undefined)).toEqual([]);
    expect(bodyFieldsFromSchema({ $ref: "#/components/schemas/Missing" }, components)).toEqual([]);
  });
});
