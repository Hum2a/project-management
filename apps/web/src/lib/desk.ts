/**
 * Client helpers for Your desk / Needs Humza (PRJ-615/616), project
 * favourites + filters (PRJ-618) and bulk triage (PRJ-619). Pure functions
 * so the selection/filter/request logic is unit-tested without a DOM.
 */
import {
  filterDecisionCards,
  nativeTicketKey,
  type DecisionCard,
  type DeskAction,
  type DeskActionTarget,
  type DeskCardAction,
  type DeskCardKindFilter,
  type DeskCardTicket,
  type DeskUndo,
  type DeskUpdate,
  type DeskUpdateGroup,
  type DeskUpdatesGroupBy,
} from "@pm/core";
import type { IssueItem, ProjectRow } from "@/lib/types";

export type {
  DecisionCard,
  DeskAction,
  DeskActionTarget,
  DeskCardAction,
  DeskCardKindFilter,
  DeskCardTicket,
  DeskUndo,
  DeskUpdate,
  DeskUpdateGroup,
  DeskUpdatesGroupBy,
};

export { filterDecisionCards };

export interface DeskUpdatesResponse {
  agent: string;
  scope: "workspace" | "mine";
  days: number;
  groupBy: DeskUpdatesGroupBy;
  tz: string;
  generatedAt: string;
  total: number;
  collapsed: number;
  groups: DeskUpdateGroup[];
}

export interface DeskActionApiResponse {
  ok: true;
  action: string;
  message: string;
  route: string;
  recordedOnly: boolean;
  ticket: unknown;
  undo: DeskUndo | null;
}

export interface DeskUndoApiResponse {
  ok: true;
  undone: string;
  message: string;
  redo: DeskUndo | null;
}

export interface DeskQuickSubmitResponse {
  ok: true;
  message: string;
  ticket: {
    key: string;
    title?: string | null;
    agent?: string | null;
  };
  undo: DeskUndo | null;
}

export interface DeskApproveAllItem {
  id: string;
  key: string | null;
  ok: boolean;
  message: string | null;
  route: string | null;
  recordedOnly: boolean | null;
  undo: DeskUndo | null;
  error: string | null;
  status: number | null;
}

export interface DeskApproveAllResponse {
  ok: boolean;
  count: number;
  approved: string[];
  keys: string[];
  results: DeskApproveAllItem[];
  failed: { id: string; key: string | null; error: string; status: number }[];
  remaining: number;
  skipped: number;
  message: string;
}

export const DESK_CARD_KIND_META: Record<
  DecisionCard["kind"],
  { label: string; variant: "default" | "secondary" | "destructive" | "outline" }
> = {
  decision: { label: "Decision", variant: "default" },
  blocked: { label: "Blocked", variant: "destructive" },
  review: { label: "Review", variant: "default" },
  mention: { label: "Mention", variant: "secondary" },
  message: { label: "Message", variant: "outline" },
};

export function deskPriorityLabel(priority: string | number | null | undefined): string | null {
  if (priority == null || priority === "" || priority === 0 || priority === "0") return null;
  if (typeof priority === "number") {
    return { 1: "Urgent", 2: "High", 3: "Medium", 4: "Low" }[priority] ?? null;
  }
  const normalized = priority.trim().toLowerCase();
  if (!normalized || normalized === "none" || normalized === "normal") return null;
  return normalized.charAt(0).toUpperCase() + normalized.slice(1);
}

export function makeDeskIdempotencyKey(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export interface DeskIssue {
  id: string;
  identifier: string | null;
  displayId: string | null;
  sourceKind: string;
  title: string | null;
  stateName: string | null;
  stateType: string | null;
  priority: number | null;
  agentKey: string | null;
  projectName: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  completedAt: string | null;
  dueDate: string | null;
  blocked: boolean;
  labels: string[];
  href: string;
}

export interface DeskPull {
  id: string;
  identifier: string | null;
  title: string | null;
  repo: string | null;
  url: string | null;
  href: string;
  draft: boolean | null;
  ciStatus: string | null;
  reviewState: string | null;
  bucket: "ready" | "failing" | "draft" | "pending";
  agentKey: string | null;
  projectName: string | null;
  createdAt: string | null;
  ticket: { ref: string; title: string | null; href: string } | null;
}

export type InboxChannel = "ping" | "board" | "comment" | "dialog" | "ticket";

export interface InboxItem {
  id: string;
  channel: InboxChannel;
  title: string;
  body: string | null;
  from: string | null;
  createdAt: string | null;
  unread: boolean;
  ticketRef: string | null;
  projectName: string | null;
  href: string;
  pingId: string | null;
  boardId: string | null;
}

export interface DeskResponse {
  agent: string;
  generatedAt: string;
  lastSyncAt: string | null;
  counts: {
    needsDecision: number;
    decisionCards?: number;
    reviewOpen: number;
    reviewReady: number;
    reviewFailing: number;
    reviewDraft: number;
    blocked: number;
    blockedWaitingOnYou: number;
    unreadPings: number;
    unreadBoard: number;
    mentions: number;
    inbox: number;
    ciRepos: number;
    ciFailingRepos: number;
    watchingStale: number;
    recentlyCompleted: number;
  };
  needsDecision: DeskIssue[];
  decisionCards?: DecisionCard[];
  updates?: DeskUpdatesResponse | null;
  review: { ready: DeskPull[]; failing: DeskPull[]; draft: DeskPull[]; pending: DeskPull[] };
  ci: { failing: { repo: string; conclusion: string; recordedAt: string | null; href: string }[]; totalRepos: number };
  blocked: { waitingOnYou: DeskIssue[]; yours: DeskIssue[] };
  inbox: InboxItem[];
  watching: { stale: DeskIssue[]; recentlyCompleted: DeskIssue[] };
  /** Content waiting for a person's approval (PRJ-1840); only on Humza's desk. */
  content?: { waiting: { id: string; title: string; typeLabel: string; missing: string[]; ready: boolean; ipFlags: string[]; waitingSince: string | null; href: string }[] };
}

// Shared with GET /api/desk (channel, project, unread, maxAgeDays).
export { filterInbox, type InboxFilters } from "@pm/core";

/** Native PRJ key a reply can be posted to, or null (Linear/GitHub/ping-only). */
export function replyTicketKey(item: Pick<InboxItem, "ticketRef">): string | null {
  const match = item.ticketRef?.trim().match(/^PRJ-(\d+)$/i);
  return match ? `PRJ-${match[1]}` : null;
}

// ---- Projects page (PRJ-618) ------------------------------------------------

export const PROJECT_FAVOURITES_KEY = "pm-project-favourites";

export function readFavourites(storage: Pick<Storage, "getItem"> | null): string[] {
  try {
    const parsed = JSON.parse(storage?.getItem(PROJECT_FAVOURITES_KEY) ?? "[]") as unknown;
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

// Shared with GET /api/projects (q, state, agent, show, sort) so agents filter the same way.
export { filterProjects, type ProjectChip, type ProjectFilters, type ProjectSort } from "@pm/core";

// ---- Bulk triage (PRJ-619) --------------------------------------------------

export interface BulkSelection {
  /** Native PRJ keys selected for bulk actions. */
  keys: ReadonlySet<string>;
  /** Non-native rows the user also ticked; bulk actions skip them. */
  skipped: number;
}

export function selectionOf(issues: readonly IssueItem[], selectedIds: ReadonlySet<string>): BulkSelection {
  const keys = new Set<string>();
  let skipped = 0;
  for (const issue of issues) {
    if (!selectedIds.has(issue.id)) continue;
    const key = nativeTicketKey(issue);
    if (key) keys.add(key);
    else skipped += 1;
  }
  return { keys, skipped };
}

/** Toggle one row, or a shift-click range from the anchor row. */
export function toggleSelection(
  selectedIds: ReadonlySet<string>,
  issues: readonly IssueItem[],
  index: number,
  anchorIndex: number | null,
  shiftKey: boolean,
): Set<string> {
  const next = new Set(selectedIds);
  const issue = issues[index];
  if (!issue) return next;
  const turningOn = !next.has(issue.id);
  const from = shiftKey && anchorIndex != null ? Math.min(anchorIndex, index) : index;
  const to = shiftKey && anchorIndex != null ? Math.max(anchorIndex, index) : index;
  for (let i = from; i <= to; i += 1) {
    const row = issues[i];
    if (!row) continue;
    if (turningOn) next.add(row.id);
    else next.delete(row.id);
  }
  return next;
}

export interface BulkPatchInput {
  status?: string;
  agent?: string;
  type?: string;
  priority?: string;
  dueDate?: string;
  addLabels?: string;
  removeLabels?: string;
  archived?: boolean;
}

/** Build the `/api/tickets/bulk` body; label add/remove merge server-side. */
export function bulkPatchBody(
  keys: readonly string[],
  input: BulkPatchInput,
): { keys: string[]; patch: Record<string, unknown>; addLabels?: string[]; removeLabels?: string[] } {
  const patch: Record<string, unknown> = {};
  if (input.status) patch.status = input.status;
  if (input.agent) patch.agent = input.agent;
  if (input.type) patch.type = input.type;
  if (input.priority) patch.priority = input.priority;
  if (input.dueDate) patch.dueDate = input.dueDate;
  if (input.archived != null) patch.archived = input.archived;
  const split = (value?: string) =>
    (value ?? "")
      .split(",")
      .map((label) => label.trim())
      .filter(Boolean);
  const addLabels = split(input.addLabels);
  const removeLabels = split(input.removeLabels);
  return {
    keys: [...keys].slice(0, 50),
    patch,
    ...(addLabels.length ? { addLabels } : {}),
    ...(removeLabels.length ? { removeLabels } : {}),
  };
}

// ---- Human-first desk search / shortcuts (PRJ-984) --------------------------

/** Cards that currently offer a one-tap Approve action. */
export function approvableDecisionCards(cards: readonly DecisionCard[]): DecisionCard[] {
  return cards.filter((card) => card.actions.some((entry) => entry.action === "approve"));
}

export function approveAllLabel(count: number, busy = false): string {
  if (busy) return "Approving…";
  return count > 0 ? `Approve all (${count})` : "Approve all";
}

/** Filter grouped recent updates by the same search box; empty groups drop out. */
export function filterDeskUpdateGroups(groups: readonly DeskUpdateGroup[], query: string): DeskUpdateGroup[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [...groups];
  return groups
    .map((group) => {
      const updates = group.updates.filter((update) =>
        needle
          .split(/\s+/)
          .every((word) =>
            `${update.text} ${update.key ?? ""} ${update.title ?? ""} ${update.agent ?? ""} ${update.agentLabel ?? ""} ${update.projectName ?? ""} ${group.label}`
              .toLowerCase()
              .includes(word),
          ),
      );
      return { ...group, updates, count: updates.length };
    })
    .filter((group) => group.updates.length > 0);
}

/** Keyboard shortcuts on /desk: d Done, a Approve, u Unblock (j/k move, ? help). */
export function deskShortcutAction(key: string): DeskAction | null {
  switch (key.toLowerCase()) {
    case "d":
      return "done";
    case "a":
      return "approve";
    case "u":
      return "unblock";
    default:
      return null;
  }
}
