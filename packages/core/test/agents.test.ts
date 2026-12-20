import { describe, expect, it } from "vitest";
import {
  attributeAgent,
  canonicalAgentKey,
  cycleTimeMs,
  findAgentGroup,
  inReviewAt,
  median,
  resolveIssueAgent,
} from "../src/agents.ts";
import { SAMPLE_CATALOG } from "../src/sample.ts";

describe("agent attribution", () => {
  it("finds the agent group from its child labels, not from a hard-coded name", () => {
    const group = findAgentGroup(SAMPLE_CATALOG);
    expect(group?.id).toBe("sample:label:group");
    expect(group?.name).toBe("Workers");
  });

  it("uses the single group label and keeps agent:humza as a legacy fallback", () => {
    const grouped = attributeAgent(
      [{ id: "sample:label:grok", name: "agent:grok", parentId: "sample:label:group" }],
      SAMPLE_CATALOG,
    );
    expect(grouped).toMatchObject({ agentKey: "grok", source: "group" });

    const both = attributeAgent(
      [
        { id: "sample:label:humza", name: "agent:humza" },
        { id: "sample:label:muse", name: "agent:muse", parentId: "sample:label:group" },
      ],
      SAMPLE_CATALOG,
    );
    expect(both).toMatchObject({ agentKey: "muse", source: "group" });

    const legacy = attributeAgent(
      [{ id: "sample:label:humza", name: "agent:humza" }],
      SAMPLE_CATALOG,
    );
    expect(legacy).toMatchObject({ agentKey: "humza", source: "legacy" });
  });

  it("reads a pickup comment when no agent label is set, without overriding a label", () => {
    const fromComment = resolveIssueAgent({
      labels: [],
      catalog: SAMPLE_CATALOG,
      comments: [{ body: "Picked up by agent:dot", createdAt: "2026-05-02T10:00:00.000Z" }],
    });
    expect(fromComment).toMatchObject({
      agentKey: "dot",
      source: "comment",
      pickedUpAt: "2026-05-02T10:00:00.000Z",
    });

    const labeled = resolveIssueAgent({
      labels: [{ id: "sample:label:grok", name: "agent:grok", parentId: "sample:label:group" }],
      catalog: SAMPLE_CATALOG,
      comments: [{ body: "Picked up by agent:muse", createdAt: "2026-05-01T08:00:00.000Z" }],
    });
    expect(labeled.agentKey).toBe("grok");
    expect(labeled.source).toBe("group");
    expect(labeled.pickedUpAt).toBe("2026-05-01T08:00:00.000Z");
  });

  it("uses the earliest pickup when a bot comments more than once", () => {
    const resolved = resolveIssueAgent({
      labels: [],
      catalog: SAMPLE_CATALOG,
      comments: [
        { body: "Picked up by agent:claude", createdAt: "2026-05-03T10:00:00.000Z" },
        { body: "Picked up by `agent:dot`", createdAt: "2026-05-02T10:00:00.000Z" },
      ],
    });
    expect(resolved.agentKey).toBe("dot");
    expect(resolved.pickedUpAt).toBe("2026-05-02T10:00:00.000Z");
  });

  it("maps agent:mudkip to grok and agent:turtwig to muse", () => {
    expect(canonicalAgentKey("agent:mudkip")).toBe("grok");
    expect(canonicalAgentKey("turtwig")).toBe("muse");
    expect(canonicalAgentKey("hermes")).toBe("tepig");
    const legacy = attributeAgent(
      [{ id: "label-mudkip", name: "agent:mudkip" }],
      SAMPLE_CATALOG,
    );
    expect(legacy).toMatchObject({ agentKey: "grok", source: "legacy" });
    const grouped = attributeAgent(
      [{ id: "label-turtwig", name: "agent:turtwig", parentId: "sample:label:group" }],
      SAMPLE_CATALOG,
    );
    expect(grouped).toMatchObject({ agentKey: "muse", source: "group" });
    const pickup = resolveIssueAgent({
      labels: [],
      catalog: SAMPLE_CATALOG,
      comments: [{ body: "Picked up by agent:mudkip", createdAt: "2026-05-02T10:00:00.000Z" }],
    });
    expect(pickup.agentKey).toBe("grok");
  });

  it("reconstructs review periods that start and stop more than once", () => {
    const events = [
      { occurredAt: "2026-05-01T10:00:00.000Z", toName: "In Progress", toType: "started" },
      { occurredAt: "2026-05-02T10:00:00.000Z", toName: "In Review", toType: "started" },
      { occurredAt: "2026-05-03T10:00:00.000Z", toName: "In Progress", toType: "started" },
      { occurredAt: "2026-05-04T10:00:00.000Z", toName: "In Review", toType: "started" },
      { occurredAt: "2026-05-05T10:00:00.000Z", toName: "Done", toType: "completed" },
    ];
    expect(inReviewAt(events, "2026-05-02T12:00:00.000Z", "Done")).toBe(true);
    expect(inReviewAt(events, "2026-05-03T12:00:00.000Z", "Done")).toBe(false);
    expect(inReviewAt(events, "2026-05-04T12:00:00.000Z", "Done")).toBe(true);
    expect(inReviewAt(events, "2026-05-05T12:00:00.000Z", "Done")).toBe(false);
    expect(inReviewAt([], "2026-05-01T00:00:00.000Z", "In Review")).toBe(true);
    expect(inReviewAt(events, "2026-04-01T00:00:00.000Z", "In Review")).toBe(false);
  });

  it("computes median cycle time from pickup to done", () => {
    const times = [
      cycleTimeMs("2026-05-01T00:00:00.000Z", "2026-05-01T02:00:00.000Z"),
      cycleTimeMs("2026-05-01T00:00:00.000Z", "2026-05-02T00:00:00.000Z"),
      cycleTimeMs("2026-05-02T00:00:00.000Z", "2026-05-01T00:00:00.000Z"),
      cycleTimeMs(null, "2026-05-01T00:00:00.000Z"),
    ];
    expect(times[0]).toBe(2 * 60 * 60 * 1000);
    expect(times[1]).toBe(24 * 60 * 60 * 1000);
    expect(times[2]).toBeNull();
    expect(times[3]).toBeNull();
    expect(median([2, 8, 4])).toBe(4);
    expect(median([1, 3])).toBe(2);
    expect(median([])).toBeNull();
  });
});
