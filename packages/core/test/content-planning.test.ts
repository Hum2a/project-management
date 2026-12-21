import { describe, expect, it } from "vitest";
import {
  cadenceStatus, campaignProgress, parseCalendarRange, parseCampaign, parseIdList, parsePlan, parseSeries, parseTemplate, sortCalendar, templateDraft,
} from "../src/content-planning.ts";
import { parseContentDraft } from "../src/content.ts";

const now = new Date("2027-01-15T12:00:00Z");

describe("calendar (PRJ-1842)", () => {
  it("defaults to this month and caps the window", () => {
    expect(parseCalendarRange(null, null, now)).toEqual({ ok: true, value: { from: "2027-01-01", to: "2027-01-31" } });
    expect(parseCalendarRange("2027-01-10", "2027-01-01").ok).toBe(false);
    expect(parseCalendarRange("2027-01-01", "2027-06-01").ok).toBe(false);
    expect(parseCalendarRange("2027-1-1", null).ok).toBe(false);
  });
  it("sorts by day, time, then kind", () => {
    const e = (date: string, at: string | null, kind: "due" | "posted" | "planned", title: string) => ({ date, at, kind, title, itemId: null, platformAccount: null, stage: null, series: null, url: null });
    expect(sortCalendar([e("2027-01-02", null, "due", "c"), e("2027-01-02", "2027-01-02T09:00:00Z", "planned", "b"), e("2027-01-01", null, "due", "a")]).map((x) => x.title)).toEqual(["a", "b", "c"]);
  });
  it("plans are times, not approvals, and not in the past", () => {
    expect(parsePlan({ plannedAt: "2027-01-20T09:00:00Z" }, now.getTime())).toEqual({ ok: true, value: { plannedAt: "2027-01-20T09:00:00.000Z" } });
    expect(parsePlan({ plannedAt: null })).toEqual({ ok: true, value: { plannedAt: null } });
    expect(parsePlan({ plannedAt: "2027-01-01T09:00:00Z" }, now.getTime()).ok).toBe(false);
    expect(parsePlan({ plannedAt: "x" }).ok).toBe(false);
  });
});

describe("series and campaigns (PRJ-1842)", () => {
  it("parses a series with a cadence", () => {
    expect(parseSeries({ name: " Bounce Reels ", cadenceDays: 7, defaultType: "reel", defaultTargets: ["instagram-bounceyballer"] }, "create"))
      .toEqual({ ok: true, value: { name: "Bounce Reels", cadenceDays: 7, defaultType: "reel", defaultTargets: ["instagram-bounceyballer"] } });
    expect(parseSeries({ cadenceDays: 0 }, "patch").ok).toBe(false);
    expect(parseSeries({ name: "x", defaultType: "nope" }, "create").ok).toBe(false);
    expect(parseSeries({}, "create").ok).toBe(false);
  });
  it("works out when the next piece is due", () => {
    expect(cadenceStatus(7, "2027-01-01T10:00:00Z", now)).toEqual({ nextDueOn: "2027-01-08", overdue: true, daysLate: 7 });
    expect(cadenceStatus(7, "2027-01-12T10:00:00Z", now)).toEqual({ nextDueOn: "2027-01-19", overdue: false, daysLate: 0 });
    expect(cadenceStatus(null, null, now).nextDueOn).toBeNull();
    expect(cadenceStatus(7, null, now).nextDueOn).toBe("2027-01-15");
  });
  it("parses campaigns and refuses an end before the start", () => {
    expect(parseCampaign({ name: "Launch", startsOn: "2027-02-01", endsOn: "2027-02-28" }, "create").ok).toBe(true);
    expect(parseCampaign({ name: "Launch", startsOn: "2027-02-10", endsOn: "2027-02-01" }, "create").ok).toBe(false);
    expect(parseCampaign({ startsOn: "Feb 1" }, "patch").ok).toBe(false);
  });
  it("measures progress without counting rejected or cancelled work", () => {
    const p = campaignProgress(["published", "edit", "cancelled", "blocked", "analytics"]);
    expect(p).toMatchObject({ total: 5, done: 2, blocked: 1, percent: 50 });
    expect(p.byStage.find((s) => s.stage === "edit")?.label).toBe("Edit");
    expect(campaignProgress([]).percent).toBe(0);
  });
  it("adds and removes items by content id", () => {
    expect(parseIdList({ add: ["cnt-3"] })).toEqual({ ok: true, value: { add: ["CNT-3"], remove: [] } });
    expect(parseIdList({}).ok).toBe(false);
    expect(parseIdList({ add: ["ASSET-1"] }).ok).toBe(false);
  });
});

describe("templates (PRJ-1842)", () => {
  it("parses a template with captions per platform", () => {
    const t = parseTemplate({ name: "Weekly reel", type: "reel", targets: ["instagram-bounceyballer"], captions: { "instagram-bounceyballer": { text: "Bounce", hashtags: ["#bounce"], aiLabel: true } } }, "create");
    expect(t).toMatchObject({ ok: true, value: { captions: { "instagram-bounceyballer": { text: "Bounce", hashtags: ["bounce"], aiLabel: true } } } });
    expect(parseTemplate({ name: "x", type: "nope" }, "create").ok).toBe(false);
    expect(parseTemplate({ captions: { ig: { hashtags: [] } } }, "patch").ok).toBe(false);
  });
  it("builds an item from a template plus what was sent", () => {
    const tpl = { type: "reel", summary: "Default", series: "Bounce Reels", tags: ["bounce"], targets: ["instagram-bounceyballer"] };
    expect(templateDraft(tpl, { title: "Bounce 13", dueAt: "2027-01-20T09:00:00Z" })).toEqual({ ok: true, value: {
      title: "Bounce 13", type: "reel", summary: "Default", series: "Bounce Reels", tags: ["bounce"], targets: ["instagram-bounceyballer"], dueAt: "2027-01-20T09:00:00Z" } });
    expect(templateDraft(tpl, {}).ok).toBe(false);
    // The draft must pass the real item parser, even when the template has no summary or series.
    const bare = templateDraft({ ...tpl, summary: null, series: null }, { title: "Bare" });
    expect(bare).toEqual({ ok: true, value: { title: "Bare", type: "reel", tags: ["bounce"], targets: ["instagram-bounceyballer"] } });
    if (bare.ok) expect(parseContentDraft(bare.value, "create").ok).toBe(true);
    expect(templateDraft(tpl, { title: "x", type: "article" }).ok).toBe(false);
  });
});
