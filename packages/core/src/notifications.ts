export const NOTIFICATION_RULES = [
  {
    id: "sync_failure",
    label: "Sync failures",
    description: "The Linear sync recorded an error.",
    recommended: true,
  },
  {
    id: "archive_drift",
    label: "Archive drift",
    description: "Sync has not updated for 36 hours, or the GitHub pending count failed.",
    recommended: true,
  },
  {
    id: "stale_work",
    label: "Stale issues",
    description: "In-progress issues with no update for 7 days.",
    recommended: false,
  },
  {
    id: "blocked_work",
    label: "Blocked issues",
    description: "Issues marked blocked.",
    recommended: true,
  },
  {
    id: "idle_agents",
    label: "Idle agents",
    description: "Agents with in-progress work untouched for 14 days.",
    recommended: false,
  },
  {
    id: "overdue_milestones",
    label: "Overdue milestones",
    description: "Milestones past their target date with unfinished issues.",
    recommended: true,
  },
] as const;

export type NotificationRuleId = (typeof NOTIFICATION_RULES)[number]["id"];

/**
 * The low-noise starter set offered by the bell's "Enable recommended"
 * action (PRJ-617): operational failures and work that needs a human,
 * without the weekly-cadence stale/idle nudges. Enabling these is always
 * an explicit human/agent action; nothing turns itself on.
 */
export const RECOMMENDED_NOTIFICATION_RULE_IDS: readonly NotificationRuleId[] =
  NOTIFICATION_RULES.filter((rule) => rule.recommended).map((rule) => rule.id);

const RULE_IDS = new Set<string>(NOTIFICATION_RULES.map((rule) => rule.id));

export function isNotificationRule(value: string): value is NotificationRuleId {
  return RULE_IDS.has(value);
}

export interface NotificationDraft {
  ruleId: NotificationRuleId;
  title: string;
  body: string;
  href: string | null;
  fingerprint: string;
}

export interface NoticeIssue {
  id: string;
  identifier: string | null;
  title: string | null;
}

export interface InsightSnapshot {
  now: string;
  syncError: boolean;
  syncUpdatedAt: string | null;
  githubStatus: string | null;
  stale: readonly NoticeIssue[];
  blocked: readonly NoticeIssue[];
  idleAgents: readonly { agentKey: string; openCount: number }[];
  overdueMilestones: readonly { id: string; name: string | null; projectId: string | null; targetDate: string | null }[];
}

const DRIFT_AFTER_MS = 36 * 60 * 60 * 1000;
const DRAFT_CAP = 40;

/** Drafts are produced only for rules the caller says are enabled. An empty list sends nothing. */
export function notificationDrafts(enabledRuleIds: readonly string[], snapshot: InsightSnapshot): NotificationDraft[] {
  const enabled = new Set(enabledRuleIds.filter(isNotificationRule));
  const drafts: NotificationDraft[] = [];
  if (enabled.has("sync_failure") && snapshot.syncError) {
    drafts.push({
      ruleId: "sync_failure",
      title: "Sync failed",
      body: "The Linear sync recorded an error. The overview shows the sync status.",
      href: "/",
      fingerprint: "sync_failure:open",
    });
  }
  if (enabled.has("archive_drift") && archiveDrifted(snapshot)) {
    drafts.push({
      ruleId: "archive_drift",
      title: "Archive may have drifted",
      body: "Sync has not updated for 36 hours, or the GitHub pending count failed.",
      href: "/",
      fingerprint: `archive_drift:${snapshot.githubStatus === "error" ? "github" : "sync"}`,
    });
  }
  if (enabled.has("stale_work")) {
    for (const issue of snapshot.stale) {
      drafts.push(issueDraft("stale_work", "Stale", issue, "/issues"));
    }
  }
  if (enabled.has("blocked_work")) {
    for (const issue of snapshot.blocked) {
      drafts.push(issueDraft("blocked_work", "Blocked", issue, "/issues"));
    }
  }
  if (enabled.has("idle_agents")) {
    for (const agent of snapshot.idleAgents) {
      drafts.push({
        ruleId: "idle_agents",
        title: `${agent.agentKey} looks idle`,
        body: `${agent.openCount} in-progress issue${agent.openCount === 1 ? "" : "s"} with no update for 14 days.`,
        href: `/agents/${encodeURIComponent(agent.agentKey)}`,
        fingerprint: `idle_agents:${agent.agentKey}`,
      });
    }
  }
  if (enabled.has("overdue_milestones")) {
    for (const milestone of snapshot.overdueMilestones) {
      drafts.push({
        ruleId: "overdue_milestones",
        title: `Overdue: ${milestone.name ?? "Milestone"}`,
        body: milestone.targetDate ? `Target date ${milestone.targetDate} has passed.` : "This milestone is past its target date.",
        href: milestone.projectId ? `/projects/${encodeURIComponent(milestone.projectId)}` : "/projects",
        fingerprint: `overdue_milestones:${milestone.id}`,
      });
    }
  }
  return drafts.slice(0, DRAFT_CAP);
}

function archiveDrifted(snapshot: InsightSnapshot): boolean {
  if (snapshot.githubStatus === "error") return true;
  if (!snapshot.syncUpdatedAt) return true;
  const updated = Date.parse(snapshot.syncUpdatedAt);
  if (!Number.isFinite(updated)) return true;
  const now = Date.parse(snapshot.now);
  if (!Number.isFinite(now)) return false;
  return now - updated >= DRIFT_AFTER_MS;
}

function issueDraft(ruleId: NotificationRuleId, prefix: string, issue: NoticeIssue, href: string): NotificationDraft {
  const name = issue.identifier ?? issue.id;
  return {
    ruleId,
    title: `${prefix}: ${name}`,
    body: issue.title ?? name,
    href: issue.identifier ? `/issues/${encodeURIComponent(issue.identifier)}` : href,
    fingerprint: `${ruleId}:${issue.id}`,
  };
}
