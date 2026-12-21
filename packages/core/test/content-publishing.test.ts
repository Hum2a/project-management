import { describe, expect, it } from "vitest";
import { allHashtags, buildExportPackage, captionProblems, checkPostUrl, fullText, parseCaption, parsePublishRecord } from "../src/index.ts";

const caption = (over: Record<string, unknown> = {}) => {
  const parsed = parseCaption({ text: "Bounce!", hashtags: ["bounce"], ...over });
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.value;
};

describe("captions (PRJ-1841)", () => {
  it("parses and cleans hashtags", () => {
    expect(caption({ hashtags: ["#Bounce", "bounce", "reel"] }).hashtags).toEqual(["Bounce", "bounce", "reel"]);
    expect(parseCaption({ text: "x", hashtags: ["two words"] }).ok).toBe(false);
    expect(parseCaption({ hashtags: [] }).ok).toBe(false);
    expect(parseCaption({ text: "x", extra: 1 }).ok).toBe(false);
  });
  it("counts hashtags in the text and the list once, and appends only the missing ones", () => {
    const c = caption({ text: "Bounce #reel", hashtags: ["reel", "bounce"] });
    expect(allHashtags(c)).toEqual(["reel", "bounce"]);
    expect(fullText(c)).toBe("Bounce #reel\n\n#bounce");
  });
  it("checks each platform's limits and the AI label", () => {
    expect(captionProblems("x", caption({ text: "a".repeat(290) }))[0]).toContain("280 characters");
    expect(captionProblems("youtube", caption())).toEqual(["YouTube needs a title"]);
    expect(captionProblems("instagram", caption({ hashtags: Array.from({ length: 31 }, (_, i) => `t${i}`) }))[0]).toContain("30 hashtags");
    expect(captionProblems("instagram", caption(), { aiGenerated: true })).toEqual(["AI-generated content must be labelled: turn on the AI label"]);
    expect(captionProblems("instagram", caption({ aiLabel: true }), { aiGenerated: true })).toEqual([]);
  });
});

describe("manual publish (PRJ-1841)", () => {
  it("needs a real post link on the platform's own site", () => {
    expect(checkPostUrl("instagram", "https://www.instagram.com/reel/abc/#x")).toEqual({ ok: true, value: "https://www.instagram.com/reel/abc/" });
    expect(checkPostUrl("instagram", "https://evilinstagram.com/reel/abc")).toEqual({ ok: false, error: "that is not an Instagram link (expected instagram.com)" });
    expect(checkPostUrl("tiktok", "https://example.com/a")).toMatchObject({ error: expect.stringContaining("not a TikTok link") });
    expect(checkPostUrl("instagram", "http://instagram.com/reel/abc").ok).toBe(false);
    expect(checkPostUrl("youtube", "https://youtu.be/abc").ok).toBe(true);
    expect(checkPostUrl("website", "https://humza.website/blog/devlog").ok).toBe(true);
    expect(checkPostUrl("x", "https://user:pw@x.com/a").ok).toBe(false);
  });
  it("parses a publish record and refuses posts from the future", () => {
    expect(parsePublishRecord({ platformAccount: "ig", postUrl: "https://instagram.com/p/1" })).toMatchObject({ ok: true });
    expect(parsePublishRecord({ platformAccount: "ig" }).ok).toBe(false);
    expect(parsePublishRecord({ platformAccount: "ig", postUrl: "https://instagram.com/p/1", postedAt: "2999-01-01T00:00:00Z" }).ok).toBe(false);
  });
  it("builds an export package that says when not to post", () => {
    const base = {
      item: { id: "CNT-1", title: "Reel", type: "reel", contentVersion: 2, aiGenerated: false },
      account: { key: "ig", platform: "instagram", handle: "@bounceyballer", aiDisclosureRequired: false },
      caption: caption(), file: { id: "ASSET-9", title: "Export", downloadUrl: null, fpsMeasured: 60, fpsMethod: "ffprobe" }, checklistComplete: true,
    };
    const unapproved = buildExportPackage({ ...base, approval: null });
    expect(unapproved.ready).toBe(false);
    expect(unapproved.text).toContain("NOT APPROVED: do not post.");
    const ready = buildExportPackage({ ...base, approval: { id: "APR-1", itemVersion: 2, decidedBy: "humza" } });
    expect(ready).toMatchObject({ ready: true, problems: [] });
    expect(ready.text).toContain("measured 60 fps");
    expect(ready.text).toContain("@bounceyballer");
  });
});
