import { describe, expect, it } from "vitest";
import { filterSwarmOverview, filterSwarmProjects, filterSwarmQueue, isSwarmAgent, swarmAgentGroups, swarmApiPath, type SwarmOverview, type SwarmProjectSummary, type SwarmTicket } from "./swarm";

const projects: SwarmProjectSummary[] = [
  {
    id: "p1", name: "Lifesmart", slug: "lifesmart", state: "started", url: null, archivedAt: null,
    repo: "Hum2a/lifesmart",
    counts: { open: 5, ready: 3, blocked: 1, inProgress: 1, inReview: 0, backlog: 0, unassignedReady: 0 },
  },
  {
    id: "p2", name: "Kart Party", slug: "kart-party", state: "started", url: null, archivedAt: null,
    repo: null,
    counts: { open: 2, ready: 0, blocked: 2, inProgress: 0, inReview: 0, backlog: 0, unassignedReady: 0 },
  },
];

describe("swarm web helpers (PRJ-988)", () => {
  it("groups startable agents by product, excluding Humza and codex", () => {
    const groups = swarmAgentGroups();
    const keys = groups.flatMap((group) => group.agents.map((identity) => identity.key));
    expect(keys).toContain("muse");
    expect(keys).toContain("persona-bot");
    expect(keys).not.toContain("humza");
    expect(keys).not.toContain("codex");
    const grokbot = groups.find((group) => group.product === "Grokbot");
    expect(grokbot?.agents.map((identity) => identity.nickname)).toContain("Mudkip");
    expect(isSwarmAgent("dot")).toBe(true);
    expect(isSwarmAgent("humza")).toBe(false);
    expect(isSwarmAgent(null)).toBe(false);
  });

  it("filters projects by name, slug or repo", () => {
    expect(filterSwarmProjects(projects, "").map((p) => p.slug)).toEqual(["lifesmart", "kart-party"]);
    expect(filterSwarmProjects(projects, "KART").map((p) => p.slug)).toEqual(["kart-party"]);
    expect(filterSwarmProjects(projects, "hum2a/life").map((p) => p.slug)).toEqual(["lifesmart"]);
    expect(filterSwarmProjects(projects, "nope")).toEqual([]);
  });

  it("builds the API path", () => {
    expect(swarmApiPath("lifesmart", "dot")).toBe("/api/swarm?project=lifesmart&agent=dot");
  });
});

describe("swarm overview matrix filter (PRJ-989)", () => {
  const cell = (projectId: string, agentKey: string, assigned: number, claimed: number) => ({
    projectId, agentKey,
    counts: { assigned, ready: assigned - claimed, claimed, blocked: 0, inProgress: claimed, inReview: 0, backlog: 0 },
  });
  const overview = {
    filters: { q: null, category: null, agent: null, product: null },
    totals: { open: 9, ready: 5, blocked: 0, inProgress: 4, inReview: 0, backlog: 0, unassignedReady: 0, assigned: 9, claimed: 4, projects: 2, agents: 3 },
    categories: [],
    agents: [
      { key: "claude", product: "Claude", nickname: "Claude", displayName: "Claude", counts: cell("x", "claude", 5, 3).counts, projectCount: 2, projects: [] },
      { key: "grok", product: "Grokbot", nickname: "Mudkip", displayName: "Mudkip (Grokbot)", counts: cell("x", "grok", 2, 0).counts, projectCount: 1, projects: [] },
      { key: "muse", product: "Muse", nickname: "Turtwig", displayName: "Turtwig (Muse)", counts: cell("x", "muse", 2, 1).counts, projectCount: 1, projects: [] },
    ],
    projects: [
      {
        id: "p-kart", name: "Kart Party", slug: "kart-party", state: null, url: null, archivedAt: null, repo: null,
        categories: [{ id: "cat-games", name: "Games", slug: "games", colour: null, icon: null, sortOrder: 5 }],
        counts: { open: 4, ready: 3, blocked: 0, inProgress: 1, inReview: 0, backlog: 0, unassignedReady: 0, assigned: 4, claimed: 1, unassigned: 0 },
        agents: [cell("p-kart", "claude", 2, 1), cell("p-kart", "grok", 2, 0)],
      },
      {
        id: "p-life", name: "Lifesmart", slug: "lifesmart", state: null, url: null, archivedAt: null, repo: null,
        categories: [{ id: "cat-webapps", name: "Webapps", slug: "webapps", colour: null, icon: null, sortOrder: 6 }],
        counts: { open: 5, ready: 2, blocked: 0, inProgress: 3, inReview: 0, backlog: 0, unassignedReady: 0, assigned: 5, claimed: 3, unassigned: 0 },
        agents: [cell("p-life", "claude", 3, 2), cell("p-life", "muse", 2, 1)],
      },
    ],
    cells: [],
  } satisfies SwarmOverview;
  const base = { q: "", category: null, agent: null, product: null };

  it("builds rows/columns busiest first", () => {
    const matrix = filterSwarmOverview(overview, base);
    expect(matrix.rows.map((row) => row.project.slug)).toEqual(["kart-party", "lifesmart"]);
    expect(matrix.columns.map((column) => column.key)).toEqual(["claude", "muse", "grok"]);
    expect(matrix.columns[0]).toMatchObject({ visibleAssigned: 5, visibleClaimed: 3 });
  });

  it("filters by category, product and agent search", () => {
    expect(filterSwarmOverview(overview, { ...base, category: "games" }).rows).toHaveLength(1);
    const grokbot = filterSwarmOverview(overview, { ...base, product: "Grokbot" });
    expect(grokbot.rows.map((row) => row.project.slug)).toEqual(["kart-party"]);
    expect(grokbot.columns.map((column) => column.key)).toEqual(["grok"]);
    expect(filterSwarmOverview(overview, { ...base, q: "turtwig" }).rows.map((row) => row.project.slug))
      .toEqual(["lifesmart"]);
  });
});

describe("filterSwarmQueue (PRJ-991)", () => {
  const row = (key: string, agentKey: string | null): SwarmTicket => ({
    id: `projects:${key}`, key, title: key, sourceKind: "projects",
    stateName: "Todo", stateType: "unstarted", status: "todo",
    priority: null, priorityLabel: "No priority", agentKey, claimedBy: null,
    blocked: false, unblocks: 0, createdAt: null, updatedAt: null,
    startedAt: null, pickedUpAt: null, url: null, href: `/issues/${key}`, origin: null,
  });
  const queue = [row("PRJ-1", null), row("PRJ-2", "dot"), row("PRJ-3", "claude"), row("PRJ-4", null)];

  it("splits all / unassigned / mine / others for the picked agent", () => {
    expect(filterSwarmQueue(queue, "all", "dot").map((t) => t.key)).toEqual(["PRJ-1", "PRJ-2", "PRJ-3", "PRJ-4"]);
    expect(filterSwarmQueue(queue, "unassigned", "dot").map((t) => t.key)).toEqual(["PRJ-1", "PRJ-4"]);
    expect(filterSwarmQueue(queue, "mine", "dot").map((t) => t.key)).toEqual(["PRJ-2"]);
    expect(filterSwarmQueue(queue, "others", "dot").map((t) => t.key)).toEqual(["PRJ-3"]);
  });
});
