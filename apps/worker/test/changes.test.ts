import { parseChangesQuery } from "@pm/core";
import { describe, expect, it, vi } from "vitest";
import { listChanges } from "../src/changes.ts";
import worker from "../src/index.ts";

const AT = "2026-12-16T10:00:00.000Z";

function fakeSql(rows: Record<string, unknown>[]) {
  const calls: { text: string; params: unknown[] }[] = [];
  const sql = {
    query: vi.fn(async (text: string, params: unknown[]) => {
      calls.push({ text, params });
      return rows;
    }),
  };
  return { sql: sql as never, calls };
}

function query(input: Parameters<typeof parseChangesQuery>[0] = {}) {
  const parsed = parseChangesQuery({ since: "2026-12-16T09:00:00Z", ...input });
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.value;
}

describe("listChanges", () => {
  it("maps rows to compact items with action, key and fetch path", async () => {
    const { sql, calls } = fakeSql([
      {
        change_id: "ticket:projects:630", type: "tickets", entity_id: "projects:630",
        key: "PRJ-630", title: "Changes feed", status: "in_progress", agent: "muse",
        project_id: null, changed_at: AT, created_at: AT, updated_at: AT,
        deleted_at: null, url: null, extra: { blocked: false },
      },
      {
        change_id: "comment:c1", type: "comments", entity_id: "c1",
        key: "PRJ-630", title: "Changes feed", status: "in_progress", agent: "dot",
        project_id: null, changed_at: "2026-12-16T10:05:00.000Z",
        created_at: AT, updated_at: AT, deleted_at: "2026-12-16T10:05:00.000Z",
        url: null, extra: { issueId: "projects:630", snippet: "hi" },
      },
    ]);
    const feed = await listChanges(sql, { query: query(), scopedAgent: null });
    expect(feed.changes.map((c) => [c.key, c.action, c.fetch])).toEqual([
      ["PRJ-630", "created", "/api/tickets/PRJ-630"],
      ["PRJ-630", "deleted", "/api/tickets/PRJ-630/comments"],
    ]);
    expect(feed.hasMore).toBe(false);
    expect(feed.pollAfterSeconds).toBe(60);
    // Cursor predicate + deterministic order are in the SQL, values bound.
    expect(calls[0]?.text).toContain("(changed_at, change_id) >");
    expect(calls[0]?.text).toContain("ORDER BY changed_at ASC, change_id ASC");
    expect(calls[0]?.params).toContain("2026-12-16T09:00:00.000Z");
  });

  it("agent-scoped feed filters to assigned/watched, mentions, audience and recipient", async () => {
    const { sql, calls } = fakeSql([]);
    const feed = await listChanges(sql, { query: query(), scopedAgent: "muse" });
    const text = calls[0]?.text ?? "";
    expect(text).toContain("n.watchers @>");
    expect(text).toContain("n.creator_agent");
    expect(text).toContain("c.body ~*"); // @muse mention
    expect(text).toContain("b.audience_all OR b.audience @>");
    expect(text).toContain("b.author <>"); // not their own board posts
    expect(text).toContain("g.recipient =");
    expect(calls[0]?.params).toContain("muse");
    expect(feed.agent).toBe("muse");
    expect(feed.changes).toEqual([]);
  });

  it("project filter drops board/ping branches; types filter drops the rest", async () => {
    const { sql, calls } = fakeSql([]);
    await listChanges(sql, { query: query({ project: "project-management" }), scopedAgent: null });
    expect(calls[0]?.text).not.toContain("agent_board_posts");
    expect(calls[0]?.text).not.toContain("agent_pings");
    expect(calls[0]?.text).toContain("native_tickets");

    const second = fakeSql([]);
    await listChanges(second.sql, { query: query({ types: "pings" }), scopedAgent: null });
    expect(second.calls[0]?.text).toContain("agent_pings");
    expect(second.calls[0]?.text).not.toContain("native_tickets");
    expect(second.calls[0]?.text).not.toContain("UNION ALL");
  });
});

describe("changes routes", () => {
  const env = {
    DATABASE_URL: "",
    ADMIN_TOKEN: "admin",
    ASSETS: { fetch: async () => new Response("asset") },
  } as never;
  const call = (path: string) => worker.fetch(new Request(`http://pm.test${path}`), env);

  it("rejects bad since/types/agent before touching the database", async () => {
    expect((await call("/api/changes?since=nope")).status).toBe(400);
    expect((await call("/api/changes?types=nope")).status).toBe(400);
    expect((await call("/api/changes?agent=nobody")).status).toBe(400);
    expect((await call("/api/agents/nobody/changes")).status).toBe(404);
    expect((await call("/api/agents/muse/changes?limit=0")).status).toBe(400);
  });
});
