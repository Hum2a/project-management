import { describe, expect, it } from "vitest";
import {
  agentIdentity,
  buildSwarmOverview,
  buildSwarmQueue,
  dedupeSwarmTickets,
  parseSwarmAssignRequest,
  parseSwarmOverviewQuery,
  parseSwarmProjectsQuery,
  parseSwarmQuery,
  partitionSwarmQueue,
  swarmRestriction,
  swarmStartPrompt,
  swarmUnblocks,
  type SwarmTicketInput,
} from "../src/index.ts";

function ticket(partial: Partial<SwarmTicketInput> & { id: string; key: string }): SwarmTicketInput {
  return {
    identifier: partial.key,
    title: `Ticket ${partial.key}`,
    sourceKind: "linear",
    kind: "issue",
    stateName: "Todo",
    stateType: "unstarted",
    status: null,
    priority: null,
    agentKey: null,
    blocked: false,
    countsInStats: true,
    createdAt: "2026-12-01T09:00:00.000Z",
    updatedAt: "2026-12-01T09:00:00.000Z",
    startedAt: null,
    pickedUpAt: null,
    url: null,
    originId: null,
    originIdentifier: null,
    originRepo: null,
    originNumber: null,
    originUrl: null,
    ...partial,
  };
}

describe("parseSwarmQuery (PRJ-988)", () => {
  it("requires a project, canonicalises agent aliases, caps limit", () => {
    expect(parseSwarmQuery({})).toMatchObject({ ok: false, status: 400 });
    expect(parseSwarmQuery({ project: "  " })).toMatchObject({ ok: false });
    expect(parseSwarmQuery({ project: "x".repeat(201) })).toMatchObject({ ok: false });
    expect(parseSwarmQuery({ project: "lifesmart", agent: "turtwig", limit: "999" })).toEqual({
      ok: true,
      value: { project: "lifesmart", agent: "muse", limit: 50 },
    });
    expect(parseSwarmQuery({ project: "lifesmart", agent: "mudkip" })).toMatchObject({
      ok: true,
      value: { agent: "grok" },
    });
    expect(parseSwarmQuery({ project: "lifesmart" })).toMatchObject({
      ok: true,
      value: { agent: null, limit: 20 },
    });
    expect(parseSwarmQuery({ project: "lifesmart", agent: "bad agent!" })).toMatchObject({ ok: false });
    expect(parseSwarmQuery({ project: "lifesmart", limit: "0" })).toMatchObject({ ok: false });
    expect(parseSwarmQuery({ project: "lifesmart", limit: "abc" })).toMatchObject({ ok: false });
  });

  it("parses the projects summary query", () => {
    expect(parseSwarmProjectsQuery({})).toEqual({ ok: true, value: { q: null, limit: 200 } });
    expect(parseSwarmProjectsQuery({ q: " life ", limit: "9999" })).toEqual({
      ok: true,
      value: { q: "life", limit: 500 },
    });
    expect(parseSwarmProjectsQuery({ q: "x".repeat(121) })).toMatchObject({ ok: false });
  });
});

describe("dedupeSwarmTickets", () => {
  it("prefers the PRJ copy over its Linear origin", () => {
    const origin = ticket({ id: "linear-uuid-12", key: "MUD-12" });
    const copy = ticket({
      id: "projects:PRJ-700",
      key: "PRJ-700",
      sourceKind: "projects",
      status: "todo",
      originId: "linear-uuid-12",
      originIdentifier: "MUD-12",
    });
    expect(dedupeSwarmTickets([origin, copy]).map((row) => row.key)).toEqual(["PRJ-700"]);
    expect(dedupeSwarmTickets([copy, origin]).map((row) => row.key)).toEqual(["PRJ-700"]);
  });

  it("prefers the PRJ copy over its GitHub origin and drops mirror duplicates", () => {
    const origin = ticket({
      id: "github:Hum2a/example#7",
      key: "github:Hum2a/example#7",
      sourceKind: "github",
      countsInStats: false,
    });
    const copy = ticket({
      id: "projects:PRJ-701",
      key: "PRJ-701",
      sourceKind: "projects",
      status: "todo",
      originRepo: "Hum2a/example",
      originNumber: 7,
    });
    const mirror = ticket({ id: "mirror-1", key: "github:Hum2a/example#9", sourceKind: "github", countsInStats: false });
    expect(dedupeSwarmTickets([origin, copy, mirror]).map((row) => row.key)).toEqual(["PRJ-701"]);
  });

  it("keeps unrelated tickets, including same identifier in different rows", () => {
    const rows = [ticket({ id: "a", key: "ENG-1" }), ticket({ id: "b", key: "ENG-2" })];
    expect(dedupeSwarmTickets(rows)).toHaveLength(2);
  });
});

describe("buildSwarmQueue", () => {
  it("orders root-blockers, then priority, then age; counts the rest separately", () => {
    const tickets = [
      ticket({ id: "old-low", key: "PRJ-1", sourceKind: "projects", status: "todo", priority: 4, createdAt: "2026-11-01T00:00:00.000Z" }),
      ticket({ id: "urgent", key: "PRJ-2", sourceKind: "projects", status: "todo", priority: 1, createdAt: "2026-12-10T00:00:00.000Z" }),
      ticket({ id: "root", key: "PRJ-3", sourceKind: "projects", status: "todo", priority: 3, createdAt: "2026-12-11T00:00:00.000Z" }),
      ticket({ id: "blocked-a", key: "PRJ-4", sourceKind: "projects", status: "todo", blocked: true }),
      ticket({ id: "blocked-b", key: "PRJ-5", sourceKind: "projects", status: "todo", blocked: true }),
      ticket({ id: "claimed", key: "PRJ-6", sourceKind: "projects", status: "in_progress", stateType: "started", stateName: "In Progress", agentKey: "dot", startedAt: "2026-12-19T00:00:00.000Z" }),
      ticket({ id: "review", key: "PRJ-7", sourceKind: "projects", status: "in_review", stateType: "started", stateName: "In Review", agentKey: "claude" }),
      ticket({ id: "parked", key: "PRJ-8", sourceKind: "projects", status: "backlog", stateType: "backlog", stateName: "Backlog" }),
    ];
    const edges = [
      { blockerId: "root", blockedId: "blocked-a" },
      { blockerId: "blocked-a", blockedId: "blocked-b" },
    ];
    const result = buildSwarmQueue({ tickets, edges, limit: 20 });
    expect(result.queue.map((row) => row.key)).toEqual(["PRJ-3", "PRJ-2", "PRJ-1"]);
    expect(result.queue[0]?.unblocks).toBe(2);
    expect(result.counts).toEqual({ open: 8, ready: 3, blocked: 2, inProgress: 1, inReview: 1, backlog: 1, unassignedReady: 3 });
    expect(result.claimed.map((row) => [row.key, row.claimedBy])).toEqual([
      ["PRJ-6", "dot"],
      ["PRJ-7", "claude"],
    ]);
    expect(result.truncated).toBe(false);
  });

  it("caps the queue and reports truncation without losing counts", () => {
    const tickets = [1, 2, 3].map((n) =>
      ticket({ id: `t${n}`, key: `PRJ-${n}`, sourceKind: "projects", status: "todo", priority: n }),
    );
    const result = buildSwarmQueue({ tickets, edges: [], limit: 2 });
    expect(result.queue).toHaveLength(2);
    expect(result.counts.ready).toBe(3);
    expect(result.truncated).toBe(true);
  });

  it("remaps blocker edges that point at a deduped origin copy", () => {
    const origin = ticket({ id: "linear-1", key: "MUD-1" });
    const copy = ticket({
      id: "projects:PRJ-9", key: "PRJ-9", sourceKind: "projects", status: "todo",
      originId: "linear-1", originIdentifier: "MUD-1",
    });
    const blocked = ticket({ id: "blocked", key: "PRJ-10", sourceKind: "projects", status: "todo", blocked: true });
    const result = buildSwarmQueue({
      tickets: [origin, copy, blocked],
      edges: [{ blockerId: "linear-1", blockedId: "blocked" }],
      limit: 20,
    });
    expect(result.queue.map((row) => [row.key, row.unblocks])).toEqual([["PRJ-9", 1]]);
    expect(result.counts.open).toBe(2);
  });

  it("unblocks counts distinct downstream tickets and survives cycles", () => {
    const counts = swarmUnblocks([
      { blockerId: "a", blockedId: "b" },
      { blockerId: "b", blockedId: "a" },
      { blockerId: "a", blockedId: "c" },
      { blockerId: "a", blockedId: "c" },
      { blockerId: "a", blockedId: "a" },
    ]);
    expect(counts.get("a")).toBe(2);
    expect(counts.get("b")).toBe(2); // a, and c through a; the cycle back to b is not counted
  });
});

describe("swarmStartPrompt", () => {
  const project = {
    id: "projects:project:lifesmart",
    name: "Lifesmart",
    slug: "lifesmart",
    state: "started",
    url: null,
    archivedAt: null,
    repo: "Hum2a/lifesmart",
  };
  const queue = buildSwarmQueue({
    tickets: [
      ticket({
        id: "projects:PRJ-42", key: "PRJ-42", title: "Wire the thing", sourceKind: "projects",
        status: "todo", priority: 2, agentKey: "grok",
        originId: "linear-42", originIdentifier: "MUD-42", originUrl: "https://linear.app/x/issue/MUD-42",
      }),
    ],
    edges: [],
    limit: 20,
  });

  it("names the agent, project, linked queue and the swarm rules", () => {
    const prompt = swarmStartPrompt({
      project,
      agent: agentIdentity("dot")!,
      queue: queue.queue,
      counts: queue.counts,
      restriction: swarmRestriction([], "dot"),
    });
    expect(prompt).toContain("Dot (GPT)");
    expect(prompt).toContain("agent key `dot`");
    expect(prompt).toContain("**Lifesmart**");
    expect(prompt).toContain("[PRJ-42](https://projects.humza.website/issues/PRJ-42) Wire the thing — High");
    expect(prompt).toContain("origin [MUD-42](https://linear.app/x/issue/MUD-42)");
    expect(prompt).toContain("any agent can take any ticket");
    expect(prompt).toContain("Claim first");
    expect(prompt).toContain("copying it claimed nothing");
    expect(prompt).toContain("PR-only by default");
    expect(prompt).toContain("Secrets, spend, legal and social never get a default");
    expect(prompt).toContain("Stop means stop");
    expect(prompt).toContain("No polling, schedules or pickup routines");
    expect(prompt).toContain("Every ticket key or PR you send Humza must be a link");
  });

  it("gives Projects itself merge/deploy authority and warns on restrictions", () => {
    const prompt = swarmStartPrompt({
      project: { ...project, name: "project-management", slug: "project-management", repo: "Hum2a/project-management" },
      agent: agentIdentity("muse")!,
      queue: [],
      counts: { open: 0, ready: 0, blocked: 1, inProgress: 0, inReview: 0, backlog: 0, unassignedReady: 0 },
      restriction: swarmRestriction(["grok"], "muse"),
    });
    expect(prompt).toContain("co-maintainers may merge and deploy once CI is green");
    expect(prompt).toContain("No ready tickets right now");
    expect(prompt).toContain("not on the list. Do not start writes");
  });

  it("is deterministic", () => {
    const input = {
      project,
      agent: agentIdentity("claude")!,
      queue: queue.queue,
      counts: queue.counts,
      restriction: swarmRestriction(["claude"], "claude"),
    };
    expect(swarmStartPrompt(input)).toBe(swarmStartPrompt(input));
    expect(swarmStartPrompt(input)).toContain("you are on the list");
  });
});

describe("swarm overview matrix (PRJ-989)", () => {
  const games = { id: "cat-games", name: "Games", slug: "games", colour: null, icon: null, sortOrder: 5 };
  const webapps = { id: "cat-webapps", name: "Webapps", slug: "webapps", colour: null, icon: null, sortOrder: 6 };
  const projects = [
    { id: "p-kart", name: "Kart Party", slug: "kart-party", state: "started", url: null, archivedAt: null, repo: null, categories: [games] },
    { id: "p-life", name: "Lifesmart", slug: "lifesmart", state: "started", url: null, archivedAt: null, repo: null, categories: [webapps] },
  ];
  const aggregates = [
    { projectId: "p-kart", agentKey: "claude", open: 3, ready: 1, blocked: 1, inProgress: 1, inReview: 0, backlog: 0 },
    { projectId: "p-kart", agentKey: "mudkip", open: 2, ready: 2, blocked: 0, inProgress: 0, inReview: 0, backlog: 0 },
    { projectId: "p-kart", agentKey: null, open: 4, ready: 4, blocked: 0, inProgress: 0, inReview: 0, backlog: 0 },
    { projectId: "p-life", agentKey: "claude", open: 5, ready: 2, blocked: 0, inProgress: 2, inReview: 1, backlog: 0 },
    { projectId: "p-life", agentKey: "lifesmart-junior", open: 1, ready: 0, blocked: 1, inProgress: 0, inReview: 0, backlog: 0 },
  ];
  const query = { q: null, category: null, agent: null, product: null };

  it("shapes cells, project chips, agent lists, categories and totals", () => {
    const overview = buildSwarmOverview({ projects, aggregates, query });
    // Alias mudkip canonicalises to grok; unassigned is its own bucket.
    expect(overview.cells.map((cell) => cell.agentKey).sort()).toEqual([
      "claude", "claude", "grok", "lifesmart-junior", "unassigned",
    ]);
    const kart = overview.projects.find((project) => project.id === "p-kart")!;
    expect(kart.counts).toMatchObject({ open: 9, ready: 7, assigned: 5, claimed: 1, unassigned: 4, unassignedReady: 4 });
    expect(kart.agents[0]).toMatchObject({ agentKey: "claude", counts: { assigned: 3, claimed: 1 } });
    const claude = overview.agents.find((agent) => agent.key === "claude")!;
    expect(claude).toMatchObject({ product: "Claude", projectCount: 2, counts: { assigned: 8, claimed: 4 } });
    expect(claude.projects.map((project) => project.slug)).toEqual(["lifesmart", "kart-party"]);
    const junior = overview.agents.find((agent) => agent.key === "lifesmart-junior")!;
    expect(junior).toMatchObject({ product: "Grokbot", nickname: "LifeSmart Junior" });
    expect(overview.categories.map((category) => category.name)).toEqual(["Games", "Webapps"]);
    expect(overview.categories[0]).toMatchObject({ projectCount: 1, counts: { assigned: 5, claimed: 1 } });
    expect(overview.totals).toMatchObject({ open: 15, assigned: 11, claimed: 4, projects: 2, unassignedReady: 4 });
    // Registry agents with no tickets still appear with zero counts.
    expect(overview.agents.find((agent) => agent.key === "opencode")?.counts.assigned).toBe(0);
  });

  it("filters by category, agent, product and search", () => {
    const byCategory = buildSwarmOverview({ projects, aggregates, query: { ...query, category: "games" } });
    expect(byCategory.projects.map((project) => project.id)).toEqual(["p-kart"]);
    const byAgent = buildSwarmOverview({ projects, aggregates, query: { ...query, agent: "grok" } });
    expect(byAgent.projects.map((project) => project.id)).toEqual(["p-kart"]);
    expect(byAgent.agents.map((agent) => agent.key)).toEqual(["grok"]);
    const byProduct = buildSwarmOverview({ projects, aggregates, query: { ...query, product: "Grokbot" } });
    expect(byProduct.cells.every((cell) => ["grok", "lifesmart-junior"].includes(cell.agentKey))).toBe(true);
    const bySearch = buildSwarmOverview({ projects, aggregates, query: { ...query, q: "junior" } });
    expect(bySearch.projects.map((project) => project.id)).toEqual(["p-life"]);
  });

  it("parses overview query params", () => {
    expect(parseSwarmOverviewQuery({ category: "games", agent: "mudkip", product: "grok bot", q: "kart" })).toEqual({
      ok: true,
      value: { q: "kart", category: "games", agent: "grok", product: "Grokbot" },
    });
    expect(parseSwarmOverviewQuery({ agent: "unassigned" })).toMatchObject({
      ok: true, value: { agent: "unassigned" },
    });
    expect(parseSwarmOverviewQuery({ agent: "!!" }).ok).toBe(false);
  });
});

describe("swarm assignment (PRJ-991)", () => {
  it("parses the bulk shape: aliases canonicalised, ids deduped, null unassigns", () => {
    expect(
      parseSwarmAssignRequest({
        project: " lifesmart ",
        agent: "mudkip",
        ticketIds: ["a", "b", "a"],
      }),
    ).toEqual({
      ok: true,
      value: {
        project: "lifesmart",
        agent: "grok",
        assignments: [
          { id: "a", agent: "grok" },
          { id: "b", agent: "grok" },
        ],
      },
    });
    expect(parseSwarmAssignRequest({ project: "x", agent: null, ticketIds: ["a"] })).toMatchObject({
      ok: true,
      value: { agent: null, assignments: [{ id: "a", agent: null }] },
    });
  });

  it("parses the undo shape with mixed previous assignees", () => {
    expect(
      parseSwarmAssignRequest({
        project: "lifesmart",
        assignments: [
          { id: "a", agent: null },
          { id: "b", agent: "turtwig" },
          { id: "a", agent: "dot" },
        ],
      }),
    ).toEqual({
      ok: true,
      value: {
        project: "lifesmart",
        agent: null,
        assignments: [
          { id: "a", agent: "dot" },
          { id: "b", agent: "muse" },
        ],
      },
    });
  });

  it("rejects bad bodies, missing agent, empty/oversized ticket lists", () => {
    expect(parseSwarmAssignRequest(null).ok).toBe(false);
    expect(parseSwarmAssignRequest([]).ok).toBe(false);
    expect(parseSwarmAssignRequest({ agent: "dot", ticketIds: ["a"] }).ok).toBe(false);
    expect(parseSwarmAssignRequest({ project: "x", ticketIds: ["a"] }).ok).toBe(false);
    expect(parseSwarmAssignRequest({ project: "x", agent: "bad agent!", ticketIds: ["a"] }).ok).toBe(false);
    expect(parseSwarmAssignRequest({ project: "x", agent: "dot", ticketIds: [] }).ok).toBe(false);
    expect(parseSwarmAssignRequest({ project: "x", agent: "dot", ticketIds: ["a", 3] }).ok).toBe(false);
    expect(
      parseSwarmAssignRequest({
        project: "x",
        agent: "dot",
        ticketIds: Array.from({ length: 51 }, (_, i) => `t${i}`),
      }).ok,
    ).toBe(false);
    expect(
      parseSwarmAssignRequest({
        project: "x",
        agent: "dot",
        ticketIds: Array.from({ length: 50 }, (_, i) => `t${i}`),
      }).ok,
    ).toBe(true);
    expect(parseSwarmAssignRequest({ project: "x", assignments: [{ id: "a" }] }).ok).toBe(false);
  });

  it("partitions the queue assigned-first, preserving queue order", () => {
    const { queue } = buildSwarmQueue({
      tickets: [
        ticket({ id: "1", key: "PRJ-1", sourceKind: "projects", status: "todo", priority: 1, agentKey: "claude" }),
        ticket({ id: "2", key: "PRJ-2", sourceKind: "projects", status: "todo", priority: 2, agentKey: "dot" }),
        ticket({ id: "3", key: "PRJ-3", sourceKind: "projects", status: "todo", priority: 3 }),
        ticket({ id: "4", key: "PRJ-4", sourceKind: "projects", status: "todo", priority: 4, agentKey: "dot" }),
      ],
      edges: [],
      limit: 20,
    });
    const { assigned, rest } = partitionSwarmQueue(queue, "dot");
    expect(assigned.map((row) => row.key)).toEqual(["PRJ-2", "PRJ-4"]);
    expect(rest.map((row) => row.key)).toEqual(["PRJ-1", "PRJ-3"]);
  });

  it("prompt lists assigned-to-you first and labels unassigned", () => {
    const { queue, counts } = buildSwarmQueue({
      tickets: [
        ticket({ id: "1", key: "PRJ-1", sourceKind: "projects", status: "todo", priority: 1, title: "Urgent unassigned" }),
        ticket({ id: "2", key: "PRJ-2", sourceKind: "projects", status: "todo", priority: 4, title: "Assigned to dot", agentKey: "dot" }),
        ticket({ id: "3", key: "PRJ-3", sourceKind: "projects", status: "todo", priority: 2, title: "Claude's", agentKey: "claude" }),
      ],
      edges: [],
      limit: 20,
    });
    expect(counts.unassignedReady).toBe(1);
    const prompt = swarmStartPrompt({
      project: {
        id: "p-life", name: "Lifesmart", slug: "lifesmart", state: "started",
        url: null, archivedAt: null, repo: "Hum2a/lifesmart",
      },
      agent: agentIdentity("dot")!,
      queue,
      counts,
      restriction: swarmRestriction([], "dot"),
    });
    const assignedAt = prompt.indexOf("## Assigned to you — claim these first, in this order");
    const restAt = prompt.indexOf("## Rest of the ready queue");
    expect(assignedAt).toBeGreaterThan(-1);
    expect(restAt).toBeGreaterThan(assignedAt);
    expect(prompt).toContain("1. [PRJ-2](https://projects.humza.website/issues/PRJ-2) Assigned to dot");
    expect(prompt).toContain("· assigned to you");
    expect(prompt).toContain("Urgent unassigned");
    expect(prompt).toContain("· unassigned");
    expect(prompt).toContain("assigned claude (reassigning is fine — claim it)");
    expect(prompt).toContain("3 ready (1 unassigned)");
    // Assigned section really comes before the urgent unassigned ticket.
    expect(prompt.indexOf("PRJ-2")).toBeLessThan(prompt.indexOf("PRJ-1"));
  });
});
