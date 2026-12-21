import { describe, expect, it } from "vitest";
import { PUBLISH_STATE_LABEL, characterCount, parseHashtags } from "./content-publishing";

describe("publishing helpers (PRJ-1841)", () => {
  it("cleans hashtags typed any way", () => {
    expect(parseHashtags("#anime, kling  #anime\n#reel")).toEqual(["anime", "kling", "reel"]);
    expect(parseHashtags("  ")).toEqual([]);
  });
  it("counts characters the way platforms do for emoji", () => {
    expect(characterCount("hi 👋")).toBe(4);
  });
  it("labels states in plain words", () => {
    expect(PUBLISH_STATE_LABEL.published).toBe("Posted");
  });
});
