import { describe, expect, it } from "vitest";
import { bucketCounts, bucketPulls, pullAgeLabel, pullBucket, reviewChecklist, type ReviewPull } from "./pull-review";

const base: ReviewPull = {
  id: "github:Hum2a/x#1", displayId: "Hum2a/x#1", title: "Ship it", stateName: "Open",
  draft: false, agentKey: "muse", createdAt: "2026-12-14T00:00:00Z", mergedAt: null,
  repo: "Hum2a/x", url: "https://github.com/Hum2a/x/pull/1", ciStatus: "success",
  linkedTicket: { key: "PRJ-624", title: "Review queue" },
};

describe("pull review buckets", () => {
  it("classifies ready / failing / draft / waiting", () => {
    expect(pullBucket(base)).toBe("ready");
    expect(pullBucket({ ...base, ciStatus: "failure" })).toBe("ci-failing");
    expect(pullBucket({ ...base, draft: true })).toBe("draft");
    expect(pullBucket({ ...base, ciStatus: null })).toBe("waiting");
    expect(pullBucket({ ...base, ciStatus: "pending" })).toBe("waiting");
    expect(pullBucket({ ...base, mergedAt: "2026-12-15T00:00:00Z" })).toBeNull();
  });
  it("counts and sorts oldest first", () => {
    const pulls = [base, { ...base, id: "2", createdAt: "2026-12-10T00:00:00Z", ciStatus: "failure" }];
    expect(bucketCounts(pulls)).toEqual({ ready: 1, "ci-failing": 1, draft: 0, waiting: 0, oldest: 2 });
    expect(bucketPulls(pulls, "oldest")[0]?.id).toBe("2");
  });
  it("labels age and builds a plain-text checklist", () => {
    expect(pullAgeLabel("2026-12-14T00:00:00Z", Date.parse("2026-12-16T12:00:00Z"))).toBe("2d old");
    const text = reviewChecklist(base);
    expect(text).toContain("PRJ-624");
    expect(text).toContain("https://github.com/Hum2a/x/pull/1");
    expect(text).toContain("- [ ]");
  });
});
