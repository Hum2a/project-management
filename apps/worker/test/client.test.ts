/**
 * Runs the real @pm/client against the real Worker (in-process, no network)
 * and validates every response body against the OpenAPI component schema the
 * client says it returns (PRJ-634). Schemas that drift from what the Worker
 * actually sends fail here.
 *
 * The first block needs no database. The second needs DATABASE_URL pointing
 * at a local Postgres (CI provides one) and is skipped otherwise.
 */
import { API_SCHEMAS, hashBoardToken, validateJson } from "@pm/core";
import {
  BadRequestError,
  createClient,
  NotFoundError,
  OPERATIONS,
  UnauthorizedError,
  UnavailableError,
  type OperationName,
} from "@pm/client";
import pg from "pg";
import { describe, expect, it } from "vitest";
import worker from "../src/index.ts";

const databaseUrl = process.env.DATABASE_URL ?? "";
const enabled = databaseUrl.startsWith("postgres") && !databaseUrl.includes("neon.tech");

let ipCounter = 0;
function workerFetch(env: Record<string, string>) {
  return async (url: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers);
    // Each request comes from its own IP so write rate limits never interfere.
    headers.set("cf-connecting-ip", `203.0.113.${(ipCounter++ % 250) + 1}`);
    return worker.fetch(
      new Request(url, { ...init, headers }),
      { ...env, ASSETS: { fetch: () => Promise.resolve(new Response("asset")) } } as never,
      {} as ExecutionContext,
    );
  };
}

function expectShape(operation: OperationName, value: unknown) {
  const schema = OPERATIONS[operation].response;
  expect(API_SCHEMAS[schema], `${operation} -> ${schema} is not a component schema`).toBeTruthy();
  expect(validateJson(value, { $ref: `#/components/schemas/${schema}` }, API_SCHEMAS), `${operation} response does not match ${schema}`).toEqual([]);
}

describe("@pm/client against the Worker (no database)", () => {
  const client = createClient({ baseUrl: "http://pm.test", fetch: workerFetch({ DATABASE_URL: "", ADMIN_TOKEN: "test-admin" }) });

  it("reads the discovery endpoints with typed shapes", async () => {
    const health = await client.health();
    expect(health.ok).toBe(true);
    expect(health.databaseConfigured).toBe(false);
    expectShape("health", health);
    expectShape("version", await client.version());
    const keys = await client.agentKeys();
    expect(keys.agents).toContain("muse");
    expectShape("agentKeys", keys);
    const whoami = await client.whoami();
    expect(whoami.authenticated).toBe(false);
    expectShape("whoami", whoami);
    expect(((await client.openapi()) as { openapi: string }).openapi).toBe("3.1.0");
    expect(await client.llmsTxt()).toContain("/api/agents/");
    expect(await client.agentGuide()).toContain("@pm/client");
    expect(Object.keys(await client.index())).toContain("groups");
  });

  it("serves an OpenAPI document whose component schemas are the ones the client types come from", async () => {
    const document = (await client.openapi()) as { components: { schemas: Record<string, unknown> } };
    expect(Object.keys(document.components.schemas).sort()).toEqual(Object.keys(API_SCHEMAS).sort());
  });

  it("resolves an admin token through whoami", async () => {
    const admin = createClient({ baseUrl: "http://pm.test", token: "test-admin", fetch: workerFetch({ DATABASE_URL: "", ADMIN_TOKEN: "test-admin" }) });
    const whoami = await admin.whoami();
    expect(whoami).toMatchObject({ authenticated: true, admin: true });
    expectShape("whoami", whoami);
  });

  it("raises typed errors that carry the Worker's error envelope", async () => {
    const unavailable = await client.tickets.list().catch((error: unknown) => error);
    expect(unavailable).toBeInstanceOf(UnavailableError);
    expect((unavailable as UnavailableError).body).toEqual({ error: "database is not configured" });
    expect((unavailable as UnavailableError).requestId).toBeTruthy();

    const unauthorized = await client.tickets.create({ type: "task", title: "no token" }).catch((error: unknown) => error);
    expect(unauthorized).toBeInstanceOf(UnauthorizedError);

    const missingFor = await client.board.inbox("").catch((error: unknown) => error);
    expect(missingFor).toBeInstanceOf(BadRequestError);
    expect((missingFor as BadRequestError).message).toBe("for is required");

    const unknownRoute = await client.request("GET", "/api/definitely-not-a-route").catch((error: unknown) => error);
    expect(unknownRoute).toBeInstanceOf(NotFoundError);
    expect((unknownRoute as NotFoundError).body?.hint).toContain("GET /api");
  });
});

describe.skipIf(!enabled)("@pm/client against the Worker (database)", () => {
  it("runs the guide's agent workflow and every response matches its schema", async () => {
    const pgClient = new pg.Client({ connectionString: databaseUrl });
    await pgClient.connect();
    const museToken = "board-test-client-muse";
    const grokToken = "board-test-client-grok";
    const env = { DATABASE_URL: databaseUrl, ADMIN_TOKEN: "test-admin" };
    const reset = async () => {
      const issues = `SELECT id FROM issues WHERE title LIKE 'test-client:%'`;
      await pgClient.query(`DELETE FROM agent_board_reads WHERE post_id IN (SELECT id FROM agent_board_posts WHERE title LIKE '%test-client:%' OR body LIKE '%test-client:%')`);
      await pgClient.query(`DELETE FROM agent_board_posts WHERE title LIKE '%test-client:%' OR body LIKE '%test-client:%'`);
      await pgClient.query(`DELETE FROM agent_pings WHERE message LIKE 'test-client:%'`);
      await pgClient.query(`DELETE FROM agent_ping_breakers WHERE pair_key IN ('grok:muse', 'muse:grok')`);
      await pgClient.query(`DELETE FROM ticket_links WHERE from_ticket IN (${issues})`);
      await pgClient.query(`DELETE FROM issue_relations WHERE issue_id IN (${issues}) OR related_issue_id IN (${issues})`);
      await pgClient.query(`DELETE FROM comments WHERE issue_id IN (${issues})`);
      await pgClient.query(`DELETE FROM issue_events WHERE issue_id IN (${issues})`);
      await pgClient.query(`DELETE FROM native_tickets WHERE issue_id IN (${issues})`);
      await pgClient.query(`DELETE FROM issues WHERE title LIKE 'test-client:%'`);
      await pgClient.query(`DELETE FROM agent_board_tokens WHERE id LIKE 'test:client:%'`);
    };
    try {
      await reset();
      await pgClient.query("INSERT INTO agent_board_tokens (id, agent, token_hash) VALUES ($1, 'muse', $2), ($3, 'grok', $4)", [
        "test:client:muse", await hashBoardToken(museToken),
        "test:client:grok", await hashBoardToken(grokToken),
      ]);
      const fetch = workerFetch(env);
      const muse = createClient({ baseUrl: "http://pm.test", token: museToken, fetch });
      const grok = createClient({ baseUrl: "http://pm.test", token: grokToken, fetch });

      const whoami = await muse.whoami();
      expect(whoami.agent).toBe("muse");
      expectShape("whoami", whoami);

      // tickets: create, read, list, comment, claim, review, release
      const created = await muse.tickets.create({ type: "task", title: "test-client: typed client smoke", body: "Body", priority: "high", labels: ["api"], dueDate: "2030-01-01" });
      expectShape("tickets.create", created);
      expect(created.key).toMatch(/^PRJ-\d+$/);
      expect(created.agent).toBe("muse");
      const key = created.key;

      const fetched = await muse.tickets.get(key);
      expectShape("tickets.get", fetched);
      expect(fetched.comments).toEqual([]);
      const listed = await muse.tickets.list({ q: "test-client: typed client", agent: "muse" });
      expectShape("tickets.list", listed);
      expect(listed.tickets.map((ticket) => ticket.key)).toContain(key);
      expect(listed.tickets[0]).not.toHaveProperty("comments");
      expectShape("tickets.stats", await muse.tickets.stats());
      expectShape("tickets.labels", await muse.tickets.labels());
      expectShape("tickets.overdue", await muse.tickets.overdue());
      expectShape("tickets.stale", await muse.tickets.stale({ days: 1 }));

      const comment = await muse.tickets.comments.add(key, "test-client: hello @grok");
      expectShape("tickets.comments.add", comment);
      expect(comment.mentions).toContain("grok");
      expectShape("tickets.comments.list", await muse.tickets.comments.list(key));
      expectShape("tickets.comments.get", await muse.tickets.comments.get(key, comment.id));
      expectShape("tickets.comments.edit", await muse.tickets.comments.edit(key, comment.id, "test-client: edited"));
      expectShape("tickets.activity", await muse.tickets.activity(key));
      expectShape("tickets.relations", await muse.tickets.relations(key));
      expectShape("tickets.watchers", await muse.tickets.watchers(key));
      expectShape("tickets.links", await muse.tickets.links(key));
      expectShape("tickets.children", await muse.tickets.children(key));
      expectShape("tickets.watch", await grok.tickets.watch(key));
      expectShape("tickets.unwatch", await grok.tickets.unwatch(key));

      const claimed = await grok.tickets.claim(key);
      expectShape("tickets.claim", claimed);
      expect(claimed.agent).toBe("grok");
      expect(claimed.status).toBe("in_progress");
      const reviewed = await grok.tickets.setStatus(key, "in_review");
      expectShape("tickets.setStatus", reviewed);
      expect(reviewed.status).toBe("in_review");
      const updated = await grok.tickets.update(key, { labels: ["api", "docs"], estimate: 3 });
      expectShape("tickets.update", updated);
      expect(updated.labels).toEqual(expect.arrayContaining(["api", "docs"]));
      const released = await grok.tickets.release(key);
      expectShape("tickets.release", released);
      expect(released.agent).toBeNull();

      // unified issue view of the same ticket
      const issue = await muse.issues.get(key);
      expectShape("issues.get", issue);
      expectShape("issues.list", await muse.issues.list({ q: "test-client: typed client", limit: 5 }));
      expectShape("issues.comments", await muse.issues.comments(key));
      expectShape("issues.activity", await muse.issues.activity(key));

      // board
      const post = await muse.board.post({ kind: "update", title: "test-client: board post", body: "test-client: body", links: [key] });
      expectShape("board.post", post);
      expect(post.author).toBe("muse");
      expectShape("board.list", await grok.board.list({ limit: 5 }));
      const boardInbox = await grok.board.inbox("grok");
      expectShape("board.inbox", boardInbox);
      expect(boardInbox.posts.map((entry) => entry.id)).toContain(post.id);
      expectShape("board.get", await grok.board.get(post.id));
      const read = await grok.board.markRead({ post_ids: [post.id] });
      expectShape("board.markRead", read);
      expect(read.marked).toBe(1);
      expectShape("board.stats", await grok.board.stats());
      expectShape("board.search", await grok.board.search({ q: "test-client" }));

      // pings
      const sent = await muse.pings.send({ to: "grok", kind: "review-request", message: "test-client: please review", ticket: key });
      expectShape("pings.send", sent);
      expect(sent.pings).toHaveLength(1);
      const ping = sent.pings[0]!;
      const duplicate = await muse.pings.send({ to: "grok", kind: "review-request", message: "test-client: please review", ticket: key });
      expectShape("pings.send", duplicate);
      expect(duplicate.pings[0]?.deduped).toBe(true);
      const pingInbox = await grok.pings.inbox("grok");
      expectShape("pings.inbox", pingInbox);
      expect(pingInbox.pings.map((entry) => entry.id)).toContain(ping.id);
      expectShape("pings.get", await grok.pings.get(ping.id));
      expectShape("pings.list", await grok.pings.list({ for: "grok" }));
      const pingRead = await grok.pings.markRead({ ping_ids: [ping.id] });
      expectShape("pings.markRead", pingRead);
      expect(pingRead.marked).toBe(1);

      // agent views, search, blockers, projects
      const inbox = await muse.agents.inbox("muse");
      expectShape("agents.inbox", inbox);
      expect(inbox.counts.openTickets).toBe(inbox.tickets.length);
      expectShape("agents.unread", await muse.agents.unread("muse"));
      expectShape("agents.stats", await muse.agents.stats("muse"));
      expectShape("agents.tickets", await muse.agents.tickets("muse"));
      expectShape("agents.board", await muse.agents.board("muse"));
      expectShape("agents.pings", await muse.agents.pings("muse"));
      expectShape("agents.blockers", await muse.agents.blockers("muse"));
      expectShape("blockers.get", await muse.blockers.get());
      expectShape("search.query", await muse.search.query("test-client"));
      expectShape("projects.list", await muse.projects.list());

      // soft delete and restore
      const deleted = await muse.tickets.delete(key);
      expectShape("tickets.delete", deleted);
      expect(deleted.deleted).toBe(true);
      expectShape("tickets.restore", await muse.tickets.restore(key));

      // errors
      const missing = await muse.tickets.get("PRJ-99999999").catch((error: unknown) => error);
      expect(missing).toBeInstanceOf(NotFoundError);
      const invalid = await muse.tickets.create({ type: "task", title: "" }).catch((error: unknown) => error);
      expect(invalid).toBeInstanceOf(BadRequestError);
      const anonymous = createClient({ baseUrl: "http://pm.test", fetch });
      expect(await anonymous.tickets.create({ type: "task", title: "test-client: nope" }).catch((error: unknown) => error)).toBeInstanceOf(UnauthorizedError);
    } finally {
      await reset();
      await pgClient.end();
    }
  });
});
