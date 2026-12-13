import { describe, expect, it } from "vitest";
import { agentsAt, completionsOverTime, historyNote, reconstructAt, totalsAt, type TravelEvent, type TravelIssue } from "../src/time-travel.ts";

const issue: TravelIssue = {
  id: "1",
  createdAt: "2026-01-01T00:00:00.000Z",
  startedAt: "2026-01-02T00:00:00.000Z",
  completedAt: "2026-01-10T00:00:00.000Z",
  canceledAt: null,
  deletedAt: null,
  archivedAt: null,
  stateType: "completed",
  stateName: "Done",
  agentKey: "grok",
};

function state(at: string, from: string | null, to: string | null, fromType = "unstarted", toType = "started"): TravelEvent {
  return {
    issueId: "1",
    eventType: "state_changed",
    occurredAt: at,
    payload: {
      from: from ? { name: from, type: fromType } : null,
      to: to ? { name: to, type: toType } : null,
    },
  };
}

describe("reconstructAt", () => {
  it("uses the last state change at or before the moment", () => {
    const snapshot = reconstructAt(
      [issue],
      [
        state("2026-01-02T00:00:00.000Z", "Backlog", "In Progress", "backlog", "started"),
        state("2026-01-10T00:00:00.000Z", "In Progress", "Done", "started", "completed"),
      ],
      "2026-01-05T00:00:00.000Z",
    );
    expect(snapshot.issues[0]).toMatchObject({ stateType: "started", stateName: "In Progress", present: true });
    expect(snapshot.beforeHistory).toBe(false);
  });

  it("uses the previous side of the first later change when nothing is recorded yet", () => {
    const snapshot = reconstructAt(
      [issue],
      [state("2026-01-10T00:00:00.000Z", "In Progress", "Done", "started", "completed")],
      "2026-01-05T00:00:00.000Z",
    );
    expect(snapshot.issues[0]).toMatchObject({ stateType: "started", stateName: "In Progress" });
  });

  it("is exact when both state and agent were recorded", () => {
    const snapshot = reconstructAt(
      [issue],
      [
        state("2026-01-02T00:00:00.000Z", "Backlog", "In Progress", "backlog", "started"),
        { issueId: "1", eventType: "agent_changed", occurredAt: "2026-01-02T00:00:00.000Z", payload: { from: null, to: "grok" } },
      ],
      "2026-01-05T00:00:00.000Z",
    );
    expect(snapshot.issues[0]?.approximate).toBe(false);
    expect(snapshot.approximate).toBe(false);
  });

  it("infers completion from completed_at and marks it approximate", () => {
    const snapshot = reconstructAt([issue], [], "2026-01-11T00:00:00.000Z");
    expect(snapshot.issues[0]).toMatchObject({ stateType: "completed", approximate: true });
    expect(snapshot.beforeHistory).toBe(true);
    expect(historyNote(snapshot)).toBe("History was not recorded for this workspace.");
  });

  it("does not treat a future completion as already done", () => {
    const snapshot = reconstructAt([issue], [], "2026-01-03T00:00:00.000Z");
    expect(snapshot.issues[0]?.stateType).toBe("started");
  });

  it("hides issues created after the moment and credits the agent at that moment", () => {
    const later: TravelIssue = { ...issue, id: "2", createdAt: "2026-02-01T00:00:00.000Z", agentKey: "muse" };
    const events: TravelEvent[] = [
      { issueId: "1", eventType: "agent_changed", occurredAt: "2026-01-04T00:00:00.000Z", payload: { from: null, to: "muse" } },
      { issueId: "1", eventType: "agent_changed", occurredAt: "2026-01-08T00:00:00.000Z", payload: { from: "muse", to: "grok" } },
    ];
    const snapshot = reconstructAt([issue, later], events, "2026-01-05T00:00:00.000Z");
    const first = snapshot.issues.find((row) => row.id === "1");
    const second = snapshot.issues.find((row) => row.id === "2");
    expect(first?.agentKey).toBe("muse");
    expect(first?.approximate).toBe(true);
    expect(second?.present).toBe(false);
  });

  it("counts a deleted issue out of the live totals", () => {
    const snapshot = reconstructAt(
      [{ ...issue, deletedAt: "2026-01-06T00:00:00.000Z" }],
      [state("2026-01-02T00:00:00.000Z", "Backlog", "In Progress", "backlog", "started")],
      "2026-01-07T00:00:00.000Z",
    );
    expect(snapshot.issues[0]?.present).toBe(false);
    expect(totalsAt(snapshot).deleted).toBe(1);
    expect(totalsAt(snapshot).created).toBe(0);
  });

  it("notes the moment history begins", () => {
    const snapshot = reconstructAt(
      [issue],
      [state("2026-01-10T00:00:00.000Z", "In Progress", "Done", "started", "completed")],
      "2026-01-01T00:00:00.000Z",
    );
    expect(snapshot.beforeHistory).toBe(true);
    expect(historyNote(snapshot)).toContain("was not recorded before");
  });
});

describe("completionsOverTime", () => {
  it("credits a completion to the agent who held it then", () => {
    const events: TravelEvent[] = [
      { issueId: "1", eventType: "agent_changed", occurredAt: "2026-01-04T00:00:00.000Z", payload: { from: null, to: "muse" } },
      state("2026-01-06T00:00:00.000Z", "In Progress", "Done", "started", "completed"),
      { issueId: "1", eventType: "agent_changed", occurredAt: "2026-01-08T00:00:00.000Z", payload: { from: "muse", to: "grok" } },
    ];
    expect(completionsOverTime([issue], events)).toEqual([
      { at: "2026-01-06T00:00:00.000Z", issueId: "1", agentKey: "muse" },
    ]);
    const snapshot = reconstructAt([issue], events, "2026-01-06T00:00:00.000Z");
    expect(agentsAt(snapshot)).toEqual([{ agentKey: "muse", done: 1, wip: 0 }]);
  });
});
