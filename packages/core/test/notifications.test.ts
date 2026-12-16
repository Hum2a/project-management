import { describe, expect, it } from "vitest";
import {
  NOTIFICATION_RULES,
  RECOMMENDED_NOTIFICATION_RULE_IDS,
  isNotificationRule,
  notificationDrafts,
  type InsightSnapshot,
} from "../src/notifications.ts";

const snapshot: InsightSnapshot = {
  now: "2026-12-16T12:00:00.000Z",
  syncError: true,
  syncUpdatedAt: "2026-12-10T00:00:00.000Z",
  githubStatus: "error",
  stale: [{ id: "s1", identifier: "PRJ-1", title: "Old work" }],
  blocked: [{ id: "b1", identifier: "PRJ-2", title: "Waiting on a decision" }],
  idleAgents: [{ agentKey: "muse", openCount: 2 }],
  overdueMilestones: [{ id: "m1", name: "Launch", projectId: "p1", targetDate: "2026-12-01" }],
};

describe("notification rules (PRJ-617)", () => {
  it("recommended set is the low-noise operational rules, all real rule ids", () => {
    expect(RECOMMENDED_NOTIFICATION_RULE_IDS).toEqual([
      "sync_failure",
      "archive_drift",
      "blocked_work",
      "overdue_milestones",
    ]);
    for (const id of RECOMMENDED_NOTIFICATION_RULE_IDS) expect(isNotificationRule(id)).toBe(true);
    expect(NOTIFICATION_RULES.filter((rule) => rule.recommended).map((rule) => rule.id)).toEqual([
      ...RECOMMENDED_NOTIFICATION_RULE_IDS,
    ]);
  });

  it("recommended rules produce relevant notifications and skip the noisy nudges", () => {
    const drafts = notificationDrafts(RECOMMENDED_NOTIFICATION_RULE_IDS, snapshot);
    expect(drafts.map((draft) => draft.ruleId)).toEqual([
      "sync_failure",
      "archive_drift",
      "blocked_work",
      "overdue_milestones",
    ]);
    expect(drafts.find((draft) => draft.ruleId === "blocked_work")?.href).toBe("/issues/PRJ-2");
  });

  it("nothing is produced while every rule is off, and unknown ids are ignored", () => {
    expect(notificationDrafts([], snapshot)).toEqual([]);
    expect(notificationDrafts(["not_a_rule"], snapshot)).toEqual([]);
  });
});
