import { describe, expect, it } from "vitest";
import { allowRequest, bucketDurations, calendarDay, completionStreak, percentileCont, projectEta, resolveTimeZone, rollingAverage } from "../src/metrics.ts";
import { resolveScope, startOfZonedDay } from "../src/scope.ts";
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

  it("groups a BST evening onto the next London calendar day", () => {
    expect(resolveTimeZone(undefined)).toBe("Europe/London");
    expect(resolveTimeZone("not a zone")).toBe("Europe/London");
    expect(resolveTimeZone("America/New_York")).toBe("America/New_York");
    // 2026-06-30 23:30 UTC is 2026-07-01 00:30 in Europe/London (BST, UTC+1).
    expect(calendarDay(new Date("2026-06-30T23:30:00.000Z"), "Europe/London")).toBe("2026-07-01");
    expect(calendarDay(new Date("2026-06-30T23:30:00.000Z"), "UTC")).toBe("2026-06-30");
    expect(startOfZonedDay("2026-07-01", "Europe/London")).toBe("2026-06-30T23:00:00.000Z");
    const week = resolveScope({ range: "7d" }, new Date("2026-06-30T23:30:00.000Z"));
    expect(week.from).toBe(startOfZonedDay("2026-06-25", "Europe/London"));
    expect(week.to).toBe(startOfZonedDay("2026-07-02", "Europe/London"));
    expect(percentileCont([10, 20, 30, 40], 0.5)).toBe(25);
    expect(rollingAverage([1, 1, 1, 5], 4)).toEqual([null, null, null, 2]);
  });

  it("stops a burst before the limit without keeping old hits", () => {
    const bucket = { timestamps: [] as number[] };
    expect(allowRequest(bucket, 1_000, 2, 60_000)).toBe(true);
    expect(allowRequest(bucket, 1_100, 2, 60_000)).toBe(true);
    expect(allowRequest(bucket, 1_200, 2, 60_000)).toBe(false);
    expect(allowRequest(bucket, 70_000, 2, 60_000)).toBe(true);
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
