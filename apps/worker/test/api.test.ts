import { hashBoardToken, hmacSha256Hex } from "@pm/core";
import pg from "pg";
import { describe, expect, it } from "vitest";
import worker from "../src/index.ts";
import { scheduledShouldSync } from "../src/sync.ts";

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
    const unread = await call("/api/board?unread=1");
    expect(unread.status).toBe(400);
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
});
