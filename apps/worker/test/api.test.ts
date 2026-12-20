import { hashBoardToken, hmacSha256Hex } from "@pm/core";
import pg from "pg";
import { describe, expect, it } from "vitest";
import worker from "../src/index.ts";
import { canPurgeTicket } from "../src/tickets.ts";
import { formatSyncSourceError, isStaleSyncRun, linearSourceMissing, scheduledShouldSync, SYNC_RUN_STALE_MS } from "../src/sync.ts";

const databaseUrl = process.env.DATABASE_URL ?? "";
const enabled = databaseUrl.startsWith("postgres") && !databaseUrl.includes("neon.tech");

async function call(path: string, init: RequestInit = {}, env: Record<string, string> = {}) {
  const request = new Request(`http://pm.test${path}`, init);
  return worker.fetch(request, { DATABASE_URL: databaseUrl, ADMIN_TOKEN: "test-admin", LINEAR_WEBHOOK_SECRET: "whsec", ...env, ASSETS: { fetch: () => Promise.resolve(new Response("asset")) } } as never, {} as ExecutionContext);
}

describe("ticket deep links and sync retry", () => {
  it("serves the app shell for a GitHub ticket path without redirecting", async () => {
    const response = await call("/issues/github%3AHum2a%2Fpostmark-valley%23180");
    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
    expect(await response.text()).toBe("asset");
  });

  it("rejects a board write that is too large or has no token", async () => {
    const oversized = await call("/api/board", {
      method: "POST",
      body: "x".repeat(32_001),
      headers: { "content-type": "application/json", "cf-connecting-ip": "198.51.100.10" },
    });
    expect(oversized.status).toBe(413);
    const missing = await call("/api/board", {
      method: "POST",
      body: "{}",
      headers: { "content-type": "application/json", "cf-connecting-ip": "198.51.100.11" },
    });
    expect(missing.status).toBe(401);
    const inbox = await call("/api/board/inbox");
    expect(inbox.status).toBe(400);
    expect(await inbox.json()).toEqual({ error: "for is required" });
    const pingInbox = await call("/api/pings/inbox");
    expect(pingInbox.status).toBe(400);
    expect(await pingInbox.json()).toEqual({ error: "for is required" });
    const unread = await call("/api/board?unread=1");
    expect(unread.status).toBe(400);
  });

  it("only humza and the co-maintainers may hard-purge (PRJ-204)", () => {
    expect(canPurgeTicket("humza")).toBe(true);
    expect(canPurgeTicket("muse")).toBe(true);
    expect(canPurgeTicket("grok")).toBe(true);
    for (const agent of ["dot", "claude", "antigravity", "slopbot", "github-import", ""]) {
      expect(canPurgeTicket(agent)).toBe(false);
    }
  });

  it("rejects unknown sparse-fieldset fields and bad updated windows before touching the DB (PRJ-632)", async () => {
    for (const path of [
      "/api/tickets?fields=key,nope",
      "/api/issues?fields=body",
      "/api/pending?fields=raw",
      "/api/pulls?view=tiny",
      "/api/ci?fields=weeks",
      "/api/tickets?updatedSince=yesterday",
      "/api/issues?updatedSince=2026-12-17&updatedBefore=2026-12-16",
    ]) {
      const response = await call(path);
      expect(response.status, path).toBe(400);
      const body = await response.json() as { error: string };
      expect(body.error.length, path).toBeGreaterThan(10);
    }
    const unknown = await call("/api/tickets?fields=key,nope");
    const unknownBody = await unknown.json() as { error: string };
    expect(unknownBody.error).toContain('unknown field "nope"');
    expect(unknownBody.error).toContain("updatedAt");
  });

  it("rejects a blocker agent filter that is not a key", async () => {
    const response = await call("/api/blockers?agent=bad%20key");
    expect(response.status).toBe(400);
    const body = await response.json() as { error: string };
    expect(body.error).toBe("invalid agent");
  });

  it("retries a finished cursor while a source error is stored", () => {
    expect(scheduledShouldSync("done", true, false)).toBe(true);
    expect(scheduledShouldSync("done", false, false)).toBe(false);
    expect(scheduledShouldSync("issues", false, false)).toBe(true);
    expect(scheduledShouldSync("done", false, true)).toBe(true);
    expect(scheduledShouldSync("done", false, false, true)).toBe(true);
    expect(scheduledShouldSync("done", false, false, false, true)).toBe(true);
  });

  it("treats an unfinished run as stale only after the worker can no longer be running it", () => {
    expect(SYNC_RUN_STALE_MS).toBe(16 * 60 * 1000);
    const started = "2026-12-14T03:01:55.145Z";
    expect(isStaleSyncRun(started, null, Date.parse("2026-12-14T03:10:00.000Z"))).toBe(false);
    expect(isStaleSyncRun(started, null, Date.parse("2026-12-14T03:18:00.000Z"))).toBe(true);
    expect(isStaleSyncRun(started, "2026-12-14T03:02:00.000Z", Date.parse("2026-12-14T19:00:00.000Z"))).toBe(false);
  });

  it("names a non-primary workspace on a sync error and notices a missing planned source", () => {
    expect(formatSyncSourceError("linear", "unauthorized")).toBe("unauthorized");
    expect(formatSyncSourceError("linear:lifesmart", "unauthorized")).toBe("linear:lifesmart: unauthorized");
    expect(linearSourceMissing(["linear", "linear:lifesmart"], ["linear"])).toBe(true);
    expect(linearSourceMissing(["linear", "linear:lifesmart"], ["linear", "linear:lifesmart"])).toBe(false);
  });
});

describe.skipIf(!enabled)("worker API against Postgres", () => {
  it("returns read shapes, 404s, rejects a bad webhook, and requires admin for sync", async () => {
    const overview = await call("/api/overview");
    expect(overview.status).toBe(200);
    const overviewBody = await overview.json() as { totals: { created: number }; timeZone: string };
    expect(overviewBody.timeZone).toBe("Europe/London");
    expect(overviewBody.totals.created).toBeGreaterThan(0);
    expect(overview.headers.get("etag")).toBeTruthy();
    expect(overview.headers.get("x-content-type-options")).toBe("nosniff");
    expect(overview.headers.get("cache-control")).toContain("private");

    const again = await call("/api/overview", { headers: { "if-none-match": overview.headers.get("etag") ?? "" } });
    expect(again.status).toBe(304);

    const missing = await call("/api/issues/does-not-exist");
    expect(missing.status).toBe(404);

    const issue = await call("/api/issues/LAB-1");
    expect(issue.status).toBe(200);
    const issueBody = await issue.json() as { identifier: string };
    expect(issueBody.identifier).toBe("LAB-1");

    for (const path of ["/api/agents", "/api/agents/grok", "/api/projects", "/api/flow", "/api/activity", "/api/issues", "/api/quality", "/api/sync", "/api/meta", "/api/patterns"]) {
      const response = await call(path);
      expect(response.status, path).toBe(200);
    }

    const denied = await call("/api/sync", { method: "POST", body: "{}" });
    expect(denied.status).toBe(401);
    const allowed = await call("/api/sync", { method: "POST", headers: { authorization: "Bearer test-admin" }, body: "{}" });
    expect(allowed.status).toBe(502);

    const raw = JSON.stringify({
      type: "Issue",
      action: "update",
      webhookTimestamp: Date.now(),
      webhookId: "wh-test",
      createdAt: new Date().toISOString(),
      data: { id: "sample:issue:1", title: "Sketch the archive schema", identifier: "LAB-1", updatedAt: new Date().toISOString() },
    });
    const bad = await call("/api/linear/webhook", { method: "POST", body: raw, headers: { "linear-signature": "00", "content-type": "application/json" } });
    expect(bad.status).toBe(401);

    const signature = await hmacSha256Hex("whsec", raw);
    const ok = await call("/api/linear/webhook", {
      method: "POST",
      body: raw,
      headers: { "linear-signature": signature, "linear-delivery": "delivery-test-1", "content-type": "application/json" },
    });
    expect(ok.status).toBe(200);
    const duplicate = await call("/api/linear/webhook", {
      method: "POST",
      body: raw,
      headers: { "linear-signature": signature, "linear-delivery": "delivery-test-1", "content-type": "application/json" },
    });
    const duplicateBody = await duplicate.json() as { duplicate?: boolean };
    expect(duplicate.status).toBe(200);
    expect(duplicateBody.duplicate).toBe(true);

    const limited = await call("/api/linear/webhook", { method: "POST", body: raw, headers: { "cf-connecting-ip": "203.0.113.9", "linear-signature": "00" } });
    expect([401, 429]).toContain(limited.status);
  });

  it("returns open blockers grouped by agent, including the seeded block and a fixture", async () => {
    const client = new pg.Client({ connectionString: databaseUrl });
    await client.connect();
    const reset = async () => {
      await client.query("DELETE FROM issue_relations WHERE id LIKE 'test:blockers:%' OR issue_id LIKE 'test:blockers:%'");
      await client.query("DELETE FROM issues WHERE id LIKE 'test:blockers:%'");
      await client.query("DELETE FROM projects WHERE id LIKE 'test:blockers:%'");
    };
    try {
      await reset();
      await client.query(
        `INSERT INTO projects (id, name, slug, raw) VALUES ('test:blockers:project', 'Blocker Fixture', 'blocker-fixture', '{}')`,
      );
      await client.query(
        `INSERT INTO issues (id, identifier, display_id, title, state_name, state_type, agent_key, project_id, url, blocked, kind)
         VALUES
           ('test:blockers:blocked', 'FIX-1', 'linear:FIX-1', 'Alias blocked', 'In Progress', 'started', 'mudkip', 'test:blockers:project', 'https://example.test/fix-1', true, 'issue'),
           ('test:blockers:blocker', 'FIX-2', 'github:Hum2a/kart-party#42', 'GitHub blocker', 'Todo', 'unstarted', 'persona-bot', 'test:blockers:project', 'https://example.test/fix-2', false, 'issue'),
           ('test:blockers:done', 'FIX-3', 'linear:FIX-3', 'Finished blocked', 'Done', 'completed', 'grok', 'test:blockers:project', 'https://example.test/fix-3', true, 'issue'),
           ('test:blockers:pr', 'FIX-4', 'github:Hum2a/kart-party#99', 'Pull request', 'In Progress', 'started', 'grok', 'test:blockers:project', 'https://example.test/fix-4', true, 'pull_request'),
           ('test:blockers:none', 'FIX-5', 'linear:FIX-5', 'No agent label', 'Backlog', 'backlog', NULL, NULL, 'https://example.test/fix-5', true, 'issue')`,
      );
      await client.query(
        `INSERT INTO issue_relations (id, issue_id, related_issue_id, type, direction) VALUES
           ('test:blockers:rel-in', 'test:blockers:blocked', 'test:blockers:blocker', 'blocks', 'incoming'),
           ('test:blockers:rel-out', 'test:blockers:blocker', 'test:blockers:blocked', 'blocks', 'outgoing')`,
      );

      const grokResponse = await call("/api/blockers?agent=mudkip");
      expect(grokResponse.status).toBe(200);
      expect(grokResponse.headers.get("cache-control")).toContain("private");
      expect(grokResponse.headers.get("etag")).toBeTruthy();
      const grokBody = await grokResponse.json() as {
        generatedAt: string;
        filters: { agent: string | null };
        totals: { blocked: number; blocking: number };
        agents: { agent: string; blocked: number; blocking: number; blockedTickets: { identifier: string; blockedBy: { identifier: string; agent: string | null }[] }[] }[];
        unassigned: { blocked: number };
      };
      expect(grokBody.filters.agent).toBe("grok");
      expect(Number.isNaN(Date.parse(grokBody.generatedAt))).toBe(false);
      expect(grokBody.agents.map((group) => group.agent)).toEqual(["grok"]);
      expect(grokBody.totals).toEqual({ blocked: 1, blocking: 0 });
      expect(grokBody.unassigned.blocked).toBe(0);
      const alias = grokBody.agents[0]?.blockedTickets.find((ticket) => ticket.identifier === "linear:FIX-1");
      expect(alias?.blockedBy).toEqual([
        expect.objectContaining({ identifier: "github:Hum2a/kart-party#42", agent: "persona-bot" }),
      ]);
      expect(JSON.stringify(grokBody)).not.toContain("linear:FIX-3");
      expect(JSON.stringify(grokBody)).not.toContain("kart-party#99");

      const blockerResponse = await call("/api/blockers?agent=persona-bot");
      const blockerBody = await blockerResponse.json() as {
        agents: { blockingTickets: { identifier: string; blocks: { identifier: string; agent: string | null }[] }[] }[];
      };
      expect(blockerBody.agents[0]?.blockingTickets[0]).toMatchObject({
        identifier: "github:Hum2a/kart-party#42",
        blocks: [expect.objectContaining({ identifier: "linear:FIX-1", agent: "grok" })],
      });

      const unassignedResponse = await call("/api/blockers?agent=unassigned");
      const unassignedBody = await unassignedResponse.json() as {
        agents: unknown[];
        unassigned: { blockedTickets: { identifier: string; blockedBy: unknown[] }[] };
      };
      expect(unassignedBody.agents).toEqual([]);
      expect(unassignedBody.unassigned.blockedTickets.some((ticket) => ticket.identifier === "linear:FIX-5" && ticket.blockedBy.length === 0)).toBe(true);

      const projectResponse = await call("/api/blockers?project=Blocker%20Fixture");
      const projectBody = await projectResponse.json() as { totals: { blocked: number }; projects: { name: string | null; blocked: number }[] };
      expect(projectBody.projects.some((project) => project.name === "Blocker Fixture" && project.blocked >= 1)).toBe(true);
      expect(JSON.stringify(projectBody)).not.toContain("linear:LAB-4");

      const missed = await call("/api/blockers?project=does-not-exist");
      const missedBody = await missed.json() as { totals: { blocked: number; blocking: number }; agents: unknown[] };
      expect(missed.status).toBe(200);
      expect(missedBody.totals).toEqual({ blocked: 0, blocking: 0 });
      expect(missedBody.agents).toEqual([]);

      const dotResponse = await call("/api/blockers?agent=dot");
      const dotBody = await dotResponse.json() as {
        generatedAt: string;
        agents: { blockedTickets: { identifier: string; blockedBy: { identifier: string; agent: string | null }[] }[] }[];
      };
      const seeded = dotBody.agents[0]?.blockedTickets.find((ticket) => ticket.identifier === "linear:LAB-4");
      expect(seeded?.blockedBy).toEqual([
        expect.objectContaining({ identifier: "linear:LAB-2", agent: "muse" }),
      ]);
      const etag = dotResponse.headers.get("etag");
      expect(etag).toBeTruthy();
      const cached = await call("/api/blockers?agent=dot", { headers: { "if-none-match": etag ?? "" } });
      expect(cached.status).toBe(304);
    } finally {
      await reset();
      await client.end();
    }
  });

  it("scopes board writes to the token agent and tracks unread posts", async () => {
    const client = new pg.Client({ connectionString: databaseUrl });
    await client.connect();
    const grokToken = "board-test-grok-token";
    const museToken = "board-test-muse-token";
    const grokHash = await hashBoardToken(grokToken);
    const museHash = await hashBoardToken(museToken);
    const reset = async () => {
      await client.query("DELETE FROM agent_board_reads WHERE post_id IN (SELECT id FROM agent_board_posts WHERE title LIKE 'test-board:%')");
      await client.query("DELETE FROM agent_board_posts WHERE title LIKE 'test-board:%'");
      await client.query("DELETE FROM agent_board_tokens WHERE id LIKE 'test:board:%'");
    };
    const post = (token: string, body: Record<string, unknown>, ip = "198.51.100.20") => call("/api/board", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json", "cf-connecting-ip": ip },
      body: JSON.stringify(body),
    });
    try {
      await reset();
      await client.query("INSERT INTO agent_board_tokens (id, agent, token_hash) VALUES ($1, 'grok', $2), ($3, 'muse', $4)", [
        "test:board:grok",
        grokHash,
        "test:board:muse",
        museHash,
      ]);

      const denied = await post(grokToken, { author: "muse", kind: "update", title: "test-board: stolen", body: "no" });
      expect(denied.status).toBe(403);
      const unknown = await post(grokToken, { author: "not-a-bot", kind: "update", title: "test-board: unknown", body: "no" });
      expect(unknown.status).toBe(400);

      const created = await post(grokToken, { kind: "update", title: "test-board: grok update", body: "Shipped.", links: ["LAB-1"], audience: "all" });
      expect(created.status).toBe(201);
      const createdBody = await created.json() as { id: string; author: string };
      expect(createdBody.author).toBe("grok");

      const help = await post(museToken, { kind: "needs-help", title: "test-board: muse help", body: "Look here.", audience: ["grok"] });
      expect(help.status).toBe(201);
      const helpBody = await help.json() as { id: string };
      const hidden = await post(museToken, { kind: "update", title: "test-board: muse private", body: "Muse only.", audience: ["muse"] });
      expect(hidden.status).toBe(201);
      const expired = await post(grokToken, {
        kind: "heads-up",
        title: "test-board: expired",
        body: "Old.",
        expires_at: "2020-01-01T00:00:00.000Z",
      });
      expect(expired.status).toBe(201);

      const before = await call("/api/board/inbox?for=mudkip");
      const beforeBody = await before.json() as { agent: string; count: number; posts: { title: string; read: boolean }[] };
      expect(before.status).toBe(200);
      expect(beforeBody.agent).toBe("grok");
      expect(beforeBody.posts.some((item) => item.title === "test-board: grok update" && item.read === false)).toBe(true);
      expect(beforeBody.posts.some((item) => item.title === "test-board: muse help" && item.read === false)).toBe(true);
      expect(beforeBody.posts.some((item) => item.title.startsWith("test-board: muse private") || item.title === "test-board: expired")).toBe(false);
      expect(beforeBody.count).toBeGreaterThanOrEqual(2);

      const listed = await call("/api/board?agent=muse&kind=needs-help");
      const listedBody = await listed.json() as { posts: { title: string; author: string }[]; filters: { agent: string; kind: string } };
      expect(listedBody.filters).toMatchObject({ agent: "muse", kind: "needs-help" });
      expect(listedBody.posts.map((item) => item.title)).toContain("test-board: muse help");
      expect(listedBody.posts.some((item) => item.title === "test-board: grok update")).toBe(false);

      const unread = await call("/api/board?for=grok&unread=1");
      const unreadBody = await unread.json() as { posts: { title: string }[] };
      expect(unreadBody.posts.some((item) => item.title === "test-board: muse help")).toBe(true);

      const marked = await call("/api/board/read", {
        method: "POST",
        headers: { authorization: `Bearer ${grokToken}`, "content-type": "application/json", "cf-connecting-ip": "198.51.100.22" },
        body: JSON.stringify({ post_ids: [helpBody.id], agent: "muse" }),
      });
      expect(marked.status).toBe(403);
      const readOne = await call("/api/board/read", {
        method: "POST",
        headers: { authorization: `Bearer ${grokToken}`, "content-type": "application/json", "cf-connecting-ip": "198.51.100.23" },
        body: JSON.stringify({ post_ids: [helpBody.id] }),
      });
      expect(readOne.status).toBe(200);
      const readOneBody = await readOne.json() as { marked: number; agent: string };
      expect(readOneBody).toMatchObject({ agent: "grok", marked: 1 });

      const afterOne = await call("/api/board/inbox?for=grok");
      const afterOneBody = await afterOne.json() as { posts: { title: string }[] };
      expect(afterOneBody.posts.some((item) => item.title === "test-board: muse help")).toBe(false);
      expect(afterOneBody.posts.some((item) => item.title === "test-board: grok update")).toBe(true);

      const readAll = await call("/api/board/read", {
        method: "POST",
        headers: { authorization: `Bearer ${grokToken}`, "content-type": "application/json", "cf-connecting-ip": "198.51.100.24" },
        body: JSON.stringify({ all: true }),
      });
      expect(readAll.status).toBe(200);
      const empty = await call("/api/board/inbox?for=grok");
      const emptyBody = await empty.json() as { count: number };
      expect(emptyBody.count).toBe(0);

      const museInbox = await call("/api/board/inbox?for=muse");
      const museInboxBody = await museInbox.json() as { posts: { title: string }[] };
      expect(museInboxBody.posts.some((item) => item.title === "test-board: muse private")).toBe(true);

      await client.query("UPDATE agent_board_tokens SET revoked_at = now() WHERE id = 'test:board:grok'");
      const revoked = await post(grokToken, { kind: "update", title: "test-board: after revoke", body: "no" });
      expect(revoked.status).toBe(401);
      expect(JSON.stringify(createdBody)).not.toContain(grokToken);
    } finally {
      await reset();
      await client.end();
    }
  });

  it("pings: auth, self-ping, dedupe, reply depth cap, breaker, inbox and read", async () => {
    const client = new pg.Client({ connectionString: databaseUrl });
    await client.connect();
    const grokToken = "ping-test-grok-token";
    const museToken = "ping-test-muse-token";
    const reset = async () => {
      await client.query("DELETE FROM agent_pings WHERE message LIKE 'test-ping:%'");
      await client.query("DELETE FROM agent_ping_breakers WHERE pair_key = 'grok:muse'");
      await client.query("DELETE FROM agent_board_posts WHERE title LIKE 'Ping circuit breaker%' OR body LIKE '%test-ping:%'");
      await client.query("DELETE FROM agent_board_tokens WHERE id LIKE 'test:ping:%'");
    };
    let ip = 40;
    const ping = (token: string, body: Record<string, unknown>) => call("/api/pings", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json", "cf-connecting-ip": `198.51.100.${ip++}` },
      body: JSON.stringify(body),
    });
    try {
      await reset();
      await client.query("INSERT INTO agent_board_tokens (id, agent, token_hash) VALUES ($1, 'grok', $2), ($3, 'muse', $4)", [
        "test:ping:grok", await hashBoardToken(grokToken), "test:ping:muse", await hashBoardToken(museToken),
      ]);

      const noToken = await call("/api/pings", { method: "POST", body: "{}", headers: { "cf-connecting-ip": "198.51.100.39" } });
      expect(noToken.status).toBe(401);
      const self = await ping(museToken, { to: "muse", message: "test-ping: me" });
      expect(self.status).toBe(400);
      const broadcast = await ping(museToken, { to: "all", message: "test-ping: everyone" });
      expect(broadcast.status).toBe(403);

      const created = await ping(museToken, { to: "grok", kind: "blocked", priority: "high", message: "test-ping: b8 CI red", ticket: "PRJ-594" });
      expect(created.status).toBe(201);
      const createdBody = await created.json() as { pings: { id: string; from: string; to: string; depth: number; chainId: string }[]; rejected: unknown[] };
      expect(createdBody.pings[0]).toMatchObject({ from: "muse", to: "grok", depth: 0 });
      expect(createdBody.rejected).toEqual([]);

      // Dedupe: identical ping inside the window returns the same row.
      const again = await ping(museToken, { to: "grok", kind: "blocked", message: "test-ping: b8 CI red", ticket: "PRJ-594" });
      const againBody = await again.json() as { pings: { id: string; deduped?: boolean }[] };
      expect(again.status).toBe(200);
      expect(againBody.pings[0].id).toBe(createdBody.pings[0].id);
      expect(againBody.pings[0].deduped).toBe(true);

      const boardInbox = await call("/api/board/inbox?for=grok");
      const boardInboxBody = await boardInbox.json() as { count: number; posts: { title?: string }[]; pings: { message: string; type: string; read: boolean }[]; pingCount: number };
      expect(boardInbox.status).toBe(200);
      expect(boardInboxBody.pings.some((item) => item.message === "test-ping: b8 CI red" && item.type === "ping" && !item.read)).toBe(true);
      expect(boardInboxBody.pingCount).toBeGreaterThanOrEqual(1);
      expect(boardInboxBody.posts.some((item) => item.title === "test-ping: b8 CI red")).toBe(false);

      const blocked = await call("/api/blockers?agent=grok");
      const blockedBody = await blocked.json() as { totals: { blocked: number }; pings: { message: string; kind: string; type: string; to: string }[] };
      expect(blocked.status).toBe(200);
      expect(blockedBody.pings.some((item) => item.message === "test-ping: b8 CI red" && item.kind === "blocked" && item.type === "ping" && item.to === "grok")).toBe(true);

      const inbox = await call("/api/pings/inbox?for=mudkip");
      const inboxBody = await inbox.json() as { agent: string; count: number; pings: { message: string; read: boolean }[] };
      expect(inboxBody.agent).toBe("grok");
      expect(inboxBody.pings.some((item) => item.message === "test-ping: b8 CI red" && !item.read)).toBe(true);

      // Auto-reply loop in one chain terminates at the depth cap.
      let parentId = createdBody.pings[0].id;
      let turn: "grok" | "muse" = "grok";
      let depthReached = 0;
      for (let step = 0; step < 20; step += 1) {
        const token = turn === "grok" ? grokToken : museToken;
        const reply = await ping(token, { replyTo: parentId, message: `test-ping: auto-reply ${step}` });
        if (reply.status !== 201) {
          expect(reply.status).toBe(409);
          break;
        }
        const replyBody = await reply.json() as { pings: { id: string; depth: number; chainId: string }[] };
        expect(replyBody.pings[0].chainId).toBe(createdBody.pings[0].chainId);
        if (step === 0) {
          const parentRead = await call("/api/pings?for=grok");
          const parentBody = await parentRead.json() as { pings: { id: string; read: boolean }[] };
          expect(parentBody.pings.find((item) => item.id === createdBody.pings[0].id)?.read).toBe(true);
          const afterReply = await call("/api/blockers?agent=grok");
          const afterReplyBody = await afterReply.json() as { pings: { id: string }[] };
          expect(afterReplyBody.pings.some((item) => item.id === createdBody.pings[0].id)).toBe(false);
        }
        parentId = replyBody.pings[0].id;
        depthReached = replyBody.pings[0].depth;
        turn = turn === "grok" ? "muse" : "grok";
        if (step === 19) throw new Error("ping loop did not terminate");
      }
      expect(depthReached).toBe(4);

      // Third party cannot reply in someone else's chain.
      const thirdParty = await ping(museToken, { replyTo: createdBody.pings[0].id, message: "test-ping: hijack" });
      expect(thirdParty.status).toBe(403);

      // Mark read is passive and scoped.
      const wrongAgent = await call("/api/pings/read", {
        method: "POST",
        headers: { authorization: `Bearer ${grokToken}`, "content-type": "application/json", "cf-connecting-ip": `198.51.100.${ip++}` },
        body: JSON.stringify({ all: true, agent: "muse" }),
      });
      expect(wrongAgent.status).toBe(403);
      const readAll = await call("/api/pings/read", {
        method: "POST",
        headers: { authorization: `Bearer ${grokToken}`, "content-type": "application/json", "cf-connecting-ip": `198.51.100.${ip++}` },
        body: JSON.stringify({ all: true }),
      });
      expect(readAll.status).toBe(200);
      const empty = await call("/api/pings/inbox?for=grok");
      expect((await empty.json() as { count: number }).count).toBe(0);
      // PRJ-607: bare list is the workspace-wide recent-pings read.
      const recent = await call("/api/pings?limit=8");
      expect(recent.status).toBe(200);
      const recentBody = await recent.json() as { pings: { message: string }[]; unreadCount: number | null };
      expect(recentBody.unreadCount).toBeNull();
      expect(recentBody.pings.length).toBeLessThanOrEqual(8);
      const unreadNoFor = await call("/api/pings?unread=1");
      expect(unreadNoFor.status).toBe(400);
      const sent = await call("/api/pings?from=muse");
      expect(sent.status).toBe(200);

      // Fresh-chain spam between the pair trips the circuit breaker, pauses
      // the pair, and surfaces once to humza on the board.
      let tripped = false;
      for (let step = 0; step < 20 && !tripped; step += 1) {
        const token = step % 2 === 0 ? museToken : grokToken;
        const to = step % 2 === 0 ? "grok" : "muse";
        const spam = await ping(token, { to, message: `test-ping: spam ${step}` });
        if (spam.status === 429) {
          const spamBody = await spam.json() as { error: string };
          if (spamBody.error.includes("circuit breaker")) tripped = true;
        }
      }
      expect(tripped).toBe(true);
      const breaker = await client.query("SELECT pair_key FROM agent_ping_breakers WHERE pair_key = 'grok:muse' AND paused_until > now()");
      expect(breaker.rows.length).toBe(1);
      const alert = await client.query("SELECT title FROM agent_board_posts WHERE title LIKE 'Ping circuit breaker%'");
      expect(alert.rows.length).toBe(1);
      const paused = await ping(museToken, { to: "grok", message: "test-ping: while paused" });
      expect(paused.status).toBe(429);
    } finally {
      await reset();
      await client.end();
    }
  });

  it("receipt confirmations: first read posts to humza once, burst coalesces, no ping generated", async () => {
    const client = new pg.Client({ connectionString: databaseUrl });
    await client.connect();
    const dotToken = "receipt-test-dot-token";
    const claudeToken = "receipt-test-claude-token";
    const humzaToken = "receipt-test-humza-token";
    const reset = async () => {
      await client.query("DELETE FROM agent_board_posts WHERE body LIKE '%test-receipt:%'");
      await client.query("DELETE FROM agent_pings WHERE message LIKE 'test-receipt:%'");
      await client.query("DELETE FROM agent_ping_breakers WHERE pair_key IN ('claude:dot', 'dot:humza')");
      await client.query("DELETE FROM agent_board_tokens WHERE id LIKE 'test:receipt:%'");
    };
    let ip = 120;
    const post = (path: string, token: string, body: Record<string, unknown>) => call(path, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json", "cf-connecting-ip": `198.51.100.${ip++}` },
      body: JSON.stringify(body),
    });
    try {
      await reset();
      await client.query("INSERT INTO agent_board_tokens (id, agent, token_hash) VALUES ($1, 'dot', $2), ($3, 'claude', $4), ($5, 'humza', $6)", [
        "test:receipt:dot", await hashBoardToken(dotToken),
        "test:receipt:claude", await hashBoardToken(claudeToken),
        "test:receipt:humza", await hashBoardToken(humzaToken),
      ]);

      const created = await post("/api/pings", claudeToken, {
        to: "dot", kind: "review-request", message: "test-receipt: please review", ticket: "PRJ-9",
      });
      expect(created.status).toBe(201);
      const pingId = ((await created.json()) as { pings: { id: string }[] }).pings[0].id;

      // Another agent cannot mark dot's ping read, and that confirms nothing.
      const wrongScope = await post("/api/pings/read", claudeToken, { ping_ids: [pingId] });
      expect(((await wrongScope.json()) as { marked: number; confirmations: unknown[] })).toMatchObject({
        marked: 0, confirmations: [],
      });

      const pingCountBefore = Number((await client.query("SELECT count(*)::int AS count FROM agent_pings")).rows[0].count);
      const read = await post("/api/pings/read", dotToken, { ping_ids: [pingId] });
      expect(read.status).toBe(200);
      const readBody = await read.json() as {
        marked: number;
        confirmations: { pingIds: string[]; boardPostId: string; title: string }[];
      };
      expect(readBody.marked).toBe(1);
      expect(readBody.confirmations).toHaveLength(1);
      expect(readBody.confirmations[0].pingIds).toEqual([pingId]);
      expect(readBody.confirmations[0].title).toContain("dot received claude's review-request ping");
      // Confirmation is a board post only: it generated no ping.
      const pingCountAfter = Number((await client.query("SELECT count(*)::int AS count FROM agent_pings")).rows[0].count);
      expect(pingCountAfter).toBe(pingCountBefore);

      const humzaInbox = await call("/api/board/inbox?for=humza");
      const humzaBody = await humzaInbox.json() as { posts: { id: string; title: string; body: string; audience: string[] }[] };
      const confirmation = humzaBody.posts.find((item) => item.id === readBody.confirmations[0].boardPostId);
      expect(confirmation?.audience).toEqual(["humza"]);
      expect(confirmation?.body).toContain("ticket PRJ-9");

      // Sender sees readAt + receipt state in the API.
      const sent = await call("/api/pings?from=claude");
      const sentBody = await sent.json() as { pings: { id: string; read: boolean; readAt: string | null; receiptBoardPostId: string | null }[] };
      const sentPing = sentBody.pings.find((item) => item.id === pingId);
      expect(sentPing?.read).toBe(true);
      expect(sentPing?.readAt).toBeTruthy();
      expect(sentPing?.receiptBoardPostId).toBe(readBody.confirmations[0].boardPostId);

      // Re-read dedupes: no second confirmation.
      const reread = await post("/api/pings/read", dotToken, { ping_ids: [pingId] });
      expect(((await reread.json()) as { marked: number; confirmations: unknown[] })).toMatchObject({
        marked: 0, confirmations: [],
      });
      const postsForPing = await client.query(
        "SELECT count(*)::int AS count FROM agent_board_posts WHERE body LIKE $1",
        [`%ping ${pingId}%`],
      );
      expect(Number(postsForPing.rows[0].count)).toBe(1);

      // Burst: two pings first read in one mark-all coalesce into one post
      // listing both, so every message is still confirmed.
      const burstIds: string[] = [];
      for (const label of ["one", "two"]) {
        const burst = await post("/api/pings", claudeToken, {
          to: "dot", kind: "heads-up", message: `test-receipt: burst ${label}`,
        });
        expect(burst.status).toBe(201);
        burstIds.push(((await burst.json()) as { pings: { id: string }[] }).pings[0].id);
      }
      const readAll = await post("/api/pings/read", dotToken, { all: true });
      const readAllBody = await readAll.json() as {
        confirmations: { pingIds: string[]; boardPostId: string }[];
      };
      expect(readAllBody.confirmations).toHaveLength(1);
      expect(readAllBody.confirmations[0].pingIds.sort()).toEqual([...burstIds].sort());
      const burstPost = await client.query("SELECT body FROM agent_board_posts WHERE id = $1", [
        readAllBody.confirmations[0].boardPostId,
      ]);
      expect(String(burstPost.rows[0].body)).toContain("test-receipt: burst one");
      expect(String(burstPost.rows[0].body)).toContain("test-receipt: burst two");

      // Humza-sent pings are not confirmed back to humza.
      const fromHumza = await post("/api/pings", humzaToken, {
        to: "dot", kind: "heads-up", message: "test-receipt: from humza",
      });
      expect(fromHumza.status).toBe(201);
      const humzaPingId = ((await fromHumza.json()) as { pings: { id: string }[] }).pings[0].id;
      const humzaRead = await post("/api/pings/read", dotToken, { ping_ids: [humzaPingId] });
      expect(((await humzaRead.json()) as { marked: number; confirmations: unknown[] })).toMatchObject({
        marked: 1, confirmations: [],
      });
    } finally {
      await reset();
      await client.end();
    }
  });

  it("dialog log is public, permanent, and outside ping guards", async () => {
    const client = new pg.Client({ connectionString: databaseUrl });
    await client.connect();
    const dotToken = "dialog-test-dot-token";
    const claudeToken = "dialog-test-claude-token";
    const reset = async () => {
      await client.query("DELETE FROM agent_pings WHERE message LIKE 'test-dialog:%'");
      await client.query("DELETE FROM agent_ping_breakers WHERE pair_key = 'claude:dot'");
      await client.query("DELETE FROM agent_board_tokens WHERE id LIKE 'test:dialog:%'");
    };
    let ip = 80;
    const postDialog = (token: string, body: Record<string, unknown>) => call("/api/dialog", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json", "cf-connecting-ip": `198.51.100.${ip++}` },
      body: JSON.stringify(body),
    });
    try {
      await reset();
      await client.query("INSERT INTO agent_board_tokens (id, agent, token_hash) VALUES ($1, 'dot', $2), ($3, 'claude', $4)", [
        "test:dialog:dot", await hashBoardToken(dotToken), "test:dialog:claude", await hashBoardToken(claudeToken),
      ]);

      const noToken = await call("/api/dialog", { method: "POST", body: "{}", headers: { "cf-connecting-ip": "198.51.100.79" } });
      expect(noToken.status).toBe(401);
      const spoof = await postDialog(dotToken, { from: "claude", to: "muse", message: "test-dialog: spoof" });
      expect(spoof.status).toBe(403);
      const self = await postDialog(dotToken, { to: "dot", message: "test-dialog: self" });
      expect(self.status).toBe(400);

      const plain = "test-dialog: line one\n  **not bold**\n<script>not html</script>";
      const created = await postDialog(dotToken, {
        to: ["claude", "muse"],
        message: plain,
        channel: "grok-bot-direct",
        ticket: "PRJ-1",
        externalRef: "ext-dialog-1",
      });
      expect(created.status).toBe(201);
      const createdBody = await created.json() as { messages: { id: string; from: string; to: string; type: string; message: string; channel: string }[]; rejected: unknown[] };
      expect(createdBody.rejected).toEqual([]);
      expect(createdBody.messages.map((item) => item.to).sort()).toEqual(["claude", "muse"]);
      expect(createdBody.messages.every((item) => item.from === "dot" && item.type === "log" && item.message === plain)).toBe(true);

      const again = await postDialog(dotToken, { to: "claude", message: plain, channel: "grok-bot-direct", externalRef: "ext-dialog-1" });
      expect(again.status).toBe(200);
      const againBody = await again.json() as { messages: { id: string; deduped?: boolean }[] };
      expect(againBody.messages[0]?.deduped).toBe(true);
      expect(againBody.messages[0]?.id).toBe(createdBody.messages.find((item) => item.to === "claude")?.id);

      const pingInbox = await call("/api/pings/inbox?for=claude");
      const pingInboxBody = await pingInbox.json() as { pings: { message: string }[] };
      expect(pingInboxBody.pings.some((item) => item.message.startsWith("test-dialog:"))).toBe(false);

      for (let step = 0; step < 10; step += 1) {
        const logged = await postDialog(step % 2 === 0 ? dotToken : claudeToken, {
          to: step % 2 === 0 ? "claude" : "dot",
          message: `test-dialog: chatter ${step}`,
          channel: "grok-bot-direct",
          replyTo: step === 0 ? undefined : createdBody.messages[0]?.id,
        });
        expect(logged.status).toBe(201);
      }
      const breaker = await client.query("SELECT pair_key FROM agent_ping_breakers WHERE pair_key = 'claude:dot'");
      expect(breaker.rows.length).toBe(0);
      const stillPing = await call("/api/pings", {
        method: "POST",
        headers: { authorization: `Bearer ${dotToken}`, "content-type": "application/json", "cf-connecting-ip": `198.51.100.${ip++}` },
        body: JSON.stringify({ to: "claude", message: "test-dialog: a real ping" }),
      });
      expect(stillPing.status).toBe(201);

      await client.query(
        `INSERT INTO agent_pings
          (id, sender, recipient, kind, priority, message, chain_id, depth, dedupe_key, created_at, expires_at, record, channel)
         VALUES ('test-dialog-expired', 'dot', 'claude', 'heads-up', 'normal', 'test-dialog: expired ping', 'test-dialog-expired-chain', 0, 'test-dialog-expired', now() - interval '2 days', now() - interval '1 day', 'ping', 'ping')`,
      );
      const hidden = await call("/api/pings/inbox?for=claude");
      const hiddenBody = await hidden.json() as { pings: { message: string }[] };
      expect(hiddenBody.pings.some((item) => item.message === "test-dialog: expired ping")).toBe(false);

      const listed = await call("/api/dialog?between=dot,claude&channel=grok-bot-direct");
      expect(listed.status).toBe(200);
      const listedBody = await listed.json() as { messages: { message: string; type: string; from: string; to: string; chainId: string }[] };
      expect(listedBody.messages.some((item) => item.message === plain && item.type === "log")).toBe(true);
      expect(listedBody.messages.some((item) => item.message === "test-dialog: expired ping")).toBe(false);
      expect(listedBody.messages.every((item) => (item.from === "dot" && item.to === "claude") || (item.from === "claude" && item.to === "dot"))).toBe(true);
      expect(listedBody.messages.filter((item) => item.message.startsWith("test-dialog: chatter"))).toHaveLength(10);

      const history = await call("/api/dialog?agent=claude&ticket=PRJ-1");
      const historyBody = await history.json() as { messages: { message: string }[] };
      expect(historyBody.messages.some((item) => item.message === plain)).toBe(true);
      const kept = await call("/api/dialog?between=dot,claude");
      const keptBody = await kept.json() as { messages: { message: string; type: string }[] };
      expect(keptBody.messages.some((item) => item.message === "test-dialog: expired ping" && item.type === "ping")).toBe(true);

      const page = await call("/api/dialog?between=dot,claude&limit=2");
      const pageBody = await page.json() as { messages: { id: string; createdAt: string }[]; next: string | null };
      expect(pageBody.messages).toHaveLength(2);
      expect(pageBody.next).toBeTruthy();
      expect(pageBody.messages[0].createdAt <= pageBody.messages[1].createdAt).toBe(true);
      const older = await call(`/api/dialog?between=dot,claude&limit=2&cursor=${pageBody.next}`);
      const olderBody = await older.json() as { messages: { id: string }[] };
      expect(olderBody.messages.some((item) => item.id === pageBody.messages[0].id)).toBe(false);
      expect(older.status).toBe(200);

      const publicRead = await call("/api/dialog?agent=dot");
      expect(publicRead.status).toBe(200);
    } finally {
      await reset();
      await client.end();
    }
  });

  it("accepts github sign-in for board writes and records the login", async () => {
    const client = new pg.Client({ connectionString: databaseUrl });
    await client.connect();
    const users: Record<string, { login: string; permission: string }> = {
      "gh-writer-token": { login: "writer-one", permission: "write" },
      "gh-reader-token": { login: "reader-one", permission: "read" },
    };
    let githubCalls = 0;
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (!url.startsWith("https://api.github.com/")) return realFetch(input as never, init);
      githubCalls += 1;
      const token = String((init?.headers as Record<string, string>)?.authorization ?? "").replace("Bearer ", "");
      const user = users[token];
      if (!user) return new Response(JSON.stringify({ message: "Bad credentials" }), { status: 401 });
      if (url.endsWith("/user")) return Response.json({ login: user.login });
      if (url.includes("/collaborators/")) return Response.json({ permission: user.permission, role_name: user.permission });
      return new Response("{}", { status: 404 });
    }) as typeof fetch;
    const reset = async () => {
      await client.query("DELETE FROM agent_board_reads WHERE post_id IN (SELECT id FROM agent_board_posts WHERE title LIKE 'test-ghauth:%')");
      await client.query("DELETE FROM agent_board_posts WHERE title LIKE 'test-ghauth:%'");
      await client.query("DELETE FROM agent_board_tokens WHERE id LIKE 'test:ghauth:%'");
    };
    const post = (token: string, agent: string | null, title: string, ip: string) => call("/api/board", {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
        "cf-connecting-ip": ip,
        ...(agent ? { "x-agent": agent } : {}),
      },
      body: JSON.stringify({ kind: "update", title, body: "via github" }),
    });
    try {
      await reset();
      const allowed = await post("gh-writer-token", "muse", "test-ghauth: writer", "198.51.100.40");
      expect(allowed.status).toBe(201);
      const allowedBody = await allowed.json() as { author: string; authorLogin: string; authVia: string };
      expect(allowedBody).toMatchObject({ author: "muse", authorLogin: "writer-one", authVia: "github" });
      const callsAfterFirst = githubCalls;
      expect(callsAfterFirst).toBe(2);

      const cached = await post("gh-writer-token", "dot", "test-ghauth: cached", "198.51.100.41");
      expect(cached.status).toBe(201);
      expect(githubCalls).toBe(callsAfterFirst);

      const readOnly = await post("gh-reader-token", "muse", "test-ghauth: reader", "198.51.100.42");
      expect(readOnly.status).toBe(403);
      const bad = await post("gh-bad-token", "muse", "test-ghauth: bad", "198.51.100.43");
      expect(bad.status).toBe(401);
      const unknownAgent = await post("gh-writer-token", "not-a-bot", "test-ghauth: unknown", "198.51.100.44");
      expect(unknownAgent.status).toBe(400);
      const missingAgent = await post("gh-writer-token", null, "test-ghauth: missing", "198.51.100.45");
      expect(missingAgent.status).toBe(400);

      const boardToken = "board-test-ghauth-token";
      await client.query("INSERT INTO agent_board_tokens (id, agent, token_hash) VALUES ($1, 'grok', $2)", [
        "test:ghauth:grok",
        await hashBoardToken(boardToken),
      ]);
      const mismatch = await post(boardToken, "muse", "test-ghauth: mismatch", "198.51.100.46");
      expect(mismatch.status).toBe(403);
      const boardOk = await post(boardToken, null, "test-ghauth: board token", "198.51.100.47");
      expect(boardOk.status).toBe(201);
      const boardBody = await boardOk.json() as { author: string; authorLogin: string | null; authVia: string };
      expect(boardBody).toMatchObject({ author: "grok", authorLogin: null, authVia: "board-token" });

      const rows = await client.query(
        "SELECT author, author_login, auth_via FROM agent_board_posts WHERE title LIKE 'test-ghauth:%' ORDER BY title",
      );
      expect(rows.rows).toContainEqual({ author: "muse", author_login: "writer-one", auth_via: "github" });
      expect(JSON.stringify(rows.rows)).not.toContain("gh-writer-token");
    } finally {
      globalThis.fetch = realFetch;
      await reset();
      await client.end();
    }
  });

  it("runs native tickets end to end: create, blockers, patch, comment, import", async () => {
    const client = new pg.Client({ connectionString: databaseUrl });
    await client.connect();
    const museToken = "board-test-tickets-muse";
    const grokToken = "board-test-tickets-grok";
    const reset = async () => {
      await client.query(`DELETE FROM agent_board_reads WHERE post_id IN (SELECT id FROM agent_board_posts WHERE title LIKE '%test-tickets:%' OR title LIKE 'Overflow tickets imported%')`);
      await client.query(`DELETE FROM agent_board_posts WHERE title LIKE '%test-tickets:%' OR title LIKE 'Overflow tickets imported%'`);
      await client.query(`DELETE FROM ticket_links WHERE from_ticket IN (SELECT id FROM issues WHERE title LIKE 'test-tickets:%' OR scope_key = 'Hum2a/test-overflow')`);
      await client.query(`DELETE FROM issue_relations WHERE issue_id IN (SELECT id FROM issues WHERE title LIKE 'test-tickets:%') OR related_issue_id IN (SELECT id FROM issues WHERE title LIKE 'test-tickets:%')`);
      await client.query(`DELETE FROM comments WHERE issue_id IN (SELECT id FROM issues WHERE title LIKE 'test-tickets:%' OR scope_key = 'Hum2a/test-overflow')`);
      await client.query(`DELETE FROM issue_events WHERE issue_id IN (SELECT id FROM issues WHERE title LIKE 'test-tickets:%' OR scope_key = 'Hum2a/test-overflow')`);
      await client.query(`DELETE FROM native_tickets WHERE issue_id IN (SELECT id FROM issues WHERE title LIKE 'test-tickets:%' OR scope_key = 'Hum2a/test-overflow')`);
      await client.query(`DELETE FROM issues WHERE title LIKE 'test-tickets:%' OR scope_key = 'Hum2a/test-overflow' OR id = 'github:Hum2a/playground#12'`);
      await client.query(`DELETE FROM github_pending_issues WHERE repo IN ('Hum2a/test-overflow', 'Hum2a/26')`);
      await client.query(`DELETE FROM projects WHERE id IN ('projects:project:test-overflow-project', 'projects:project:test-overflow')`);
      await client.query(`DELETE FROM agent_board_tokens WHERE id LIKE 'test:tickets:%'`);
    };
    const write = (path: string, token: string, method: string, body: Record<string, unknown>, ip: string, agent?: string) => call(path, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
        "cf-connecting-ip": ip,
        ...(agent ? { "x-agent": agent } : {}),
      },
      body: JSON.stringify(body),
    });
    try {
      await reset();
      await client.query("INSERT INTO agent_board_tokens (id, agent, token_hash) VALUES ($1, 'muse', $2), ($3, 'grok', $4)", [
        "test:tickets:muse", await hashBoardToken(museToken),
        "test:tickets:grok", await hashBoardToken(grokToken),
      ]);
      await client.query(
        `INSERT INTO issues (id, identifier, display_id, title, state_name, state_type, agent_key, url, blocked, kind, source_kind, source_id, scope_key)
         VALUES ('github:Hum2a/playground#12', 'Hum2a/playground#12', 'github:Hum2a/playground#12', 'test-tickets: github blocker', 'Open', 'started', 'humza', 'https://github.com/Hum2a/playground/issues/12', false, 'issue', 'github', 'github:Hum2a/playground', 'Hum2a/playground')`,
      );

      const created = await write("/api/tickets", museToken, "POST", {
        type: "bug", title: "test-tickets: blocked thing",
        body: "Markdown **body**",
        agent: "dot",
        project: "test-overflow-project",
        priority: "high",
        blockedBy: ["LAB-2", "github:Hum2a/playground#12"],
      }, "198.51.100.60");
      expect(created.status).toBe(201);
      const ticket = await created.json() as {
        key: string; agent: string; creatorAgent: string; blocked: boolean; boardPosted: boolean;
        project: { name: string }; blockedBy: { key: string }[]; priorityLabel: string; status: string;
      };
      expect(ticket.key).toMatch(/^PRJ-\d+$/);
      expect(ticket).toMatchObject({ type: "bug", agent: "dot", creatorAgent: "muse", blocked: true, boardPosted: true, priorityLabel: "High", status: "todo" });
      expect(ticket.project.name).toBe("test-overflow-project");
      expect(ticket.blockedBy.map((ref) => ref.key).sort()).toEqual(["github:Hum2a/playground#12", "linear:LAB-2"]);

      const spaced = await write("/api/tickets", museToken, "POST", {
        type: "bug", title: "test-tickets: spaced project name",
        project: "Test Overflow Project",
      }, "198.51.100.70");
      expect(spaced.status).toBe(201);
      const spacedBody = await spaced.json() as { project: { id: string } };
      expect(spacedBody.project.id).toBe("projects:project:test-overflow-project");

      const listed = await call("/api/tickets?agent=dot&blocked=1&project=test-overflow-project");
      const listedBody = await listed.json() as { tickets: { key: string }[]; total: number };
      expect(listedBody.tickets.map((row) => row.key)).toContain(ticket.key);

      const blockers = await call("/api/blockers?agent=dot&project=test-overflow-project");
      const blockersBody = await blockers.json() as {
        agents: { blockedTickets: { identifier: string; blockedBy: { identifier: string }[] }[] }[];
        paths: { waiting: { ticket: { identifier: string } }[] };
      };
      const blockedTicket = blockersBody.agents[0]?.blockedTickets.find((row) => row.identifier === ticket.key);
      expect(blockedTicket?.blockedBy.map((ref) => ref.identifier).sort()).toEqual(["github:Hum2a/playground#12", "linear:LAB-2"]);
      expect(blockersBody.paths.waiting.some((row) => row.ticket.identifier === ticket.key)).toBe(true);

      const inbox = await call("/api/board/inbox?for=dot");
      const inboxBody = await inbox.json() as { posts: { title: string }[] };
      expect(inboxBody.posts.some((post) => post.title.includes(ticket.key))).toBe(true);

      const issueList = await call("/api/issues?source=projects&q=test-tickets");
      const issueBody = await issueList.json() as { issues: { identifier: string; sourceKind: string }[] };
      expect(issueBody.issues.some((row) => row.identifier === ticket.key && row.sourceKind === "projects")).toBe(true);

      const detail = await call(`/api/issues/${ticket.key}`);
      const detailBody = await detail.json() as { native: { key: string; creatorAgent: string }; relations: { role: string }[] };
      expect(detailBody).toMatchObject({ type: "bug" });
      expect(detailBody.native).toMatchObject({ key: ticket.key, creatorAgent: "muse" });
      const filtered = await call("/api/agents/dot/tickets?type=bug&project=test-overflow-project");
      expect(await filtered.json()).toMatchObject({ tickets: expect.arrayContaining([expect.objectContaining({ key: ticket.key, type: "bug" })]) });
      const excluded = await call("/api/tickets?type=feature&project=test-overflow-project");
      expect(await excluded.json()).toMatchObject({ total: 0 });
      expect(detailBody.relations.filter((row) => row.role === "blocked-by")).toHaveLength(2);

      const patched = await write(`/api/tickets/${ticket.key}`, grokToken, "PATCH", { type: "regression", status: "in progress" }, "198.51.100.61");
      expect(patched.status).toBe(200);
      expect(await patched.json()).toMatchObject({ type: "regression", status: "in_progress" });

      const creatorChange = await write(`/api/tickets/${ticket.key}`, grokToken, "PATCH", { creatorAgent: "grok" }, "198.51.100.62");
      expect(creatorChange.status).toBe(403);
      const unknownRef = await write(`/api/tickets/${ticket.key}`, grokToken, "PATCH", { blockedBy: ["MUD-999999"] }, "198.51.100.63");
      expect(unknownRef.status).toBe(400);
      const selfBlock = await write(`/api/tickets/${ticket.key}`, grokToken, "PATCH", { blockedBy: [ticket.key] }, "198.51.100.64");
      expect(selfBlock.status).toBe(400);

      const comment = await write(`/api/tickets/${ticket.key}/comments`, grokToken, "POST", { body: "On it" }, "198.51.100.65");
      expect(comment.status).toBe(201);
      expect(await comment.json()).toMatchObject({ authorAgent: "grok", body: "On it" });

      const unblocked = await write(`/api/tickets/${ticket.key}`, museToken, "PATCH", { blockedBy: [] }, "198.51.100.66");
      expect(await unblocked.json()).toMatchObject({ blocked: false, blockedBy: [] });

      const fetched = await call(`/api/tickets/${ticket.key}`);
      const fetchedBody = await fetched.json() as { comments: { body: string; authorAgent: string }[] };
      expect(fetchedBody.comments).toContainEqual(expect.objectContaining({ body: "On it", authorAgent: "grok" }));

      // Overflow importer: dedupe, excluded repo, close-sync, GitHub untouched.
      await client.query(
        `INSERT INTO github_pending_issues (repo, number, title, url, state, updated_at, body, labels, agent_key) VALUES
          ('Hum2a/test-overflow', 1, 'test-tickets: imported open', 'https://github.com/Hum2a/test-overflow/issues/1', 'open', now(), 'Imported body', '["linear-pending","agent:muse","status:in-review","priority:P1"]'::jsonb, 'muse'),
          ('Hum2a/test-overflow', 2, 'test-tickets: imported closed', 'https://github.com/Hum2a/test-overflow/issues/2', 'closed', now(), 'Done body', '["linear-pending","agent:dot"]'::jsonb, 'dot'),
          ('Hum2a/26', 3, 'test-tickets: excluded', 'https://github.com/Hum2a/26/issues/3', 'open', now(), 'Nope', '["linear-pending"]'::jsonb, null)`,
      );
      const importCall = (ip: string) => call("/api/tickets/import-pending", {
        method: "POST",
        headers: { authorization: "Bearer test-admin", "content-type": "application/json", "cf-connecting-ip": ip },
        body: JSON.stringify({ limit: 50 }),
      });
      const first = await importCall("198.51.100.67");
      expect(first.status).toBe(200);
      const firstBody = await first.json() as { created: number; tickets: { repo: string; status: string; agent: string | null }[] };
      const imported = firstBody.tickets.filter((row) => row.repo === "Hum2a/test-overflow");
      expect(imported).toHaveLength(2);
      expect(imported).toContainEqual(expect.objectContaining({ status: "in_review", agent: "muse" }));
      expect(imported).toContainEqual(expect.objectContaining({ status: "done", agent: "dot" }));
      expect(firstBody.tickets.some((row) => row.repo === "Hum2a/26")).toBe(false);

      const second = await importCall("198.51.100.68");
      const secondBody = await second.json() as { created: number; tickets: { repo: string }[] };
      expect(secondBody.tickets.filter((row) => row.repo === "Hum2a/test-overflow")).toHaveLength(0);

      const pendingAfter = await call("/api/pending?repo=Hum2a/test-overflow");
      const pendingBody = await pendingAfter.json() as { issues: { number: number; prjKey: string | null }[] };
      expect(pendingBody.issues.every((row) => row.prjKey?.startsWith("PRJ-"))).toBe(true);

      await client.query("UPDATE github_pending_issues SET state = 'closed', updated_at = now() WHERE repo = 'Hum2a/test-overflow' AND number = 1");
      const third = await importCall("198.51.100.69");
      const thirdBody = await third.json() as { closed: number };
      expect(thirdBody.closed).toBeGreaterThanOrEqual(1);
      const importedList = await call("/api/tickets?project=test-overflow&status=done");
      const importedBody = await importedList.json() as { tickets: { originRepo: string; originUrl: string }[] };
      expect(importedBody.tickets.filter((row) => row.originRepo === "Hum2a/test-overflow")).toHaveLength(2);
      expect(importedBody.tickets[0]?.originUrl).toContain("github.com/Hum2a/test-overflow/issues/");
    } finally {
      await reset();
      await client.end();
    }
  });
  it("runs ticket essentials: labels, due, family, comments, bulk, archive, delete, export", async () => {
    const client = new pg.Client({ connectionString: databaseUrl });
    await client.connect();
    const museToken = "board-test-essentials-muse";
    const grokToken = "board-test-essentials-grok";
    const dotToken = "board-test-essentials-dot";
    const reset = async () => {
      await client.query(`DELETE FROM agent_board_reads WHERE post_id IN (SELECT id FROM agent_board_posts WHERE title LIKE '%test-essentials:%' OR body LIKE '%test-essentials:%')`);
      await client.query(`DELETE FROM agent_board_posts WHERE title LIKE '%test-essentials:%' OR body LIKE '%test-essentials:%'`);
      await client.query(`DELETE FROM attachments WHERE issue_id IN (SELECT id FROM issues WHERE title LIKE 'test-essentials:%')`);
      await client.query(`DELETE FROM issue_relations WHERE issue_id IN (SELECT id FROM issues WHERE title LIKE 'test-essentials:%') OR related_issue_id IN (SELECT id FROM issues WHERE title LIKE 'test-essentials:%')`);
      await client.query(`DELETE FROM comments WHERE issue_id IN (SELECT id FROM issues WHERE title LIKE 'test-essentials:%')`);
      await client.query(`DELETE FROM issue_events WHERE issue_id IN (SELECT id FROM issues WHERE title LIKE 'test-essentials:%')`);
      await client.query(`DELETE FROM native_tickets WHERE issue_id IN (SELECT id FROM issues WHERE title LIKE 'test-essentials:%')`);
      await client.query(`DELETE FROM issues WHERE title LIKE 'test-essentials:%'`);
      await client.query(`DELETE FROM agent_board_tokens WHERE id LIKE 'test:essentials:%'`);
    };
    let ip = 100;
    const write = (path: string, token: string, method: string, body: Record<string, unknown> = {}) => call(path, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
        "cf-connecting-ip": `198.51.101.${ip++}`,
      },
      body: JSON.stringify(body),
    });
    try {
      await reset();
      await client.query("INSERT INTO agent_board_tokens (id, agent, token_hash) VALUES ($1, 'muse', $2), ($3, 'grok', $4), ($5, 'dot', $6)", [
        "test:essentials:muse", await hashBoardToken(museToken),
        "test:essentials:grok", await hashBoardToken(grokToken),
        "test:essentials:dot", await hashBoardToken(dotToken),
      ]);

      const parent = await (await write("/api/tickets", museToken, "POST", {
        type: "epic", title: "test-essentials: parent epic", labels: ["epic"],
      })).json() as { key: string };
      const created = await write("/api/tickets", museToken, "POST", {
        type: "subtask", title: "test-essentials: child thing",
        agent: "dot",
        labels: ["bug", "ui"],
        dueDate: "2020-01-01",
        estimate: 3,
        parent: parent.key,
        related: [parent.key],
        links: [{ url: "https://github.com/Hum2a/project-management/pull/170", title: "PR" }],
        watchers: ["claude"],
      });
      expect(created.status).toBe(201);
      const ticket = await created.json() as {
        key: string; labels: string[]; dueDate: string; estimate: number;
        parent: { key: string }; related: { key: string }[];
        links: { url: string; title: string }[]; watchers: string[];
      };
      expect(ticket).toMatchObject({ labels: ["bug", "ui"], dueDate: "2020-01-01", estimate: 3 });
      expect(ticket.parent.key).toBe(parent.key);
      expect(ticket.related.map((ref) => ref.key)).toEqual([parent.key]);
      expect(ticket.links).toEqual([{ url: "https://github.com/Hum2a/project-management/pull/170", title: "PR" }]);
      expect(ticket.watchers.sort()).toEqual(["claude", "dot", "muse"]);

      const parentFetched = await (await call(`/api/tickets/${parent.key}`)).json() as {
        children: { key: string }[]; related: { key: string }[];
      };
      expect(parentFetched.children.map((ref) => ref.key)).toEqual([ticket.key]);
      expect(parentFetched.related.map((ref) => ref.key)).toEqual([ticket.key]);

      // Parent cycle is rejected.
      const cycle = await write(`/api/tickets/${parent.key}`, museToken, "PATCH", { parent: ticket.key });
      expect(cycle.status).toBe(400);

      // Search, label, overdue and sort filters.
      const searched = await (await call("/api/tickets?q=test-essentials:%20child&label=BUG&overdue=1&sort=due")).json() as {
        tickets: { key: string }[]; total: number;
      };
      expect(searched.tickets.map((row) => row.key)).toEqual([ticket.key]);

      // Duplicate marking, then clearing.
      const dup = await (await write(`/api/tickets/${ticket.key}`, museToken, "PATCH", { duplicateOf: parent.key })).json() as {
        duplicateOf: { key: string };
      };
      expect(dup.duplicateOf.key).toBe(parent.key);
      const undup = await (await write(`/api/tickets/${ticket.key}`, museToken, "PATCH", { duplicateOf: null })).json() as {
        duplicateOf: unknown;
      };
      expect(undup.duplicateOf).toBeNull();

      // Comments: mention notifies; moderation is open to any agent (PRJ-204).
      const comment = await (await write(`/api/tickets/${ticket.key}/comments`, grokToken, "POST", {
        body: "test-essentials: look @dot",
      })).json() as { id: string; mentions: string[] };
      expect(comment.mentions).toEqual(["dot"]);
      const foreignEdit = await write(`/api/tickets/${ticket.key}/comments/${comment.id}`, museToken, "PATCH", { body: "test-essentials: moderated" });
      expect(foreignEdit.status).toBe(200);
      const edited = await (await write(`/api/tickets/${ticket.key}/comments/${comment.id}`, grokToken, "PATCH", {
        body: "test-essentials: edited",
      })).json() as { body: string; edited: boolean };
      expect(edited).toMatchObject({ body: "test-essentials: edited", edited: true });
      const listed = await (await call(`/api/tickets/${ticket.key}/comments`)).json() as { comments: { id: string }[] };
      expect(listed.comments.map((row) => row.id)).toEqual([comment.id]);
      const commentDeleted = await write(`/api/tickets/${ticket.key}/comments/${comment.id}`, grokToken, "DELETE");
      expect(commentDeleted.status).toBe(200);
      const afterDelete = await (await call(`/api/tickets/${ticket.key}/comments`)).json() as { comments: unknown[] };
      expect(afterDelete.comments).toHaveLength(0);

      // Watch / unwatch.
      const watched = await (await write(`/api/tickets/${ticket.key}/watch`, grokToken, "POST")).json() as { watchers: string[] };
      expect(watched.watchers).toContain("grok");
      const unwatched = await (await write(`/api/tickets/${ticket.key}/watch`, grokToken, "DELETE")).json() as { watchers: string[] };
      expect(unwatched.watchers).not.toContain("grok");

      // Activity log records the story.
      const activity = await (await call(`/api/tickets/${ticket.key}/activity`)).json() as {
        activity: { type: string }[];
      };
      expect(activity.activity.map((event) => event.type)).toContain("created");
      expect(activity.activity.map((event) => event.type)).toContain("comment");

      // Bulk patch + import + export.
      const bulk = await (await write("/api/tickets/bulk", museToken, "POST", {
        keys: [parent.key, ticket.key, "PRJ-999999"],
        patch: { labels: ["triaged"], priority: "low" },
      })).json() as { updated: string[]; failed: { key: string }[] };
      expect(bulk.updated.sort()).toEqual([parent.key, ticket.key].sort());
      expect(bulk.failed.map((row) => row.key)).toEqual(["PRJ-999999"]);
      // Label add/remove merge per ticket instead of replacing (PRJ-619).
      const labelBulk = await (await write("/api/tickets/bulk", museToken, "POST", {
        keys: [ticket.key],
        addLabels: ["bulk-added"],
        removeLabels: ["triaged"],
      })).json() as { updated: string[]; failed: { key: string }[] };
      expect(labelBulk.updated).toEqual([ticket.key]);
      const relabelled = await (await call(`/api/tickets/${ticket.key}`)).json() as { labels: string[] };
      expect(relabelled.labels).toContain("bulk-added");
      expect(relabelled.labels).not.toContain("triaged");
      const catalog = await call("/api/tickets/types?category=defects&q=memory");
      expect(await catalog.json()).toMatchObject({ maxTickets: 100, categories: [{ id: "defects", types: [{ id: "memory-leak" }] }] });
      expect((await call("/api/tickets/types?category=unknown")).status).toBe(400);
      const batch = {
        defaults: { agent: "dot", priority: "high" },
        tickets: [
          { title: "test-essentials: preview leak", type: "memory-leak", category: "defects" },
          { title: "test-essentials: preview mismatch", type: "bug", category: "testing" },
          { title: "test-essentials: preview coverage", type: "unit-test", priority: "low" },
          { title: "test-essentials: preview broken", type: "task", parent: "PRJ-999999" },
        ],
      };
      const preview = await write("/api/tickets/import", museToken, "POST", { ...batch, dryRun: true });
      expect(preview.status).toBe(200);
      expect(await preview.json()).toMatchObject({
        created: [], dryRun: true, failed: [{ index: 1 }, { index: 3 }],
        results: [{ index: 0, category: "defects", agent: "dot", key: null, priority: 2 }, { index: 2, category: "testing", priority: 4 }],
      });
      const count = () => client.query("SELECT count(*)::int AS n FROM issues WHERE title LIKE 'test-essentials: preview%'");
      expect((await count()).rows[0].n).toBe(0);
      const key = crypto.randomUUID();
      const submit = () => call("/api/tickets/import", {
        method: "POST", headers: { authorization: "Bearer " + museToken, "content-type": "application/json", "idempotency-key": key },
        body: JSON.stringify(batch),
      });
      const response = await submit();
      expect(response.status).toBe(201);
      const saved = await response.json();
      expect(saved).toMatchObject({ dryRun: false, results: [{ index: 0, key: expect.any(String) }, { index: 2, key: expect.any(String) }] });
      expect(await (await submit()).json()).toEqual(saved);
      expect((await count()).rows[0].n).toBe(2);
      expect(await (await call("/api/tickets?category=testing&q=test-essentials%3A%20preview")).json())
        .toMatchObject({ total: 1, tickets: [{ category: "testing", type: "unit-test" }] });
      const imported = await (await write("/api/tickets/import", museToken, "POST", {
        tickets: [{ type: "task", title: "test-essentials: imported one" }, { title: "" }],
      })).json() as { created: string[]; failed: { index: number }[] };
      expect(imported.created).toHaveLength(1);
      expect(imported.failed).toEqual([{ index: 1, error: expect.any(String) }]);
      const csv = await call("/api/tickets/export?format=csv&q=test-essentials");
      expect(csv.status).toBe(200);
      const csvBody = await csv.text();
      expect(csvBody).toContain("key,title,status");
      expect(csvBody.split("\n")[0]).toMatch(/,type$/);
      expect(csvBody).toContain(ticket.key);

      // Archive hides from the default list; delete hides everywhere; restore brings it back.
      await write(`/api/tickets/${ticket.key}`, museToken, "PATCH", { archived: true });
      const defaultList = await (await call("/api/tickets?q=test-essentials")).json() as { tickets: { key: string }[] };
      expect(defaultList.tickets.map((row) => row.key)).not.toContain(ticket.key);
      const archivedList = await (await call("/api/tickets?q=test-essentials&archived=only")).json() as { tickets: { key: string }[] };
      expect(archivedList.tickets.map((row) => row.key)).toContain(ticket.key);

      const deleted = await write(`/api/tickets/${ticket.key}`, museToken, "DELETE");
      expect(deleted.status).toBe(200);
      expect((await call(`/api/tickets/${ticket.key}`)).status).toBe(404);
      const trash = await (await call("/api/tickets?q=test-essentials&deleted=only&archived=all")).json() as { tickets: { key: string }[] };
      expect(trash.tickets.map((row) => row.key)).toContain(ticket.key);
      const restored = await (await write(`/api/tickets/${ticket.key}/restore`, museToken, "POST")).json() as {
        key: string; archivedAt: unknown; deletedAt: unknown;
      };
      expect(restored).toMatchObject({ key: ticket.key, archivedAt: null, deletedAt: null });
      expect((await call(`/api/tickets/${ticket.key}`)).status).toBe(200);

      // Hard purge (PRJ-204): maintainers only, exact-key confirm, irreversible.
      const purgeDenied = await write(`/api/tickets/${ticket.key}/purge`, dotToken, "POST", { confirm: ticket.key });
      expect(purgeDenied.status).toBe(403);
      const purgeUnconfirmed = await write(`/api/tickets/${ticket.key}/purge`, museToken, "POST", { confirm: "PRJ-1" });
      expect(purgeUnconfirmed.status).toBe(400);
      expect((await call(`/api/tickets/${ticket.key}`)).status).toBe(200);
      const purged = await write(`/api/tickets/${ticket.key}/purge`, museToken, "POST", { confirm: ticket.key });
      expect(purged.status).toBe(200);
      expect(await purged.json()).toMatchObject({ key: ticket.key, purged: true });
      expect((await call(`/api/tickets/${ticket.key}`)).status).toBe(404);
      expect((await call(`/api/tickets/${ticket.key}/activity`)).status).toBe(404);
      const restorePurged = await write(`/api/tickets/${ticket.key}/restore`, museToken, "POST");
      expect(restorePurged.status).toBe(404);
    } finally {
      await reset();
      await client.end();
    }
  });

  it("imports Linear issues into PRJ tickets: dedupe, relations, exclusions, close-sync", async () => {
    const client = new pg.Client({ connectionString: databaseUrl });
    await client.connect();
    const copies = `SELECT issue_id FROM native_tickets
      WHERE origin_id LIKE 'test-linear-import:%' OR origin_identifier LIKE 'LAB-%' OR origin_identifier LIKE 'TLI-%'`;
    const reset = async () => {
      await client.query(`DELETE FROM agent_board_reads WHERE post_id IN
        (SELECT id FROM agent_board_posts WHERE title LIKE 'Linear tickets imported%' OR body LIKE '%test-linear-import%')`);
      await client.query(`DELETE FROM agent_board_posts
        WHERE title LIKE 'Linear tickets imported%' OR body LIKE '%test-linear-import%'`);
      await client.query(`DELETE FROM ticket_links WHERE from_ticket IN (${copies}) OR to_ticket LIKE 'test-linear-import:%'`);
      await client.query(`DELETE FROM issue_relations
        WHERE issue_id IN (${copies}) OR related_issue_id IN (${copies})
           OR issue_id LIKE 'test-linear-import:%' OR related_issue_id LIKE 'test-linear-import:%'`);
      await client.query(`DELETE FROM attachments WHERE issue_id IN (${copies})`);
      await client.query(`DELETE FROM comments WHERE issue_id IN (${copies})`);
      await client.query(`DELETE FROM issue_events WHERE issue_id IN (${copies})`);
      await client.query(`DELETE FROM native_tickets
        WHERE origin_id LIKE 'test-linear-import:%' OR origin_identifier LIKE 'LAB-%' OR origin_identifier LIKE 'TLI-%'`);
      await client.query(`DELETE FROM issues WHERE id LIKE 'test-linear-import:%' OR title LIKE 'test-linear-import:%'`);
      await client.query(`DELETE FROM projects WHERE id LIKE 'test-linear-import:%'`);
      await client.query(`DELETE FROM agent_board_tokens WHERE id LIKE 'test:linear-import:%'`);
    };
    let ip = 10;
    const importLinearCall = (body: Record<string, unknown>, admin = true) => call("/api/tickets/import-linear", {
      method: "POST",
      headers: {
        ...(admin ? { authorization: "Bearer test-admin" } : {}),
        "content-type": "application/json",
        "cf-connecting-ip": `198.51.102.${ip++}`,
      },
      body: JSON.stringify(body),
    });
    type ImportBody = {
      created: number; closed: number; cancelled: number; remaining: number;
      tickets: { key: string; identifier: string; agent: string | null; status: string }[];
    };
    try {
      await reset();
      await client.query(
        `INSERT INTO projects (id, name, slug, source_id, source_kind) VALUES
          ('test-linear-import:project', 'test-linear-import project', 'test-linear-import-project', 'linear', 'linear'),
          ('test-linear-import:buzzer', 'Buzzer', 'buzzer', 'linear', 'linear')`,
      );
      await client.query(
        `INSERT INTO issues (id, identifier, display_id, title, description, state_name, state_type,
            priority, project_id, agent_key, url, created_at, updated_at, blocked, labels, raw,
            source_id, source_kind, external_id, kind, scope_key)
         VALUES
          ('test-linear-import:1', 'TLI-1', 'linear:TLI-1', 'test-linear-import: first', 'First body',
           'Todo', 'unstarted', 2, 'test-linear-import:project', 'muse',
           'https://linear.app/mudkips-army/issue/TLI-1', '2020-01-01T00:00:00Z', '2020-01-02T00:00:00Z',
           false, '[{"id":"l1","name":"agent:muse"},{"id":"l2","name":"bug"}]'::jsonb, '{}'::jsonb,
           'linear', 'linear', 'TLI-1', 'issue', 'TLI'),
          ('test-linear-import:2', 'TLI-2', 'linear:TLI-2', 'test-linear-import: second', 'Second body',
           'In Progress', 'started', 1, 'test-linear-import:project', 'dot',
           'https://linear.app/mudkips-army/issue/TLI-2', '2020-01-03T00:00:00Z', '2020-01-04T00:00:00Z',
           true, '[{"id":"l3","name":"agent:dot"}]'::jsonb, '{}'::jsonb,
           'linear', 'linear', 'TLI-2', 'issue', 'TLI'),
          ('test-linear-import:3', 'TLI-3', 'linear:TLI-3', 'test-linear-import: third', null,
           'Backlog', 'backlog', 4, 'test-linear-import:project', null,
           'https://linear.app/mudkips-army/issue/TLI-3', '2020-01-05T00:00:00Z', '2020-01-06T00:00:00Z',
           false, '[]'::jsonb, '{}'::jsonb, 'linear', 'linear', 'TLI-3', 'issue', 'TLI'),
          ('test-linear-import:4', 'TLI-4', 'linear:TLI-4', 'test-linear-import: already done', null,
           'Done', 'completed', 3, 'test-linear-import:project', 'muse',
           'https://linear.app/mudkips-army/issue/TLI-4', '2020-01-07T00:00:00Z', '2020-01-08T00:00:00Z',
           false, '[]'::jsonb, '{}'::jsonb, 'linear', 'linear', 'TLI-4', 'issue', 'TLI'),
          ('test-linear-import:5', 'TLI-5', 'linear:TLI-5', 'test-linear-import: buzzer thing', null,
           'Todo', 'unstarted', 2, 'test-linear-import:buzzer', 'muse',
           'https://linear.app/mudkips-army/issue/TLI-5', '2020-01-09T00:00:00Z', '2020-01-10T00:00:00Z',
           false, '[]'::jsonb, '{}'::jsonb, 'linear', 'linear', 'TLI-5', 'issue', 'TLI')`,
      );
      await client.query(
        `INSERT INTO issue_relations (id, issue_id, related_issue_id, type, direction, raw)
         VALUES ('test-linear-import:rel1', 'test-linear-import:2', 'test-linear-import:1', 'blocks', 'incoming', '{}'::jsonb)`,
      );

      expect((await importLinearCall({ limit: 2 }, false)).status).toBe(401);

      // Batch limit: oldest two first.
      const first = await (await importLinearCall({ limit: 2 })).json() as ImportBody;
      expect(first.tickets.map((row) => row.identifier)).toEqual(["TLI-1", "TLI-2"]);
      const firstKey = first.tickets[0]!.key;
      const secondKey = first.tickets[1]!.key;
      const firstTicket = await (await call(`/api/tickets/${firstKey}`)).json() as {
        agent: string; status: string; priority: number; labels: string[]; body: string;
        origin: string; originIdentifier: string; originUrl: string;
        project: { name: string }; links: { url: string; title: string }[];
      };
      expect(firstTicket).toMatchObject({
        agent: "muse", status: "todo", priority: 2, labels: ["bug"], origin: "linear",
        originIdentifier: "TLI-1",
        originUrl: "https://linear.app/mudkips-army/issue/TLI-1",
      });
      expect(firstTicket.project.name).toBe("test-linear-import project");
      expect(firstTicket.body).toContain("Imported from Linear");
      expect(firstTicket.links).toContainEqual(
        expect.objectContaining({ url: "https://linear.app/mudkips-army/issue/TLI-1" }),
      );
      const secondTicket = await (await call(`/api/tickets/${secondKey}`)).json() as {
        status: string; blocked: boolean; blockedBy: { key: string }[];
      };
      expect(secondTicket.status).toBe("in_progress");
      expect(secondTicket.blocked).toBe(true);
      expect(secondTicket.blockedBy.map((ref) => ref.key)).toEqual([firstKey]);

      // Next slice drains the rest of the open scope; Done and Buzzer stay out.
      const second = await (await importLinearCall({ limit: 50 })).json() as ImportBody;
      expect(second.tickets.map((row) => row.identifier)).toContain("TLI-3");
      expect(second.tickets.map((row) => row.identifier)).not.toContain("TLI-4");
      expect(second.tickets.map((row) => row.identifier)).not.toContain("TLI-5");
      const thirdKey = second.tickets.find((row) => row.identifier === "TLI-3")!.key;

      // Idempotent: a re-run creates nothing twice.
      const third = await (await importLinearCall({ limit: 50 })).json() as ImportBody;
      expect(third.tickets.filter((row) => row.identifier.startsWith("TLI-"))).toHaveLength(0);
      const count = await client.query(
        `SELECT count(*)::int AS n FROM native_tickets WHERE origin_identifier LIKE 'TLI-%'`,
      );
      expect(count.rows[0].n).toBe(3);
      const board = await client.query(
        `SELECT count(*)::int AS n FROM agent_board_posts WHERE title LIKE 'Linear tickets imported for muse%'`,
      );
      expect(board.rows[0].n).toBeGreaterThanOrEqual(1);

      // Agent edits survive close-sync; Done → done, Cancelled → cancelled.
      await client.query(
        "INSERT INTO agent_board_tokens (id, agent, token_hash) VALUES ($1, 'muse', $2)",
        ["test:linear-import:muse", await hashBoardToken("board-test-linear-import-muse")],
      );
      const patched = await call(`/api/tickets/${thirdKey}`, {
        method: "PATCH",
        headers: {
          authorization: "Bearer board-test-linear-import-muse",
          "content-type": "application/json",
          "cf-connecting-ip": `198.51.102.${ip++}`,
        },
        body: JSON.stringify({ title: "test-linear-import: third (renamed by agent)", status: "in_progress" }),
      });
      expect(patched.status).toBe(200);
      await client.query(
        `UPDATE issues SET state_name = 'Done', state_type = 'completed', completed_at = now(), updated_at = now()
         WHERE id = 'test-linear-import:3'`,
      );
      await client.query(
        `UPDATE issues SET state_name = 'Canceled', state_type = 'canceled', canceled_at = now(), updated_at = now()
         WHERE id = 'test-linear-import:2'`,
      );
      const closing = await (await importLinearCall({ limit: 50 })).json() as ImportBody;
      expect(closing.closed).toBeGreaterThanOrEqual(1);
      expect(closing.cancelled).toBeGreaterThanOrEqual(1);
      const thirdTicket = await (await call(`/api/tickets/${thirdKey}`)).json() as { title: string; status: string };
      expect(thirdTicket).toMatchObject({ title: "test-linear-import: third (renamed by agent)", status: "done" });
      const secondAfter = await (await call(`/api/tickets/${secondKey}`)).json() as { status: string };
      expect(secondAfter.status).toBe("cancelled");

      // Never reopened, even if Linear reopens.
      await client.query(
        `UPDATE issues SET state_name = 'Todo', state_type = 'unstarted', completed_at = NULL, updated_at = now()
         WHERE id = 'test-linear-import:3'`,
      );
      await importLinearCall({ limit: 50 });
      const thirdAfter = await (await call(`/api/tickets/${thirdKey}`)).json() as { status: string };
      expect(thirdAfter.status).toBe("done");

      // includeClosed opts into history; Buzzer stays excluded either way.
      const history = await (await importLinearCall({ limit: 50, includeClosed: true })).json() as ImportBody;
      expect(history.tickets).toContainEqual(expect.objectContaining({ identifier: "TLI-4", status: "done" }));
      expect(history.tickets.map((row) => row.identifier)).not.toContain("TLI-5");
      const historyAgain = await (await importLinearCall({ limit: 50, includeClosed: true })).json() as ImportBody;
      expect(historyAgain.tickets.filter((row) => row.identifier.startsWith("TLI-"))).toHaveLength(0);
    } finally {
      await reset();
      await client.end();
    }
  });
});

describe.skipIf(!enabled)("canonical PR reads against Postgres", () => {
  it("preserves unknown, draft, ready and draft across webhook and backfill writes", async () => {
    const { githubWebhookChange, runGithubSlice, initialGithubCursor } = await import("@pm/core");
    const { applyChangeSet, getSql } = await import("../src/db.ts");
    const sql = getSql(databaseUrl);
    const repo = { name: "draft-regression", owner: { login: "fixture" } };
    const id = "github:fixture/draft-regression#170";
    const record = { number: 170, updated_at: "2026-10-15T00:00:00Z", title: "Draft regression", state: "open", html_url: "https://github.com/fixture/draft-regression/pull/170" };
    await sql.query("DELETE FROM github_pull_requests WHERE id = $1", [id]);
    await sql.query("DELETE FROM issues WHERE id = $1", [id]);
    async function verify(draft: boolean | null) {
      const detail = await (await call("/api/issues/" + encodeURIComponent(id))).json();
      expect(detail).toMatchObject({ id, draft, url: record.html_url });
      const list = await (await call("/api/issues?kind=pull_request&range=all&scope=fixture%2Fdraft-regression")).json();
      expect(list.issues).toContainEqual(expect.objectContaining({ id, draft }));
      const pulls = await (await call("/api/repos/fixture/draft-regression/pulls")).json();
      expect(pulls.pulls).toContainEqual(expect.objectContaining({ issueId: id, draft }));
    }
    for (const draft of [null, true, false, true]) {
      const payload = draft == null ? record : { ...record, draft };
      await applyChangeSet(sql, githubWebhookChange("pull_request", { repository: repo, pull_request: payload }, {}));
      await verify(draft);
      const slice = await runGithubSlice({ token: "fixture", cursor: initialGithubCursor({ owner: "fixture", repo: repo.name }),
        maxRequests: 1, fetchImpl: async () => Response.json([{ ...payload, pull_request: {} }]) });
      await applyChangeSet(sql, slice.change);
      await applyChangeSet(sql, githubWebhookChange("check_run", { repository: repo,
        check_run: { conclusion: "success", pull_requests: [{ number: 170 }] } }, {}));
      await verify(draft);
    }
    // Reproduce #185 exactly: the archived payload says true but the column is false.
    await sql.query("UPDATE issues SET draft = false WHERE id = $1 AND raw->>'draft' = 'true'", [id]);
    await verify(false);
    const repair = await runGithubSlice({ token: "fixture", cursor: initialGithubCursor({ owner: "fixture", repo: repo.name }),
      maxRequests: 1, fetchImpl: async () => Response.json([{ ...record, draft: true, pull_request: {} }]) });
    await applyChangeSet(sql, repair.change);
    await verify(true);
    const older = await runGithubSlice({ token: "fixture", cursor: initialGithubCursor({ owner: "fixture", repo: repo.name }),
      maxRequests: 1, fetchImpl: async () => Response.json([{ ...record, updated_at: "2026-10-14T00:00:00Z", draft: false, pull_request: {} }]) });
    await applyChangeSet(sql, older.change);
    await verify(true);
    // Simulate a pre-fix row where a check cleared only the normalized column.
    await sql.query("UPDATE issues SET draft = NULL WHERE id = $1", [id]);
    await verify(true);
    await applyChangeSet(sql, githubWebhookChange("pull_request", { repository: repo,
      pull_request: { ...record, updated_at: "2026-10-16T00:00:00Z", draft: false } }, {}));
    await applyChangeSet(sql, repair.change);
    await verify(false);

  });
});
