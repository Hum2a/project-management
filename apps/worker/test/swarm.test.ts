import { describe, expect, it } from "vitest";
import { API_ENDPOINTS } from "@pm/core";
import type { Sql } from "../src/db.ts";
import { swarm, swarmOverview, swarmProjects } from "../src/swarm.ts";
import { AGENT_GUIDE_MD, LLMS_TXT } from "../src/api-docs.ts";

/**
 * PRJ-988 worker side: fake Sql proves the read shape â€” project resolution,
 * dedupe of origin copies, ready ordering, claimed/restriction surfacing and
 * the prompt â€” without a database. Route auth/account scope is the global
 * middleware every read shares; DB behaviour is covered in CI.
 */

const PROJECT = {
  id: "projects:project:lifesmart",
  name: "Lifesmart",
  slug: "lifesmart",
  state: "started",
  url: null,
  archived_at: null,
  repo: "Hum2a/lifesmart",
};

function issueRow(partial: Record<string, unknown>) {
  return {
    identifier: null,
    title: "Ticket",
    source_kind: "projects",
    kind: "issue",
    state_name: "Todo",
    state_type: "unstarted",
    status: "todo",
    priority: null,
    agent_key: null,
    blocked: false,
    counts_in_stats: true,
    created_at: "2026-12-01T09:00:00.000Z",
    updated_at: "2026-12-19T09:00:00.000Z",
    started_at: null,
    picked_up_at: null,
    url: null,
    origin_id: null,
    origin_identifier: null,
    origin_repo: null,
    origin_number: null,
    origin_url: null,
    ...partial,
  };
}

function fakeSql(options: {
  project?: Record<string, unknown> | null;
  tickets?: Record<string, unknown>[];
  edges?: Record<string, unknown>[];
  allowedAgents?: string[] | null;
  summaries?: Record<string, unknown>[];
  overviewProjects?: Record<string, unknown>[];
  aggregates?: Record<string, unknown>[];
}) {
  const statements: { text: string; params: unknown[] }[] = [];
  const sql = Object.assign(async () => [], {
    query: async (text: string, params: unknown[] = []) => {
      statements.push({ text, params });
      if (text.includes("category_projects")) return options.overviewProjects ?? [];
      if (text.includes("GROUP BY i.project_id")) return options.aggregates ?? [];
      if (text.includes("FROM projects p") && text.includes("ready_count")) return options.summaries ?? [];
      if (text.includes("FROM projects p")) return options.project === null ? [] : [options.project ?? PROJECT];
      if (text.includes("FROM issues i")) return options.tickets ?? [];
      if (text.includes("FROM issue_relations")) return options.edges ?? [];
      if (text.includes("project_agent_restrictions")) {
        return options.allowedAgents ? [{ allowed_agents: options.allowedAgents }] : [];
      }
      if (text.includes("sync_state")) return [{ updated_at: "2026-12-20T11:00:00.000Z" }];
      return [];
    },
    transaction: async (queries: Promise<unknown>[]) => Promise.all(queries),
    unsafe: (value: string) => value,
  });
  return { sql: sql as unknown as Sql, statements };
}

describe("swarm read (PRJ-988)", () => {
  it("dedupes origin copies, orders the queue, surfaces claimed + prompt", async () => {
    const { sql, statements } = fakeSql({
      tickets: [
        issueRow({ id: "linear-42", key: "MUD-42", identifier: "MUD-42", source_kind: "linear", status: null, priority: 2 }),
        issueRow({
          id: "projects:PRJ-42", key: "PRJ-42", identifier: "PRJ-42", priority: 2,
          origin_id: "linear-42", origin_identifier: "MUD-42",
        }),
        issueRow({
          id: "projects:PRJ-43", key: "PRJ-43", identifier: "PRJ-43", status: "in_progress",
          state_name: "In Progress", state_type: "started", agent_key: "dot",
          started_at: "2026-12-19T10:00:00.000Z",
        }),
        issueRow({ id: "projects:PRJ-44", key: "PRJ-44", identifier: "PRJ-44", blocked: true }),
      ],
      edges: [{ blocker_id: "linear-42", blocked_id: "projects:PRJ-44" }],
    });
    const result = await swarm(sql, { project: "lifesmart", agent: "claude", limit: 20 });
    if ("error" in result) throw new Error("expected swarm body");
    expect(result.project).toMatchObject({ slug: "lifesmart", repo: "Hum2a/lifesmart" });
    expect(result.agent).toMatchObject({ key: "claude", displayName: "Claude" });
    expect(result.queue.map((row) => [row.key, row.unblocks])).toEqual([["PRJ-42", 1]]);
    expect(result.claimed.map((row) => [row.key, row.claimedBy])).toEqual([["PRJ-43", "dot"]]);
    expect(result.counts).toEqual({ open: 3, ready: 1, blocked: 1, inProgress: 1, inReview: 0, backlog: 0 });
    expect(result.prompt).toContain("[PRJ-42](https://projects.humza.website/issues/PRJ-42)");
    expect(result.prompt).toContain("copying it claimed nothing");
    expect(result.generatedAt).toBe("2026-12-20T11:00:00.000Z");
    // Project resolution is parameterised, never string-interpolated.
    expect(statements[0]?.params).toEqual(["lifesmart"]);
  });

  it("warns when the picked agent is outside the project write restriction", async () => {
    const { sql } = fakeSql({ tickets: [], allowedAgents: ["grok"] });
    const result = await swarm(sql, { project: "lifesmart", agent: "dot", limit: 20 });
    if ("error" in result) throw new Error("expected swarm body");
    expect(result.restriction).toEqual({ restricted: true, allowedAgents: ["grok"], agentAllowed: false });
    expect(result.prompt).toContain("Do not start writes");
  });

  it("queue-only without an agent: prompt and identity are null", async () => {
    const { sql } = fakeSql({ tickets: [] });
    const result = await swarm(sql, { project: "lifesmart", agent: null, limit: 5 });
    if ("error" in result) throw new Error("expected swarm body");
    expect(result.agent).toBeNull();
    expect(result.prompt).toBeNull();
    expect(result.restriction.agentAllowed).toBeNull();
  });

  it("404s an unknown project", async () => {
    const { sql } = fakeSql({ project: null });
    await expect(swarm(sql, { project: "nope", agent: "muse", limit: 20 })).resolves.toEqual({
      error: "not found",
    });
  });

  it("projects summary maps counts and sorts most-ready first", async () => {
    const { sql, statements } = fakeSql({
      summaries: [
        { ...PROJECT, id: "p1", name: "Quiet", slug: "quiet", open_count: 2, ready_count: 0, blocked_count: 2, in_progress_count: 0, in_review_count: 0, backlog_count: 0 },
        { ...PROJECT, open_count: 5, ready_count: 3, blocked_count: 1, in_progress_count: 1, in_review_count: 0, backlog_count: 0 },
      ],
    });
    const result = await swarmProjects(sql, { q: null, limit: 200 });
    expect(result.projects.map((row) => [row.slug, row.counts.ready])).toEqual([
      ["lifesmart", 3],
      ["quiet", 0],
    ]);
    expect(result.total).toBe(2);
    // Origin-copy dedupe is in the SQL, mirroring the core rule.
    expect(statements[0]?.text).toContain("n.origin_id = i.id");
  });
});

describe("catalog/docs carry the swarm endpoints", () => {
  it("both routes are catalogued as reads", () => {
    for (const path of ["/api/swarm", "/api/swarm/projects", "/api/swarm/overview"]) {
      const entry = API_ENDPOINTS.find((row) => row.method === "GET" && row.path === path);
      expect(entry?.auth, path).toBe("read");
    }
    expect(API_ENDPOINTS).toHaveLength(272);
  });

  it("agent guide and llms.txt explain the swarm start", () => {
    expect(AGENT_GUIDE_MD).toContain("/api/swarm?project=lifesmart&agent=dot");
    expect(AGENT_GUIDE_MD).toContain("Copying it claims nothing");
    expect(LLMS_TXT).toContain("/api/swarm/projects");
    expect(AGENT_GUIDE_MD).toContain("/api/swarm/overview?category=games");
  });
});

describe("swarm overview read (PRJ-989)", () => {
  it("aggregates deduped tickets per project+agent with categories", async () => {
    const { sql, statements } = fakeSql({
      overviewProjects: [
        { ...PROJECT, category_id: "cat-webapps", category_name: "Webapps", category_slug: "webapps", category_colour: null, category_icon: null, category_sort_order: 6 },
        { ...PROJECT, id: "p-kart", name: "Kart Party", slug: "kart-party", repo: null, category_id: "cat-games", category_name: "Games", category_slug: "games", category_colour: null, category_icon: null, category_sort_order: 5 },
      ],
      aggregates: [
        { project_id: PROJECT.id, agent_key: "claude", open_count: 5, ready_count: 2, blocked_count: 0, in_progress_count: 2, in_review_count: 1, backlog_count: 0 },
        { project_id: "p-kart", agent_key: "grok", open_count: 2, ready_count: 2, blocked_count: 0, in_progress_count: 0, in_review_count: 0, backlog_count: 0 },
        { project_id: "p-kart", agent_key: null, open_count: 4, ready_count: 4, blocked_count: 0, in_progress_count: 0, in_review_count: 0, backlog_count: 0 },
      ],
    });
    const result = await swarmOverview(sql, { q: null, category: null, agent: null, product: null });
    expect(result.totals).toMatchObject({ open: 11, assigned: 7, claimed: 3, projects: 2 });
    expect(result.categories.map((category) => category.name)).toEqual(["Games", "Webapps"]);
    const kart = result.projects.find((project) => project.id === "p-kart")!;
    expect(kart.agents.map((cell) => cell.agentKey).sort()).toEqual(["grok", "unassigned"]);
    expect(result.agents.find((agent) => agent.key === "claude")).toMatchObject({
      projectCount: 1, counts: { assigned: 5, claimed: 3 },
    });
    // Aggregate SQL dedupes origin copies and groups by assignee.
    const aggregateSql = statements.find((statement) => statement.text.includes("GROUP BY i.project_id"));
    expect(aggregateSql?.text).toContain("o.origin_id = i.id");
    expect(aggregateSql?.text).toContain("GROUP BY i.project_id, i.agent_key");
  });

  it("filters to one category", async () => {
    const { sql } = fakeSql({
      overviewProjects: [
        { ...PROJECT, category_id: "cat-webapps", category_name: "Webapps", category_slug: "webapps", category_colour: null, category_icon: null, category_sort_order: 6 },
      ],
      aggregates: [
        { project_id: PROJECT.id, agent_key: "claude", open_count: 1, ready_count: 1, blocked_count: 0, in_progress_count: 0, in_review_count: 0, backlog_count: 0 },
      ],
    });
    const result = await swarmOverview(sql, { q: null, category: "games", agent: null, product: null });
    expect(result.projects).toEqual([]);
    expect(result.totals.projects).toBe(0);
  });
});
