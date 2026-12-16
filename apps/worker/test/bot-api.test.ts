import { readFileSync } from "node:fs";
import { API_ENDPOINTS, STARTER_VIEWS } from "@pm/core";
import { describe, expect, it } from "vitest";
import worker from "../src/index.ts";

async function call(path: string, init: RequestInit = {}) {
  const request = new Request(`http://pm.test${path}`, init);
  return worker.fetch(request, {
    DATABASE_URL: "",
    ADMIN_TOKEN: "test-admin",
    ASSETS: { fetch: async () => new Response("asset") },
  } as never);
}

describe("bot API discovery and conventions", () => {
  it("catalog and route table are in exact parity", () => {
    const source = readFileSync(new URL("../src/index.ts", import.meta.url), "utf8");
    const routes = [...source.matchAll(/^app\.(get|post|patch|delete)\("([^"]+)"/gm)]
      .map((match) => `${(match[1] as string).toUpperCase()} ${match[2]}`)
      .filter((route) => !route.endsWith("/issues/*"));
    const catalog = API_ENDPOINTS.map((endpoint) => `${endpoint.method} ${endpoint.path}`);
    expect([...routes].sort()).toEqual([...catalog].sort());
  });

  it("serves the discovery index, health, version and agent keys", async () => {
    const index = await call("/api");
    expect(index.status).toBe(200);
    const body = (await index.json()) as {
      endpointCount: number;
      groups: Record<string, { method: string; path: string; example: string }[]>;
      auth: { cors: string };
    };
    expect(body.endpointCount).toBe(API_ENDPOINTS.length);
    expect(body.groups.Tickets?.some((entry) => entry.path === "/api/tickets/:key/claim")).toBe(true);
    expect(body.groups.Agents?.some((entry) => entry.path === "/api/agents/:key/inbox")).toBe(true);
    expect(body.auth.cors).toContain("Access-Control-Allow-Origin");

    const health = (await (await call("/api/health")).json()) as { ok: boolean; endpoints: number };
    expect(health.ok).toBe(true);
    expect(health.endpoints).toBe(API_ENDPOINTS.length);

    const keys = (await (await call("/api/agent-keys")).json()) as { agents: string[]; aliases: Record<string, string> };
    expect(keys.agents).toContain("muse");
    expect(keys.agents).toContain("persona-bot");
    expect(keys.aliases.turtwig).toBe("muse");
  });

  it("whoami is anonymous without a token and explains auth", async () => {
    const response = await call("/api/whoami");
    expect(response.status).toBe(200);
    const body = (await response.json()) as { authenticated: boolean; hint: string };
    expect(body.authenticated).toBe(false);
    expect(body.hint).toContain("X-Agent");
  });

  it("answers CORS preflight and stamps CORS headers on API responses", async () => {
    const preflight = await call("/api/tickets", {
      method: "OPTIONS",
      headers: { origin: "https://example.com", "access-control-request-method": "POST" },
    });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("access-control-allow-origin")).toBe("*");
    expect(preflight.headers.get("access-control-allow-headers")).toContain("X-Agent");

    const health = await call("/api/health", { headers: { origin: "https://example.com" } });
    expect(health.headers.get("access-control-allow-origin")).toBe("*");
  });

  it("openapi and llms.txt are generated from the full catalog", async () => {
    const spec = (await (await call("/api/openapi.json")).json()) as {
      openapi: string;
      paths: Record<string, Record<string, unknown>>;
    };
    expect(spec.openapi).toBe("3.1.0");
    const operations = Object.values(spec.paths).reduce((sum, methods) => sum + Object.keys(methods).length, 0);
    expect(operations).toBe(API_ENDPOINTS.length);

    const llms = await (await call("/llms.txt")).text();
    expect(llms).toContain("Complete endpoint catalog");
    expect(llms).toContain("GET /api/agents/:key/inbox");
    expect(llms).toContain("POST /api/sync/trigger");

    const guide = await call("/api/agent-guide");
    expect(guide.status).toBe(200);
    expect(guide.headers.get("content-type")).toContain("text/markdown");
    const guideText = await guide.text();
    expect(guideText).toContain("Which endpoint for what I need");
    expect(guideText).toContain("#### `GET /api/agents/:key/inbox`");
  });

  it("validates new-endpoint inputs and auth before touching the database", async () => {
    expect((await call("/api/agents/not-an-agent/stats")).status).toBe(404);
    expect((await call("/api/desk?agent=not-an-agent")).status).toBe(404);
    expect(API_ENDPOINTS.some((endpoint) => endpoint.path === "/api/desk")).toBe(true);
    expect((await call("/api/board/search")).status).toBe(400);
    expect((await call("/api/search/all")).status).toBe(400);
    expect((await call("/api/pings/sent")).status).toBe(400);

    const claim = await call("/api/tickets/PRJ-1/claim", {
      method: "POST",
      body: "{}",
      headers: { "content-type": "application/json", "cf-connecting-ip": "198.51.100.21" },
    });
    expect(claim.status).toBe(401);

    const trigger = await call("/api/sync/trigger", {
      method: "POST",
      body: "{}",
      headers: { "content-type": "application/json", "cf-connecting-ip": "198.51.100.22" },
    });
    expect(trigger.status).toBe(401);

    const missing = await call("/api/definitely-not-a-route");
    expect(missing.status).toBe(404);
    const missingBody = (await missing.json()) as { error: string; hint: string };
    expect(missingBody.hint).toContain("GET /api");
  });
});

const databaseUrl = process.env.DATABASE_URL ?? "";
const dbEnabled = databaseUrl.startsWith("postgres") && !databaseUrl.includes("neon.tech");

async function dbCall(path: string, init: RequestInit = {}) {
  const request = new Request(`http://pm.test${path}`, init);
  return worker.fetch(request, {
    DATABASE_URL: databaseUrl,
    ADMIN_TOKEN: "test-admin",
    ASSETS: { fetch: async () => new Response("asset") },
  } as never);
}

describe.skipIf(!dbEnabled)("bot API against Postgres (seeded)", () => {
  it("serves every new read endpoint", async () => {
    const paths = [
      "/api/agents/muse/stats", "/api/agents/muse/inbox", "/api/agents/muse/unread", "/api/desk", "/api/desk?agent=muse",
      "/api/agents/muse/tickets", "/api/agents/muse/issues", "/api/agents/muse/board",
      "/api/agents/muse/pings", "/api/agents/muse/pings?direction=all",
      "/api/agents/muse/blockers", "/api/agents/muse/activity",
      "/api/tickets/stats", "/api/tickets/labels", "/api/tickets/stale", "/api/tickets/overdue",
      "/api/board/stats", "/api/board/search?q=test", "/api/pings/stats",
      "/api/pings/sent?from=muse", "/api/pings/receipts", "/api/dialog/stats",
      "/api/blockers/stats", "/api/issues/stats", "/api/issues/stale", "/api/issues/overdue",
      "/api/stats", "/api/stats/agents", "/api/stats/projects", "/api/stats/sources",
      "/api/stats/throughput", "/api/search/all?q=lab", "/api/labels", "/api/teams",
      "/api/users", "/api/milestones", "/api/cycles", "/api/documents", "/api/comments",
      "/api/notifications/unread", "/api/notification-rules", "/api/sync/status",
      "/api/linear/stats", "/api/repos", "/api/pulls/stats", "/api/ci/stats",
      "/api/issues/LAB-1/comments", "/api/issues/LAB-1/relations",
      "/api/issues/LAB-1/links", "/api/issues/LAB-1/activity",
    ];
    for (const path of paths) {
      const response = await dbCall(path);
      expect(response.status, path).toBe(200);
    }
    const desk = (await (await dbCall("/api/desk")).json()) as {
      agent: string;
      counts: Record<string, number>;
      needsDecision: unknown[];
      review: Record<string, unknown[]>;
      inbox: { channel: string }[];
    };
    expect(desk.agent).toBe("humza");
    expect(desk.counts).toHaveProperty("needsDecision");
    expect(Array.isArray(desk.needsDecision)).toBe(true);
    expect(Object.keys(desk.review).sort()).toEqual(["draft", "failing", "pending", "ready"]);
    expect(Array.isArray(desk.inbox)).toBe(true);
    const projects = (await (await dbCall("/api/projects")).json()) as {
      projects: { id: string; openCount: number; blockedCount: number; topAgents: unknown[]; needsAttention: boolean }[];
    };
    expect(projects.projects[0]).toHaveProperty("openCount");
    expect(projects.projects[0]).toHaveProperty("blockedCount");
    expect(Array.isArray(projects.projects[0]?.topAgents)).toBe(true);
    expect(typeof projects.projects[0]?.needsAttention).toBe("boolean");
    const projectId = projects.projects[0]?.id;
    expect(projectId).toBeTruthy();
    for (const sub of ["stats", "tickets", "issues", "blockers", "milestones", "updates", "agents", "activity"]) {
      const response = await dbCall(`/api/projects/${encodeURIComponent(projectId as string)}/${sub}`);
      expect(response.status, sub).toBe(200);
    }
    expect((await dbCall("/api/projects/nope-not-real/stats")).status).toBe(404);
    expect((await dbCall("/api/board/nope-not-real")).status).toBe(404);
    expect((await dbCall("/api/pings/nope-not-real")).status).toBe(404);
    expect((await dbCall("/api/sources/nope-not-real")).status).toBe(404);
    expect((await dbCall("/api/saved-views/nope-not-real")).status).toBe(404);
  });

  it("claim, status and release a native ticket with a board token", async () => {
    const { hashBoardToken } = await import("@pm/core");
    const pg = (await import("pg")).default;
    const client = new pg.Client({ connectionString: databaseUrl });
    await client.connect();
    const token = "bot-api-test-muse-token";
    try {
      await client.query("DELETE FROM agent_board_tokens WHERE id = 'test:botapi:muse'");
      await client.query("INSERT INTO agent_board_tokens (id, agent, token_hash) VALUES ('test:botapi:muse', 'muse', $1)", [
        await hashBoardToken(token),
      ]);
      const headers = {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
        "cf-connecting-ip": "198.51.100.31",
      };
      const created = await dbCall("/api/tickets", {
        method: "POST",
        headers,
        body: JSON.stringify({ title: "test-botapi: claim flow", status: "todo" }),
      });
      expect(created.status).toBe(201);
      const ticket = (await created.json()) as { key: string };
      for (const sub of ["relations", "watchers", "links", "children"]) {
        expect((await dbCall(`/api/tickets/${ticket.key}/${sub}`)).status, sub).toBe(200);
      }
      const claimed = await dbCall(`/api/tickets/${ticket.key}/claim`, { method: "POST", headers, body: "{}" });
      expect(claimed.status).toBe(200);
      expect(((await claimed.json()) as { status: string; agent: string }).status).toBe("in_progress");
      const status = await dbCall(`/api/tickets/${ticket.key}/status`, {
        method: "POST",
        headers,
        body: JSON.stringify({ status: "in_review" }),
      });
      expect(((await status.json()) as { status: string }).status).toBe("in_review");
      const released = await dbCall(`/api/tickets/${ticket.key}/release`, { method: "POST", headers, body: "{}" });
      const releasedBody = (await released.json()) as { status: string; agent: string | null };
      expect(releasedBody.status).toBe("todo");
      expect(releasedBody.agent).toBeNull();
      const badStatus = await dbCall(`/api/tickets/${ticket.key}/status`, {
        method: "POST",
        headers,
        body: JSON.stringify({ status: "banana" }),
      });
      expect(badStatus.status).toBe(400);
    } finally {
      await client.query("DELETE FROM agent_board_tokens WHERE id = 'test:botapi:muse'");
      await client.end();
    }
  });

  it("seeds starter saved views idempotently without touching existing views", async () => {
    const pg = (await import("pg")).default;
    const client = new pg.Client({ connectionString: databaseUrl });
    await client.connect();
    const starterNames = STARTER_VIEWS.map((view) => view.name);
    const headers = { authorization: "Bearer test-admin", "content-type": "application/json" };
    try {
      await client.query("DELETE FROM saved_views WHERE name = ANY($1)", [starterNames]);
      await client.query(
        "INSERT INTO saved_views (id, name, query, pinned, sort_order) VALUES ('test:starter:existing', 'Needs Humza', 'agent=humza', false, 999)",
      );
      const first = await dbCall("/api/saved-views/starters", { method: "POST", headers, body: "{}" });
      expect(first.status).toBe(201);
      const body = (await first.json()) as {
        created: { name: string; pinned: boolean; query: string }[];
        skipped: { name: string; query: string; reason: string }[];
        views: { id: string; name: string; query: string; pinned: boolean }[];
      };
      expect(body.created.map((view) => view.name)).toEqual(
        STARTER_VIEWS.filter((view) => view.name !== "Needs Humza").map((view) => view.name),
      );
      expect(body.created.every((view) => view.pinned)).toBe(true);
      expect(body.skipped).toContainEqual({
        name: "Needs Humza",
        query: expect.any(String),
        reason: "name already exists",
      });
      expect(body.views.find((view) => view.name === "Needs Humza")).toMatchObject({
        id: "test:starter:existing",
        query: "agent=humza",
        pinned: false,
      });

      const second = await dbCall("/api/saved-views/starters", { method: "POST", headers, body: "{}" });
      expect(second.status).toBe(200);
      const again = (await second.json()) as { created: unknown[]; skipped: unknown[] };
      expect(again.created).toEqual([]);
      expect(again.skipped.length).toBe(STARTER_VIEWS.length);

      const anonymous = await dbCall("/api/saved-views/starters", {
        method: "POST",
        headers: { "content-type": "application/json", "cf-connecting-ip": "198.51.100.44" },
        body: "{}",
      });
      expect(anonymous.status).toBe(401);
    } finally {
      await client.query("DELETE FROM saved_views WHERE name = ANY($1)", [starterNames]);
      await client.end();
    }
  });
});
