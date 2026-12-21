import { describe, expect, it } from "vitest";
import { engagementRate, groupMetrics, latestSnapshots, parseAnalyticsRange, parseMetrics, totalMetrics } from "../src/content-analytics.ts";

const blank = { views: null, likes: null, comments: null, shares: null, saves: null, followersGained: null, watchSeconds: null };

describe("content analytics (PRJ-1847)", () => {
  it("parses a snapshot: whole numbers, at least one, not in the future", () => {
    expect(parseMetrics({ views: 100, likes: 7 }, "2027-02-05")).toEqual({ ok: true, value: { ...blank, views: 100, likes: 7, capturedOn: "2027-02-05", note: null } });
    expect(parseMetrics({}, "2027-02-05")).toMatchObject({ ok: false, error: expect.stringContaining("at least one") });
    expect(parseMetrics({ views: -1 }, "2027-02-05")).toMatchObject({ ok: false });
    expect(parseMetrics({ views: 1.5 }, "2027-02-05")).toMatchObject({ ok: false });
    expect(parseMetrics({ views: 1, capturedOn: "2027-02-06" }, "2027-02-05")).toMatchObject({ ok: false, error: "capturedOn is in the future" });
    expect(parseMetrics({ views: 1, impressions: 2 }, "2027-02-05")).toEqual({ ok: false, error: "unknown field impressions" });
    expect(parseMetrics({ views: 1, note: "  from Insights  " }, "2027-02-05")).toMatchObject({ ok: true, value: { note: "from Insights" } });
  });

  it("works out engagement as a share of views", () => {
    expect(engagementRate({ views: 1000, likes: 50, comments: 10, shares: 5, saves: 5 })).toBe(7);
    expect(engagementRate({ views: 3, likes: 1 })).toBe(33.3);
    expect(engagementRate({ views: 0, likes: 5 })).toBeNull();
    expect(engagementRate({ likes: 5 })).toBeNull();
  });

  it("keeps the newest snapshot per post and totals without inventing zeros", () => {
    const rows = [
      { ...blank, itemId: "CNT-1", platformAccount: "ig", capturedOn: "2027-02-04", views: 100 },
      { ...blank, itemId: "CNT-1", platformAccount: "ig", capturedOn: "2027-02-05", views: 150, likes: 10 },
      { ...blank, itemId: "CNT-2", platformAccount: "ig", capturedOn: "2027-02-05", views: 50 },
    ];
    const latest = latestSnapshots(rows);
    expect(latest.map((r) => r.views).sort()).toEqual([150, 50]);
    expect(totalMetrics(latest)).toMatchObject({ posts: 2, views: 200, likes: 10, shares: null, engagementRate: 5 });
    expect(totalMetrics([])).toMatchObject({ posts: 0, views: null, engagementRate: null });
  });

  it("groups by a label, biggest audience first", () => {
    const rows = [{ ...blank, views: 10, platform: "x" }, { ...blank, views: 300, platform: "instagram" }, { ...blank, views: 5, platform: "x" }, { ...blank, platform: null }];
    expect(groupMetrics(rows, (r) => r.platform).map((g) => [g.label, g.totals.views, g.totals.posts])).toEqual([["instagram", 300, 1], ["x", 15, 2], ["None", null, 1]]);
  });

  it("defaults to the last 30 days and caps at a year", () => {
    expect(parseAnalyticsRange(null, null, "2027-02-05")).toEqual({ ok: true, value: { from: "2027-01-07", to: "2027-02-05" } });
    expect(parseAnalyticsRange("2027-02-06", "2027-02-05")).toMatchObject({ ok: false });
    expect(parseAnalyticsRange("2025-01-01", "2027-01-01")).toMatchObject({ ok: false, error: "at most a year at a time" });
    expect(parseAnalyticsRange("nope", null, "2027-02-05")).toMatchObject({ ok: false });
  });
});
