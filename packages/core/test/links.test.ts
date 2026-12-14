import { describe, expect, it } from "vitest";
import {
  githubReferencesInText,
  linearIdentifiersInBranch,
  linearIdentifiersInText,
  linksFromLinearIssue,
  linksFromPullRequest,
} from "../src/links.ts";

describe("link detection", () => {
  it("reads Linear identifiers from text and branch names", () => {
    expect(linearIdentifiersInText("Fixes MUD-134 and mud-2 in prose LAB-9")).toEqual(["MUD-134", "MUD-2", "LAB-9"]);
    expect(linearIdentifiersInBranch("feature/mud-134-fix-x")).toEqual(["MUD-134"]);
    expect(linearIdentifiersInBranch("v1-2-release")).toEqual([]);
  });

  it("classifies GitHub closing keywords, qualified refs, and URLs", () => {
    const text = "Fixes #12 and closes Hum2a/other#7. See https://github.com/Hum2a/kart-party/issues/3";
    const refs = githubReferencesInText(text, "Hum2a/kart-party", "pr_body");
    expect(refs).toEqual(expect.arrayContaining([
      expect.objectContaining({ repo: "Hum2a/kart-party", number: 12, linkType: "closes", detectedBy: "closing_keyword" }),
      expect.objectContaining({ repo: "Hum2a/other", number: 7, linkType: "closes" }),
      expect.objectContaining({ repo: "Hum2a/kart-party", number: 3, linkType: "references" }),
    ]));
  });

  it("combines pull request title, body, branch, commits, timeline, and closing references", () => {
    const links = linksFromPullRequest({
      fromId: "github:Hum2a/kart-party#9",
      repo: "Hum2a/kart-party",
      title: "MUD-134 party",
      body: "Fixes #4",
      branch: "mud-134-fix-x",
      commitMessages: ["also mentions LAB-2"],
      closingIssues: [{ repo: "Hum2a/kart-party", number: 8 }],
      timeline: [{ event: "cross-referenced", repo: "Hum2a/kart-party", number: 5 }],
    });
    const kinds = links.map((link) => `${link.linkType}:${link.toTicket}:${link.detectedBy}`);
    expect(kinds).toContain("references:linear:MUD-134:pr_title");
    const preferred = linksFromPullRequest({
      fromId: "github:Hum2a/kart-party#9",
      repo: "Hum2a/kart-party",
      title: "ENG-15",
      body: null,
      branch: null,
      known: [
        { id: "ls-15", identifier: "ENG-15", displayId: "linear:lifesmart:ENG-15", title: "LifeSmart", url: null, sourceKind: "linear" },
        { id: "mud-15", identifier: "ENG-15", displayId: "linear:ENG-15", title: "Original", url: null, sourceKind: "linear" },
      ],
    });
    expect(preferred.some((link) => link.toTicket === "mud-15")).toBe(true);
    expect(preferred.some((link) => link.toTicket === "ls-15")).toBe(false);
    expect(kinds).toContain("implements:linear:MUD-134:pr_branch");
    expect(kinds).toContain("closes:github:Hum2a/kart-party#4:closing_keyword");
    expect(kinds).toContain("references:linear:LAB-2:commit_message");
    expect(kinds).toContain("closes:github:Hum2a/kart-party#8:closing_issues_references");
    expect(kinds).toContain("references:github:Hum2a/kart-party#5:timeline");
  });

  it("reads Linear GitHub attachments and branch names", () => {
    const links = linksFromLinearIssue({
      fromId: "lin-1",
      branchName: "mud-200-api",
      attachmentUrls: ["https://github.com/Hum2a/kart-party/pull/15"],
    });
    expect(links.map((link) => link.linkType + ":" + link.detectedBy)).toEqual([
      "implements:linear_branch",
      "closes:linear_attachment",
    ]);
    expect(links[1]?.toTicket).toBe("github:Hum2a/kart-party#15");
  });
});
