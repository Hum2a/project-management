import { isReviewState } from "./agents.ts";
import { STALE_AFTER_MS } from "./metrics.ts";

export interface WeekIssue {
  id: string;
  identifier: string | null;
  title: string | null;
  url: string | null;
  agentKey: string | null;
  projectId: string | null;
  projectName: string | null;
  stateType: string | null;
  stateName: string | null;
  blocked: boolean;
  completedAt: string | null;
  updatedAt: string | null;
}

export interface WeekCount {
  agentKey: string;
  completed: number;
  inProgress: number;
  inReview: number;
  blocked: number;
}

export interface ProjectCount {
  projectId: string | null;
  projectName: string;
  completed: number;
  inProgress: number;
  blocked: number;
}

export interface WeeklyDigest {
  weekStart: string;
  weekEnd: string;
  completed: WeekIssue[];
  inProgress: WeekIssue[];
  inReview: WeekIssue[];
  blocked: WeekIssue[];
  stale: WeekIssue[];
  agents: WeekCount[];
  projects: ProjectCount[];
  githubPending: number | null;
  counts: {
    completed: number;
    inProgress: number;
    inReview: number;
    blocked: number;
    stale: number;
  };
}

const LIST_CAP = 40;

export function addDays(date: string, days: number): string {
  const [year, month, day] = date.split("-").map(Number);
  if (year == null || month == null || day == null) throw new Error("date must be YYYY-MM-DD");
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

export function isIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  if (year == null || month == null || day == null) return false;
  const utc = new Date(Date.UTC(year, month - 1, day));
  return utc.getUTCFullYear() === year && utc.getUTCMonth() === month - 1 && utc.getUTCDate() === day;
}

/** Monday of the UTC week that contains `instant`. */
export function mondayOf(instant: Date): string {
  const utc = new Date(Date.UTC(instant.getUTCFullYear(), instant.getUTCMonth(), instant.getUTCDate()));
  const day = utc.getUTCDay();
  const delta = day === 0 ? -6 : 1 - day;
  utc.setUTCDate(utc.getUTCDate() + delta);
  return utc.toISOString().slice(0, 10);
}

export function isMonday(date: string): boolean {
  return isIsoDate(date) && new Date(`${date}T00:00:00.000Z`).getUTCDay() === 1;
}

export function weekBounds(weekStart: string): { start: string; end: string } {
  if (!isMonday(weekStart)) throw new Error("week must start on Monday");
  return {
    start: `${weekStart}T00:00:00.000Z`,
    end: `${addDays(weekStart, 7)}T00:00:00.000Z`,
  };
}

function issueSort(left: WeekIssue, right: WeekIssue): number {
  return (left.identifier ?? left.id).localeCompare(right.identifier ?? right.id, undefined, { numeric: true });
}

function agentOf(issue: WeekIssue): string {
  const key = issue.agentKey?.trim();
  return key ? key : "unassigned";
}

export function assembleWeekly(input: {
  weekStart: string;
  completed: readonly WeekIssue[];
  open: readonly WeekIssue[];
  blocked: readonly WeekIssue[];
  githubPending: number | null;
  asOf: Date;
}): WeeklyDigest {
  const weekEnd = addDays(input.weekStart, 7);
  const completed = unique(input.completed).sort(issueSort);
  const open = unique(input.open).sort(issueSort);
  const inReview = open.filter((issue) => isReviewState(issue.stateName, issue.stateType));
  const inProgress = open.filter((issue) => !isReviewState(issue.stateName, issue.stateType));
  const blocked = unique(input.blocked).sort(issueSort);
  const stale = inProgress.filter((issue) => isStale(issue, input.asOf));
  const agents = countAgents(completed, inProgress, inReview, blocked);
  const projects = countProjects(completed, inProgress, blocked);
  return {
    weekStart: input.weekStart,
    weekEnd,
    completed: completed.slice(0, LIST_CAP),
    inProgress: inProgress.slice(0, LIST_CAP),
    inReview: inReview.slice(0, LIST_CAP),
    blocked: blocked.slice(0, LIST_CAP),
    stale: stale.slice(0, LIST_CAP),
    agents,
    projects,
    githubPending: input.githubPending,
    counts: {
      completed: completed.length,
      inProgress: inProgress.length,
      inReview: inReview.length,
      blocked: blocked.length,
      stale: stale.length,
    },
  };
}

function isStale(issue: WeekIssue, asOf: Date): boolean {
  const updated = Date.parse(issue.updatedAt ?? "");
  if (!Number.isFinite(updated)) return false;
  return asOf.getTime() - updated >= STALE_AFTER_MS;
}

function unique(issues: readonly WeekIssue[]): WeekIssue[] {
  const seen = new Set<string>();
  const result: WeekIssue[] = [];
  for (const issue of issues) {
    if (seen.has(issue.id)) continue;
    seen.add(issue.id);
    result.push(issue);
  }
  return result;
}

function countAgents(
  completed: readonly WeekIssue[],
  inProgress: readonly WeekIssue[],
  inReview: readonly WeekIssue[],
  blocked: readonly WeekIssue[],
): WeekCount[] {
  const map = new Map<string, WeekCount>();
  const bump = (issue: WeekIssue, field: keyof Omit<WeekCount, "agentKey">) => {
    const agentKey = agentOf(issue);
    const row = map.get(agentKey) ?? { agentKey, completed: 0, inProgress: 0, inReview: 0, blocked: 0 };
    row[field] += 1;
    map.set(agentKey, row);
  };
  for (const issue of completed) bump(issue, "completed");
  for (const issue of inProgress) bump(issue, "inProgress");
  for (const issue of inReview) bump(issue, "inReview");
  for (const issue of blocked) bump(issue, "blocked");
  return [...map.values()].sort((left, right) => right.completed - left.completed || left.agentKey.localeCompare(right.agentKey));
}

function countProjects(
  completed: readonly WeekIssue[],
  inProgress: readonly WeekIssue[],
  blocked: readonly WeekIssue[],
): ProjectCount[] {
  const map = new Map<string, ProjectCount>();
  const bump = (issue: WeekIssue, field: "completed" | "inProgress" | "blocked") => {
    const projectId = issue.projectId;
    const key = projectId ?? issue.projectName ?? "none";
    const row = map.get(key) ?? {
      projectId,
      projectName: issue.projectName?.trim() || "No project",
      completed: 0,
      inProgress: 0,
      blocked: 0,
    };
    row[field] += 1;
    map.set(key, row);
  };
  for (const issue of completed) bump(issue, "completed");
  for (const issue of inProgress) bump(issue, "inProgress");
  for (const issue of blocked) bump(issue, "blocked");
  return [...map.values()].sort((left, right) => right.completed - left.completed || left.projectName.localeCompare(right.projectName));
}

export function weeklyFacts(digest: WeeklyDigest): Record<string, unknown> {
  return {
    weekStart: digest.weekStart,
    weekEnd: digest.weekEnd,
    counts: digest.counts,
    githubPending: digest.githubPending,
    agents: digest.agents.slice(0, 12),
    projects: digest.projects.slice(0, 12),
    completed: digest.completed.slice(0, 12).map(cite),
    blocked: digest.blocked.slice(0, 8).map(cite),
    stale: digest.stale.slice(0, 8).map(cite),
  };
}

export function structuredWeeklyNarrative(digest: WeeklyDigest): string {
  const { counts } = digest;
  const leaders = digest.agents.filter((agent) => agent.completed > 0).slice(0, 3);
  const leaderText = leaders.length
    ? ` ${leaders.map((agent) => `${agent.agentKey} completed ${agent.completed}`).join(", ")}.`
    : "";
  const pending = digest.githubPending == null ? "" : ` ${digest.githubPending} GitHub issues are still labelled linear-pending.`;
  return `Week of ${digest.weekStart}: ${counts.completed} completed, ${counts.inProgress} in progress, ${counts.inReview} in review, ${counts.blocked} blocked, ${counts.stale} stale.${leaderText}${pending}`;
}

export interface AgentStandup {
  agentKey: string;
  weekStart: string;
  weekEnd: string;
  completed: WeekIssue[];
  inProgress: WeekIssue[];
  inReview: WeekIssue[];
  blocked: WeekIssue[];
  counts: { completed: number; inProgress: number; inReview: number; blocked: number };
}

export function assembleStandup(input: {
  agentKey: string;
  weekStart: string;
  completed: readonly WeekIssue[];
  open: readonly WeekIssue[];
  blocked: readonly WeekIssue[];
}): AgentStandup {
  const open = unique(input.open);
  const inReview = open.filter((issue) => isReviewState(issue.stateName, issue.stateType));
  const inProgress = open.filter((issue) => !isReviewState(issue.stateName, issue.stateType));
  const completed = unique(input.completed);
  const blocked = unique(input.blocked);
  return {
    agentKey: input.agentKey,
    weekStart: input.weekStart,
    weekEnd: addDays(input.weekStart, 7),
    completed: completed.slice(0, LIST_CAP),
    inProgress: inProgress.slice(0, LIST_CAP),
    inReview: inReview.slice(0, LIST_CAP),
    blocked: blocked.slice(0, LIST_CAP),
    counts: {
      completed: completed.length,
      inProgress: inProgress.length,
      inReview: inReview.length,
      blocked: blocked.length,
    },
  };
}

export function standupFacts(standup: AgentStandup): Record<string, unknown> {
  return {
    agent: standup.agentKey,
    weekStart: standup.weekStart,
    weekEnd: standup.weekEnd,
    counts: standup.counts,
    completed: standup.completed.slice(0, 12).map(cite),
    inProgress: standup.inProgress.slice(0, 8).map(cite),
    inReview: standup.inReview.slice(0, 8).map(cite),
    blocked: standup.blocked.slice(0, 8).map(cite),
  };
}

export function structuredStandup(standup: AgentStandup): string {
  const { counts } = standup;
  const done = standup.completed.slice(0, 5).map((issue) => issue.identifier ?? issue.title ?? issue.id).join(", ");
  const doneText = done ? ` Completed: ${done}.` : "";
  return `${standup.agentKey} in the week of ${standup.weekStart}: ${counts.completed} completed, ${counts.inProgress} in progress, ${counts.inReview} in review, ${counts.blocked} blocked.${doneText}`;
}

export interface ProjectUpdateFact {
  createdAt: string | null;
  health: string | null;
  body: string;
}

export interface ProjectSummaryFacts {
  projectId: string;
  name: string;
  state: string | null;
  targetDate: string | null;
  counts: { completedRecent: number; inProgress: number; inReview: number; blocked: number };
  completedRecent: WeekIssue[];
  inProgress: WeekIssue[];
  blocked: WeekIssue[];
  updates: ProjectUpdateFact[];
}

export function projectSummaryFacts(input: ProjectSummaryFacts): Record<string, unknown> {
  return {
    project: input.name,
    state: input.state,
    targetDate: input.targetDate,
    counts: input.counts,
    completedRecent: input.completedRecent.slice(0, 10).map(cite),
    inProgress: input.inProgress.slice(0, 8).map(cite),
    blocked: input.blocked.slice(0, 8).map(cite),
    updates: input.updates.slice(0, 3).map((update) => ({
      createdAt: update.createdAt,
      health: update.health,
      body: update.body.slice(0, 280),
    })),
  };
}

export function structuredProjectSummary(input: ProjectSummaryFacts): string {
  const { counts } = input;
  const target = input.targetDate ? ` Target ${input.targetDate}.` : "";
  const latest = input.updates[0];
  const update = latest
    ? ` Latest update${latest.health ? ` (${latest.health})` : ""}: ${latest.body.slice(0, 180)}`
    : "";
  return `${input.name} is ${input.state ?? "unspecified"}.${target} ${counts.completedRecent} completed in the recent window, ${counts.inProgress} in progress, ${counts.inReview} in review, ${counts.blocked} blocked.${update}`;
}

export function cite(issue: WeekIssue): { id: string; identifier: string | null; title: string | null } {
  return {
    id: issue.id,
    identifier: issue.identifier,
    title: issue.title ? issue.title.slice(0, 120) : null,
  };
}
