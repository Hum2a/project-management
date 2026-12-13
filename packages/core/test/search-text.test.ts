import { describe, expect, it } from "vitest";
import { classifySearch, likePattern, splitMarks } from "../src/search-text.ts";

describe("search text", () => {
  it("treats very short queries as a prefix fallback", () => {
    expect(classifySearch("  a ").mode).toBe("empty");
    expect(classifySearch("ab").mode).toBe("prefix");
    expect(classifySearch("to do").mode).toBe("prefix");
  });

  it("uses full text when a word is long enough", () => {
    expect(classifySearch("webhook retry").mode).toBe("fulltext");
  });

  it("escapes LIKE wildcards", () => {
    expect(likePattern("100%_done")).toBe("%100\\%\\_done%");
  });

  it("splits headline markers without treating them as HTML", () => {
    expect(splitMarks("before «webhook» after")).toEqual([
      { text: "before ", mark: false },
      { text: "webhook", mark: true },
      { text: " after", mark: false },
    ]);
  });
});
