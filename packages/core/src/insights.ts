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
