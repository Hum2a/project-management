import { describe, expect, it } from "vitest";
import {
  blockedReason,
  compareWork,
  excerpt,
  parseContextQuery,
  parseWorkQuery,
  suggestedNextAction,
  workReasons,
  workScore,
  type RankableWork,
} from "../src/agent-work.ts";

const TODAY = "2026-12-16";
const item = (over: Partial<RankableWork>): RankableWork => ({
  key: "PRJ-1",
  priority: 3,
  dueDate: null,
  milestoneTargetDate: null,
  createdAt: "2026-12-01T09:00:00.000Z",
  unblocks: 0,
  blocked: false,
  inProgress: false,
  ...over,
});

describe("parseWorkQuery", () => {
  it("defaults and caps limit, parses include", () => {
    expect(parseWorkQuery({})).toEqual({ ok: true, value: { limit: 20, include: null } });
    expect(parseWorkQuery({ limit: "500" })).toEqual({ ok: true, value: { limit: 50, include: null } });
    expect(parseWorkQuery({ limit: "5", include: "next,pulls,next" })).toEqual({
      ok: true,
      value: { limit: 5, include: ["next", "pulls"] },
    });
  });
  it("rejects bad limit and unknown sections", () => {
    expect(parseWorkQuery({ limit: "0" }).ok).toBe(false);
    expect(parseWorkQuery({ limit: "soon" }).ok).toBe(false);
    const bad = parseWorkQuery({ include: "next,nope" });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error).toContain("nope");
  });
});

describe("parseContextQuery", () => {
  it("defaults to recent comments and capped activity", () => {
    expect(parseContextQuery({})).toEqual({
      ok: true,
      value: { comments: "recent", commentLimit: 20, activityLimit: 20 },
    });
    expect(parseContextQuery({ comments: "all", activity: "500" })).toEqual({
      ok: true,
      value: { comments: "all", commentLimit: 100, activityLimit: 100 },
    });
    expect(parseContextQuery({ activity: "0" })).toEqual({
      ok: true,
      value: { comments: "recent", commentLimit: 20, activityLimit: 0 },
    });
  });
  it("rejects bad values", () => {
    expect(parseContextQuery({ comments: "some" }).ok).toBe(false);
    expect(parseContextQuery({ activity: "-1" }).ok).toBe(false);
  });
});

describe("work ranking", () => {
  it("urgent overdue unblocking work outranks plain medium work", () => {
    const hot = item({ key: "PRJ-2", priority: 1, dueDate: "2026-12-14", unblocks: 3 });
    const plain = item({ key: "PRJ-3", priority: 3 });
    expect(workScore(hot, TODAY)).toBeGreaterThan(workScore(plain, TODAY));
    expect([plain, hot].sort((a, b) => compareWork(a, b, TODAY))[0]?.key).toBe("PRJ-2");
    expect(workReasons(hot, TODAY)).toEqual([
      "urgent priority",
      "overdue by 2d",
      "unblocks 3 open tickets",
    ]);
  });
  it("milestone, in-progress and age lift otherwise equal work; ordering is stable", () => {
    const a = item({ key: "PRJ-9" });
    const b = item({ key: "PRJ-8", milestoneTargetDate: "2026-12-20", inProgress: true });
    expect(compareWork(b, a, TODAY)).toBeLessThan(0);
    const older = item({ key: "PRJ-7", createdAt: "2026-11-01T09:00:00.000Z" });
    const newer = item({ key: "PRJ-6", createdAt: "2026-12-15T09:00:00.000Z" });
    expect(compareWork(older, newer, TODAY)).toBeLessThan(0);
    expect(compareWork(a, item({ key: "PRJ-9" }), TODAY)).toBe(0);
  });
});

describe("ticket context derivation", () => {
  const base = {
    key: "PRJ-627",
    status: "todo",
    agent: "muse",
    blocked: false,
    openBlockers: [],
    openPulls: [],
    hasComments: false,
  };
  it("explains blockers and waits on their owner", () => {
    const state = { ...base, blocked: true, openBlockers: [{ key: "PRJ-600", agent: "dot" }] };
    expect(blockedReason(state)).toBe("Blocked by PRJ-600 (dot).");
    expect(suggestedNextAction(state)).toContain("Wait on PRJ-600 (dot)");
    const unassigned = { ...base, blocked: true, openBlockers: [{ key: "LAB-2", agent: null }] };
    expect(suggestedNextAction(unassigned)).toContain("no assigned agent");
    const flagOnly = { ...base, blocked: true };
    expect(blockedReason(flagOnly)).toContain("no open blocker");
    expect(blockedReason(base)).toBeNull();
  });
  it("prioritises failing CI, then green PRs, then pickup", () => {
    expect(
      suggestedNextAction({ ...base, status: "in_review", openPulls: [{ key: "github:Hum2a/x#1", ci: "failing", draft: false }] }),
    ).toContain("Fix CI");
    expect(
      suggestedNextAction({ ...base, status: "in_review", openPulls: [{ key: "github:Hum2a/x#1", ci: "green", draft: false }] }),
    ).toContain("Review and merge");
    expect(suggestedNextAction({ ...base, agent: null })).toContain("Claim PRJ-627");
    expect(suggestedNextAction(base)).toContain("Pick up PRJ-627");
    expect(suggestedNextAction({ ...base, status: "done" })).toContain("no action");
  });
  it("excerpts long text", () => {
    expect(excerpt("short", 10)).toBe("short");
    expect(excerpt("0123456789abcdef", 10)).toBe("012345678…");
    expect(excerpt(null, 10)).toBeNull();
  });
});
