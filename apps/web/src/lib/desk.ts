/**
 * Client helpers for Your desk / Needs Humza (PRJ-615/616), project
 * favourites + filters (PRJ-618) and bulk triage (PRJ-619). Pure functions
 * so the selection/filter/request logic is unit-tested without a DOM.
 */
import { nativeTicketKey } from "@pm/core";
import type { IssueItem, ProjectRow } from "@/lib/types";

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
  review: { ready: DeskPull[]; failing: DeskPull[]; draft: DeskPull[]; pending: DeskPull[] };
  ci: { failing: { repo: string; conclusion: string; recordedAt: string | null; href: string }[]; totalRepos: number };
  blocked: { waitingOnYou: DeskIssue[]; yours: DeskIssue[] };
  inbox: InboxItem[];
  watching: { stale: DeskIssue[]; recentlyCompleted: DeskIssue[] };
}

export interface InboxFilters {
  channel: string;
  project: string;
  unreadOnly: boolean;
  maxAgeDays: number | null;
}

export function filterInbox(items: readonly InboxItem[], filters: InboxFilters, now = Date.now()): InboxItem[] {
  return items.filter((item) => {
    if (filters.channel !== "all" && item.channel !== filters.channel) return false;
    if (filters.project !== "all" && item.projectName !== filters.project) return false;
    if (filters.unreadOnly && !item.unread) return false;
    if (filters.maxAgeDays != null) {
      const at = item.createdAt ? Date.parse(item.createdAt) : Number.NaN;
      if (!Number.isFinite(at) || now - at > filters.maxAgeDays * 86_400_000) return false;
    }
    return true;
  });
}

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

export type ProjectChip = "open" | "active30" | "attention" | "hideEmpty" | "favourites";
export type ProjectSort = "issues" | "progress" | "name" | "activity" | "blocked" | "open";

export interface ProjectFilters {
  query: string;
  state: string;
  agent: string;
  chips: ReadonlySet<ProjectChip>;
  favourites: ReadonlySet<string>;
  sort: ProjectSort;
}

function projectProgress(project: ProjectRow): number {
  const ratio = project.issueCount === 0 ? 0 : Math.round((project.completedCount / project.issueCount) * 100);
  return project.progress == null ? ratio : project.progress <= 1 ? Math.round(project.progress * 100) : Math.round(project.progress);
}

export function filterProjects(projects: readonly ProjectRow[], filters: ProjectFilters, now = Date.now()): ProjectRow[] {
  const query = filters.query.trim().toLowerCase();
  const kept = projects.filter((project) => {
    if (filters.state !== "all" && (project.state ?? "") !== filters.state) return false;
    if (query && !(project.name ?? "").toLowerCase().includes(query)) return false;
    if (filters.agent !== "all" && !(project.topAgents ?? []).some((entry) => entry.agentKey === filters.agent)) return false;
    if (filters.chips.has("open") && (project.openCount ?? 0) === 0) return false;
    if (filters.chips.has("hideEmpty") && project.issueCount === 0) return false;
    if (filters.chips.has("attention") && !project.needsAttention) return false;
    if (filters.chips.has("favourites") && !filters.favourites.has(project.id)) return false;
    if (filters.chips.has("active30")) {
      const at = project.lastActivityAt ? Date.parse(project.lastActivityAt) : Number.NaN;
      if (!Number.isFinite(at) || now - at > 30 * 86_400_000) return false;
    }
    return true;
  });
  const byName = (a: ProjectRow, b: ProjectRow) => (a.name ?? "").localeCompare(b.name ?? "");
  return kept.sort((a, b) => {
    // Favourites always pin above the rest, whatever the sort.
    const pinA = filters.favourites.has(a.id) ? 0 : 1;
    const pinB = filters.favourites.has(b.id) ? 0 : 1;
    if (pinA !== pinB) return pinA - pinB;
    switch (filters.sort) {
      case "name":
        return byName(a, b);
      case "progress":
        return projectProgress(b) - projectProgress(a) || byName(a, b);
      case "activity":
        return (b.lastActivityAt ?? "").localeCompare(a.lastActivityAt ?? "") || byName(a, b);
      case "blocked":
        return (b.blockedCount ?? 0) - (a.blockedCount ?? 0) || byName(a, b);
      case "open":
        return (b.openCount ?? 0) - (a.openCount ?? 0) || byName(a, b);
      default:
        return b.issueCount - a.issueCount || byName(a, b);
    }
  });
}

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
  if (input.priority) patch.priority = input.priority;
  if (input.dueDate) patch.dueDate = input.dueDate;
  if (input.archived != null) patch.archived = input.archived;
  const split = (value?: string) => (value ?? "").split(",").map((label) => label.trim()).filter(Boolean);
  const addLabels = split(input.addLabels);
  const removeLabels = split(input.removeLabels);
  return {
    keys: [...keys].slice(0, 50),
    patch,
    ...(addLabels.length ? { addLabels } : {}),
    ...(removeLabels.length ? { removeLabels } : {}),
  };
}
