import { describe, expect, it } from "vitest";
import { compareDecisionItems, nativeTicketKey, projectAttentionReasons, pullBucket } from "../src/desk.ts";

describe("pullBucket", () => {
  it("buckets ready, failing, draft and pending PRs", () => {
    expect(pullBucket({ draft: false, ciStatus: "success" })).toBe("ready");
    expect(pullBucket({ draft: false, ciStatus: "failure" })).toBe("failing");
    expect(pullBucket({ draft: true, ciStatus: "success" })).toBe("draft");
    expect(pullBucket({ draft: true, ciStatus: "failure" })).toBe("failing");
    expect(pullBucket({ draft: false, ciStatus: null })).toBe("pending");
  });
});

describe("projectAttentionReasons", () => {
  const now = new Date("2026-12-16T00:00:00Z");
  it("flags blocked, stale and long-quiet open work", () => {
    expect(
      projectAttentionReasons(
        { issueCount: 9, openCount: 4, blockedCount: 2, staleCount: 1, lastActivityAt: "2026-10-01T00:00:00Z" },
        now,
      ),
    ).toEqual(["2 blocked", "1 stale", "no activity in 30+ days"]);
  });
  it("leaves empty and recently active projects alone", () => {
    expect(
      projectAttentionReasons({ issueCount: 0, openCount: 0, blockedCount: 0, staleCount: 0, lastActivityAt: null }, now),
    ).toEqual([]);
    expect(
      projectAttentionReasons(
        { issueCount: 3, openCount: 1, blockedCount: 0, staleCount: 0, lastActivityAt: "2026-12-15T00:00:00Z" },
        now,
      ),
    ).toEqual([]);
  });
});

describe("compareDecisionItems", () => {
  it("orders by priority, due date, then age; no priority last", () => {
    const items = [
      { priority: 0, dueDate: null, createdAt: "2026-01-01" },
      { priority: 2, dueDate: "2026-12-20", createdAt: "2026-12-01" },
      { priority: 1, dueDate: null, createdAt: "2026-12-10" },
      { priority: 2, dueDate: "2026-12-18", createdAt: "2026-12-05" },
    ];
    expect([...items].sort(compareDecisionItems).map((item) => item.priority)).toEqual([1, 2, 2, 0]);
    expect([...items].sort(compareDecisionItems)[1]?.dueDate).toBe("2026-12-18");
  });
});

describe("nativeTicketKey", () => {
  it("only returns keys for native PRJ rows", () => {
    expect(nativeTicketKey({ sourceKind: "projects", identifier: "PRJ-615" })).toBe("PRJ-615");
    expect(nativeTicketKey({ sourceKind: "projects", identifier: null, displayId: "prj-7" })).toBe("PRJ-7");
    expect(nativeTicketKey({ sourceKind: "linear", identifier: "PRJ-615" })).toBeNull();
    expect(nativeTicketKey({ sourceKind: "github", identifier: "Hum2a/repo#1" })).toBeNull();
  });
});
