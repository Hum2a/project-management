import { describe, expect, it } from "vitest";
import { relationFromSide } from "../src/relations.ts";

describe("relations", () => {
  it("reads an incoming block as blocked-by", () => {
    expect(relationFromSide("4", {
      issueId: "4",
      relatedIssueId: "2",
      type: "blocks",
      direction: "incoming",
    })).toEqual({ role: "blocked-by", otherId: "2" });
  });

  it("flips the direction when this issue is the other side", () => {
    expect(relationFromSide("2", {
      issueId: "4",
      relatedIssueId: "2",
      type: "blocks",
      direction: "incoming",
    })).toEqual({ role: "blocks", otherId: "4" });
  });
});
