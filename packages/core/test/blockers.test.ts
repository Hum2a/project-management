import { describe, expect, it } from "vitest";
import { buildBlockerPaths, buildBlockersReport, isOpenDashboardTicket, parseBlockerFilters, type BlockerIssueInput } from "../src/blockers.ts";

function issue(partial: Partial<BlockerIssueInput> & Pick<BlockerIssueInput, "id" | "identifier">): BlockerIssueInput {
  return {
    title: partial.identifier,
    url: `https://example.test/${partial.identifier}`,
    stateName: "In Progress",
    stateType: "started",
    projectId: "p-atlas",
    projectName: "Atlas",
    agent: "grok",
    blocked: false,
    deleted: false,
    countsInStats: true,
    kind: "issue",
    ...partial,
  };
}

const at = "2026-12-14T07:46:00.000Z";

function report(
  issues: BlockerIssueInput[],
  edges: { blockerId: string; blockedId: string }[],
  filter: { agent?: string | null; project?: string | null; projectIds?: string[] | null } = {},
) {
  return buildBlockersReport({
    issues,
    edges,
    generatedAt: at,
    lastSyncAt: "2026-12-14T03:00:00.000Z",
    agent: filter.agent ?? null,
    project: filter.project ?? null,
    projectIds: filter.projectIds === undefined ? null : filter.projectIds,
  });
}

describe("parseBlockerFilters", () => {
  it("folds agent aliases and the agent: prefix", () => {
    expect(parseBlockerFilters({ agent: "agent:mudkip" })).toEqual({ ok: true, agent: "grok", project: null });
    expect(parseBlockerFilters({ agent: "turtwig", project: " Atlas " })).toEqual({ ok: true, agent: "muse", project: "Atlas" });
    expect(parseBlockerFilters({ agent: "none" })).toEqual({ ok: true, agent: "unassigned", project: null });
  });

  it("rejects a filter that is not an agent key", () => {
    expect(parseBlockerFilters({ agent: "bad key" }).ok).toBe(false);
    expect(parseBlockerFilters({ project: "x".repeat(201) }).ok).toBe(false);
  });
});

describe("buildBlockersReport", () => {
  const issues = [
    issue({ id: "b1", identifier: "linear:MUD-10", agent: "grok", blocked: true, title: "Waiting on auth" }),
    issue({ id: "b2", identifier: "linear:MUD-11", agent: "mudkip", blocked: true, title: "Alias stored as mudkip", projectId: "p-beta", projectName: "Beta" }),
    issue({ id: "k1", identifier: "github:Hum2a/kart-party#42", agent: "claude", title: "Ship the gate", stateName: "Todo", stateType: "unstarted" }),
    issue({ id: "k2", identifier: "linear:MUD-12", agent: "muse", title: "Review copy", blocked: true }),
    issue({ id: "free", identifier: "linear:MUD-13", agent: null, blocked: true, title: "No label", projectId: null, projectName: null, stateName: "Backlog", stateType: "backlog" }),
    issue({ id: "done", identifier: "linear:MUD-14", agent: "dot", blocked: true, stateType: "completed", stateName: "Done" }),
    issue({ id: "pr", identifier: "github:Hum2a/kart-party#7", agent: "grok", blocked: true, kind: "pull_request" }),
    issue({ id: "gone", identifier: "linear:MUD-15", agent: "grok", blocked: true, deleted: true }),
    issue({ id: "mirror", identifier: "linear:MUD-16", agent: "grok", blocked: true, countsInStats: false }),
    issue({ id: "old", identifier: "linear:MUD-17", agent: "humza", title: "Already shipped", stateType: "completed", stateName: "Done" }),
  ];

  const edges = [
    { blockerId: "k1", blockedId: "b1" },
    { blockerId: "k1", blockedId: "b1" },
    { blockerId: "b2", blockedId: "k2" },
    { blockerId: "old", blockedId: "b1" },
    { blockerId: "b1", blockedId: "b1" },
    { blockerId: "k1", blockedId: "done" },
    { blockerId: "k1", blockedId: "pr" },
  ];

  it("counts open blocked tickets and open tickets that block them", () => {
    const body = report(issues, edges);
    expect(body.generatedAt).toBe(at);
    expect(body.lastSyncAt).toBe("2026-12-14T03:00:00.000Z");
    expect(body.totals).toEqual({ blocked: 4, blocking: 2 });

    const grok = body.agents.find((group) => group.agent === "grok");
    expect(grok).toMatchObject({ blocked: 2, blocking: 1 });
    expect(grok?.blockedTickets.map((ticket) => ticket.identifier)).toEqual(["linear:MUD-10", "linear:MUD-11"]);
    const waiting = grok?.blockedTickets.find((ticket) => ticket.identifier === "linear:MUD-10");
    expect(waiting?.project).toEqual({ id: "p-atlas", name: "Atlas" });
    expect(waiting?.url).toBe("https://example.test/linear:MUD-10");
    expect(waiting?.status).toEqual({ name: "In Progress", type: "started" });
    expect(waiting?.blockedBy).toEqual([
      { identifier: "github:Hum2a/kart-party#42", title: "Ship the gate", status: { name: "Todo", type: "unstarted" }, agent: "claude" },
      { identifier: "linear:MUD-17", title: "Already shipped", status: { name: "Done", type: "completed" }, agent: "humza" },
    ]);
    expect(grok?.blockingTickets).toEqual([
      expect.objectContaining({
        identifier: "linear:MUD-11",
        blocks: [expect.objectContaining({ identifier: "linear:MUD-12", agent: "muse" })],
      }),
    ]);

    const claude = body.agents.find((group) => group.agent === "claude");
    expect(claude).toMatchObject({ blocked: 0, blocking: 1 });
    expect(claude?.blockingTickets[0]?.blocks.map((ticket) => ticket.identifier)).toEqual(["linear:MUD-10"]);

    expect(body.unassigned.blocked).toBe(1);
    expect(body.unassigned.blockedTickets[0]).toMatchObject({ identifier: "linear:MUD-13", blockedBy: [] });
    expect(body.agents.some((group) => group.agent == null)).toBe(false);
    expect(body.projects).toEqual([
      { id: "p-atlas", name: "Atlas", blocked: 2, blocking: 1 },
      { id: "p-beta", name: "Beta", blocked: 1, blocking: 1 },
      { id: null, name: null, blocked: 1, blocking: 0 },
    ]);
    const identifiers = JSON.stringify(body);
    expect(identifiers).not.toContain("linear:MUD-14");
    expect(identifiers).not.toContain("kart-party#7");
    expect(identifiers).not.toContain("linear:MUD-15");
    expect(identifiers).not.toContain("linear:MUD-16");
  });

  it("filters to one agent or one project without dropping the other side of a block", () => {
    const byAgent = report(issues, edges, { agent: "grok" });
    expect(byAgent.agents.map((group) => group.agent)).toEqual(["grok"]);
    expect(byAgent.unassigned.blocked).toBe(0);
    expect(byAgent.totals).toEqual({ blocked: 2, blocking: 1 });
    expect(byAgent.agents[0]?.blockedTickets[0]?.blockedBy.some((party) => party.agent === "claude")).toBe(true);

    const byProject = report(issues, edges, { project: "Beta", projectIds: ["p-beta"] });
    expect(byProject.totals).toEqual({ blocked: 1, blocking: 1 });
    expect(byProject.agents.map((group) => group.agent)).toEqual(["grok"]);
    expect(byProject.agents[0]?.blockingTickets[0]?.blocks[0]?.identifier).toBe("linear:MUD-12");
    expect(byProject.projects).toEqual([{ id: "p-beta", name: "Beta", blocked: 1, blocking: 1 }]);

    const missed = report(issues, edges, { project: "missing", projectIds: [] });
    expect(missed.totals).toEqual({ blocked: 0, blocking: 0 });
    expect(missed.agents).toEqual([]);
  });

  it("keeps unassigned tickets out of the agent list when that filter is set", () => {
    const body = report(issues, edges, { agent: "unassigned" });
    expect(body.agents).toEqual([]);
    expect(body.unassigned.blockedTickets.map((ticket) => ticket.identifier)).toEqual(["linear:MUD-13"]);
    expect(body.totals.blocked).toBe(1);
  });
});

describe("buildBlockerPaths", () => {
  function row(partial: Partial<BlockerIssueInput> & Pick<BlockerIssueInput, "id" | "identifier">): BlockerIssueInput {
    return issue({ blocked: true, ...partial });
  }

  it("follows blocked-by links to the root and counts transitive unblocks", () => {
    const issues = [
      row({ id: "r", identifier: "linear:R", agent: "grok", blocked: false, title: "Root" }),
      row({ id: "a", identifier: "linear:A", agent: "muse", title: "Middle" }),
      row({ id: "b", identifier: "linear:B", agent: "dot", title: "Leaf" }),
      row({ id: "c", identifier: "linear:C", agent: "claude", title: "Other leaf" }),
    ];
    const edges = [
      { blockerId: "r", blockedId: "a" },
      { blockerId: "a", blockedId: "b" },
      { blockerId: "r", blockedId: "c" },
    ];
    const paths = buildBlockerPaths(issues, edges);
    expect(paths.roots.map((root) => [root.ticket.identifier, root.unblocks])).toEqual([["linear:R", 3]]);
    expect(paths.roots[0]?.tree.map((node) => node.ticket.identifier)).toEqual(["linear:A", "linear:C"]);
    expect(paths.roots[0]?.tree[0]?.children.map((node) => node.ticket.identifier)).toEqual(["linear:B"]);
    const leaf = paths.waiting.find((row) => row.ticket.identifier === "linear:B");
    expect(leaf?.paths).toEqual([
      {
        cycle: false,
        root: "linear:R",
        steps: [
          expect.objectContaining({ identifier: "linear:A", agent: "muse" }),
          expect.objectContaining({ identifier: "linear:R", agent: "grok", url: "https://example.test/linear:R" }),
        ],
      },
    ]);
  });

  it("flags a cycle and does not invent a root", () => {
    const issues = [
      row({ id: "a", identifier: "linear:A", agent: "grok" }),
      row({ id: "b", identifier: "linear:B", agent: "muse" }),
    ];
    const edges = [
      { blockerId: "b", blockedId: "a" },
      { blockerId: "a", blockedId: "b" },
    ];
    const paths = buildBlockerPaths(issues, edges);
    expect(paths.roots).toEqual([]);
    expect(paths.waiting).toHaveLength(2);
    expect(paths.waiting[0]?.paths[0]).toMatchObject({ cycle: true, root: null });
    const loop = paths.waiting[0]?.paths[0]?.steps.map((step) => step.identifier) ?? [];
    expect(loop[0]).not.toBe(loop[loop.length - 1]);
    expect(new Set(loop).size).toBe(loop.length);
  });

  it("ignores a completed blocker when choosing the root to work on", () => {
    const issues = [
      row({ id: "done", identifier: "linear:DONE", agent: "humza", blocked: false, stateType: "completed", stateName: "Done" }),
      row({ id: "open", identifier: "linear:OPEN", agent: "dot" }),
    ];
    const paths = buildBlockerPaths(issues, [{ blockerId: "done", blockedId: "open" }]);
    expect(paths.roots).toEqual([]);
    expect(paths.waiting[0]?.paths).toEqual([]);
  });

  it("keeps the other agent's root on a filtered report", () => {
    const body = report(
      [
        issue({ id: "r", identifier: "linear:R", agent: "muse", blocked: false }),
        issue({ id: "b", identifier: "linear:B", agent: "grok", blocked: true }),
      ],
      [{ blockerId: "r", blockedId: "b" }],
      { agent: "grok" },
    );
    expect(body.paths.roots).toEqual([]);
    expect(body.paths.waiting[0]?.paths[0]?.root).toBe("linear:R");
    expect(body.paths.waiting[0]?.paths[0]?.steps[0]?.agent).toBe("muse");
  });
});

describe("isOpenDashboardTicket", () => {
  it("matches project health plus the dashboard stats filter", () => {
    expect(isOpenDashboardTicket(issue({ id: "a", identifier: "linear:A" }))).toBe(true);
    expect(isOpenDashboardTicket(issue({ id: "a", identifier: "linear:A", stateType: "canceled" }))).toBe(false);
    expect(isOpenDashboardTicket(issue({ id: "a", identifier: "linear:A", stateType: null }))).toBe(true);
    expect(isOpenDashboardTicket(issue({ id: "a", identifier: "linear:A", kind: "pull_request" }))).toBe(false);
    expect(isOpenDashboardTicket(issue({ id: "a", identifier: "linear:A", countsInStats: false }))).toBe(false);
  });
});
