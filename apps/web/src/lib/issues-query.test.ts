import { describe, expect, it } from "vitest";
import {
  issuesApiQuery,
  issuesLayoutOf,
  normalizeIssuesParams,
  withIssuesLayout,
} from "./issues-query";

describe("issues layout vs API field selection (PRJ-1831)", () => {
  it("reads layout= and legacy view=table|board bookmarks", () => {
    expect(issuesLayoutOf(new URLSearchParams(""))).toBe("list");
    expect(issuesLayoutOf(new URLSearchParams("layout=table"))).toBe("table");
    expect(issuesLayoutOf(new URLSearchParams("layout=board"))).toBe("board");
    expect(issuesLayoutOf(new URLSearchParams("view=table"))).toBe("table");
    expect(issuesLayoutOf(new URLSearchParams("view=board"))).toBe("board");
    // API field selection is not a layout.
    expect(issuesLayoutOf(new URLSearchParams("view=compact"))).toBe("list");
    expect(issuesLayoutOf(new URLSearchParams("layout=bogus"))).toBe("list");
  });

  it("migrates legacy layout bookmarks without dropping filters or API view", () => {
    expect(normalizeIssuesParams(new URLSearchParams("view=table&agent=grok")).toString())
      .toBe("agent=grok&layout=table");
    expect(normalizeIssuesParams(new URLSearchParams("view=board&layout=table&project=p1")).toString())
      .toBe("layout=table&project=p1");
    const compact = normalizeIssuesParams(new URLSearchParams("view=compact&agent=grok"));
    expect(compact.toString()).toBe("view=compact&agent=grok");
    expect(issuesLayoutOf(compact)).toBe("list");
  });

  it("switches layout in layout= and strips legacy view=table|board", () => {
    expect(withIssuesLayout(new URLSearchParams("view=table&q=x"), "board").toString())
      .toBe("q=x&layout=board");
    expect(withIssuesLayout(new URLSearchParams("layout=table&view=compact"), "list").toString())
      .toBe("view=compact");
    expect(withIssuesLayout(new URLSearchParams("layout=board"), "table").toString())
      .toBe("layout=table");
  });

  it("never sends browser layout values as the API view parameter", () => {
    expect(issuesApiQuery(new URLSearchParams("layout=table&agent=grok")))
      .toBe("agent=grok");
    expect(issuesApiQuery(new URLSearchParams("view=board&agent=grok")))
      .toBe("agent=grok");
    expect(issuesApiQuery(new URLSearchParams("layout=table&view=compact&state=todo&source=projects")))
      .toBe("view=compact&state=todo&source=projects");
    expect(issuesApiQuery(new URLSearchParams("view=full&fields=key,title")))
      .toBe("view=full&fields=key%2Ctitle");
  });
});
