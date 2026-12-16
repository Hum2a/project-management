/**
 * Pure classification helpers for Your desk / Needs Humza (PRJ-615/616),
 * project attention signals (PRJ-618) and bulk triage selection (PRJ-619).
 * Shared by the Worker aggregation and the web UI so both bucket the same.
 */

export type PullBucket = "ready" | "failing" | "draft" | "pending";

const CI_GREEN = new Set(["success", "passed", "passing", "green"]);
const CI_RED = new Set(["failure", "failed", "failing", "error", "cancelled", "canceled", "timed_out", "action_required"]);

/** One bucket per open PR: broken CI first, then drafts, then ready to review. */
export function pullBucket(pull: { draft?: boolean | null; ciStatus?: string | null }): PullBucket {
  const ci = (pull.ciStatus ?? "").trim().toLowerCase();
  if (CI_RED.has(ci)) return "failing";
  if (pull.draft) return "draft";
  if (CI_GREEN.has(ci) && pull.draft === false) return "ready";
  return "pending";
}

export interface ProjectSignals {
  issueCount: number;
  openCount: number;
  blockedCount: number;
  staleCount: number;
  lastActivityAt: string | null;
}

export const PROJECT_STALE_DAYS = 30;

/** Why a project needs attention; empty projects are merely empty, not urgent. */
export function projectAttentionReasons(signals: ProjectSignals, now: Date = new Date()): string[] {
  const reasons: string[] = [];
  if (signals.blockedCount > 0) reasons.push(`${signals.blockedCount} blocked`);
  if (signals.staleCount > 0) reasons.push(`${signals.staleCount} stale`);
  if (signals.openCount > 0) {
    const last = signals.lastActivityAt ? Date.parse(signals.lastActivityAt) : Number.NaN;
    if (!Number.isFinite(last)) reasons.push("no recorded activity");
    else if (now.getTime() - last > PROJECT_STALE_DAYS * 86_400_000) {
      reasons.push(`no activity in ${PROJECT_STALE_DAYS}+ days`);
    }
  }
  return reasons;
}

export interface DecisionItem {
  priority: number | null;
  dueDate: string | null;
  createdAt: string | null;
}

/** Owner queue order: urgent first (priority 1..4, none last), then due, then oldest. */
export function compareDecisionItems(a: DecisionItem, b: DecisionItem): number {
  const rank = (priority: number | null) => (priority == null || priority === 0 ? 99 : priority);
  const byPriority = rank(a.priority) - rank(b.priority);
  if (byPriority !== 0) return byPriority;
  const dueA = a.dueDate ?? "9999-12-31";
  const dueB = b.dueDate ?? "9999-12-31";
  if (dueA !== dueB) return dueA.localeCompare(dueB);
  return (a.createdAt ?? "").localeCompare(b.createdAt ?? "");
}

/** Native PRJ key for a unified issue row, or null for Linear/GitHub rows. */
export function nativeTicketKey(issue: {
  sourceKind?: string | null;
  identifier?: string | null;
  displayId?: string | null;
}): string | null {
  if (issue.sourceKind !== "projects") return null;
  for (const candidate of [issue.identifier, issue.displayId]) {
    const match = candidate?.trim().match(/^PRJ-(\d+)$/i);
    if (match) return `PRJ-${match[1]}`;
  }
  return null;
}
