import { priorityLabel } from "./issue-query.ts";

/** Compact CI bucket used by the project brief and other agent summaries. */
export type BriefCiState = "green" | "failing" | "pending" | "unknown";

export function briefCiState(status: string | null | undefined): BriefCiState {
  const value = (status ?? "").trim().toLowerCase();
  if (!value) return "unknown";
  if (["success", "successful", "passed", "passing", "green"].includes(value)) return "green";
  if (["failure", "failed", "error", "timed_out", "cancelled", "canceled", "startup_failure"].includes(value)) {
    return "failing";
  }
  if (["pending", "queued", "in_progress", "requested", "waiting"].includes(value)) return "pending";
  return "unknown";
}

/** Linear priorities 1 (urgent) through 4 (low); 0/null sort last. */
export function briefPriorityRank(priority: number | null | undefined): number {
  return priority != null && priority >= 1 && priority <= 4 ? priority : 5;
}

export interface BriefWorkItem {
  identifier: string;
  title: string | null;
  priority: number | null;
  dueDate: string | null;
  createdAt: string | null;
  blocked?: boolean;
}

/** Priority first, then due date (soonest; undated last), then oldest-created, then key. */
export function compareBriefWork(a: BriefWorkItem, b: BriefWorkItem): number {
  const priority = briefPriorityRank(a.priority) - briefPriorityRank(b.priority);
  if (priority !== 0) return priority;
  const dueA = a.dueDate ?? "9999-12-31";
  const dueB = b.dueDate ?? "9999-12-31";
  if (dueA !== dueB) return dueA.localeCompare(dueB);
  const createdA = a.createdAt ?? "9999-12-31T23:59:59.999Z";
  const createdB = b.createdAt ?? "9999-12-31T23:59:59.999Z";
  if (createdA !== createdB) return createdA.localeCompare(createdB);
  return a.identifier.localeCompare(b.identifier);
}

export interface BriefActionIssue {
  identifier: string;
  title: string | null;
  priority?: number | null;
  blocked?: boolean;
}

export interface BriefActionRoot {
  identifier: string;
  title: string | null;
  unblocks: number;
}

export interface BriefActionPull {
  key: string | null;
  title: string | null;
}

export interface ProjectBriefActionInput {
  open: number;
  blocked: number;
  stale: readonly BriefActionIssue[];
  roots: readonly BriefActionRoot[];
  failingPulls: readonly BriefActionPull[];
  readyPulls: number;
  next: readonly BriefActionIssue[];
}

function withTitle(identifier: string, title: string | null): string {
  return title ? `${identifier} (${title})` : identifier;
}

/** Plain-language next actions for an agent looking at a project brief. */
export function suggestProjectNextActions(input: ProjectBriefActionInput): string[] {
  const actions: string[] = [];
  for (const root of input.roots.slice(0, 2)) {
    actions.push(
      `Unblock ${withTitle(root.identifier, root.title)}: it unblocks ${root.unblocks} open ${root.unblocks === 1 ? "item" : "items"}.`,
    );
  }
  for (const pull of input.failingPulls.slice(0, 2)) {
    actions.push(`Fix CI on ${withTitle(pull.key ?? "an open pull request", pull.title)}.`);
  }
  for (const item of input.stale.slice(0, 2)) {
    actions.push(`Restart ${withTitle(item.identifier, item.title)}: in progress with no update for over 7 days.`);
  }
  if (input.readyPulls > 0) {
    actions.push(`Review ${input.readyPulls} open pull ${input.readyPulls === 1 ? "request" : "requests"} with green CI.`);
  }
  const candidate = input.next.find((item) => !item.blocked);
  if (candidate && input.open > 0) {
    const priority = candidate.priority != null && candidate.priority > 0 ? ` [${priorityLabel(candidate.priority)}]` : "";
    actions.push(`Pick up ${withTitle(candidate.identifier, candidate.title)}${priority}.`);
  }
  if (input.open === 0) {
    actions.push("No open work remains; confirm milestones and wrap up the project.");
  } else if (input.blocked > 0 && input.roots.length === 0) {
    actions.push(
      `${input.blocked} open ${input.blocked === 1 ? "issue is" : "issues are"} marked blocked without a root blocker; check the blocker links.`,
    );
  }
  return [...new Set(actions)].slice(0, 6);
}
