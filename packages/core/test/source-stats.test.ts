import { describe, expect, it } from "vitest";
import { SOURCE_ISSUE_MATCH_SQL, issueMatchesSource } from "../src/source-stats.ts";

const github = {
  id: "github:Hum2a/postmark-valley#180",
  sourceId: "linear",
  sourceKind: "github",
  scopeKey: "Hum2a/postmark-valley",
  displayId: "github:Hum2a/postmark-valley#180",
};

describe("source counts", () => {
  it("counts a misplaced GitHub row on its repo and not on Linear", () => {
    expect(issueMatchesSource(github, { id: "github:Hum2a/postmark-valley", kind: "github", name: "Hum2a/postmark-valley" })).toBe(true);
    expect(issueMatchesSource(github, { id: "linear", kind: "linear", name: "Linear" })).toBe(false);
    expect(issueMatchesSource(github, { id: "github:Hum2a/kart-party", kind: "github", name: "Hum2a/kart-party" })).toBe(false);
    expect(SOURCE_ISSUE_MATCH_SQL).toContain("i.display_id LIKE s.id || '#%'");
    expect(SOURCE_ISSUE_MATCH_SQL).toContain("s.kind = 'github'");
  });
});
