/**
 * Shared insight maths over lightweight issue/event summaries.
 * The worker serves these rows from /api/insights; the web app and tests
 * compute leaderboard/analytics views from them without a database.
 */

export interface InsightIssue {
  id: string;
  identifier: string | null;
  displayId: string | null;
  title: string | null;
  stateName: string | null;
  stateType: string | null;
  priority: number | null;
  estimate: number | null;
  agentKey: string | null;
  projectId: string | null;
  projectName: string | null;
  milestoneId: string | null;
  milestoneName: string | null;
  cycleId: string | null;
  labels: string[];
  blocked: boolean;
  createdAt: string | null;
  startedAt: string | null;
  pickedUpAt: string | null;
  completedAt: string | null;
  canceledAt: string | null;
  archivedAt: string | null;
  deletedAt: string | null;
  updatedAt: string | null;
  url: string | null;
  parentId: string | null;
}

export interface InsightEvent {
  issueId: string | null;
  eventType: string;
  occurredAt: string;
  payload: unknown;
}

export interface InsightProject {
  id: string;
  name: string | null;
  state: string | null;
  startDate: string | null;
  targetDate: string | null;
  archivedAt: string | null;
  updatedAt: string | null;
  url: string | null;
}

export interface InsightMilestone {
  id: string;
  projectId: string | null;
  projectName: string | null;
  name: string | null;
  targetDate: string | null;
}

export interface InsightCycle {
  id: string;
  name: string | null;
  number: number | null;
  startsAt: string | null;
  endsAt: string | null;
  completedAt: string | null;
}

export function ts(value: string | null | undefined): number | null {
  if (!value) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function medianOf(values: readonly number[]): number | null {
  const sorted = [...values].filter(Number.isFinite).sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

export function percentileOf(values: readonly number[], p: number): number | null {
  const sorted = [...values].filter(Number.isFinite).sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[index]!;
}

/* ---- Europe/London calendar periods ---- */

const LONDON = "Europe/London";

function londonParts(date: Date): { y: number; m: number; d: number; dow: number } {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: LONDON,
    year: "numeric",
    month: "numeric",
    day: "numeric",
    weekday: "short",
  }).formatToParts(date);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  const dowMap: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };
  return {
    y: Number(get("year")),
    m: Number(get("month")),
    d: Number(get("day")),
    dow: dowMap[get("weekday")] ?? 1,
  };
}

/** UTC instant of midnight Europe/London on the given London calendar date. */
export function londonMidnight(y: number, m: number, d: number): number {
  let guess = Date.UTC(y, m - 1, d);
  for (let i = 0; i < 3; i += 1) {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: LONDON,
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
      hour12: false,
    }).formatToParts(new Date(guess));
    const get = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? 0);
    const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour") % 24, get("minute"), get("second"));
    const target = Date.UTC(y, m - 1, d);
    const diff = target - asUtc;
    if (diff === 0) break;
    guess += diff;
  }
  return guess;
}

function addLondonDays(y: number, m: number, d: number, days: number): { y: number; m: number; d: number } {
  const date = new Date(Date.UTC(y, m - 1, d + days));
  return { y: date.getUTCFullYear(), m: date.getUTCMonth() + 1, d: date.getUTCDate() };
}

export type LeaderboardPeriod = "this-week" | "last-week" | "this-month" | "last-30-days" | "all-time";

export interface PeriodRange {
  from: number | null;
  to: number | null;
  prevFrom: number | null;
  prevTo: number | null;
}

export function periodRange(period: LeaderboardPeriod, now: Date): PeriodRange {
  const { y, m, d, dow } = londonParts(now);
  const today = londonMidnight(y, m, d);
  if (period === "all-time") return { from: null, to: null, prevFrom: null, prevTo: null };
  if (period === "last-30-days") {
    return { from: today - 29 * 86_400_000, to: null, prevFrom: today - 59 * 86_400_000, prevTo: today - 29 * 86_400_000 };
  }
  if (period === "this-month") {
    const from = londonMidnight(y, m, 1);
    const prev = addLondonDays(y, m, 1, -1);
    return { from, to: null, prevFrom: londonMidnight(prev.y, prev.m, 1), prevTo: from };
  }
  const monday = addLondonDays(y, m, d, -(dow - 1));
  const weekStart = londonMidnight(monday.y, monday.m, monday.d);
  if (period === "this-week") {
    return { from: weekStart, to: null, prevFrom: weekStart - 7 * 86_400_000, prevTo: weekStart };
  }
  return {
    from: weekStart - 7 * 86_400_000,
    to: weekStart,
    prevFrom: weekStart - 14 * 86_400_000,
    prevTo: weekStart - 7 * 86_400_000,
  };
}

function inRange(value: number | null, from: number | null, to: number | null): boolean {
  if (value == null) return false;
  if (from != null && value < from) return false;
  if (to != null && value >= to) return false;
  return true;
}

export interface LeaderboardRow {
  agentKey: string;
  completed: number;
  points: number;
  medianCycleMs: number | null;
  reviewTurnaroundMs: number | null;
  /** completed / (completed + canceled) in the period, null when neither. */
  completionRate: number | null;
  rank: number;
  /** Previous-period rank minus current rank (positive = climbed). */
  rankChange: number | null;
  sparkline: number[];
}

function reviewDurations(
  issues: readonly InsightIssue[],
  events: readonly InsightEvent[],
): Map<string, { agentKey: string; endedAt: number; ms: number }[]> {
  const agentByIssue = new Map(issues.map((issue) => [issue.id, issue.agentKey]));
  const byIssue = new Map<string, InsightEvent[]>();
  for (const event of events) {
    if (event.eventType !== "state_changed" || !event.issueId) continue;
    const list = byIssue.get(event.issueId) ?? [];
    list.push(event);
    byIssue.set(event.issueId, list);
  }
  const result = new Map<string, { agentKey: string; endedAt: number; ms: number }[]>();
  for (const [issueId, list] of byIssue) {
    const agentKey = agentByIssue.get(issueId);
    if (!agentKey) continue;
    const sorted = [...list].sort((a, b) => a.occurredAt.localeCompare(b.occurredAt));
    let reviewStart: number | null = null;
    for (const event of sorted) {
      const payload = (event.payload ?? {}) as { to?: { name?: string | null } | null };
      const toName = payload.to?.name ?? "";
      const at = ts(event.occurredAt);
      if (at == null) continue;
      if (/review/i.test(toName)) {
        reviewStart = at;
      } else if (reviewStart != null) {
        const rows = result.get(agentKey) ?? [];
        rows.push({ agentKey, endedAt: at, ms: at - reviewStart });
        result.set(agentKey, rows);
        reviewStart = null;
      }
    }
  }
  return result;
}

export function leaderboard(
  issues: readonly InsightIssue[],
  events: readonly InsightEvent[],
  period: LeaderboardPeriod,
  now: Date,
): LeaderboardRow[] {
  const range = periodRange(period, now);
  const live = issues.filter((issue) => !issue.deletedAt && issue.agentKey);
  const reviews = reviewDurations(live, events);
  const agents = [...new Set(live.map((issue) => issue.agentKey!))];

  const completedIn = (agentKey: string, from: number | null, to: number | null) =>
    live.filter(
      (issue) =>
        issue.agentKey === agentKey &&
        issue.stateType === "completed" &&
        inRange(ts(issue.completedAt), from, to),
    );

  const prevRanks = new Map<string, number>();
  if (period !== "all-time") {
    const prev = agents
      .map((agentKey) => ({ agentKey, done: completedIn(agentKey, range.prevFrom, range.prevTo).length }))
      .sort((a, b) => b.done - a.done || a.agentKey.localeCompare(b.agentKey));
    prev.forEach((row, index) => prevRanks.set(row.agentKey, index + 1));
  }

  const monday = (() => {
    const { y, m, d, dow } = londonParts(now);
    const start = addLondonDays(y, m, d, -(dow - 1));
    return londonMidnight(start.y, start.m, start.d);
  })();

  const rows = agents.map((agentKey) => {
    const done = completedIn(agentKey, range.from, range.to);
    const canceled = live.filter(
      (issue) =>
        issue.agentKey === agentKey &&
        issue.stateType === "canceled" &&
        inRange(ts(issue.canceledAt) ?? ts(issue.updatedAt), range.from, range.to),
    ).length;
    const cycles = done
      .map((issue) => {
        const picked = ts(issue.pickedUpAt);
        const completed = ts(issue.completedAt);
        return picked != null && completed != null && completed >= picked ? completed - picked : null;
      })
      .filter((value): value is number => value != null);
    const turnaround = (reviews.get(agentKey) ?? [])
      .filter((row) => inRange(row.endedAt, range.from, range.to))
      .map((row) => row.ms);
    const sparkline = Array.from({ length: 8 }, (_, index) => {
      const from = monday - (7 - index) * 7 * 86_400_000;
      return completedIn(agentKey, from, from + 7 * 86_400_000).length;
    });
    return {
      agentKey,
      completed: done.length,
      points: done.reduce((sum, issue) => sum + (issue.estimate ?? 0), 0),
      medianCycleMs: medianOf(cycles),
      reviewTurnaroundMs: medianOf(turnaround),
      completionRate: done.length + canceled > 0 ? done.length / (done.length + canceled) : null,
      rank: 0,
      rankChange: null as number | null,
      sparkline,
    };
  });

  rows.sort((a, b) => b.completed - a.completed || b.points - a.points || a.agentKey.localeCompare(b.agentKey));
  rows.forEach((row, index) => {
    row.rank = index + 1;
    const prev = prevRanks.get(row.agentKey);
    row.rankChange = prev == null ? null : prev - row.rank;
  });
  return rows;
}

/* ---- Agent comparison (#28) ---- */

export interface AgentComparison {
  agentKey: string;
  completed: number;
  points: number;
  wip: number;
  medianCycleMs: number | null;
  /** Weekly completions, oldest first, aligned across agents. */
  throughput: { weekStart: number; done: number }[];
  /** Cycle-time histogram buckets (hours). */
  cycleBuckets: { label: string; count: number }[];
  projectMix: { projectName: string; done: number }[];
  /** Completions by Europe/London hour of day, 0-23. */
  byHour: number[];
}

const CYCLE_BUCKET_EDGES: { label: string; maxMs: number }[] = [
  { label: "<1h", maxMs: 3_600_000 },
  { label: "1–4h", maxMs: 4 * 3_600_000 },
  { label: "4–24h", maxMs: 24 * 3_600_000 },
  { label: "1–3d", maxMs: 3 * 86_400_000 },
  { label: "3–7d", maxMs: 7 * 86_400_000 },
  { label: ">7d", maxMs: Number.POSITIVE_INFINITY },
];

export function londonHourOf(epochMs: number): number {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: LONDON,
    hour: "numeric",
    hour12: false,
  }).formatToParts(new Date(epochMs));
  return Number(parts.find((part) => part.type === "hour")?.value ?? 0) % 24;
}

export function compareAgents(
  issues: readonly InsightIssue[],
  agentKeys: readonly string[],
  now: Date,
  weeks = 12,
): AgentComparison[] {
  const { y, m, d, dow } = londonParts(now);
  const monday = addLondonDays(y, m, d, -(dow - 1));
  const thisWeek = londonMidnight(monday.y, monday.m, monday.d);
  const weekStarts = Array.from({ length: weeks }, (_, i) => thisWeek - (weeks - 1 - i) * 7 * 86_400_000);
  return agentKeys.map((agentKey) => {
    const mine = issues.filter((issue) => issue.agentKey === agentKey && !issue.deletedAt);
    const done = mine.filter((issue) => issue.stateType === "completed" && ts(issue.completedAt) != null);
    const cycles = done
      .map((issue) => {
        const picked = ts(issue.pickedUpAt);
        const completed = ts(issue.completedAt);
        return picked != null && completed != null && completed >= picked ? completed - picked : null;
      })
      .filter((value): value is number => value != null);
    const projects = new Map<string, number>();
    for (const issue of done) {
      const name = issue.projectName ?? "No project";
      projects.set(name, (projects.get(name) ?? 0) + 1);
    }
    const byHour = Array.from({ length: 24 }, () => 0);
    for (const issue of done) {
      const at = ts(issue.completedAt);
      if (at != null) byHour[londonHourOf(at)] = (byHour[londonHourOf(at)] ?? 0) + 1;
    }
    return {
      agentKey,
      completed: done.length,
      points: done.reduce((sum, issue) => sum + (issue.estimate ?? 0), 0),
      wip: mine.filter((issue) => issue.stateType === "started").length,
      medianCycleMs: medianOf(cycles),
      throughput: weekStarts.map((weekStart) => ({
        weekStart,
        done: done.filter((issue) => {
          const at = ts(issue.completedAt);
          return at != null && at >= weekStart && at < weekStart + 7 * 86_400_000;
        }).length,
      })),
      cycleBuckets: CYCLE_BUCKET_EDGES.map((edge, index) => ({
        label: edge.label,
        count: cycles.filter(
          (ms) => ms < edge.maxMs && (index === 0 || ms >= CYCLE_BUCKET_EDGES[index - 1]!.maxMs),
        ).length,
      })),
      projectMix: [...projects.entries()]
        .map(([projectName, count]) => ({ projectName, done: count }))
        .sort((a, b) => b.done - a.done)
        .slice(0, 8),
      byHour,
    };
  });
}

/** Handoffs between a selected set of agents, from agent_changed events. */
export function handoffsBetween(
  events: readonly InsightEvent[],
  agentKeys: readonly string[],
): { from: string; to: string; count: number; issueIds: string[] }[] {
  const selected = new Set(agentKeys);
  const map = new Map<string, { from: string; to: string; count: number; issueIds: string[] }>();
  for (const event of events) {
    if (event.eventType !== "agent_changed") continue;
    const payload = (event.payload ?? {}) as { from?: string | null; to?: string | null };
    const from = payload.from ?? null;
    const to = payload.to ?? null;
    if (!from || !to || from === to || !selected.has(from) || !selected.has(to)) continue;
    const key = `${from}→${to}`;
    const row = map.get(key) ?? { from, to, count: 0, issueIds: [] };
    row.count += 1;
    if (event.issueId && !row.issueIds.includes(event.issueId)) row.issueIds.push(event.issueId);
    map.set(key, row);
  }
  return [...map.values()].sort((a, b) => b.count - a.count);
}

/* ---- Project health (#34) ---- */

export type HealthLevel = "on-track" | "at-risk" | "off-track";

export interface ProjectHealth {
  projectId: string;
  projectName: string | null;
  level: HealthLevel;
  /** 0-100, higher is healthier. Weights documented in docs/metrics.md. */
  score: number;
  reasons: string[];
  remaining: number;
  stale: number;
  blocked: number;
  etaDate: string | null;
}

export interface ProjectUpdateSummary {
  projectId: string | null;
  health: string | null;
  createdAt: string | null;
}

const DAY_MS = 86_400_000;

/**
 * Health from stale/blocked share, velocity trend, scope growth,
 * target-date-vs-ETA and the latest Linear project-update health.
 * Start at 100; deductions (capped per signal) are documented in
 * docs/metrics.md. >=75 on track, >=50 at risk, otherwise off track.
 * Projects with no remaining work are on track.
 */
export function projectHealth(
  project: InsightProject,
  issues: readonly InsightIssue[],
  updates: readonly ProjectUpdateSummary[],
  now: Date,
): ProjectHealth {
  const mine = issues.filter((issue) => issue.projectId === project.id && !issue.deletedAt);
  const open = mine.filter((issue) => issue.stateType !== "completed" && issue.stateType !== "canceled");
  const nowMs = now.getTime();
  const stale = open.filter((issue) => {
    if (issue.stateType !== "started" || /review/i.test(issue.stateName ?? "")) return false;
    const touched = Math.max(ts(issue.updatedAt) ?? 0, ts(issue.startedAt) ?? 0);
    return touched > 0 && nowMs - touched > 7 * DAY_MS;
  }).length;
  const blocked = open.filter((issue) => issue.blocked).length;
  const completedIn = (from: number, to: number) =>
    mine.filter((issue) => {
      const at = ts(issue.completedAt);
      return issue.stateType === "completed" && at != null && at >= from && at < to;
    }).length;
  const recentDone = completedIn(nowMs - 28 * DAY_MS, nowMs + DAY_MS);
  const priorDone = completedIn(nowMs - 56 * DAY_MS, nowMs - 28 * DAY_MS);
  const weeklyVelocity = recentDone / 4;
  const etaMs =
    open.length === 0 ? null : weeklyVelocity > 0 ? nowMs + (open.length / weeklyVelocity) * 7 * DAY_MS : null;
  const createdRecent = mine.filter((issue) => {
    const at = ts(issue.createdAt);
    return at != null && at >= nowMs - 28 * DAY_MS;
  }).length;
  const latestUpdate = updates
    .filter((update) => update.projectId === project.id)
    .sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""))[0];

  if (open.length === 0) {
    return {
      projectId: project.id,
      projectName: project.name,
      level: "on-track",
      score: 100,
      reasons: [mine.length === 0 ? "No issues in the archive yet" : "No remaining work"],
      remaining: 0,
      stale: 0,
      blocked: 0,
      etaDate: null,
    };
  }

  let score = 100;
  const reasons: string[] = [];

  const staleShare = stale / open.length;
  if (stale > 0) {
    score -= Math.min(25, Math.round(staleShare * 50));
    reasons.push(`${stale} of ${open.length} open issues stale (untouched >7 days)`);
  }
  const blockedShare = blocked / open.length;
  if (blocked > 0) {
    score -= Math.min(25, Math.round(blockedShare * 60));
    reasons.push(`${blocked} open issue${blocked === 1 ? "" : "s"} blocked`);
  }
  if (recentDone === 0) {
    score -= 20;
    reasons.push("No completions in the last 4 weeks");
  } else if (priorDone > 0 && recentDone < priorDone / 2) {
    score -= 10;
    reasons.push(`Velocity halved: ${recentDone} completions in 4 weeks vs ${priorDone} before`);
  } else {
    reasons.push(`${recentDone} completions in the last 4 weeks (${weeklyVelocity.toFixed(1)}/week)`);
  }
  if (createdRecent > recentDone && createdRecent >= 3) {
    score -= Math.min(15, (createdRecent - recentDone) * 2);
    reasons.push(`Scope growing: ${createdRecent} created vs ${recentDone} completed in 4 weeks`);
  }
  const targetMs = ts(project.targetDate ? `${project.targetDate.slice(0, 10)}T00:00:00Z` : null);
  if (targetMs != null) {
    if (targetMs < nowMs) {
      score -= 20;
      reasons.push(`Target date ${project.targetDate!.slice(0, 10)} has passed with ${open.length} remaining`);
    } else if (etaMs != null && etaMs > targetMs) {
      score -= 15;
      reasons.push(
        `ETA ${new Date(etaMs).toISOString().slice(0, 10)} is after target ${project.targetDate!.slice(0, 10)}`,
      );
    } else if (etaMs != null) {
      reasons.push(`ETA ${new Date(etaMs).toISOString().slice(0, 10)} is before target ${project.targetDate!.slice(0, 10)}`);
    }
  }
  const updateHealth = (latestUpdate?.health ?? "").toLowerCase();
  if (updateHealth.includes("off") || updateHealth === "red") {
    score -= 15;
    reasons.push(`Latest Linear project update says “${latestUpdate!.health}”`);
  } else if (updateHealth.includes("risk") || updateHealth === "yellow" || updateHealth === "amber") {
    score -= 8;
    reasons.push(`Latest Linear project update says “${latestUpdate!.health}”`);
  } else if (updateHealth) {
    reasons.push(`Latest Linear project update says “${latestUpdate!.health}”`);
  }

  score = Math.max(0, Math.min(100, score));
  return {
    projectId: project.id,
    projectName: project.name,
    level: score >= 75 ? "on-track" : score >= 50 ? "at-risk" : "off-track",
    score,
    reasons,
    remaining: open.length,
    stale,
    blocked,
    etaDate: etaMs == null ? null : new Date(etaMs).toISOString(),
  };
}

export function allProjectHealth(
  projects: readonly InsightProject[],
  issues: readonly InsightIssue[],
  updates: readonly ProjectUpdateSummary[],
  now: Date,
): ProjectHealth[] {
  return projects
    .filter((project) => !project.archivedAt)
    .map((project) => projectHealth(project, issues, updates, now))
    .sort((a, b) => a.score - b.score || (a.projectName ?? "").localeCompare(b.projectName ?? ""));
}

/* ---- Handoff matrix (#29) ---- */

export interface HandoffCell {
  from: string;
  to: string;
  count: number;
  issueIds: string[];
}

export function handoffMatrix(
  events: readonly InsightEvent[],
  range: { from: number | null; to: number | null } = { from: null, to: null },
): { agents: string[]; cells: HandoffCell[] } {
  const map = new Map<string, HandoffCell>();
  const agents = new Set<string>();
  for (const event of events) {
    if (event.eventType !== "agent_changed") continue;
    const at = ts(event.occurredAt);
    if (!inRange(at, range.from, range.to)) continue;
    const payload = (event.payload ?? {}) as { from?: string | null; to?: string | null };
    const from = payload.from ?? null;
    const to = payload.to ?? null;
    if (!from || !to || from === to) continue;
    agents.add(from);
    agents.add(to);
    const key = `${from}→${to}`;
    const cell = map.get(key) ?? { from, to, count: 0, issueIds: [] };
    cell.count += 1;
    if (event.issueId && !cell.issueIds.includes(event.issueId)) cell.issueIds.push(event.issueId);
    map.set(key, cell);
  }
  return { agents: [...agents].sort(), cells: [...map.values()].sort((a, b) => b.count - a.count) };
}

/* ---- Rework / review bounce (#30) ---- */

export interface ReworkRow {
  agentKey: string;
  /** Distinct issues with at least one rework event. */
  reworkIssues: number;
  /** Rework issues as a share of issues the agent has completed. */
  reworkRate: number | null;
  reviewBounces: number;
  reopens: number;
  agentChangesAfterReview: number;
  issueIds: string[];
}

function stateName(payload: unknown, side: "from" | "to"): string {
  const record = (payload ?? {}) as Record<string, { name?: string | null; type?: string | null } | null>;
  return record[side]?.name ?? "";
}
function stateType(payload: unknown, side: "from" | "to"): string {
  const record = (payload ?? {}) as Record<string, { name?: string | null; type?: string | null } | null>;
  return record[side]?.type ?? "";
}

/**
 * Rework definition (docs/metrics.md): an issue counts once per agent if it
 * bounced from a review state back to a non-review started state, reopened
 * from completed to started, or changed agent after having been in review.
 * Events are attributed to the issue's current agent.
 */
export function reworkByAgent(
  issues: readonly InsightIssue[],
  events: readonly InsightEvent[],
): ReworkRow[] {
  const agentByIssue = new Map(issues.map((issue) => [issue.id, issue.agentKey]));
  const completedByAgent = new Map<string, number>();
  for (const issue of issues) {
    if (issue.agentKey && issue.stateType === "completed" && !issue.deletedAt) {
      completedByAgent.set(issue.agentKey, (completedByAgent.get(issue.agentKey) ?? 0) + 1);
    }
  }
  const byIssue = new Map<string, InsightEvent[]>();
  for (const event of events) {
    if (!event.issueId) continue;
    const list = byIssue.get(event.issueId) ?? [];
    list.push(event);
    byIssue.set(event.issueId, list);
  }
  const rows = new Map<string, ReworkRow & { issueSet: Set<string> }>();
  const rowFor = (agentKey: string) => {
    const row =
      rows.get(agentKey) ??
      ({
        agentKey,
        reworkIssues: 0,
        reworkRate: null,
        reviewBounces: 0,
        reopens: 0,
        agentChangesAfterReview: 0,
        issueIds: [],
        issueSet: new Set<string>(),
      } as ReworkRow & { issueSet: Set<string> });
    rows.set(agentKey, row);
    return row;
  };
  for (const [issueId, list] of byIssue) {
    const agentKey = agentByIssue.get(issueId);
    if (!agentKey) continue;
    const sorted = [...list].sort((a, b) => a.occurredAt.localeCompare(b.occurredAt));
    let seenReview = false;
    for (const event of sorted) {
      if (event.eventType === "state_changed") {
        const fromName = stateName(event.payload, "from");
        const toName = stateName(event.payload, "to");
        const fromType = stateType(event.payload, "from");
        const toType = stateType(event.payload, "to");
        if (/review/i.test(toName)) seenReview = true;
        if (/review/i.test(fromName) && toType === "started" && !/review/i.test(toName)) {
          const row = rowFor(agentKey);
          row.reviewBounces += 1;
          row.issueSet.add(issueId);
        }
        if (fromType === "completed" && toType === "started") {
          const row = rowFor(agentKey);
          row.reopens += 1;
          row.issueSet.add(issueId);
        }
      } else if (event.eventType === "agent_changed" && seenReview) {
        const row = rowFor(agentKey);
        row.agentChangesAfterReview += 1;
        row.issueSet.add(issueId);
      }
    }
  }
  return [...rows.values()]
    .map(({ issueSet, ...row }) => ({
      ...row,
      reworkIssues: issueSet.size,
      issueIds: [...issueSet],
      reworkRate:
        (completedByAgent.get(row.agentKey) ?? 0) > 0
          ? issueSet.size / (completedByAgent.get(row.agentKey) ?? 1)
          : null,
    }))
    .sort((a, b) => b.reworkIssues - a.reworkIssues || a.agentKey.localeCompare(b.agentKey));
}

/* ---- Effort / estimate analysis (#31) ---- */

export interface EffortRow {
  agentKey: string;
  completed: number;
  points: number;
  unestimated: number;
  medianCyclePerPointMs: number | null;
  byPriority: { priority: number | null; label: string; count: number }[];
}

export function effortByAgent(
  issues: readonly InsightIssue[],
  filter: { projectId?: string | null; from?: number | null; to?: number | null } = {},
): EffortRow[] {
  const done = issues.filter(
    (issue) =>
      issue.agentKey &&
      issue.stateType === "completed" &&
      !issue.deletedAt &&
      (!filter.projectId || issue.projectId === filter.projectId) &&
      inRange(ts(issue.completedAt), filter.from ?? null, filter.to ?? null),
  );
  const agents = [...new Set(done.map((issue) => issue.agentKey!))];
  return agents
    .map((agentKey) => {
      const mine = done.filter((issue) => issue.agentKey === agentKey);
      const perPoint = mine
        .map((issue) => {
          const picked = ts(issue.pickedUpAt);
          const completed = ts(issue.completedAt);
          if (!issue.estimate || picked == null || completed == null || completed < picked) return null;
          return (completed - picked) / issue.estimate;
        })
        .filter((value): value is number => value != null);
      const priorities = new Map<number | null, number>();
      for (const issue of mine) priorities.set(issue.priority, (priorities.get(issue.priority) ?? 0) + 1);
      return {
        agentKey,
        completed: mine.length,
        points: mine.reduce((sum, issue) => sum + (issue.estimate ?? 0), 0),
        unestimated: mine.filter((issue) => !issue.estimate).length,
        medianCyclePerPointMs: medianOf(perPoint),
        byPriority: [...priorities.entries()]
          .map(([priority, count]) => ({
            priority,
            label: priority == null || priority === 0 ? "None" : `P${priority}`,
            count,
          }))
          .sort((a, b) => (a.priority ?? 99) - (b.priority ?? 99)),
      };
    })
    .sort((a, b) => b.points - a.points || b.completed - a.completed);
}

/* ---- Project burndown / forecast / scope (#35, #36, #37) ---- */

export interface BurndownPoint {
  weekStart: number;
  remaining: number;
  scope: number;
  completed: number;
  ideal: number | null;
}

export function burndownSeries(
  issues: readonly InsightIssue[],
  project: InsightProject,
  now: Date,
  mode: "count" | "points" = "count",
  weeks = 16,
): BurndownPoint[] {
  const mine = issues.filter((issue) => issue.projectId === project.id && !issue.deletedAt);
  const weight = (issue: InsightIssue) => (mode === "points" ? (issue.estimate ?? 0) : 1);
  const { y, m, d, dow } = londonParts(now);
  const monday = addLondonDays(y, m, d, -(dow - 1));
  const thisWeek = londonMidnight(monday.y, monday.m, monday.d);
  const startMs = project.startDate ? ts(`${project.startDate.slice(0, 10)}T00:00:00Z`) : null;
  const targetMs = project.targetDate ? ts(`${project.targetDate.slice(0, 10)}T00:00:00Z`) : null;
  const totalScope = mine.reduce((sum, issue) => sum + weight(issue), 0);
  return Array.from({ length: weeks }, (_, index) => {
    const weekStart = thisWeek - (weeks - 1 - index) * 7 * DAY_MS;
    const weekEnd = weekStart + 7 * DAY_MS;
    const scope = mine
      .filter((issue) => (ts(issue.createdAt) ?? Number.POSITIVE_INFINITY) < weekEnd)
      .reduce((sum, issue) => sum + weight(issue), 0);
    const completed = mine
      .filter((issue) => {
        const at = ts(issue.completedAt);
        return at != null && at < weekEnd;
      })
      .reduce((sum, issue) => sum + weight(issue), 0);
    let ideal: number | null = null;
    if (startMs != null && targetMs != null && targetMs > startMs) {
      const fraction = Math.min(1, Math.max(0, (weekEnd - startMs) / (targetMs - startMs)));
      ideal = Math.round(totalScope * (1 - fraction) * 10) / 10;
    }
    return { weekStart, remaining: scope - completed, scope, completed, ideal };
  });
}

export interface MonteCarloForecast {
  /** Null when there is too little history; caller falls back to mean ETA. */
  p50: string | null;
  p85: string | null;
  p95: string | null;
  histogram: { weeks: number; count: number }[];
  samples: number;
  historyWeeks: number;
  note: string | null;
}

/** Deterministic PRNG so forecasts are stable between renders/tests. */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function weeklyThroughput(
  issues: readonly InsightIssue[],
  projectId: string,
  now: Date,
  windowWeeks = 12,
): number[] {
  const { y, m, d, dow } = londonParts(now);
  const monday = addLondonDays(y, m, d, -(dow - 1));
  const thisWeek = londonMidnight(monday.y, monday.m, monday.d);
  const done = issues.filter(
    (issue) => issue.projectId === projectId && issue.stateType === "completed" && !issue.deletedAt,
  );
  // Exclude the current partial week.
  return Array.from({ length: windowWeeks }, (_, index) => {
    const start = thisWeek - (windowWeeks - index) * 7 * DAY_MS;
    return done.filter((issue) => {
      const at = ts(issue.completedAt);
      return at != null && at >= start && at < start + 7 * DAY_MS;
    }).length;
  });
}

export function monteCarloForecast(
  throughput: readonly number[],
  remaining: number,
  now: Date,
  options: { simulations?: number; seed?: number } = {},
): MonteCarloForecast {
  const history = throughput.filter((value) => Number.isFinite(value) && value >= 0);
  const activeWeeks = history.filter((value) => value > 0).length;
  if (remaining <= 0) {
    return { p50: null, p85: null, p95: null, histogram: [], samples: 0, historyWeeks: history.length, note: "No remaining work." };
  }
  if (history.length < 4 || activeWeeks < 2) {
    return {
      p50: null,
      p85: null,
      p95: null,
      histogram: [],
      samples: 0,
      historyWeeks: history.length,
      note: "Too little throughput history for a Monte Carlo forecast; showing the mean-velocity ETA instead.",
    };
  }
  const simulations = options.simulations ?? 2000;
  const random = mulberry32(options.seed ?? 42);
  const outcomes: number[] = [];
  for (let run = 0; run < simulations; run += 1) {
    let done = 0;
    let weeks = 0;
    while (done < remaining && weeks < 260) {
      done += history[Math.floor(random() * history.length)]!;
      weeks += 1;
    }
    outcomes.push(weeks);
  }
  outcomes.sort((a, b) => a - b);
  const at = (p: number) => outcomes[Math.min(outcomes.length - 1, Math.floor((p / 100) * outcomes.length))]!;
  const dateFor = (weeks: number) => new Date(now.getTime() + weeks * 7 * DAY_MS).toISOString();
  const buckets = new Map<number, number>();
  for (const weeks of outcomes) buckets.set(weeks, (buckets.get(weeks) ?? 0) + 1);
  return {
    p50: dateFor(at(50)),
    p85: dateFor(at(85)),
    p95: dateFor(at(95)),
    histogram: [...buckets.entries()].map(([weeks, count]) => ({ weeks, count })).sort((a, b) => a.weeks - b.weeks),
    samples: simulations,
    historyWeeks: history.length,
    note: null,
  };
}

export interface ScopeChange {
  weeks: { weekStart: number; added: number; completed: number; net: number }[];
  netSinceStart: number;
  addedInPeriod: InsightIssue[];
}

export function scopeChange(
  issues: readonly InsightIssue[],
  projectId: string,
  now: Date,
  periodDays = 28,
  weeks = 12,
): ScopeChange {
  const mine = issues.filter((issue) => issue.projectId === projectId && !issue.deletedAt);
  const { y, m, d, dow } = londonParts(now);
  const monday = addLondonDays(y, m, d, -(dow - 1));
  const thisWeek = londonMidnight(monday.y, monday.m, monday.d);
  const series = Array.from({ length: weeks }, (_, index) => {
    const weekStart = thisWeek - (weeks - 1 - index) * 7 * DAY_MS;
    const inWeek = (value: string | null) => {
      const at = ts(value);
      return at != null && at >= weekStart && at < weekStart + 7 * DAY_MS;
    };
    const added = mine.filter((issue) => inWeek(issue.createdAt)).length;
    const completed = mine.filter((issue) => inWeek(issue.completedAt)).length;
    return { weekStart, added, completed, net: added - completed };
  });
  const from = now.getTime() - periodDays * DAY_MS;
  return {
    weeks: series,
    netSinceStart: mine.length - mine.filter((issue) => issue.stateType === "completed").length,
    addedInPeriod: mine
      .filter((issue) => (ts(issue.createdAt) ?? 0) >= from)
      .sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? "")),
  };
}

/* ---- Milestone timeline (#38) ---- */

export interface MilestoneRow {
  id: string;
  name: string | null;
  projectId: string | null;
  projectName: string | null;
  targetDate: string | null;
  total: number;
  completed: number;
  overdue: boolean;
  agents: string[];
}

export function milestoneTimeline(
  milestones: readonly InsightMilestone[],
  issues: readonly InsightIssue[],
  now: Date,
  filter: { projectId?: string | null; agentKey?: string | null } = {},
): MilestoneRow[] {
  return milestones
    .filter((milestone) => !filter.projectId || milestone.projectId === filter.projectId)
    .map((milestone) => {
      const mine = issues.filter((issue) => issue.milestoneId === milestone.id && !issue.deletedAt);
      const completed = mine.filter((issue) => issue.stateType === "completed").length;
      const targetMs = milestone.targetDate ? ts(`${milestone.targetDate.slice(0, 10)}T00:00:00Z`) : null;
      return {
        id: milestone.id,
        name: milestone.name,
        projectId: milestone.projectId,
        projectName: milestone.projectName,
        targetDate: milestone.targetDate,
        total: mine.length,
        completed,
        overdue: targetMs != null && targetMs < now.getTime() && completed < mine.length,
        agents: [...new Set(mine.map((issue) => issue.agentKey).filter((key): key is string => Boolean(key)))].sort(),
      };
    })
    .filter((row) => !filter.agentKey || row.agents.includes(filter.agentKey))
    .sort((a, b) => (a.targetDate ?? "9999").localeCompare(b.targetDate ?? "9999"));
}

/* ---- Heatmap and streaks (#39) ---- */

export function londonDayKey(epochMs: number): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: LONDON,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(epochMs));
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

export function completionHeatmap(
  issues: readonly InsightIssue[],
  agentKey?: string | null,
): { date: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const issue of issues) {
    if (issue.stateType !== "completed" || issue.deletedAt) continue;
    if (agentKey && issue.agentKey !== agentKey) continue;
    const at = ts(issue.completedAt);
    if (at == null) continue;
    const day = londonDayKey(at);
    counts.set(day, (counts.get(day) ?? 0) + 1);
  }
  return [...counts.entries()].map(([date, count]) => ({ date, count })).sort((a, b) => a.date.localeCompare(b.date));
}

export interface StreakRow {
  agentKey: string | null;
  currentDays: number;
  longestDays: number;
  completed: number;
}

function streaksFor(days: ReadonlySet<string>, todayKey: string): { currentDays: number; longestDays: number } {
  const sorted = [...days].sort();
  let longest = 0;
  let run = 0;
  let previous: number | null = null;
  for (const day of sorted) {
    const at = Date.parse(`${day}T00:00:00Z`);
    run = previous != null && at - previous === DAY_MS ? run + 1 : 1;
    longest = Math.max(longest, run);
    previous = at;
  }
  let current = 0;
  let cursor = Date.parse(`${todayKey}T00:00:00Z`);
  if (!days.has(todayKey)) cursor -= DAY_MS;
  while (days.has(new Date(cursor).toISOString().slice(0, 10))) {
    current += 1;
    cursor -= DAY_MS;
  }
  return { currentDays: current, longestDays: longest };
}

export function agentStreaks(issues: readonly InsightIssue[], now: Date, top = 5): StreakRow[] {
  const todayKey = londonDayKey(now.getTime());
  const byAgent = new Map<string, { days: Set<string>; completed: number }>();
  const allDays = new Set<string>();
  let allCompleted = 0;
  for (const issue of issues) {
    if (issue.stateType !== "completed" || issue.deletedAt) continue;
    const at = ts(issue.completedAt);
    if (at == null) continue;
    const day = londonDayKey(at);
    allDays.add(day);
    allCompleted += 1;
    if (issue.agentKey) {
      const row = byAgent.get(issue.agentKey) ?? { days: new Set<string>(), completed: 0 };
      row.days.add(day);
      row.completed += 1;
      byAgent.set(issue.agentKey, row);
    }
  }
  const agents = [...byAgent.entries()]
    .map(([agentKey, row]) => ({ agentKey, completed: row.completed, ...streaksFor(row.days, todayKey) }))
    .sort((a, b) => b.completed - a.completed)
    .slice(0, top);
  return [{ agentKey: null, completed: allCompleted, ...streaksFor(allDays, todayKey) }, ...agents];
}

/* ---- Aging WIP (#40) ---- */

export interface AgingWipItem {
  issue: InsightIssue;
  ageMs: number;
  stale: boolean;
}

export function agingWip(issues: readonly InsightIssue[], now: Date, staleAfterMs = 7 * DAY_MS): AgingWipItem[] {
  return issues
    .filter((issue) => issue.stateType === "started" && !issue.deletedAt)
    .map((issue) => {
      const since = ts(issue.pickedUpAt) ?? ts(issue.startedAt) ?? ts(issue.createdAt) ?? now.getTime();
      const ageMs = Math.max(0, now.getTime() - since);
      const touched = Math.max(ts(issue.updatedAt) ?? 0, ts(issue.startedAt) ?? 0);
      const stale =
        !/review/i.test(issue.stateName ?? "") && touched > 0 && now.getTime() - touched > staleAfterMs;
      return { issue, ageMs, stale };
    })
    .sort((a, b) => b.ageMs - a.ageMs);
}

/* ---- Compare two periods (#41) ---- */

export interface PeriodSummary {
  created: number;
  completed: number;
  medianCycleMs: number | null;
  activeAgents: number;
  topProjects: { projectName: string; completed: number }[];
}

export function periodSummary(
  issues: readonly InsightIssue[],
  fromMs: number,
  toMs: number,
): PeriodSummary {
  const live = issues.filter((issue) => !issue.deletedAt);
  const created = live.filter((issue) => inRange(ts(issue.createdAt), fromMs, toMs));
  const completed = live.filter(
    (issue) => issue.stateType === "completed" && inRange(ts(issue.completedAt), fromMs, toMs),
  );
  const cycles = completed
    .map((issue) => {
      const picked = ts(issue.pickedUpAt);
      const done = ts(issue.completedAt);
      return picked != null && done != null && done >= picked ? done - picked : null;
    })
    .filter((value): value is number => value != null);
  const projects = new Map<string, number>();
  for (const issue of completed) {
    const name = issue.projectName ?? "No project";
    projects.set(name, (projects.get(name) ?? 0) + 1);
  }
  return {
    created: created.length,
    completed: completed.length,
    medianCycleMs: medianOf(cycles),
    activeAgents: new Set(completed.map((issue) => issue.agentKey).filter(Boolean)).size,
    topProjects: [...projects.entries()]
      .map(([projectName, count]) => ({ projectName, completed: count }))
      .sort((a, b) => b.completed - a.completed)
      .slice(0, 5),
  };
}

/* ---- Agent specialisation (#33) ---- */

export interface SpecialisationRow {
  agentKey: string;
  completed: number;
  byProject: { name: string; count: number; share: number }[];
  byLabel: { name: string; count: number; share: number }[];
}

const TYPE_LABELS = ["Bug", "Feature", "Improvement", "infra", "polish"];

export function agentSpecialisation(issues: readonly InsightIssue[]): SpecialisationRow[] {
  const done = issues.filter((issue) => issue.agentKey && issue.stateType === "completed" && !issue.deletedAt);
  const agents = [...new Set(done.map((issue) => issue.agentKey!))];
  return agents
    .map((agentKey) => {
      const mine = done.filter((issue) => issue.agentKey === agentKey);
      const projects = new Map<string, number>();
      const labels = new Map<string, number>();
      for (const issue of mine) {
        const project = issue.projectName ?? "No project";
        projects.set(project, (projects.get(project) ?? 0) + 1);
        const typeLabels = issue.labels.filter((label) =>
          TYPE_LABELS.some((type) => type.toLowerCase() === label.toLowerCase()),
        );
        if (typeLabels.length === 0) labels.set("Unlabelled", (labels.get("Unlabelled") ?? 0) + 1);
        for (const label of typeLabels) {
          const canonical = TYPE_LABELS.find((type) => type.toLowerCase() === label.toLowerCase()) ?? label;
          labels.set(canonical, (labels.get(canonical) ?? 0) + 1);
        }
      }
      const mix = (map: Map<string, number>) =>
        [...map.entries()]
          .map(([name, count]) => ({ name, count, share: mine.length ? count / mine.length : 0 }))
          .sort((a, b) => b.count - a.count);
      return { agentKey, completed: mine.length, byProject: mix(projects), byLabel: mix(labels) };
    })
    .sort((a, b) => b.completed - a.completed);
}

/* ---- Idle / workload balance (#99) ---- */

export interface WorkloadRow {
  agentKey: string;
  wip: number;
  queued: number;
  daysSinceLastCompletion: number | null;
  idleWithQueue: boolean;
}

export function agentWorkload(issues: readonly InsightIssue[], now: Date): WorkloadRow[] {
  const live = issues.filter((issue) => issue.agentKey && !issue.deletedAt);
  const agents = [...new Set(live.map((issue) => issue.agentKey!))];
  return agents
    .map((agentKey) => {
      const mine = live.filter((issue) => issue.agentKey === agentKey);
      const wip = mine.filter((issue) => issue.stateType === "started").length;
      const queued = mine.filter(
        (issue) => issue.stateType === "unstarted" || issue.stateType === "backlog" || issue.stateType === "triage",
      ).length;
      const lastCompletion = mine
        .map((issue) => ts(issue.completedAt))
        .filter((value): value is number => value != null)
        .sort((a, b) => b - a)[0];
      return {
        agentKey,
        wip,
        queued,
        daysSinceLastCompletion:
          lastCompletion == null ? null : Math.floor((now.getTime() - lastCompletion) / DAY_MS),
        idleWithQueue: wip === 0 && queued > 0,
      };
    })
    .sort(
      (a, b) =>
        Number(b.idleWithQueue) - Number(a.idleWithQueue) || b.wip - a.wip || b.queued - a.queued,
    );
}

/* ---- Label analytics (#100) ---- */

export interface LabelAnalytics {
  totals: { label: string; count: number }[];
  byMonth: { month: string; counts: Record<string, number> }[];
  byProject: { projectName: string; counts: Record<string, number> }[];
  byAgent: { agentKey: string; counts: Record<string, number> }[];
}

export function labelAnalytics(issues: readonly InsightIssue[]): LabelAnalytics {
  const done = issues.filter((issue) => issue.stateType === "completed" && !issue.deletedAt);
  const totals = new Map<string, number>();
  const months = new Map<string, Record<string, number>>();
  const projects = new Map<string, Record<string, number>>();
  const agents = new Map<string, Record<string, number>>();
  const bump = (map: Map<string, Record<string, number>>, key: string, label: string) => {
    const row = map.get(key) ?? {};
    row[label] = (row[label] ?? 0) + 1;
    map.set(key, row);
  };
  for (const issue of done) {
    const typeLabels = issue.labels.filter((label) =>
      TYPE_LABELS.some((type) => type.toLowerCase() === label.toLowerCase()),
    );
    const labels =
      typeLabels.length === 0
        ? ["Unlabelled"]
        : typeLabels.map(
            (label) => TYPE_LABELS.find((type) => type.toLowerCase() === label.toLowerCase()) ?? label,
          );
    const at = ts(issue.completedAt);
    const month = at == null ? "unknown" : londonDayKey(at).slice(0, 7);
    for (const label of labels) {
      totals.set(label, (totals.get(label) ?? 0) + 1);
      bump(months, month, label);
      bump(projects, issue.projectName ?? "No project", label);
      if (issue.agentKey) bump(agents, issue.agentKey, label);
    }
  }
  return {
    totals: [...totals.entries()].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count),
    byMonth: [...months.entries()].map(([month, counts]) => ({ month, counts })).sort((a, b) => a.month.localeCompare(b.month)),
    byProject: [...projects.entries()]
      .map(([projectName, counts]) => ({ projectName, counts }))
      .sort((a, b) => sumCounts(b.counts) - sumCounts(a.counts)),
    byAgent: [...agents.entries()]
      .map(([agentKey, counts]) => ({ agentKey, counts }))
      .sort((a, b) => sumCounts(b.counts) - sumCounts(a.counts)),
  };
}

function sumCounts(counts: Record<string, number>): number {
  return Object.values(counts).reduce((sum, value) => sum + value, 0);
}

/* ---- Cycle analytics (#101) ---- */

export interface CycleRow {
  id: string;
  name: string | null;
  number: number | null;
  startsAt: string | null;
  endsAt: string | null;
  planned: number;
  completed: number;
  completionRate: number | null;
}

export function cycleAnalytics(
  cycles: readonly InsightCycle[],
  issues: readonly InsightIssue[],
): CycleRow[] {
  return cycles
    .map((cycle) => {
      const mine = issues.filter((issue) => issue.cycleId === cycle.id && !issue.deletedAt);
      const completed = mine.filter((issue) => issue.stateType === "completed").length;
      return {
        id: cycle.id,
        name: cycle.name,
        number: cycle.number,
        startsAt: cycle.startsAt,
        endsAt: cycle.endsAt,
        planned: mine.length,
        completed,
        completionRate: mine.length ? completed / mine.length : null,
      };
    })
    .sort((a, b) => (b.startsAt ?? "").localeCompare(a.startsAt ?? ""));
}

/* ---- Time travel (#55) ---- */

export interface WorkspaceSnapshot {
  at: string;
  total: number;
  byStateType: Record<string, number>;
  completedByAgent: { agentKey: string; completed: number }[];
  blockedNow: number;
  /** True when the moment predates recorded history, so states are inferred. */
  beforeHistory: boolean;
  earliestEventAt: string | null;
}

export function workspaceAt(
  issues: readonly InsightIssue[],
  events: readonly InsightEvent[],
  atMs: number,
): WorkspaceSnapshot {
  const eventsByIssue = new Map<string, InsightEvent[]>();
  let earliest: number | null = null;
  for (const event of events) {
    const at = ts(event.occurredAt);
    if (at != null && (earliest == null || at < earliest)) earliest = at;
    if (!event.issueId) continue;
    const list = eventsByIssue.get(event.issueId) ?? [];
    list.push(event);
    eventsByIssue.set(event.issueId, list);
  }
  const byStateType: Record<string, number> = {};
  const completedByAgent = new Map<string, number>();
  let total = 0;
  for (const issue of issues) {
    const created = ts(issue.createdAt);
    if (created == null || created > atMs) continue;
    const history = (eventsByIssue.get(issue.id) ?? [])
      .filter((event) => (ts(event.occurredAt) ?? Number.POSITIVE_INFINITY) <= atMs)
      .sort((a, b) => a.occurredAt.localeCompare(b.occurredAt));
    if (history.some((event) => event.eventType === "deleted")) continue;
    total += 1;
    let stateType: string | null = null;
    let agentKey: string | null = null;
    for (const event of history) {
      if (event.eventType === "state_changed") {
        const payload = (event.payload ?? {}) as { to?: { type?: string | null } | null };
        if (payload.to?.type) stateType = payload.to.type;
      } else if (event.eventType === "agent_changed") {
        const payload = (event.payload ?? {}) as { to?: string | null };
        agentKey = payload.to ?? agentKey;
      }
    }
    if (!stateType) {
      const completed = ts(issue.completedAt);
      const canceled = ts(issue.canceledAt);
      const started = ts(issue.startedAt);
      stateType =
        completed != null && completed <= atMs
          ? "completed"
          : canceled != null && canceled <= atMs
            ? "canceled"
            : started != null && started <= atMs
              ? "started"
              : "unstarted";
    }
    byStateType[stateType] = (byStateType[stateType] ?? 0) + 1;
    if (stateType === "completed") {
      const key = agentKey ?? issue.agentKey ?? "unassigned";
      completedByAgent.set(key, (completedByAgent.get(key) ?? 0) + 1);
    }
  }
  return {
    at: new Date(atMs).toISOString(),
    total,
    byStateType,
    completedByAgent: [...completedByAgent.entries()]
      .map(([agentKey, completed]) => ({ agentKey, completed }))
      .sort((a, b) => b.completed - a.completed),
    blockedNow: issues.filter((issue) => issue.blocked && (ts(issue.createdAt) ?? 0) <= atMs).length,
    beforeHistory: earliest == null || atMs < earliest,
    earliestEventAt: earliest == null ? null : new Date(earliest).toISOString(),
  };
}
