/** PR review-queue buckets (PRJ-624), shared by /pulls and Your desk. */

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

export function isOpenPull(pull: ReviewPull): boolean {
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

/** Primary bucket for an open PR; null when merged/closed. */
export function pullBucket(pull: ReviewPull): Exclude<ReviewBucket, "oldest"> | null {
  if (!isOpenPull(pull)) return null;
  if (pull.draft) return "draft";
  const tone = ciTone(pull.ciStatus);
  if (tone === "failing") return "ci-failing";
  if (tone === "green" && pull.draft === false) return "ready";
  return "waiting";
}

export function bucketPulls<T extends ReviewPull>(pulls: T[], bucket: ReviewBucket): T[] {
  const open = pulls.filter(isOpenPull);
  if (bucket === "oldest") {
    return [...open].sort((a, b) => (a.createdAt ?? "").localeCompare(b.createdAt ?? ""));
  }
  return open.filter((pull) => pullBucket(pull) === bucket);
}

export function bucketCounts(pulls: ReviewPull[]): Record<ReviewBucket, number> {
  return {
    ready: bucketPulls(pulls, "ready").length,
    "ci-failing": bucketPulls(pulls, "ci-failing").length,
    draft: bucketPulls(pulls, "draft").length,
    waiting: bucketPulls(pulls, "waiting").length,
    oldest: pulls.filter(isOpenPull).length,
  };
}

export function pullAgeLabel(createdAt: string | null, now = Date.now()): string {
  if (!createdAt) return "age unknown";
  const ms = now - new Date(createdAt).getTime();
  if (!Number.isFinite(ms) || ms < 0) return "just opened";
  const hours = Math.floor(ms / 3_600_000);
  if (hours < 1) return "under 1h old";
  if (hours < 48) return `${hours}h old`;
  return `${Math.floor(hours / 24)}d old`;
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
