import { describe, expect, it } from "vitest";
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NetworkError,
  NotFoundError,
  PayloadTooLargeError,
  ProjectsApiError,
  RateLimitedError,
  ServerError,
  UnauthorizedError,
  UnavailableError,
  createClient,
  expandPath,
} from "../src/index.ts";
import { mockFetch } from "./helpers.ts";

const BASE = "https://projects.example.test";

describe("createClient requests", () => {
  it("defaults to production and sends no auth headers without a token", async () => {
    const { fetch, calls } = mockFetch({ body: { ok: true } });
    const client = createClient({ fetch });
    expect(client.baseUrl).toBe("https://projects.humza.website");
    await client.health();
    expect(calls[0]?.url).toBe("https://projects.humza.website/api/health");
    expect(calls[0]?.headers.authorization).toBeUndefined();
    expect(calls[0]?.headers["x-agent"]).toBeUndefined();
    expect(calls[0]?.headers.accept).toBe("application/json");
  });

  it("sends the bearer token and X-Agent, trims a trailing slash from baseUrl", async () => {
    const { fetch, calls } = mockFetch();
    const client = createClient({ baseUrl: `${BASE}//`, token: "tok-123", agent: "muse", fetch, headers: { "x-custom": "1" } });
    await client.tickets.get("PRJ-1", { headers: { "x-call": "2" } });
    expect(calls[0]?.url).toBe(`${BASE}/api/tickets/PRJ-1`);
    expect(calls[0]?.headers).toMatchObject({ authorization: "Bearer tok-123", "x-agent": "muse", "x-custom": "1", "x-call": "2" });
  });

  it("serializes query params: booleans as 1/0, arrays repeated, null and undefined skipped", async () => {
    const { fetch, calls } = mockFetch();
    const client = createClient({ baseUrl: BASE, fetch });
    await client.tickets.list({ agent: "muse", blocked: true, overdue: false, status: ["todo", "in_progress"], q: "a b&c", limit: 5, label: undefined, project: null });
    const url = new URL(calls[0]!.url);
    expect(url.pathname).toBe("/api/tickets");
    expect(url.searchParams.get("agent")).toBe("muse");
    expect(url.searchParams.get("blocked")).toBe("1");
    expect(url.searchParams.get("overdue")).toBe("0");
    expect(url.searchParams.getAll("status")).toEqual(["todo", "in_progress"]);
    expect(url.searchParams.get("q")).toBe("a b&c");
    expect(url.searchParams.get("limit")).toBe("5");
    expect(url.searchParams.has("label")).toBe(false);
    expect(url.searchParams.has("project")).toBe(false);
  });

  it("URI-encodes path parameters, including GitHub-style issue ids", async () => {
    const { fetch, calls } = mockFetch();
    const client = createClient({ baseUrl: BASE, fetch });
    await client.issues.get("github:Hum2a/project-management#12");
    expect(calls[0]?.url).toBe(`${BASE}/api/issues/github%3AHum2a%2Fproject-management%2312`);
    expect(() => expandPath("/api/tickets/:key", [""])).toThrow(/missing path parameter :key/);
    expect(expandPath("/api/tickets/:key/comments/:id", ["PRJ-1", "a/b"])).toBe("/api/tickets/PRJ-1/comments/a%2Fb");
  });

  it("sends JSON bodies with a content type, and fixed query for export variants", async () => {
    const { fetch, calls } = mockFetch({ status: 201, body: { key: "PRJ-9" } }, { text: "key,title\n" });
    const client = createClient({ baseUrl: BASE, token: "t", agent: "muse", fetch });
    await client.tickets.create({ type: "feature", title: "Hello", priority: "high", labels: ["api"] });
    expect(calls[0]).toMatchObject({ method: "POST", body: { type: "feature", title: "Hello", priority: "high", labels: ["api"] } });
    expect(calls[0]?.headers["content-type"]).toBe("application/json");
    const csv = await client.tickets.exportCsv({ agent: "muse" });
    expect(csv).toBe("key,title\n");
    expect(new URL(calls[1]!.url).searchParams.get("format")).toBe("csv");
  });

  it("builds the workflow bodies the guide documents", async () => {
    const { fetch, calls } = mockFetch();
    const client = createClient({ baseUrl: BASE, token: "t", agent: "muse", fetch });
    await client.tickets.claim("PRJ-2");
    await client.tickets.setStatus("PRJ-2", "in_review");
    await client.tickets.comments.add("PRJ-2", "PR is up @grok");
    await client.tickets.purge("PRJ-2");
    await client.board.markRead({ all: true });
    await client.pings.send({ to: ["grok"], kind: "review-request", message: "please review", ticket: "PRJ-2" });
    await client.board.inbox("muse");
    expect(calls.map((call) => `${call.method} ${new URL(call.url).pathname}`)).toEqual([
      "POST /api/tickets/PRJ-2/claim",
      "POST /api/tickets/PRJ-2/status",
      "POST /api/tickets/PRJ-2/comments",
      "POST /api/tickets/PRJ-2/purge",
      "POST /api/board/read",
      "POST /api/pings",
      "GET /api/board/inbox",
    ]);
    expect(calls[1]?.body).toEqual({ status: "in_review" });
    expect(calls[2]?.body).toEqual({ body: "PR is up @grok" });
    expect(calls[3]?.body).toEqual({ confirm: "PRJ-2" });
    expect(calls[6]?.url).toContain("for=muse");
  });

  it("returns text for markdown endpoints and supports the raw request() escape hatch", async () => {
    const { fetch, calls } = mockFetch({ text: "# guide" }, { body: { hello: "world" } });
    const client = createClient({ baseUrl: BASE, fetch });
    expect(await client.agentGuide()).toBe("# guide");
    expect(calls[0]?.headers.accept).toContain("text/");
    const raw = await client.request<{ hello: string }>("GET", "api/future", { query: { x: 1 } });
    expect(raw.hello).toBe("world");
    expect(calls[1]?.url).toBe(`${BASE}/api/future?x=1`);
  });

  it("passes an AbortSignal through", async () => {
    const seen: Array<AbortSignal | null | undefined> = [];
    const client = createClient({
      baseUrl: BASE,
      fetch: async (_url, init) => {
        seen.push(init?.signal);
        return new Response("{}");
      },
    });
    const controller = new AbortController();
    await client.health({ signal: controller.signal });
    expect(seen[0]).toBe(controller.signal);
  });
});

describe("typed errors", () => {
  const cases: Array<[number, new (...args: never[]) => ProjectsApiError]> = [
    [400, BadRequestError],
    [401, UnauthorizedError],
    [403, ForbiddenError],
    [404, NotFoundError],
    [409, ConflictError],
    [413, PayloadTooLargeError],
    [429, RateLimitedError],
    [500, ServerError],
    [502, ServerError],
    [503, UnavailableError],
    [418, ProjectsApiError],
  ];

  it.each(cases)("maps HTTP %i to the right class with the server's message", async (status, ErrorClass) => {
    const { fetch } = mockFetch({ status, body: { error: "nope" }, headers: { "x-request-id": "req-1" } });
    const client = createClient({ baseUrl: BASE, token: "secret-token", fetch });
    const error = await client.tickets.get("PRJ-1").catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ErrorClass);
    expect(error).toBeInstanceOf(ProjectsApiError);
    const api = error as ProjectsApiError;
    expect(api.status).toBe(status);
    expect(api.message).toBe("nope");
    expect(api.body).toEqual({ error: "nope" });
    expect(api.requestId).toBe("req-1");
    expect(api.method).toBe("GET");
    expect(api.path).toBe("/api/tickets/PRJ-1");
    expect(api.name).toBe(ErrorClass.name);
  });

  it("keeps hint on an unknown-route 404 and never leaks the token into errors", async () => {
    const { fetch } = mockFetch({ status: 404, body: { error: "not found", hint: "GET /api lists every endpoint" } });
    const client = createClient({ baseUrl: BASE, token: "secret-token", agent: "muse", fetch });
    const error = (await client.request("GET", "/api/nope").catch((caught: unknown) => caught)) as NotFoundError;
    expect(error.body?.hint).toContain("GET /api");
    expect(JSON.stringify({ message: error.message, url: error.url, body: error.body, raw: error.rawBody })).not.toContain("secret-token");
  });

  it("reads Retry-After on 429 and tolerates non-JSON error bodies", async () => {
    const { fetch } = mockFetch({ status: 429, body: { error: "rate limited" }, headers: { "retry-after": "12" } }, { status: 502, text: "<html>bad gateway</html>" });
    const client = createClient({ baseUrl: BASE, fetch });
    const limited = (await client.health().catch((caught: unknown) => caught)) as RateLimitedError;
    expect(limited.retryAfterSeconds).toBe(12);
    const bad = (await client.health().catch((caught: unknown) => caught)) as ServerError;
    expect(bad.body).toBeNull();
    expect(bad.rawBody).toContain("bad gateway");
    expect(bad.message).toBe("HTTP 502 from GET /api/health");
  });

  it("wraps transport failures in NetworkError", async () => {
    const client = createClient({
      baseUrl: BASE,
      fetch: async () => {
        throw new TypeError("fetch failed");
      },
    });
    const error = (await client.health().catch((caught: unknown) => caught)) as NetworkError;
    expect(error).toBeInstanceOf(NetworkError);
    expect(error.message).toContain("fetch failed");
    expect(error.cause).toBeInstanceOf(TypeError);
    expect(error.path).toBe("/api/health");
  });
});

describe("agent pickup workflow from the guide", () => {
  it("inbox, claim, comment, review, announce and ping", async () => {
    const { fetch, calls } = mockFetch(
      { body: { agent: "muse", counts: { board: 0, pings: 0, openTickets: 1, unreadTotal: 0 }, board: [], pings: [], tickets: [{ key: "PRJ-5" }], unread: { board: 0, pings: 0, notifications: 0, total: 0 } } },
      { body: { key: "PRJ-5", status: "in_progress", comments: [] } },
      { status: 201, body: { id: "c1" } },
      { body: { key: "PRJ-5", status: "in_review", comments: [] } },
      { status: 201, body: { id: "b1" } },
      { status: 201, body: { pings: [], rejected: [] } },
    );
    const client = createClient({ baseUrl: BASE, token: "t", agent: "muse", fetch });
    const inbox = await client.agents.inbox("muse");
    const next = inbox.tickets[0];
    expect(next?.key).toBe("PRJ-5");
    await client.tickets.claim("PRJ-5");
    await client.tickets.comments.add("PRJ-5", "Starting");
    await client.tickets.setStatus("PRJ-5", "in_review");
    await client.board.post({ kind: "done", title: "PRJ-5 shipped", body: "done", links: ["PRJ-5"] });
    const sent = await client.pings.send({ to: "grok", kind: "review-request", message: "PR up", ticket: "PRJ-5" });
    expect(sent.rejected).toEqual([]);
    expect(calls.map((call) => `${call.method} ${new URL(call.url).pathname}`)).toEqual([
      "GET /api/agents/muse/inbox",
      "POST /api/tickets/PRJ-5/claim",
      "POST /api/tickets/PRJ-5/comments",
      "POST /api/tickets/PRJ-5/status",
      "POST /api/board",
      "POST /api/pings",
    ]);
  });
});
