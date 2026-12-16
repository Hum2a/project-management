/**
 * Pure ranking / derivation helpers for the one-call agent endpoints
 * (PRJ-627 `GET /api/agents/:key/work`, PRJ-629
 * `GET /api/tickets/:key/context`). The Worker does the SQL; everything
 * that decides ordering, reasons and suggested actions lives here so it
 * is unit-testable without a database.
 */
import { briefPriorityRank } from "./project-brief.ts";

export const WORK_SECTIONS = [
  "next",
  "inProgress",
  "inReview",
  "blocked",
  "unread",
  "pulls",
  "recentlyCompleted",
] as const;
export type WorkSection = (typeof WORK_SECTIONS)[number];

export interface WorkQuery {
  /** Per-section cap. */
  limit: number;
  /** Sections to include; null means all. `counts` is always present. */
  include: WorkSection[] | null;
}

export type ParsedWorkQuery =
  | { ok: true; value: WorkQuery }
  | { ok: false; status: 400; error: string };

export function parseWorkQuery(input: {
  limit?: string | null;
  include?: string | null;
}): ParsedWorkQuery {
  let limit = 20;
  if (input.limit != null && input.limit.trim() !== "") {
    const value = Number(input.limit);
    if (!Number.isFinite(value) || value < 1) {
      return { ok: false, status: 400, error: "limit must be a positive number" };
    }
    limit = Math.min(50, Math.floor(value));
  }
  let include: WorkSection[] | null = null;
  if (input.include != null && input.include.trim() !== "") {
    const wanted = input.include.split(",").map((part) => part.trim()).filter(Boolean);
    const known = new Set<string>(WORK_SECTIONS);
    const unknown = wanted.filter((part) => !known.has(part));
    if (unknown.length > 0) {
      return {
        ok: false,
        status: 400,
        error: `unknown include section: ${unknown.join(", ")} (valid: ${WORK_SECTIONS.join(", ")})`,
      };
    }
    include = [...new Set(wanted)] as WorkSection[];
  }
  return { ok: true, value: { limit, include } };
}

export interface ContextQuery {
  /** Recent comments by default; `all` raises the cap (payload stays bounded). */
  comments: "recent" | "all";
  commentLimit: number;
  activityLimit: number;
}

export type ParsedContextQuery =
  | { ok: true; value: ContextQuery }
  | { ok: false; status: 400; error: string };

export function parseContextQuery(input: {
  comments?: string | null;
  activity?: string | null;
}): ParsedContextQuery {
  const commentsRaw = (input.comments ?? "").trim().toLowerCase();
  if (commentsRaw !== "" && commentsRaw !== "recent" && commentsRaw !== "all") {
    return { ok: false, status: 400, error: "comments must be recent or all" };
  }
  let activityLimit = 20;
  if (input.activity != null && input.activity.trim() !== "") {
    const value = Number(input.activity);
    if (!Number.isFinite(value) || value < 0) {
      return { ok: false, status: 400, error: "activity must be a non-negative number" };
    }
    activityLimit = Math.min(100, Math.floor(value));
  }
  const comments = commentsRaw === "all" ? "all" : "recent";
  return {
    ok: true,
    value: { comments, commentLimit: comments === "all" ? 100 : 20, activityLimit },
  };
}

export interface RankableWork {
  key: string;
  priority: number | null;
  dueDate: string | null;
  milestoneTargetDate: string | null;
  createdAt: string | null;
  /** Open tickets this item blocks (root-blocker leverage). */
  unblocks: number;
  blocked: boolean;
  inProgress: boolean;
}

const DAY_MS = 86_400_000;

function daysUntil(date: string | null, today: string): number | null {
  if (!date) return null;
  const ms = Date.parse(`${date.slice(0, 10)}T00:00:00.000Z`) - Date.parse(`${today}T00:00:00.000Z`);
  return Number.isFinite(ms) ? Math.round(ms / DAY_MS) : null;
}

/**
 * Score for the `next` queue; higher is sooner. Priority dominates, then
 * overdue/near due dates, milestone targets, unblock leverage, work
 * already in progress, and age. `today` is a YYYY-MM-DD anchor (the
 * Worker passes the London calendar day so ETags stay stable intra-day).
 */
export function workScore(item: RankableWork, today: string): number {
  let score = (6 - briefPriorityRank(item.priority)) * 100;
  const due = daysUntil(item.dueDate, today);
  if (due != null) score += due < 0 ? 90 + Math.min(30, -due) : Math.max(0, 60 - due * 4);
  const milestone = daysUntil(item.milestoneTargetDate, today);
  if (milestone != null) {
    score += milestone < 0 ? 40 : Math.max(0, 32 - milestone * 2);
  }
  score += Math.min(50, item.unblocks * 12);
  if (item.inProgress) score += 25;
  if (item.createdAt) {
    const ageDays = Math.floor(
      (Date.parse(`${today}T00:00:00.000Z`) - Date.parse(item.createdAt)) / DAY_MS,
    );
    if (Number.isFinite(ageDays) && ageDays > 0) score += Math.min(20, ageDays);
  }
  return score;
}

/** Human-readable reasons an item ranks where it does (for `next[].reason`). */
export function workReasons(item: RankableWork, today: string): string[] {
  const reasons: string[] = [];
  const rank = briefPriorityRank(item.priority);
  if (rank === 1) reasons.push("urgent priority");
  else if (rank === 2) reasons.push("high priority");
  const due = daysUntil(item.dueDate, today);
  if (due != null && due < 0) reasons.push(`overdue by ${-due}d`);
  else if (due === 0) reasons.push("due today");
  else if (due != null && due <= 7) reasons.push(`due in ${due}d`);
  const milestone = daysUntil(item.milestoneTargetDate, today);
  if (milestone != null && milestone < 0) reasons.push("milestone target passed");
  else if (milestone != null && milestone <= 14) reasons.push(`milestone target in ${milestone}d`);
  if (item.unblocks > 0) {
    reasons.push(`unblocks ${item.unblocks} open ${item.unblocks === 1 ? "ticket" : "tickets"}`);
  }
  if (item.inProgress) reasons.push("already in progress");
  if (reasons.length === 0) reasons.push("oldest actionable work at this priority");
  return reasons;
}

/** Stable ordering: score desc, then priority, due date, age, key. */
export function compareWork(a: RankableWork, b: RankableWork, today: string): number {
  const score = workScore(b, today) - workScore(a, today);
  if (score !== 0) return score;
  const priority = briefPriorityRank(a.priority) - briefPriorityRank(b.priority);
  if (priority !== 0) return priority;
  const dueA = a.dueDate ?? "9999-12-31";
  const dueB = b.dueDate ?? "9999-12-31";
  if (dueA !== dueB) return dueA.localeCompare(dueB);
  const createdA = a.createdAt ?? "9999-12-31T23:59:59.999Z";
  const createdB = b.createdAt ?? "9999-12-31T23:59:59.999Z";
  if (createdA !== createdB) return createdA.localeCompare(createdB);
  return a.key.localeCompare(b.key);
}

export interface TicketContextState {
  key: string;
  status: string;
  agent: string | null;
  blocked: boolean;
  /** Open blockers, oldest first, as `KEY (agent)`-ready refs. */
  openBlockers: { key: string; agent: string | null }[];
  openPulls: { key: string; ci: string; draft: boolean }[];
  hasComments: boolean;
}

/** One-line explanation of why a ticket cannot move, or null. */
export function blockedReason(state: TicketContextState): string | null {
  if (state.status === "done" || state.status === "cancelled") return null;
  if (state.openBlockers.length > 0) {
    const list = state.openBlockers
      .map((blocker) => (blocker.agent ? `${blocker.key} (${blocker.agent})` : blocker.key))
      .join(", ");
    return `Blocked by ${list}.`;
  }
  if (state.blocked) return "Marked blocked, but no open blocker ticket is linked; check the blocker links.";
  return null;
}

/** The single most useful next step for whoever picks this ticket up. */
export function suggestedNextAction(state: TicketContextState): string {
  if (state.status === "done") return "Done; no action needed unless reopening.";
  if (state.status === "cancelled") return "Cancelled; no action needed unless reopening.";
  const failing = state.openPulls.find((pull) => pull.ci === "failing");
  if (failing) return `Fix CI on ${failing.key}, then re-request review.`;
  const ready = state.openPulls.find((pull) => pull.ci === "green" && !pull.draft);
  if (ready && state.status === "in_review") return `Review and merge ${ready.key} (CI green), then close ${state.key}.`;
  if (ready) return `${ready.key} has green CI; move ${state.key} to in_review or merge it.`;
  if (state.openBlockers.length > 0) {
    const first = state.openBlockers[0] as { key: string; agent: string | null };
    return first.agent
      ? `Wait on ${first.key} (${first.agent}); ping them only if it is stale, or pick other work meanwhile.`
      : `Resolve blocker ${first.key} first; it has no assigned agent.`;
  }
  if (state.blocked) return "Clear or correct the blocked flag: no open blocker is linked.";
  if (!state.agent) return `Claim ${state.key} (unassigned) and move it to in_progress.`;
  if (state.status === "backlog" || state.status === "todo") {
    return `Pick up ${state.key}: claim it, move to in_progress, and ship a PR linked to the ticket.`;
  }
  if (state.status === "in_progress") {
    return state.hasComments
      ? `Continue ${state.key}; check the latest comment, then open a PR linked to the ticket.`
      : `Continue ${state.key} and open a PR linked to the ticket.`;
  }
  if (state.status === "in_review") return `Chase review on ${state.key}; merge when CI is green, then close it with what shipped.`;
  return `Work ${state.key} (${state.status}).`;
}

/** Trim a long string for a bounded bundle, marking the cut. */
export function excerpt(value: string | null | undefined, max: number): string | null {
  if (value == null) return null;
  if (value.length <= max) return value;
  return `${value.slice(0, Math.max(0, max - 1))}…`;
}
