import { describe, expect, it } from "vitest";
import { bucketDurations, completionStreak, projectEta } from "../src/metrics.ts";
import { buildSampleChangeSet, SAMPLE_NOTE } from "../src/sample.ts";

describe("dashboard metrics", () => {
  it("counts a completion streak through yesterday when today is still empty", () => {
    const streak = completionStreak(["2026-06-01", "2026-06-02", "2026-06-03"], "2026-06-04");
    expect(streak.currentDays).toBe(3);
    expect(streak.longestDays).toBe(3);
    expect(completionStreak(["2026-06-01", "2026-06-03"], "2026-06-03").currentDays).toBe(1);
  });

  it("projects an ETA from four weeks of velocity", () => {
    const eta = projectEta(8, 4, new Date("2026-06-01T00:00:00.000Z"));
    expect(eta.weeklyVelocity).toBe(1);
    expect(eta.weeks).toBe(8);
    expect(eta.projectedDate?.slice(0, 10)).toBe("2026-07-27");
    expect(projectEta(3, 0, new Date("2026-06-01T00:00:00.000Z")).projectedDate).toBeNull();
  });

  it("buckets cycle times and keeps sample rows marked as synthetic", () => {
    const buckets = bucketDurations([30 * 60 * 1000, 2 * 86_400_000, 20 * 86_400_000]);
    expect(buckets.find((bucket) => bucket.label === "< 1h")?.count).toBe(1);
    expect(buckets.find((bucket) => bucket.label === "1–3d")?.count).toBe(1);
    expect(buckets.find((bucket) => bucket.label === "> 2w")?.count).toBe(1);
    const sample = buildSampleChangeSet();
    expect(SAMPLE_NOTE).toMatch(/not a Linear export/i);
    expect(sample.issues.every((issue) => issue.id.startsWith("sample:"))).toBe(true);
    expect(JSON.stringify(sample)).not.toMatch(/humza\.website|lin_api_|postgres:\/\//i);
  });
});
