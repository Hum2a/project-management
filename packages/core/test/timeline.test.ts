import { describe, expect, it } from "vitest";
import { describeEvent } from "../src/timeline.ts";

describe("describeEvent", () => {
  it("describes state changes as a sentence", () => {
    expect(
      describeEvent("state_changed", { from: { name: "In Progress" }, to: { name: "In Review" } }).text,
    ).toBe("Moved from In Progress to In Review");
    expect(describeEvent("state_changed", { from: null, to: { name: "Todo" } }).text).toBe("Moved to Todo");
  });

  it("describes label changes and surfaces agent keys", () => {
    const result = describeEvent("labels_changed", {
      added: [{ name: "agent:muse" }, { name: "Bug" }],
      removed: [{ name: "agent:grok" }],
    });
    expect(result.text).toBe("Label agent:muse and Bug added; Label agent:grok removed");
    expect(result.agentKeys).toEqual(["muse", "grok"]);
  });

  it("describes handoffs, priority, archive and delete", () => {
    expect(describeEvent("agent_changed", { from: "grok", to: "muse" })).toEqual({
      text: "Handed from grok to muse",
      agentKeys: ["grok", "muse"],
    });
    expect(describeEvent("priority_changed", { from: 3, to: 1 }).text).toBe(
      "Priority changed from Medium to Urgent",
    );
    expect(describeEvent("archived", { archived: true }).text).toBe("Archived");
    expect(describeEvent("deleted", {}).text).toContain("Deleted");
    expect(describeEvent("comment", {}).text).toBe("Comment added");
  });

  it("never falls back to raw JSON for unknown types", () => {
    const result = describeEvent("estimate_changed", { from: 2, to: 5, secretish: { nested: true } });
    expect(result.text).not.toContain("{");
    expect(result.text).toBe("Estimate changed");
    expect(describeEvent("weird_new_event", { to: { name: "Somewhere" } }).text).toBe(
      "Weird new event: Somewhere",
    );
    expect(describeEvent("", null).text).toBe("Event recorded");
  });
});
