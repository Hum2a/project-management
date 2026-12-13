import { describe, expect, it } from "vitest";
import { leaderboard, londonMidnight, periodRange, type InsightIssue } from "../src/insights.ts";

function issue(partial: Partial<InsightIssue>): InsightIssue {
  return {
    id: Math.random().toString(36),
    identifier: null,
    displayId: null,
    title: null,
    stateName: null,
    stateType: null,
    priority: null,
    estimate: null,
    agentKey: null,
    projectId: null,
    projectName: null,
    milestoneId: null,
    milestoneName: null,
    cycleId: null,
    labels: [],
    blocked: false,
    createdAt: null,
    startedAt: null,
    pickedUpAt: null,
    completedAt: null,
    canceledAt: null,
    archivedAt: null,
    deletedAt: null,
    updatedAt: null,
    url: null,
    parentId: null,
    ...partial,
  };
}

describe("periodRange", () => {
  it("uses Europe/London Mondays", () => {
    // Sunday 2026-12-13 22:00 UTC is still Sunday in London; week started Mon 7th.
    const range = periodRange("this-week", new Date("2026-12-13T22:00:00Z"));
    expect(range.from).toBe(londonMidnight(2026, 12, 7));
    expect(range.prevFrom).toBe(londonMidnight(2026, 11, 30));
  });
});

describe("leaderboard", () => {
  const now = new Date("2026-12-13T12:00:00Z");
  const issues = [
    issue({ id: "a", agentKey: "muse", stateType: "completed", estimate: 3, pickedUpAt: "2026-12-10T00:00:00Z", completedAt: "2026-12-11T00:00:00Z" }),
    issue({ id: "b", agentKey: "muse", stateType: "completed", estimate: 2, pickedUpAt: "2026-12-11T00:00:00Z", completedAt: "2026-12-12T00:00:00Z" }),
    issue({ id: "c", agentKey: "muse", stateType: "canceled", canceledAt: "2026-12-12T00:00:00Z" }),
    issue({ id: "d", agentKey: "grok", stateType: "completed", completedAt: "2026-11-01T00:00:00Z" }),
    issue({ id: "e", agentKey: "humza", stateType: "completed", completedAt: "2026-12-12T00:00:00Z" }),
  ];
  const events = [
    { issueId: "a", eventType: "state_changed", occurredAt: "2026-12-10T12:00:00Z", payload: { to: { name: "In Review" } } },
    { issueId: "a", eventType: "state_changed", occurredAt: "2026-12-11T00:00:00Z", payload: { to: { name: "Done" } } },
  ];

  it("ranks by completions with points, cycle, turnaround and rate", () => {
    const rows = leaderboard(issues, events, "last-30-days", now);
    expect(rows[0]?.agentKey).toBe("muse");
    expect(rows[0]?.completed).toBe(2);
    expect(rows[0]?.points).toBe(5);
    expect(rows[0]?.medianCycleMs).toBe(86_400_000);
    expect(rows[0]?.reviewTurnaroundMs).toBe(12 * 3_600_000);
    expect(rows[0]?.completionRate).toBeCloseTo(2 / 3);
    expect(rows[0]?.sparkline).toHaveLength(8);
    expect(rows.find((row) => row.agentKey === "humza")?.rank).toBe(2);
  });

  it("excludes out-of-period completions", () => {
    const rows = leaderboard(issues, events, "this-week", now);
    expect(rows.find((row) => row.agentKey === "grok")?.completed).toBe(0);
  });
});

import { compareAgents, handoffsBetween } from "../src/insights.ts";

describe("compareAgents", () => {
  it("aligns throughput, buckets, mix and hours", () => {
    const rows = compareAgents(
      [
        issue({ id: "x", agentKey: "muse", stateType: "completed", projectName: "Alpha", estimate: 2, pickedUpAt: "2026-12-11T00:00:00Z", completedAt: "2026-12-11T12:00:00Z" }),
        issue({ id: "y", agentKey: "grok", stateType: "started" }),
      ],
      ["muse", "grok"],
      new Date("2026-12-13T12:00:00Z"),
    );
    expect(rows[0]?.completed).toBe(1);
    expect(rows[0]?.throughput).toHaveLength(12);
    expect(rows[0]?.cycleBuckets.find((bucket) => bucket.label === "4–24h")?.count).toBe(1);
    expect(rows[0]?.projectMix).toEqual([{ projectName: "Alpha", done: 1 }]);
    expect(rows[0]?.byHour[12]).toBe(1);
    expect(rows[1]?.wip).toBe(1);
  });

  it("counts handoffs only between selected agents", () => {
    const result = handoffsBetween(
      [
        { issueId: "x", eventType: "agent_changed", occurredAt: "2026-12-01T00:00:00Z", payload: { from: "grok", to: "muse" } },
        { issueId: "y", eventType: "agent_changed", occurredAt: "2026-12-01T00:00:00Z", payload: { from: "dot", to: "muse" } },
      ],
      ["grok", "muse"],
    );
    expect(result).toEqual([{ from: "grok", to: "muse", count: 1, issueIds: ["x"] }]);
  });
});

import { projectHealth } from "../src/insights.ts";

describe("projectHealth", () => {
  const now = new Date("2026-12-13T12:00:00Z");
  const project = { id: "p1", name: "Alpha", state: "started", startDate: null, targetDate: "2026-12-20", archivedAt: null, updatedAt: null, url: null };
  it("flags stale, blocked, passed-target projects with reasons", () => {
    const health = projectHealth(
      { ...project, targetDate: "2026-12-01" },
      [
        issue({ id: "1", projectId: "p1", stateType: "started", stateName: "In Progress", blocked: true, updatedAt: "2026-11-01T00:00:00Z", startedAt: "2026-11-01T00:00:00Z", createdAt: "2026-11-01T00:00:00Z" }),
        issue({ id: "2", projectId: "p1", stateType: "unstarted", createdAt: "2026-11-01T00:00:00Z" }),
      ],
      [{ projectId: "p1", health: "atRisk", createdAt: "2026-12-10T00:00:00Z" }],
      now,
    );
    expect(health.level).toBe("off-track");
    expect(health.reasons.join(" ")).toMatch(/stale/);
    expect(health.reasons.join(" ")).toMatch(/blocked/);
    expect(health.reasons.join(" ")).toMatch(/passed/);
  });
  it("is on track with recent completions and no open risk", () => {
    const health = projectHealth(
      project,
      [
        issue({ id: "1", projectId: "p1", stateType: "completed", completedAt: "2026-12-10T00:00:00Z", createdAt: "2026-11-01T00:00:00Z" }),
        issue({ id: "2", projectId: "p1", stateType: "unstarted", createdAt: "2026-11-01T00:00:00Z" }),
      ],
      [],
      now,
    );
    expect(health.level).toBe("on-track");
    expect(health.score).toBeGreaterThanOrEqual(75);
  });
});

import { handoffMatrix } from "../src/insights.ts";

describe("handoffMatrix", () => {
  it("weights directed handoffs and respects the range", () => {
    const events = [
      { issueId: "1", eventType: "agent_changed", occurredAt: "2026-12-10T00:00:00Z", payload: { from: "grok", to: "muse" } },
      { issueId: "2", eventType: "agent_changed", occurredAt: "2026-12-11T00:00:00Z", payload: { from: "grok", to: "muse" } },
      { issueId: "3", eventType: "agent_changed", occurredAt: "2026-01-01T00:00:00Z", payload: { from: "muse", to: "grok" } },
    ];
    const all = handoffMatrix(events);
    expect(all.agents).toEqual(["grok", "muse"]);
    expect(all.cells[0]).toMatchObject({ from: "grok", to: "muse", count: 2 });
    const recent = handoffMatrix(events, { from: Date.parse("2026-12-01T00:00:00Z"), to: null });
    expect(recent.cells).toHaveLength(1);
  });
});

import { reworkByAgent } from "../src/insights.ts";

describe("reworkByAgent", () => {
  it("counts bounces, reopens and post-review agent changes once per issue", () => {
    const rows = reworkByAgent(
      [
        issue({ id: "1", agentKey: "muse", stateType: "completed" }),
        issue({ id: "2", agentKey: "muse", stateType: "completed" }),
      ],
      [
        { issueId: "1", eventType: "state_changed", occurredAt: "2026-12-01T00:00:00Z", payload: { from: { name: "In Progress", type: "started" }, to: { name: "In Review", type: "started" } } },
        { issueId: "1", eventType: "state_changed", occurredAt: "2026-12-02T00:00:00Z", payload: { from: { name: "In Review", type: "started" }, to: { name: "In Progress", type: "started" } } },
        { issueId: "1", eventType: "agent_changed", occurredAt: "2026-12-03T00:00:00Z", payload: { from: "grok", to: "muse" } },
        { issueId: "2", eventType: "state_changed", occurredAt: "2026-12-04T00:00:00Z", payload: { from: { name: "Done", type: "completed" }, to: { name: "In Progress", type: "started" } } },
      ],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ agentKey: "muse", reworkIssues: 2, reviewBounces: 1, reopens: 1, agentChangesAfterReview: 1 });
    expect(rows[0]?.reworkRate).toBe(1);
  });
});

import { effortByAgent } from "../src/insights.ts";

describe("effortByAgent", () => {
  it("totals points, cycle per point, priorities and gaps", () => {
    const rows = effortByAgent([
      issue({ id: "1", agentKey: "muse", stateType: "completed", estimate: 2, priority: 1, projectId: "p1", pickedUpAt: "2026-12-10T00:00:00Z", completedAt: "2026-12-12T00:00:00Z" }),
      issue({ id: "2", agentKey: "muse", stateType: "completed", estimate: null, priority: null, projectId: "p1", completedAt: "2026-12-12T00:00:00Z" }),
      issue({ id: "3", agentKey: "grok", stateType: "completed", estimate: 5, projectId: "p2", completedAt: "2026-12-12T00:00:00Z" }),
    ], { projectId: "p1" });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ completed: 2, points: 2, unestimated: 1, medianCyclePerPointMs: 86_400_000 });
    expect(rows[0]?.byPriority).toEqual([
      { priority: 1, label: "P1", count: 1 },
      { priority: null, label: "None", count: 1 },
    ]);
  });
});

import { burndownSeries } from "../src/insights.ts";

describe("burndownSeries", () => {
  it("tracks remaining, scope growth and the ideal line", () => {
    const points = burndownSeries(
      [
        issue({ id: "1", projectId: "p1", estimate: 3, createdAt: "2026-11-02T00:00:00Z", completedAt: "2026-12-08T00:00:00Z", stateType: "completed" }),
        issue({ id: "2", projectId: "p1", estimate: 2, createdAt: "2026-12-09T00:00:00Z", stateType: "unstarted" }),
      ],
      { id: "p1", name: "Alpha", state: null, startDate: "2026-11-02", targetDate: "2026-12-28", archivedAt: null, updatedAt: null, url: null },
      new Date("2026-12-13T12:00:00Z"),
      "points",
      4,
    );
    const last = points[points.length - 1]!;
    expect(last.scope).toBe(5);
    expect(last.completed).toBe(3);
    expect(last.remaining).toBe(2);
    expect(last.ideal).not.toBeNull();
  });
});

import { monteCarloForecast } from "../src/insights.ts";

describe("monteCarloForecast", () => {
  const now = new Date("2026-12-13T12:00:00Z");
  it("produces ordered confidence dates from throughput history", () => {
    const forecast = monteCarloForecast([2, 3, 1, 4, 2, 3, 0, 2], 10, now, { seed: 7 });
    expect(forecast.p50).not.toBeNull();
    expect(forecast.p50! <= forecast.p85!).toBe(true);
    expect(forecast.p85! <= forecast.p95!).toBe(true);
    expect(forecast.histogram.reduce((sum, bucket) => sum + bucket.count, 0)).toBe(2000);
  });
  it("falls back honestly with too little history", () => {
    const forecast = monteCarloForecast([0, 1], 10, now);
    expect(forecast.p50).toBeNull();
    expect(forecast.note).toMatch(/Too little/);
  });
});

import { scopeChange } from "../src/insights.ts";

describe("scopeChange", () => {
  it("reports weekly added vs completed and period additions", () => {
    const result = scopeChange(
      [
        issue({ id: "1", projectId: "p1", createdAt: "2026-12-10T00:00:00Z", completedAt: "2026-12-11T00:00:00Z", stateType: "completed" }),
        issue({ id: "2", projectId: "p1", createdAt: "2026-12-12T00:00:00Z", stateType: "unstarted" }),
        issue({ id: "3", projectId: "p1", createdAt: "2026-01-01T00:00:00Z", stateType: "unstarted" }),
      ],
      "p1",
      new Date("2026-12-13T12:00:00Z"),
      28,
      2,
    );
    expect(result.addedInPeriod.map((row) => row.id)).toEqual(["2", "1"]);
    expect(result.netSinceStart).toBe(2);
    expect(result.weeks[result.weeks.length - 1]).toMatchObject({ added: 2, completed: 1, net: 1 });
  });
});

import { milestoneTimeline } from "../src/insights.ts";

describe("milestoneTimeline", () => {
  it("orders by target date with progress and overdue flags", () => {
    const rows = milestoneTimeline(
      [
        { id: "m2", projectId: "p1", projectName: "Alpha", name: "Later", targetDate: "2027-01-01" },
        { id: "m1", projectId: "p1", projectName: "Alpha", name: "Soon", targetDate: "2026-12-01" },
      ],
      [
        issue({ id: "1", milestoneId: "m1", agentKey: "muse", stateType: "completed" }),
        issue({ id: "2", milestoneId: "m1", agentKey: "grok", stateType: "started" }),
      ],
      new Date("2026-12-13T12:00:00Z"),
    );
    expect(rows.map((row) => row.id)).toEqual(["m1", "m2"]);
    expect(rows[0]).toMatchObject({ total: 2, completed: 1, overdue: true, agents: ["grok", "muse"] });
    expect(milestoneTimeline([], [], new Date(), { agentKey: "muse" })).toEqual([]);
  });
});

import { agentStreaks, completionHeatmap } from "../src/insights.ts";

describe("heatmap and streaks", () => {
  const issues = [
    issue({ id: "1", agentKey: "muse", stateType: "completed", completedAt: "2026-12-11T12:00:00Z" }),
    issue({ id: "2", agentKey: "muse", stateType: "completed", completedAt: "2026-12-12T12:00:00Z" }),
    issue({ id: "3", agentKey: "grok", stateType: "completed", completedAt: "2026-12-12T13:00:00Z" }),
    issue({ id: "4", agentKey: "grok", stateType: "completed", completedAt: "2026-12-13T09:00:00Z" }),
  ];
  it("counts completions per London day", () => {
    expect(completionHeatmap(issues)).toEqual([
      { date: "2026-12-11", count: 1 },
      { date: "2026-12-12", count: 2 },
      { date: "2026-12-13", count: 1 },
    ]);
  });
  it("reports workspace and per-agent streaks", () => {
    const rows = agentStreaks(issues, new Date("2026-12-13T12:00:00Z"));
    expect(rows[0]).toMatchObject({ agentKey: null, currentDays: 3, longestDays: 3 });
    expect(rows.find((row) => row.agentKey === "muse")).toMatchObject({ currentDays: 2, longestDays: 2 });
  });
});

import { agingWip } from "../src/insights.ts";

describe("agingWip", () => {
  it("ages started issues and flags stale ones", () => {
    const rows = agingWip(
      [
        issue({ id: "1", agentKey: "muse", stateType: "started", stateName: "In Progress", pickedUpAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z" }),
        issue({ id: "2", agentKey: "grok", stateType: "started", stateName: "In Review", startedAt: "2026-12-12T00:00:00Z", updatedAt: "2026-12-12T00:00:00Z" }),
        issue({ id: "3", agentKey: "grok", stateType: "completed", completedAt: "2026-12-12T00:00:00Z" }),
      ],
      new Date("2026-12-13T00:00:00Z"),
    );
    expect(rows).toHaveLength(2);
    expect(rows[0]?.issue.id).toBe("1");
    expect(rows[0]?.stale).toBe(true);
    expect(rows[1]?.stale).toBe(false);
  });
});

import { periodSummary } from "../src/insights.ts";

describe("periodSummary", () => {
  it("summarises a window", () => {
    const summary = periodSummary(
      [
        issue({ id: "1", agentKey: "muse", projectName: "Alpha", stateType: "completed", createdAt: "2026-12-01T00:00:00Z", pickedUpAt: "2026-12-02T00:00:00Z", completedAt: "2026-12-04T00:00:00Z" }),
        issue({ id: "2", agentKey: "grok", projectName: "Alpha", stateType: "completed", createdAt: "2026-11-01T00:00:00Z", completedAt: "2026-12-05T00:00:00Z" }),
      ],
      Date.parse("2026-12-01T00:00:00Z"),
      Date.parse("2026-12-31T00:00:00Z"),
    );
    expect(summary).toMatchObject({ created: 1, completed: 2, activeAgents: 2, medianCycleMs: 2 * 86_400_000 });
    expect(summary.topProjects).toEqual([{ projectName: "Alpha", completed: 2 }]);
  });
});

import { agentSpecialisation } from "../src/insights.ts";

describe("agentSpecialisation", () => {
  it("mixes completed work by project and type label", () => {
    const rows = agentSpecialisation([
      issue({ id: "1", agentKey: "muse", stateType: "completed", projectName: "Alpha", labels: ["Bug", "agent:muse"] }),
      issue({ id: "2", agentKey: "muse", stateType: "completed", projectName: "Alpha", labels: ["Feature"] }),
      issue({ id: "3", agentKey: "muse", stateType: "completed", projectName: "Beta", labels: [] }),
    ]);
    expect(rows[0]?.byProject[0]).toMatchObject({ name: "Alpha", count: 2 });
    expect(rows[0]?.byLabel.map((row) => row.name).sort()).toEqual(["Bug", "Feature", "Unlabelled"]);
  });
});

import { agentWorkload } from "../src/insights.ts";

describe("agentWorkload", () => {
  it("flags idle agents with queued work", () => {
    const rows = agentWorkload(
      [
        issue({ id: "1", agentKey: "muse", stateType: "unstarted" }),
        issue({ id: "2", agentKey: "muse", stateType: "completed", completedAt: "2026-12-10T00:00:00Z" }),
        issue({ id: "3", agentKey: "grok", stateType: "started" }),
      ],
      new Date("2026-12-13T00:00:00Z"),
    );
    expect(rows[0]).toMatchObject({ agentKey: "muse", wip: 0, queued: 1, daysSinceLastCompletion: 3, idleWithQueue: true });
    expect(rows[1]).toMatchObject({ agentKey: "grok", wip: 1, idleWithQueue: false });
  });
});

import { labelAnalytics } from "../src/insights.ts";

describe("labelAnalytics", () => {
  it("breaks completions down by type label, month, project and agent", () => {
    const result = labelAnalytics([
      issue({ id: "1", agentKey: "muse", projectName: "Alpha", stateType: "completed", labels: ["Bug"], completedAt: "2026-12-01T00:00:00Z" }),
      issue({ id: "2", agentKey: "muse", projectName: "Alpha", stateType: "completed", labels: ["polish"], completedAt: "2026-12-02T00:00:00Z" }),
      issue({ id: "3", agentKey: "grok", projectName: "Beta", stateType: "completed", labels: [], completedAt: "2026-11-02T00:00:00Z" }),
    ]);
    expect(result.totals).toContainEqual({ label: "Bug", count: 1 });
    expect(result.byMonth.map((row) => row.month)).toEqual(["2026-11", "2026-12"]);
    expect(result.byProject[0]).toMatchObject({ projectName: "Alpha" });
    expect(result.byAgent[0]?.counts).toMatchObject({ Bug: 1, polish: 1 });
  });
});

import { cycleAnalytics } from "../src/insights.ts";

describe("cycleAnalytics", () => {
  it("reports planned vs completed per cycle", () => {
    const rows = cycleAnalytics(
      [{ id: "c1", name: "Cycle 1", number: 1, startsAt: "2026-12-01T00:00:00Z", endsAt: "2026-12-14T00:00:00Z", completedAt: null }],
      [
        issue({ id: "1", cycleId: "c1", stateType: "completed" }),
        issue({ id: "2", cycleId: "c1", stateType: "started" }),
        issue({ id: "3", cycleId: null, stateType: "completed" }),
      ],
    );
    expect(rows[0]).toMatchObject({ planned: 2, completed: 1, completionRate: 0.5 });
    expect(cycleAnalytics([], [])).toEqual([]);
  });
});

import { workspaceAt } from "../src/insights.ts";

describe("workspaceAt", () => {
  it("reconstructs states at a moment from events", () => {
    const snapshot = workspaceAt(
      [
        issue({ id: "1", agentKey: "muse", createdAt: "2026-12-01T00:00:00Z", stateType: "completed", completedAt: "2026-12-10T00:00:00Z" }),
        issue({ id: "2", agentKey: "grok", createdAt: "2026-12-05T00:00:00Z", stateType: "started", startedAt: "2026-12-06T00:00:00Z" }),
        issue({ id: "3", agentKey: "grok", createdAt: "2026-12-20T00:00:00Z", stateType: "unstarted" }),
      ],
      [
        { issueId: "1", eventType: "state_changed", occurredAt: "2026-12-03T00:00:00Z", payload: { to: { name: "In Progress", type: "started" } } },
        { issueId: "1", eventType: "agent_changed", occurredAt: "2026-12-03T00:00:00Z", payload: { from: null, to: "muse" } },
      ],
      Date.parse("2026-12-07T00:00:00Z"),
    );
    expect(snapshot.total).toBe(2);
    expect(snapshot.byStateType).toEqual({ started: 2 });
    expect(snapshot.beforeHistory).toBe(false);
    const early = workspaceAt([], [], Date.parse("2020-01-01T00:00:00Z"));
    expect(early.beforeHistory).toBe(true);
  });
});
