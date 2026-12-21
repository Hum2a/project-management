import { describe, expect, it } from "vitest";
import {
  DEFAULT_PLATFORM_RULES, approvalBlockers, approvalState, checkPublish, checklistState, contentType, liveApproval, minimumFps, parseApprovalDecision, parseCheck, parseRightsRecord,
  type ApprovalRecord, type CheckRecord,
} from "../src/index.ts";

const approval = (over: Partial<ApprovalRecord> = {}): ApprovalRecord => ({
  id: "APR-1", itemVersion: 3, platformAccount: "bounce-ig", assetId: null, decision: "approved", note: null, decidedBy: "humza", decidedAt: "2026-12-21T10:00:00Z", revokedAt: null, ...over,
});

describe("parsing (PRJ-1840)", () => {
  it("approvals are per account and exact version, and non-approvals say why", () => {
    expect(parseApprovalDecision({ platformAccount: "bounce-ig", decision: "approved", expectedVersion: 3 })).toMatchObject({ ok: true });
    expect(parseApprovalDecision({ decision: "approved", expectedVersion: 3 }).ok).toBe(false);
    expect(parseApprovalDecision({ platformAccount: "x", decision: "approved" }).ok).toBe(false);
    expect(parseApprovalDecision({ platformAccount: "x", decision: "rejected", expectedVersion: 1 }).ok).toBe(false);
    expect(parseApprovalDecision({ platformAccount: "x", decision: "yes", expectedVersion: 1 }).ok).toBe(false);
    expect(parseApprovalDecision({ platformAccount: "x", decision: "approved", expectedVersion: 1, assetId: "asset-4" })).toMatchObject({ ok: true, value: { assetId: "ASSET-4" } });
  });
  it("checks and rights records", () => {
    expect(parseCheck({ list: "review", label: "Hook lands", checked: true })).toMatchObject({ ok: true });
    expect(parseCheck({ list: "legal", label: "x", checked: true }).ok).toBe(false);
    expect(parseRightsRecord({ kind: "ip-decision", itemId: "cnt-1" }).ok).toBe(false);
    expect(parseRightsRecord({ kind: "ip-decision", decision: "allow", terms: "Parody, no franchise assets", itemId: "cnt-1" })).toMatchObject({ ok: true, value: { itemId: "CNT-1" } });
    expect(parseRightsRecord({ kind: "licence", evidenceUrl: "http://x.test", assetId: "ASSET-1" }).ok).toBe(false);
    expect(parseRightsRecord({ kind: "licence", holder: "Artist" }).ok).toBe(false);
    expect(parseRightsRecord({ kind: "licence", expiresOn: "next year", itemId: "CNT-1" }).ok).toBe(false);
  });
});

describe("state", () => {
  it("checks count only for the version they were made on", () => {
    const def = contentType("article")!;
    const all = [...def.reviewChecklist.map((label) => ({ list: "review" as const, label })), ...def.rightsChecklist.map((label) => ({ list: "rights" as const, label }))];
    const checks: CheckRecord[] = all.map((c) => ({ ...c, itemVersion: 3, checkedBy: "humza", checkedAt: null }));
    expect(checklistState("article", checks, 3)).toMatchObject({ complete: true, missing: [] });
    const later = checklistState("article", checks, 4);
    expect(later.complete).toBe(false);
    expect(later.review.every((l) => l.stale && !l.checked)).toBe(true);
  });
  it("approval state per target: approved, stale after an edit, changes, missing; revoked ones do not count", () => {
    const state = approvalState(["bounce-ig", "yt", "tt", "x"], [
      approval(),
      approval({ id: "APR-2", platformAccount: "yt", itemVersion: 2 }),
      approval({ id: "APR-3", platformAccount: "tt", decision: "changes_requested", note: "Caption too long" }),
      approval({ id: "APR-4", platformAccount: "x", revokedAt: "2026-12-21T11:00:00Z" }),
    ], 3);
    expect(state.targets.map((t) => t.status)).toEqual(["approved", "stale", "changes_requested", "missing"]);
    expect(state).toMatchObject({ ready: false, missing: ["yt", "tt", "x"] });
    expect(approvalState([], [], 1).ready).toBe(false);
    expect(liveApproval([approval()], "bounce-ig", 3)?.id).toBe("APR-1");
    expect(liveApproval([approval()], "bounce-ig", 4)).toBeNull();
  });
});

describe("the approval gate", () => {
  const ready = { complete: true, missing: [], review: [], rights: [] };
  const base = { type: "article", stage: "approval", rightsStatus: "cleared", ipRisk: "low", rightsOrigin: "original", checklist: ready, ipDecision: null, asset: null };
  it("passes a clean article", () => {
    expect(approvalBlockers(base, "CNT-1")).toEqual([]);
  });
  it("needs the stage, checklists, cleared rights and Humza's IP decision for fan-inspired work", () => {
    const out = approvalBlockers({ ...base, stage: "edit", checklist: { ...ready, complete: false, missing: ["Hook lands"] }, rightsStatus: "unchecked", rightsOrigin: "fan-inspired" }, "CNT-1");
    expect(out).toEqual([
      "Move the item to Waiting for approval first", "Finish the checklists for this version: Hook lands", "Mark the rights cleared first",
      "Needs Humza's IP decision (a rights record of kind ip-decision that says allow)",
    ]);
    expect(approvalBlockers({ ...base, ipRisk: "high", ipDecision: "allow" }, "CNT-1")).toEqual([]);
  });
  it("video approvals name one current file whose frame rate was measured and is high enough", () => {
    expect(minimumFps("reel")).toBe(60);
    expect(minimumFps("article")).toBeNull();
    const video = { id: "ASSET-9", kind: "video", itemId: "CNT-1", isCurrent: true, archivedAt: null, media: { fpsMeasured: 60, fpsMethod: "ffprobe" } };
    const reel = { ...base, type: "reel" };
    expect(approvalBlockers(reel, "CNT-1")).toEqual(["Name the exact file being approved (assetId): video approvals are for one file"]);
    expect(approvalBlockers({ ...reel, asset: video }, "CNT-1")).toEqual([]);
    expect(approvalBlockers({ ...reel, asset: { ...video, media: { fpsClaimed: 60 } } }, "CNT-1")).toEqual(["Check the frame rate on ASSET-9 itself first (record the measured fps and how)"]);
    expect(approvalBlockers({ ...reel, asset: { ...video, media: { fpsMeasured: 10 } } }, "CNT-1")).toEqual(["ASSET-9 measured 10 fps; this type needs at least 60 fps"]);
    expect(approvalBlockers({ ...reel, asset: { ...video, isCurrent: false, itemId: "CNT-2" } }, "CNT-1")).toEqual(["ASSET-9 is not linked to this item", "ASSET-9 is not the current version"]);
  });
  it("the publish check honours approvals and IP decisions, but the Turtwig rule still wins", () => {
    const account = { key: "bounce-ig", platform: "instagram", handle: "@bounceyballer", rules: { ...DEFAULT_PLATFORM_RULES, allowedTypes: [], blockedActors: [], allowedActors: [], maxPostsPerDay: null, minMinutesBetweenPosts: null, quietHours: null, aiDisclosureRequired: false } };
    const item = { type: "reel", series: "Bounce Reels", stage: "approval" as const, rightsStatus: "cleared", ipRisk: "high" };
    expect(checkPublish({ actor: "humza", account, item, approval: { version: 3 }, ipDecision: "allow" })).toMatchObject({ allowed: true });
    expect(checkPublish({ actor: "humza", account, item, approval: { version: 3 }, ipDecision: "deny" }).blocks.map((b) => b.rule)).toEqual(["ip-risk-high"]);
    expect(checkPublish({ actor: "turtwig", account, item, approval: { version: 3 }, ipDecision: "allow" })).toMatchObject({ allowed: false, systemRuleHit: "turtwig-bounce-instagram" });
  });
});
