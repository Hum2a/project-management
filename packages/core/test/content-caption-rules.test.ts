import { describe, expect, it } from "vitest";
import { captionProblems, captionRuleProblems, parseCaption, parsePlatformRules } from "../src/index.ts";

const caption = (over: Record<string, unknown> = {}) => {
  const parsed = parseCaption({ text: "Kid Buu vs Beast Gohan: who wins? Fan-made, not affiliated.", hashtags: ["dbz", "anime", "versus", "animation", "fanart"], aiLabel: true, ...over });
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.value;
};
const moonpost = { forbiddenWords: ["Humza", "Stef"], keywordFirst: true, hashtagCount: 5, fanDisclaimer: "Fan-made, not affiliated" };

describe("account caption rules (PRJ-1849)", () => {
  it("passes a caption that follows every rule", () => {
    expect(captionRuleProblems(caption(), moonpost, { ipRisk: "medium" })).toEqual([]);
  });
  it("keeps names out of the caption, title, alt text and hashtags, as whole words", () => {
    expect(captionRuleProblems(caption({ text: "Kid Buu vs Gohan, made by humza. Fan-made, not affiliated." }), moonpost, { ipRisk: "medium" })).toEqual(["Keep these out of public text: Humza"]);
    expect(captionRuleProblems(caption({ altText: "Stef's character" }), moonpost, { ipRisk: "medium" })[0]).toContain("Stef");
    expect(captionRuleProblems(caption({ text: "Stefan's duel. Fan-made, not affiliated." }), moonpost, { ipRisk: "medium" })).toEqual([]);
  });
  it("wants a keyword first and exactly five hashtags", () => {
    expect(captionRuleProblems(caption({ text: "🔥 Kid Buu vs Gohan. Fan-made, not affiliated." }), moonpost, { ipRisk: "medium" })).toEqual(["Start the caption with a keyword, not an emoji, hashtag, mention or link"]);
    expect(captionRuleProblems(caption({ text: "#dbz Kid Buu. Fan-made, not affiliated." }), moonpost, { ipRisk: "medium" })[0]).toContain("keyword");
    expect(captionRuleProblems(caption({ hashtags: ["dbz"] }), moonpost, { ipRisk: "medium" })).toEqual(["This account uses exactly 5 hashtags; this has 1"]);
  });
  it("needs the fan disclaimer unless the IP risk is none", () => {
    const plain = caption({ text: "Moonpost originals: the lantern keeper." });
    expect(captionRuleProblems(plain, moonpost, { ipRisk: "high" })[0]).toContain("Fan-made, not affiliated");
    expect(captionRuleProblems(plain, moonpost, { ipRisk: "unknown" })[0]).toContain("Fan-made");
    expect(captionRuleProblems(plain, moonpost, { ipRisk: "none" })).toEqual([]);
  });
  it("feeds into the caption problems that block publishing, and parses as account rules", () => {
    expect(captionProblems("instagram", caption({ aiLabel: false, hashtags: [] }), { aiDisclosureRequired: true, rules: moonpost, ipRisk: "medium" })).toEqual([
      "AI-generated content must be labelled: turn on the AI label", "This account uses exactly 5 hashtags; this has 0"]);
    expect(parsePlatformRules(moonpost)).toMatchObject({ ok: true, value: moonpost });
    expect(parsePlatformRules({ hashtagCount: 99 })).toMatchObject({ ok: false });
    expect(parsePlatformRules({ keywordFirst: "yes" })).toMatchObject({ ok: false });
  });
});
