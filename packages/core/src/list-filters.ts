/**
 * Filters and sorts the web app applies to lists, shared with the API so
 * `/api/projects`, `/api/desk`, `/api/agents/:key/inbox` and `/api/pulls`
 * accept the same filters as the UI (PRJ-618 projects, PRJ-616 inbox,
 * PRJ-624 review queue).
 */

type Query = Record<string, string | undefined>;
type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };
const DAY = 86_400_000;

// ---- Projects -----------------------------------------------------------------

export interface ProjectListRow {
  id: string;
  name: string | null;
  state: string | null;
  progress: number | null;
  issueCount: number;
  completedCount: number;
  openCount?: number;
  blockedCount?: number;
  lastActivityAt?: string | null;
  topAgents?: { agentKey: string | null; open: number }[];
  needsAttention?: boolean;
}

export const PROJECT_CHIPS = ["open", "active30", "attention", "hideEmpty", "favourites"] as const;
export type ProjectChip = (typeof PROJECT_CHIPS)[number];
export const PROJECT_SORTS = ["issues", "progress", "name", "activity", "blocked", "open"] as const;
export type ProjectSort = (typeof PROJECT_SORTS)[number];

export interface ProjectFilters {
  query: string;
  state: string;
  agent: string;
  chips: ReadonlySet<ProjectChip>;
  favourites: ReadonlySet<string>;
  sort: ProjectSort;
}

function projectProgress(project: ProjectListRow): number {
  const ratio = project.issueCount === 0 ? 0 : Math.round((project.completedCount / project.issueCount) * 100);
  return project.progress == null ? ratio : project.progress <= 1 ? Math.round(project.progress * 100) : Math.round(project.progress);
}

export function filterProjects<T extends ProjectListRow>(projects: readonly T[], filters: ProjectFilters, now = Date.now()): T[] {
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
      if (!Number.isFinite(at) || now - at > 30 * DAY) return false;
    }
    return true;
  });
  const byName = (a: T, b: T) => (a.name ?? "").localeCompare(b.name ?? "");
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

/** Query keys the /projects page puts in its URL. */
export const PROJECT_LIST_QUERY = ["q", "state", "agent", "show", "sort"] as const;

/** Parse `/api/projects` filter params (the same names the /projects URL uses). Null = no filtering asked for. */
export function parseProjectListQuery(query: Query, favourites: readonly string[]): Parsed<ProjectFilters | null> {
  if (!PROJECT_LIST_QUERY.some((key) => query[key] != null && query[key] !== "")) return { ok: true, value: null };
  const chips = new Set<ProjectChip>();
  for (const raw of (query.show ?? "").split(",").map((chip) => chip.trim()).filter(Boolean)) {
    if (!(PROJECT_CHIPS as readonly string[]).includes(raw)) return { ok: false, error: `show must be a comma list of ${PROJECT_CHIPS.join(", ")}` };
    chips.add(raw as ProjectChip);
  }
  const sort = (query.sort || "issues") as ProjectSort;
  if (!(PROJECT_SORTS as readonly string[]).includes(sort)) return { ok: false, error: `sort must be one of ${PROJECT_SORTS.join(", ")}` };
  return {
    ok: true,
    value: {
      query: query.q ?? "",
      state: query.state || "all",
      agent: query.agent?.toLowerCase() || "all",
      chips,
      favourites: new Set(favourites),
      sort,
    },
  };
}

// ---- Inbox (Needs-<agent>) ------------------------------------------------------

export interface InboxListItem {
  channel: string;
  projectName: string | null;
  unread: boolean;
  createdAt: string | null;
}

export const INBOX_CHANNELS = ["ping", "board", "comment", "dialog", "ticket"] as const;

export interface InboxFilters {
  channel: string;
  project: string;
  unreadOnly: boolean;
  maxAgeDays: number | null;
}

export function filterInbox<T extends InboxListItem>(items: readonly T[], filters: InboxFilters, now = Date.now()): T[] {
  return items.filter((item) => {
    if (filters.channel !== "all" && item.channel !== filters.channel) return false;
    if (filters.project !== "all" && item.projectName !== filters.project) return false;
    if (filters.unreadOnly && !item.unread) return false;
    if (filters.maxAgeDays != null) {
      const at = item.createdAt ? Date.parse(item.createdAt) : Number.NaN;
      if (!Number.isFinite(at) || now - at > filters.maxAgeDays * DAY) return false;
    }
    return true;
  });
}

/** Inbox query keys: channel, project, unread=1, maxAgeDays. Null = no filtering asked for. */
export function parseInboxQuery(query: Query): Parsed<InboxFilters | null> {
  const { channel, project, unread, maxAgeDays } = query;
  if (!channel && !project && !unread && !maxAgeDays) return { ok: true, value: null };
  if (channel && channel !== "all" && !(INBOX_CHANNELS as readonly string[]).includes(channel)) {
    return { ok: false, error: `channel must be all or one of ${INBOX_CHANNELS.join(", ")}` };
  }
  if (unread && !["1", "true", "0", "false"].includes(unread)) return { ok: false, error: "unread must be 1/true or 0/false" };
  let age: number | null = null;
  if (maxAgeDays) {
    age = Number(maxAgeDays);
    if (!Number.isInteger(age) || age < 1 || age > 3650) return { ok: false, error: "maxAgeDays must be an integer 1-3650" };
  }
  return {
    ok: true,
    value: { channel: channel || "all", project: project || "all", unreadOnly: unread === "1" || unread === "true", maxAgeDays: age },
  };
}

// ---- PR review queue ---------------------------------------------------------

export interface ReviewPull {
  id: string;
  displayId: string | null;
  title: string | null;
  stateName: string | null;
  draft: boolean | null;
  agentKey: string | null;
  createdAt: string | null;
  updatedAt?: string | null;
  mergedAt: string | null;
  repo: string | null;
  url: string | null;
  ciStatus: string | null;
  reviewState?: string | null;
  linkedTicket?: { key: string; title: string | null } | null;
}

export type ReviewBucket = "ready" | "ci-failing" | "draft" | "waiting" | "oldest";

export const REVIEW_BUCKETS: { value: ReviewBucket; label: string; hint: string }[] = [
  { value: "ready", label: "Ready", hint: "Not draft, CI green" },
  { value: "ci-failing", label: "CI failing", hint: "Checks need fixing" },
  { value: "draft", label: "Draft", hint: "Still being worked on" },
  { value: "waiting", label: "Waiting on agent", hint: "Open, CI pending or unknown" },
  { value: "oldest", label: "Oldest open", hint: "Longest-waiting first" },
];

const FAILING = new Set(["failure", "failed", "error", "timed_out", "cancelled", "action_required", "startup_failure"]);
const GREEN = new Set(["success", "passed", "neutral", "skipped"]);

export function isOpenPull(pull: Pick<ReviewPull, "mergedAt" | "stateName">): boolean {
  if (pull.mergedAt) return false;
  const state = (pull.stateName ?? "").toLowerCase();
  return state === "open" || state === "";
}

export function ciTone(ciStatus: string | null): "green" | "failing" | "pending" | "unknown" {
  const value = (ciStatus ?? "").toLowerCase();
  if (GREEN.has(value)) return "green";
  if (FAILING.has(value)) return "failing";
  if (value) return "pending";
  return "unknown";
}

/** Primary review bucket for an open PR; null when merged/closed. */
export function reviewBucket(pull: Pick<ReviewPull, "mergedAt" | "stateName" | "draft" | "ciStatus">): Exclude<ReviewBucket, "oldest"> | null {
  if (!isOpenPull(pull)) return null;
  if (pull.draft) return "draft";
  const tone = ciTone(pull.ciStatus);
  if (tone === "failing") return "ci-failing";
  if (tone === "green" && pull.draft === false) return "ready";
  return "waiting";
}

export function bucketPulls<T extends Pick<ReviewPull, "mergedAt" | "stateName" | "draft" | "ciStatus" | "createdAt">>(pulls: T[], bucket: ReviewBucket): T[] {
  const open = pulls.filter(isOpenPull);
  if (bucket === "oldest") {
    return [...open].sort((a, b) => (a.createdAt ?? "").localeCompare(b.createdAt ?? ""));
  }
  return open.filter((pull) => reviewBucket(pull) === bucket);
}

export function bucketCounts(pulls: Pick<ReviewPull, "mergedAt" | "stateName" | "draft" | "ciStatus" | "createdAt">[]): Record<ReviewBucket, number> {
  return {
    ready: bucketPulls(pulls, "ready").length,
    "ci-failing": bucketPulls(pulls, "ci-failing").length,
    draft: bucketPulls(pulls, "draft").length,
    waiting: bucketPulls(pulls, "waiting").length,
    oldest: pulls.filter(isOpenPull).length,
  };
}

export function reviewChecklist(pull: ReviewPull): string {
  const lines = [
    `Review checklist — ${pull.displayId ?? pull.id} ${pull.title ?? ""}`.trim(),
    pull.url ? `PR: ${pull.url}` : null,
    pull.repo ? `Repo: ${pull.repo}` : null,
    pull.linkedTicket ? `Ticket: ${pull.linkedTicket.key}${pull.linkedTicket.title ? ` — ${pull.linkedTicket.title}` : ""}` : "Ticket: none linked — check the PR closes the right ticket",
    `CI: ${pull.ciStatus ?? "unknown"}`,
    "",
    "- [ ] Diff matches the ticket's acceptance criteria",
    "- [ ] Tests cover the change and CI is green",
    "- [ ] No secrets, no force-push, free tier only",
    "- [ ] Merge, deploy and verify live (or say why not)",
    "- [ ] Close the linked ticket with what shipped",
  ];
  return lines.filter((line) => line != null).join("\n");
}
