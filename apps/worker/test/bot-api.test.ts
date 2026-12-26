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
    const source = ["../src/index.ts", "../src/accounts/routes.ts", "../src/routes-spaces.ts", "../src/routes-space-service.ts", "../src/routes-space-service-management.ts", "../src/routes-official-space-key-lifecycle.ts", "../src/routes-meta.ts", "../src/routes-comms.ts", "../src/routes-categories.ts", "../src/routes-webhooks.ts", "../src/routes-secrets.ts", "../src/health-checks.ts", "../src/content.ts", "../src/content-library.ts", "../src/content-characters.ts", "../src/content-takes.ts", "../src/content-approvals.ts", "../src/content-publishing.ts", "../src/content-planning.ts", "../src/content-costs.ts", "../src/content-analytics.ts", "../src/content-uploads.ts", "../src/content-public.ts"]
      .map((file) => readFileSync(new URL(file, import.meta.url), "utf8")).join("\n");
    const routes = [...source.matchAll(/^\s*app\.(get|post|put|patch|delete)\("([^"]+)"/gm)]
      .map((match) => `${(match[1] as string).toUpperCase()} ${match[2]}`)
      .filter((route) => !route.endsWith("/issues/*") && !route.endsWith("/assets/*"));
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

  it("notification rules are agent-or-admin, not ADMIN_TOKEN-only (PRJ-617)", async () => {
    const json = { "content-type": "application/json" };
    // Anonymous: no dead-end ambiguity, a plain 401 the bell can explain.
    const anonToggle = await call("/api/notification-rules/blocked_work", {
      method: "POST",
      headers: { ...json, "cf-connecting-ip": "198.51.100.61" },
      body: JSON.stringify({ enabled: true }),
    });
    expect(anonToggle.status).toBe(401);
    const anonRecommended = await call("/api/notification-rules/recommended", {
      method: "POST",
      headers: { ...json, "cf-connecting-ip": "198.51.100.62" },
      body: "{}",
    });
    expect(anonRecommended.status).toBe(401);
    // A bogus bearer token is not an agent identity.
    const bogus = await call("/api/notification-rules/blocked_work", {
      method: "POST",
      headers: { ...json, authorization: "Bearer not-a-real-token", "cf-connecting-ip": "198.51.100.63" },
      body: JSON.stringify({ enabled: true }),
    });
    expect(bogus.status).toBe(401);
    // The admin token still works: auth passes and only the missing
    // test database stops it (503, not 401). Agent board/GitHub tokens
    // take the same isAdminOrAgent path as saved views.
    const admin = await call("/api/notification-rules/blocked_work", {
      method: "POST",
      headers: { ...json, authorization: "Bearer test-admin", "cf-connecting-ip": "198.51.100.64" },
      body: JSON.stringify({ enabled: true }),
    });
    expect(admin.status).toBe(503);
    const adminRecommended = await call("/api/notification-rules/recommended", {
      method: "POST",
      headers: { ...json, authorization: "Bearer test-admin", "cf-connecting-ip": "198.51.100.65" },
      body: "{}",
    });
    expect(adminRecommended.status).toBe(503);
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
    expect(llms).toContain("GET /api/agents/:key/work");
    expect(llms).toContain("GET /api/tickets/:key/context");
    expect(llms).toContain("POST /api/sync/trigger");

    const guide = await call("/api/agent-guide");
    expect(guide.status).toBe(200);
    expect(guide.headers.get("content-type")).toContain("text/markdown");
    const guideText = await guide.text();
    expect(guideText).toContain("Which endpoint for what I need");
    expect(guideText).toContain("#### `GET /api/agents/:key/inbox`");
    expect(guideText).toContain("#### `GET /api/agents/:key/work`");
    expect(guideText).toContain("#### `GET /api/tickets/:key/context`");
  });

  it("validates new-endpoint inputs and auth before touching the database", async () => {
    expect((await call("/api/agents/not-an-agent/stats")).status).toBe(404);
    expect((await call("/api/agents/not-an-agent/work")).status).toBe(404);
    expect((await call("/api/agents/muse/work?include=nope")).status).toBe(400);
    expect((await call("/api/agents/muse/work?limit=0")).status).toBe(400);
    expect((await call("/api/tickets/PRJ-1/context?comments=some")).status).toBe(400);
    expect((await call("/api/tickets/not-a-key/context")).status).toBe(404);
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

    // QoL inbox batch (PRJ-698/699/700): validation before DB/auth.
    expect((await call("/api/inbox")).status).toBe(400);
    expect((await call("/api/inbox?for=humza&channel=bogus")).status).toBe(400);
    expect((await call("/api/pings?for=humza&state=bogus")).status).toBe(400);
    expect((await call("/api/pings?state=archived")).status).toBe(400);
    expect((await call("/api/board?for=humza&sort=bogus")).status).toBe(400);
    expect((await call("/api/agents/not-an-agent/notification-preferences")).status).toBe(404);
    for (const path of ["/api/pings/state", "/api/board/state", "/api/pings/p-1/assign", "/api/pings/p-1/convert", "/api/board/b-1/reactions", "/api/board/b-1/replies", "/api/board/b-1/convert", "/api/agents/humza/notification-preferences"]) {
      const res = await call(path, {
        method: "POST",
        body: "{}",
        headers: { "content-type": "application/json", "cf-connecting-ip": `198.51.100.${30 + path.length % 50}` },
      });
      expect(res.status, path).toBe(401);
    }
    const badState = await call("/api/notifications/state", {
      method: "POST",
      body: JSON.stringify({ action: "delete", ids: ["n-1"] }),
      headers: { "content-type": "application/json", "cf-connecting-ip": "198.51.100.90" },
    });
    expect(badState.status).toBe(401);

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
      "/api/agents/muse/stats", "/api/agents/muse/inbox", "/api/agents/muse/work", "/api/agents/muse/unread", "/api/desk", "/api/desk?agent=muse",
      "/api/agents/muse/tickets", "/api/agents/muse/issues", "/api/agents/muse/board",
      "/api/agents/muse/pings", "/api/agents/muse/pings?direction=all",
      "/api/agents/muse/blockers", "/api/agents/muse/activity",
      "/api/heatmap",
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
    for (const sub of ["stats", "tickets", "issues", "blockers", "milestones", "updates", "agents", "activity", "brief", "insights"]) {
      const response = await dbCall(`/api/projects/${encodeURIComponent(projectId as string)}/${sub}`);
      expect(response.status, sub).toBe(200);
    }
    const heat = await dbCall("/api/heatmap");
    expect(heat.status).toBe(200);
    const heatBody = (await heat.json()) as { cells: { date: string; count: number }[]; streaks: { currentDays: number }[] };
    expect(Array.isArray(heatBody.cells)).toBe(true);
    expect(Array.isArray(heatBody.streaks)).toBe(true);
    expect(heat.headers.get("etag")).toBeTruthy();
    const heatAgain = await dbCall("/api/heatmap", { headers: { "if-none-match": heat.headers.get("etag") ?? "" } });
    expect(heatAgain.status).toBe(304);
    const projectInsights = await dbCall(`/api/projects/${encodeURIComponent(projectId as string)}/insights`);
    expect(projectInsights.status).toBe(200);
    const slice = (await projectInsights.json()) as {
      project: { id: string };
      issues: { projectId: string | null }[];
      milestones: unknown[];
      projectUpdates: unknown[];
    };
    expect(slice.project.id).toBe(projectId);
    expect(Array.isArray(slice.issues)).toBe(true);
    expect(slice.issues.every((issue) => issue.projectId === projectId)).toBe(true);
    expect(Array.isArray(slice.milestones)).toBe(true);
    expect(Array.isArray(slice.projectUpdates)).toBe(true);
    expect(JSON.stringify(slice).length).toBeLessThan(100_000);
    const sliceAgain = await dbCall(`/api/projects/${encodeURIComponent(projectId as string)}/insights`, {
      headers: { "if-none-match": projectInsights.headers.get("etag") ?? "" },
    });
    expect(sliceAgain.status).toBe(304);
    expect((await dbCall("/api/projects/nope-not-real/insights")).status).toBe(404);
    const brief = await dbCall(`/api/projects/${encodeURIComponent(projectId as string)}/brief`);
    const briefBody = (await brief.json()) as {
      project: { id: string; name: string };
      health: { level: string; score: number; reasons: string[] };
      eta: { remaining: number };
      counts: { open: number; blocked: number; stale: number; done: number };
      next: unknown[];
      blockers: { totals: { blocked: number; blocking: number }; roots: unknown[]; waiting: unknown[] };
      staleWip: unknown[];
      activeAgents: unknown[];
      recentlyCompleted: unknown[];
      pulls: { counts: { open: number; ready: number; failing: number }; items: unknown[] };
      links: unknown[];
      documents: unknown[];
      updates: unknown[];
      recentComments: unknown[];
      suggestedNextActions: string[];
    };
    expect(briefBody.project.id).toBe(projectId);
    expect(briefBody.health.score).toBeGreaterThanOrEqual(0);
    expect(briefBody.counts.open).toBeGreaterThanOrEqual(0);
    expect(Array.isArray(briefBody.next)).toBe(true);
    expect(Array.isArray(briefBody.suggestedNextActions)).toBe(true);
    expect(JSON.stringify(briefBody).length).toBeLessThan(100_000);
    expect(brief.headers.get("etag")).toBeTruthy();
    expect(brief.headers.get("cache-control")).toContain("private");
    const briefAgain = await dbCall(`/api/projects/${encodeURIComponent(projectId as string)}/brief`, {
      headers: { "if-none-match": brief.headers.get("etag") ?? "" },
    });
    expect(briefAgain.status).toBe(304);
    const filteredBrief = await dbCall(`/api/projects/${encodeURIComponent(projectId as string)}/brief?source=linear&include=narrative`);
    expect(filteredBrief.status).toBe(200);
    expect((await dbCall("/api/projects/nope-not-real/brief")).status).toBe(404);
    expect((await dbCall("/api/projects/nope-not-real/stats")).status).toBe(404);
    expect((await dbCall("/api/board/nope-not-real")).status).toBe(404);
    expect((await dbCall("/api/pings/nope-not-real")).status).toBe(404);
    expect((await dbCall("/api/sources/nope-not-real")).status).toBe(404);
    expect((await dbCall("/api/saved-views/nope-not-real")).status).toBe(404);

    // PRJ-627: prioritised agent work queue.
    const work = await dbCall("/api/agents/muse/work");
    expect(work.status).toBe(200);
    const workBody = (await work.json()) as {
      agent: string; date: string; limit: number;
      counts: Record<string, number>;
      next: { key: string; score: number; reason: string[]; href: string }[];
      inProgress: unknown[]; inReview: unknown[];
      blocked: { rootBlockersOwned: unknown[]; waitingOnOthers: { waitingOn: unknown[] }[] };
      unread: { counts: { pings: number; board: number }; pings: { message: string }[]; board: unknown[] };
      pulls: { counts: Record<string, number>; items: unknown[]; reviewRequests: unknown[] };
      recentlyCompleted: unknown[];
    };
    expect(workBody.agent).toBe("muse");
    expect(workBody.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(workBody.limit).toBe(20);
    for (const key of ["open", "actionable", "inProgress", "inReview", "blocked", "unreadPings", "unreadBoard", "openPulls", "doneLast7d"]) {
      expect(workBody.counts, key).toHaveProperty(key);
    }
    expect(Array.isArray(workBody.next)).toBe(true);
    for (const entry of workBody.next) {
      expect(entry.href).toContain("/issues/");
      expect(entry.reason.length).toBeGreaterThan(0);
    }
    const scores = workBody.next.map((entry) => entry.score);
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
    expect(Array.isArray(workBody.blocked.rootBlockersOwned)).toBe(true);
    expect(Array.isArray(workBody.blocked.waitingOnOthers)).toBe(true);
    // Seeded unread ping for muse shows in the queue.
    expect(workBody.unread.pings.some((ping) => ping.message.includes("Seeded ping"))).toBe(true);
    expect(Array.isArray(workBody.pulls.items)).toBe(true);
    expect(Array.isArray(workBody.pulls.reviewRequests)).toBe(true);
    expect(JSON.stringify(workBody).length).toBeLessThan(100_000);
    expect(work.headers.get("etag")).toBeTruthy();
    const workAgain = await dbCall("/api/agents/muse/work", {
      headers: { "if-none-match": work.headers.get("etag") ?? "" },
    });
    expect(workAgain.status).toBe(304);
    const workTrimmed = (await (await dbCall("/api/agents/muse/work?limit=2&include=next,pulls")).json()) as Record<string, unknown>;
    expect(workTrimmed).toHaveProperty("next");
    expect(workTrimmed).toHaveProperty("pulls");
    expect(workTrimmed).not.toHaveProperty("unread");
    expect((await dbCall("/api/agents/not-an-agent/work")).status).toBe(404);

    // PRJ-629: one-call ticket context bundle.
    const ticketList = (await (await dbCall("/api/tickets?limit=1")).json()) as { tickets: { key: string }[] };
    const contextKey = ticketList.tickets[0]?.key;
    expect(contextKey).toBeTruthy();
    const context = await dbCall(`/api/tickets/${contextKey}/context`);
    expect(context.status).toBe(200);
    const contextBody = (await context.json()) as {
      key: string;
      ticket: { key: string; status: string; labels: string[]; watchers: string[] };
      comments: unknown[]; commentsTotal: number;
      relations: { blockedBy: { open: boolean }[]; blocks: unknown[] };
      blockerChain: { summary: string; direct: unknown[]; chain: unknown[]; truncated: boolean };
      links: unknown[]; pulls: unknown[]; repoMap: unknown[];
      project: { id: string } | null;
      activity: unknown[];
      blockedReason: string | null;
      suggestedNextAction: string;
    };
    expect(contextBody.key).toBe(contextKey);
    expect(contextBody.ticket.key).toBe(contextKey);
    expect(Array.isArray(contextBody.comments)).toBe(true);
    expect(contextBody.commentsTotal).toBeGreaterThanOrEqual(contextBody.comments.length);
    expect(Array.isArray(contextBody.relations.blockedBy)).toBe(true);
    expect(contextBody.blockerChain.summary.length).toBeGreaterThan(0);
    expect(Array.isArray(contextBody.pulls)).toBe(true);
    expect(Array.isArray(contextBody.repoMap)).toBe(true);
    expect(Array.isArray(contextBody.activity)).toBe(true);
    expect(contextBody.suggestedNextAction.length).toBeGreaterThan(0);
    expect(JSON.stringify(contextBody).length).toBeLessThan(100_000);
    expect(context.headers.get("etag")).toBeTruthy();
    const contextAgain = await dbCall(`/api/tickets/${contextKey}/context`, {
      headers: { "if-none-match": context.headers.get("etag") ?? "" },
    });
    expect(contextAgain.status).toBe(304);
    const contextAll = await dbCall(`/api/tickets/${contextKey}/context?comments=all&activity=5`);
    expect(contextAll.status).toBe(200);
    expect((await dbCall("/api/tickets/PRJ-999999/context")).status).toBe(404);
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
        body: JSON.stringify({ type: "task", title: "test-botapi: claim flow", status: "todo" }),
      });
      expect(created.status).toBe(201);
      const ticket = (await created.json()) as { key: string };
      for (const sub of ["relations", "watchers", "links", "children"]) {
        expect((await dbCall(`/api/tickets/${ticket.key}/${sub}`)).status, sub).toBe(200);
      }
      const claimed = await dbCall(`/api/tickets/${ticket.key}/claim`, { method: "POST", headers, body: "{}" });
      expect(claimed.status).toBe(200);
      expect(((await claimed.json()) as { status: string; agent: string }).status).toBe("in_progress");
      const status = await dbCall(`/api/tickets/${ticket.key}`, {
        method: "PATCH",
        headers,
        body: JSON.stringify({ status: "in_review" }),
      });
      expect(((await status.json()) as { status: string }).status).toBe("in_review");
      const released = await dbCall(`/api/tickets/${ticket.key}/release`, { method: "POST", headers, body: "{}" });
      const releasedBody = (await released.json()) as { status: string; agent: string | null };
      expect(releasedBody.status).toBe("todo");
      expect(releasedBody.agent).toBeNull();
      const badStatus = await dbCall(`/api/tickets/${ticket.key}`, {
        method: "PATCH",
        headers,
        body: JSON.stringify({ status: "banana" }),
      });
      expect(badStatus.status).toBe(400);
    } finally {
      await client.query("DELETE FROM agent_board_tokens WHERE id = 'test:botapi:muse'");
      await client.end();
    }
  });

  it("QoL inbox: rich context, state, assign, convert, reactions, replies, prefs (PRJ-698/699/700)", async () => {
    const { hashBoardToken } = await import("@pm/core");
    const pg = (await import("pg")).default;
    const client = new pg.Client({ connectionString: databaseUrl });
    await client.connect();
    const museToken = "bot-api-test-qol-muse";
    const humzaToken = "bot-api-test-qol-humza";
    const headersFor = (token: string, ip: string) => ({
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      "cf-connecting-ip": ip,
    });
    let boardPostId: string | null = null;
    let convertedTicketKey: string | null = null;
    try {
      for (const [id, agent, token] of [
        ["test:qol:muse", "muse", museToken],
        ["test:qol:humza", "humza", humzaToken],
      ] as const) {
        await client.query("DELETE FROM agent_board_tokens WHERE id = $1", [id]);
        await client.query("INSERT INTO agent_board_tokens (id, agent, token_hash) VALUES ($1, $2, $3)", [
          id, agent, await hashBoardToken(token),
        ]);
      }
      // A legacy vague blocker ping about the seeded native ticket PRJ-1.
      await client.query("DELETE FROM agent_pings WHERE id = 'test-qol-legacy-ping'");
      await client.query(
        `INSERT INTO agent_pings (id, sender, recipient, kind, priority, message, ticket,
           chain_id, depth, dedupe_key, expires_at, record, channel, auto_source)
         VALUES ('test-qol-legacy-ping', 'grok', 'humza', 'blocked', 'normal',
           'Your ticket linear:PRJ-1 is blocking 1 open ticket: linear:PRJ-2',
           'linear:PRJ-1', 'test-qol-chain', 0, 'test-qol-dedupe',
           now() + interval '7 days', 'ping', 'ping', 'blocker')`,
      );
      const inbox = (await (await dbCall("/api/pings/inbox?for=humza")).json()) as {
        pings: { id: string; summary?: string; action?: string; context?: { key: string; title: string | null } | null }[];
      };
      const legacy = inbox.pings.find((ping) => ping.id === "test-qol-legacy-ping");
      expect(legacy, "legacy ping in inbox").toBeTruthy();
      expect(legacy?.context?.key).toBe("PRJ-1");
      expect(legacy?.summary).toContain("PRJ-1");
      expect(legacy?.action).toContain("Finish, close or reassign PRJ-1");

      // Snooze hides it from the inbox; state=snoozed finds it; unsnooze restores.
      const snoozed = await dbCall("/api/pings/state", {
        method: "POST", headers: headersFor(humzaToken, "198.51.100.41"),
        body: JSON.stringify({ action: "snooze", ids: ["test-qol-legacy-ping"], snoozeMinutes: 240 }),
      });
      expect(snoozed.status).toBe(200);
      expect(((await snoozed.json()) as { updated: number }).updated).toBe(1);
      const afterSnooze = (await (await dbCall("/api/pings/inbox?for=humza")).json()) as { pings: { id: string }[] };
      expect(afterSnooze.pings.some((ping) => ping.id === "test-qol-legacy-ping")).toBe(false);
      const snoozedList = (await (await dbCall("/api/pings?for=humza&state=snoozed")).json()) as { pings: { id: string; snoozed: boolean }[] };
      expect(snoozedList.pings.find((ping) => ping.id === "test-qol-legacy-ping")?.snoozed).toBe(true);
      await dbCall("/api/pings/state", {
        method: "POST", headers: headersFor(humzaToken, "198.51.100.42"),
        body: JSON.stringify({ action: "unsnooze", ids: ["test-qol-legacy-ping"] }),
      });

      // Star + search + sort, then assign to muse (fresh unread there).
      await dbCall("/api/pings/state", {
        method: "POST", headers: headersFor(humzaToken, "198.51.100.43"),
        body: JSON.stringify({ action: "star", ids: ["test-qol-legacy-ping"] }),
      });
      const starred = (await (await dbCall("/api/pings?for=humza&state=starred&q=PRJ-1")).json()) as { pings: { id: string }[] };
      expect(starred.pings.some((ping) => ping.id === "test-qol-legacy-ping")).toBe(true);
      const assigned = await dbCall("/api/pings/test-qol-legacy-ping/assign", {
        method: "POST", headers: headersFor(humzaToken, "198.51.100.44"),
        body: JSON.stringify({ to: "muse" }),
      });
      expect(assigned.status).toBe(200);
      const assignedBody = (await assigned.json()) as { to: string; read: boolean; assignedBy: string };
      expect(assignedBody).toMatchObject({ to: "muse", read: false, assignedBy: "humza" });

      // Convert to a ticket (once), then 409.
      const converted = await dbCall("/api/pings/test-qol-legacy-ping/convert", {
        method: "POST", headers: headersFor(museToken, "198.51.100.45"),
        body: JSON.stringify({ agent: "muse" }),
      });
      expect(converted.status).toBe(201);
      const convertedBody = (await converted.json()) as { convertedTicketKey: string };
      convertedTicketKey = convertedBody.convertedTicketKey;
      expect(convertedBody.convertedTicketKey).toMatch(/^PRJ-\d+$/);
      const reconvert = await dbCall("/api/pings/test-qol-legacy-ping/convert", {
        method: "POST", headers: headersFor(museToken, "198.51.100.46"), body: "{}",
      });
      expect(reconvert.status).toBe(409);

      // Board: post with ticket, react, reply, state, convert.
      const post = await dbCall("/api/board", {
        method: "POST", headers: headersFor(museToken, "198.51.100.47"),
        body: JSON.stringify({
          kind: "needs-help", title: "test-qol board post", body: "Needs a look",
          audience: ["humza"], ticket: "PRJ-1",
        }),
      });
      expect(post.status).toBe(201);
      const postBody = (await post.json()) as { id: string; context?: { key: string } | null };
      boardPostId = postBody.id;
      expect(postBody.context?.key).toBe("PRJ-1");
      const reaction = await dbCall(`/api/board/${postBody.id}/reactions`, {
        method: "POST", headers: headersFor(humzaToken, "198.51.100.48"),
        body: JSON.stringify({ reaction: "ack" }),
      });
      expect(reaction.status).toBe(200);
      expect(((await reaction.json()) as { counts: Record<string, number> }).counts.ack).toBe(1);
      const reply = await dbCall(`/api/board/${postBody.id}/replies`, {
        method: "POST", headers: headersFor(humzaToken, "198.51.100.49"),
        body: JSON.stringify({ body: "On it" }),
      });
      expect(reply.status).toBe(201);
      const detail = (await (await dbCall(`/api/board/${postBody.id}?for=humza`)).json()) as {
        replies: { body: string }[]; reactions: Record<string, number>; replyCount: number;
      };
      expect(detail.replyCount).toBe(1);
      expect(detail.replies[0]?.body).toBe("On it");
      expect(detail.reactions.ack).toBe(1);
      const boardState = await dbCall("/api/board/state", {
        method: "POST", headers: headersFor(humzaToken, "198.51.100.50"),
        body: JSON.stringify({ action: "pin", ids: [postBody.id] }),
      });
      expect(boardState.status).toBe(200);
      const pinned = (await (await dbCall("/api/board?for=humza&state=pinned")).json()) as { posts: { id: string }[] };
      expect(pinned.posts.some((item) => item.id === postBody.id)).toBe(true);

      // Preferences round-trip + unified inbox.
      const prefs = await dbCall("/api/agents/humza/notification-preferences", {
        method: "POST", headers: headersFor(humzaToken, "198.51.100.51"),
        body: JSON.stringify({
          quietHours: { start: "22:00", end: "07:00", timezone: "Europe/London" },
          digestMode: "daily", minPriority: "high",
        }),
      });
      expect(prefs.status).toBe(200);
      const prefsBody = (await (await dbCall("/api/agents/humza/notification-preferences")).json()) as {
        quietStart: string; digestMode: string; minPriority: string;
      };
      expect(prefsBody).toMatchObject({ quietStart: "22:00", digestMode: "daily", minPriority: "high" });
      const unified = (await (await dbCall("/api/inbox?for=humza&state=all&limit=20")).json()) as {
        counts: Record<string, number>; items: { channel: string }[];
      };
      expect(unified.counts.total).toBe(
        unified.counts.pings + unified.counts.board + unified.counts.notifications,
      );
      expect(Array.isArray(unified.items)).toBe(true);
      // Reset prefs so other seeded tests see defaults.
      await client.query("DELETE FROM notification_preferences WHERE agent = 'humza'");
    } finally {
      // CI runs e2e against this same seeded database: leave no board post,
      // reply, reaction or converted ticket behind to pollute the UI specs.
      if (boardPostId) {
        await client.query(
          `DELETE FROM agent_board_reactions WHERE post_id = $1
             OR post_id IN (SELECT id FROM agent_board_posts WHERE parent_id = $1)`,
          [boardPostId],
        );
        await client.query(
          `DELETE FROM agent_board_reads WHERE post_id = $1
             OR post_id IN (SELECT id FROM agent_board_posts WHERE parent_id = $1)`,
          [boardPostId],
        );
        await client.query("DELETE FROM agent_board_posts WHERE parent_id = $1 OR id = $1", [boardPostId]);
      }
      await client.query("DELETE FROM agent_board_posts WHERE title = 'test-qol board post'");
      if (convertedTicketKey) {
        await client.query(
          "UPDATE issues SET deleted_at = now(), archived_at = now() WHERE identifier = $1",
          [convertedTicketKey],
        );
      }
      await client.query("DELETE FROM notification_preferences WHERE agent = 'humza'");
      await client.query("DELETE FROM agent_pings WHERE id = 'test-qol-legacy-ping'");
      await client.query("DELETE FROM agent_board_tokens WHERE id IN ('test:qol:muse', 'test:qol:humza')");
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
