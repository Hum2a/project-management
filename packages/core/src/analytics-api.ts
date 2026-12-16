/**
 * Server-side twins of every chart the web app computes in the browser
 * (Analytics tabs, Compare agents, project burndown / forecast / scope,
 * Achievements). The web and the API call the same functions, so an agent
 * hitting `/api/analytics/:metric` gets exactly what a person sees.
 */
import {
  agentSpecialisation,
  agentWorkload,
  allProjectHealth,
  burndownSeries,
  compareAgents,
  cycleAnalytics,
  effortByAgent,
  handoffMatrix,
  handoffsBetween,
  labelAnalytics,
  leaderboard,
  milestoneTimeline,
  monteCarloForecast,
  periodSummary,
  reworkByAgent,
  scopeChange,
  weeklyThroughput,
  type InsightCycle,
  type InsightEvent,
  type InsightIssue,
  type InsightMilestone,
  type InsightProject,
  type LeaderboardPeriod,
  type LeaderboardRow,
  type ProjectUpdateSummary,
} from "./insights.ts";

export interface AnalyticsData {
  issues: InsightIssue[];
  events: InsightEvent[];
  projects: InsightProject[];
  milestones: InsightMilestone[];
  cycles: InsightCycle[];
  projectUpdates: ProjectUpdateSummary[];
}

export const ANALYTICS_METRICS = [
  "leaderboard",
  "workload",
  "effort",
  "rework",
  "specialisation",
  "handoffs",
  "labels",
  "milestones",
  "cycles",
  "compare-periods",
  "health",
  "compare",
] as const;
export type AnalyticsMetric = (typeof ANALYTICS_METRICS)[number];

export const LEADERBOARD_PERIODS: readonly LeaderboardPeriod[] = ["this-week", "last-week", "this-month", "last-30-days", "all-time"];
export const LEADERBOARD_SORTS = ["completed", "points", "medianCycleMs", "reviewTurnaroundMs", "completionRate"] as const;
const LOWER_BETTER = new Set(["medianCycleMs", "reviewTurnaroundMs"]);

/** Query keys each metric reads; documented in the catalog. */
export const ANALYTICS_QUERY = [
  "period=leaderboard: this-week | last-week | this-month | last-30-days (default) | all-time",
  "sort=leaderboard: completed (default) | points | medianCycleMs | reviewTurnaroundMs | completionRate",
  "excludeAgent=leaderboard: agent key to hide (the UI's hide-humza toggle)",
  "days=effort / handoffs: look-back window in days (omit for all time; handoffs defaults to 90)",
  "project=effort / milestones: project id",
  "agent=milestones: agent key",
  "agents=compare: 2-4 comma-separated agent keys (defaults to the first two with work)",
  "aFrom=compare-periods: ISO date, period A start (default 30 days ago)",
  "aTo=compare-periods: ISO date, period A end inclusive (default today)",
  "bFrom=compare-periods: ISO date, period B start (default 60 days ago)",
  "bTo=compare-periods: ISO date, period B end inclusive (default 30 days ago)",
];

type Query = Record<string, string | undefined>;
export type AnalyticsResult = { ok: true; value: Record<string, unknown> } | { ok: false; status: 400 | 404; error: string };

const DAY = 86_400_000;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

function isoDay(now: Date, offsetDays: number): string {
  return new Date(now.getTime() + offsetDays * DAY).toISOString().slice(0, 10);
}

function days(raw: string | undefined, fallback: number | null): { ok: true; value: number | null } | { ok: false; error: string } {
  if (raw == null || raw === "") return { ok: true, value: fallback };
  if (raw === "all") return { ok: true, value: null };
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 3650) return { ok: false, error: "days must be an integer 1-3650 or all" };
  return { ok: true, value: n };
}

function dayRange(from: string, to: string): { fromMs: number; toMs: number } | null {
  if (!ISO_DAY.test(from) || !ISO_DAY.test(to)) return null;
  const fromMs = Date.parse(`${from}T00:00:00Z`);
  const toMs = Date.parse(`${to}T00:00:00Z`) + DAY;
  return Number.isFinite(fromMs) && Number.isFinite(toMs) && fromMs < toMs ? { fromMs, toMs } : null;
}

export function sortLeaderboard(rows: readonly LeaderboardRow[], sort: (typeof LEADERBOARD_SORTS)[number]): LeaderboardRow[] {
  const lower = LOWER_BETTER.has(sort);
  return [...rows].sort((a, b) => {
    const av = (a[sort] as number | null) ?? (lower ? Number.POSITIVE_INFINITY : -1);
    const bv = (b[sort] as number | null) ?? (lower ? Number.POSITIVE_INFINITY : -1);
    return lower ? av - bv : bv - av;
  });
}

/** Agents with any assigned issue, sorted — the Compare page's picker list. */
export function knownAgents(issues: readonly InsightIssue[]): string[] {
  return [...new Set(issues.map((issue) => issue.agentKey).filter((key): key is string => Boolean(key)))].sort();
}

export function analyticsMetric(metric: string, data: AnalyticsData, query: Query, now: Date): AnalyticsResult {
  if (!(ANALYTICS_METRICS as readonly string[]).includes(metric)) {
    return { ok: false, status: 404, error: `unknown metric "${metric}"; valid: ${ANALYTICS_METRICS.join(", ")}` };
  }
  switch (metric as AnalyticsMetric) {
    case "leaderboard": {
      const period = (query.period ?? "last-30-days") as LeaderboardPeriod;
      if (!LEADERBOARD_PERIODS.includes(period)) return { ok: false, status: 400, error: `period must be one of ${LEADERBOARD_PERIODS.join(", ")}` };
      const sort = (query.sort ?? "completed") as (typeof LEADERBOARD_SORTS)[number];
      if (!(LEADERBOARD_SORTS as readonly string[]).includes(sort)) return { ok: false, status: 400, error: `sort must be one of ${LEADERBOARD_SORTS.join(", ")}` };
      const exclude = query.excludeAgent?.toLowerCase();
      const rows = leaderboard(data.issues, data.events, period, now).filter((row) => !exclude || row.agentKey !== exclude);
      return { ok: true, value: { metric, period, sort, rows: sortLeaderboard(rows, sort) } };
    }
    case "workload":
      return { ok: true, value: { metric, rows: agentWorkload(data.issues, now) } };
    case "effort": {
      const window = days(query.days, null);
      if (!window.ok) return { ok: false, status: 400, error: window.error };
      const rows = effortByAgent(data.issues, {
        projectId: query.project || null,
        from: window.value == null ? null : now.getTime() - window.value * DAY,
      });
      return { ok: true, value: { metric, days: window.value, project: query.project || null, rows } };
    }
    case "rework":
      return { ok: true, value: { metric, rows: reworkByAgent(data.issues, data.events) } };
    case "specialisation":
      return { ok: true, value: { metric, rows: agentSpecialisation(data.issues) } };
    case "handoffs": {
      const window = days(query.days, 90);
      if (!window.ok) return { ok: false, status: 400, error: window.error };
      const matrix = handoffMatrix(data.events, { from: window.value == null ? null : now.getTime() - window.value * DAY, to: null });
      return { ok: true, value: { metric, days: window.value, ...matrix } };
    }
    case "labels":
      return { ok: true, value: { metric, ...labelAnalytics(data.issues) } };
    case "milestones":
      return {
        ok: true,
        value: {
          metric,
          rows: milestoneTimeline(data.milestones, data.issues, now, { projectId: query.project || null, agentKey: query.agent || null }),
        },
      };
    case "cycles":
      return { ok: true, value: { metric, rows: cycleAnalytics(data.cycles, data.issues) } };
    case "compare-periods": {
      const a = { from: query.aFrom ?? isoDay(now, -30), to: query.aTo ?? isoDay(now, 0) };
      const b = { from: query.bFrom ?? isoDay(now, -60), to: query.bTo ?? isoDay(now, -30) };
      const ra = dayRange(a.from, a.to);
      const rb = dayRange(b.from, b.to);
      if (!ra || !rb) return { ok: false, status: 400, error: "aFrom/aTo/bFrom/bTo must be YYYY-MM-DD with from <= to" };
      return {
        ok: true,
        value: {
          metric,
          a: { ...a, summary: periodSummary(data.issues, ra.fromMs, ra.toMs) },
          b: { ...b, summary: periodSummary(data.issues, rb.fromMs, rb.toMs) },
        },
      };
    }
    case "health":
      return { ok: true, value: { metric, rows: allProjectHealth(data.projects, data.issues, data.projectUpdates, now) } };
    case "compare": {
      const known = knownAgents(data.issues);
      const requested = (query.agents ?? "").split(",").map((key) => key.trim().toLowerCase()).filter(Boolean);
      const unknown = requested.filter((key) => !known.includes(key));
      if (unknown.length) return { ok: false, status: 400, error: `unknown agent(s): ${unknown.join(", ")}` };
      const selected = [...new Set(requested)].slice(0, 4);
      const agents = selected.length >= 2 ? selected : known.slice(0, 2);
      return {
        ok: true,
        value: { metric, agents, knownAgents: known, comparisons: compareAgents(data.issues, agents, now), handoffs: handoffsBetween(data.events, agents) },
      };
    }
  }
}

export interface ProjectChartData {
  project: InsightProject;
  issues: InsightIssue[];
}

/** Burndown, Monte Carlo forecast and scope change for one project (the Project page charts). */
export function projectCharts(
  data: ProjectChartData,
  remaining: number,
  query: Query,
  now: Date,
): AnalyticsResult {
  const mode = query.mode ?? "count";
  if (mode !== "count" && mode !== "points") return { ok: false, status: 400, error: "mode must be count or points" };
  const windowWeeks = query.windowWeeks == null ? 12 : Number(query.windowWeeks);
  if (!Number.isInteger(windowWeeks) || windowWeeks < 2 || windowWeeks > 52) return { ok: false, status: 400, error: "windowWeeks must be an integer 2-52" };
  const periodDays = query.periodDays == null ? 28 : Number(query.periodDays);
  if (!Number.isInteger(periodDays) || periodDays < 1 || periodDays > 365) return { ok: false, status: 400, error: "periodDays must be an integer 1-365" };
  const id = data.project.id;
  const throughput = weeklyThroughput(data.issues, id, now, windowWeeks);
  return {
    ok: true,
    value: {
      projectId: id,
      burndown: { mode, points: burndownSeries(data.issues, data.project, now, mode) },
      forecast: { windowWeeks, remaining, throughput, ...monteCarloForecast(throughput, remaining, now) },
      scope: { periodDays, ...scopeChange(data.issues, id, now, periodDays) },
    },
  };
}

/** Fill the fields the project-scoped insight rows omit (same as the web's toInsightIssues). */
export function widenProjectIssues(issues: readonly Partial<InsightIssue>[]): InsightIssue[] {
  return issues.map((issue) => ({
    priority: null,
    agentKey: null,
    projectName: null,
    milestoneId: null,
    milestoneName: null,
    cycleId: null,
    labels: [],
    pickedUpAt: null,
    canceledAt: null,
    archivedAt: null,
    url: null,
    parentId: null,
    ...issue,
  }) as InsightIssue);
}
