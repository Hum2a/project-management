import { describe, expect, it } from "vitest";
import { ANALYTICS_METRICS, analyticsMetric, projectCharts, sortLeaderboard, widenProjectIssues, type AnalyticsData } from "../src/analytics-api.ts";
import { computeAchievements } from "../src/achievements.ts";
import type { InsightIssue } from "../src/insights.ts";

const now = new Date("2026-12-16T12:00:00Z");
const issue = (id: string, agentKey: string, completedAt: string | null, extra: Partial<InsightIssue> = {}): InsightIssue =>
  widenProjectIssues([{
    id, identifier: id, displayId: id, title: id, stateName: completedAt ? "Done" : "In Progress",
    stateType: completedAt ? "completed" : "started", estimate: 2, projectId: "p1", blocked: false,
    createdAt: "2026-11-01T00:00:00Z", startedAt: "2026-11-02T00:00:00Z", completedAt, updatedAt: completedAt ?? "2026-12-01T00:00:00Z",
    deletedAt: null, agentKey, ...extra,
  }])[0]!;

const data: AnalyticsData = {
  issues: [
    issue("A-1", "muse", "2026-12-10T00:00:00Z"),
    issue("A-2", "grok", "2026-12-11T00:00:00Z"),
    issue("A-3", "muse", null),
  ],
  events: [],
  projects: [{ id: "p1", name: "One", state: "started", startDate: null, targetDate: null, archivedAt: null, updatedAt: null, url: null }],
  milestones: [],
  cycles: [],
  projectUpdates: [],
};

describe("analyticsMetric", () => {
  it.each(ANALYTICS_METRICS)("computes %s", (metric) => {
    const result = analyticsMetric(metric, data, {}, now);
    expect(result.ok).toBe(true);
  });

  it("rejects unknown metrics and bad params", () => {
    expect(analyticsMetric("nope", data, {}, now).ok).toBe(false);
    expect(analyticsMetric("leaderboard", data, { period: "decade" }, now).ok).toBe(false);
    expect(analyticsMetric("effort", data, { days: "-3" }, now).ok).toBe(false);
    expect(analyticsMetric("compare-periods", data, { aFrom: "2026-12-10", aTo: "2026-12-01" }, now).ok).toBe(false);
    expect(analyticsMetric("compare", data, { agents: "muse,ghost" }, now).ok).toBe(false);
  });

  it("leaderboard excludes an agent and sorts", () => {
    const result = analyticsMetric("leaderboard", data, { period: "all-time", excludeAgent: "grok" }, now);
    expect(result.ok && (result.value.rows as { agentKey: string }[]).map((row) => row.agentKey)).toEqual(["muse"]);
  });

  it("compare defaults to the first two known agents", () => {
    const result = analyticsMetric("compare", data, {}, now);
    expect(result.ok && result.value.agents).toEqual(["grok", "muse"]);
  });

  it("sortLeaderboard puts nulls last for lower-is-better columns", () => {
    const rows = [{ medianCycleMs: null }, { medianCycleMs: 5 }, { medianCycleMs: 1 }] as never[];
    expect(sortLeaderboard(rows, "medianCycleMs").map((row: { medianCycleMs: number | null }) => row.medianCycleMs)).toEqual([1, 5, null]);
  });
});

describe("projectCharts", () => {
  it("returns burndown, forecast and scope", () => {
    const result = projectCharts({ project: data.projects[0]!, issues: data.issues }, 1, { mode: "points" }, now);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(Object.keys(result.value)).toEqual(["projectId", "burndown", "forecast", "scope"]);
    expect(projectCharts({ project: data.projects[0]!, issues: [] }, 0, { windowWeeks: "1" }, now).ok).toBe(false);
  });
});

describe("computeAchievements", () => {
  it("unlocks workspace and agent achievements", () => {
    const list = computeAchievements(
      { totals: { completed: 120, blocked: 0, created: 130 }, streak: { longestDays: 8 } },
      [{ agentKey: "muse", done: 101, thisWeek: 11 }],
    );
    expect(list.filter((item) => item.unlockedAt).map((item) => item.id)).toEqual([
      "first-ship", "century", "streak-7", "clear-blocked", "agent-100-muse", "agent-hot-muse",
    ]);
  });
});
