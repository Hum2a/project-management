import { describe, expect, it } from "vitest";
import {
  briefCiState,
  briefPriorityRank,
  compareBriefWork,
  suggestProjectNextActions,
  type BriefWorkItem,
} from "../src/project-brief.ts";

describe("project brief helpers", () => {
  it("buckets CI states", () => {
    expect(briefCiState("success")).toBe("green");
    expect(briefCiState("passed")).toBe("green");
    expect(briefCiState("failure")).toBe("failing");
    expect(briefCiState("timed_out")).toBe("failing");
    expect(briefCiState("pending")).toBe("pending");
    expect(briefCiState("in_progress")).toBe("pending");
    expect(briefCiState(null)).toBe("unknown");
    expect(briefCiState("something else")).toBe("unknown");
  });

  it("ranks urgent before high/medium/low and puts no priority last", () => {
    expect([0, 4, 1, null, 3, 2].map(briefPriorityRank).sort()).toEqual([1, 2, 3, 4, 5, 5]);
  });

  it("sorts open work by priority, due date, age and key", () => {
    const items: BriefWorkItem[] = [
      { identifier: "A-1", title: "none", priority: 0, dueDate: null, createdAt: "2026-01-01T00:00:00Z" },
      { identifier: "A-2", title: "low", priority: 4, dueDate: "2026-01-01", createdAt: "2026-01-01T00:00:00Z" },
      { identifier: "A-3", title: "urgent later", priority: 1, dueDate: "2026-02-01", createdAt: "2026-01-01T00:00:00Z" },
      { identifier: "A-4", title: "high soon", priority: 2, dueDate: "2026-01-15", createdAt: "2026-01-01T00:00:00Z" },
      { identifier: "A-5", title: "urgent undated", priority: 1, dueDate: null, createdAt: "2026-01-01T00:00:00Z" },
      { identifier: "A-6", title: "urgent older", priority: 1, dueDate: null, createdAt: "2025-12-01T00:00:00Z" },
    ];
    expect([...items].sort(compareBriefWork).map((item) => item.identifier)).toEqual([
      "A-3",
      "A-6",
      "A-5",
      "A-4",
      "A-2",
      "A-1",
    ]);
  });

  it("suggests concrete next actions in useful order", () => {
    const actions = suggestProjectNextActions({
      open: 4,
      blocked: 1,
      stale: [{ identifier: "PRJ-2", title: "Old work", priority: 2 }],
      roots: [{ identifier: "PRJ-1", title: "Root blocker", unblocks: 3 }],
      failingPulls: [{ key: "PR-9", title: "Fix tests" }],
      readyPulls: 2,
      next: [
        { identifier: "PRJ-3", title: "Blocked one", priority: 1, blocked: true },
        { identifier: "PRJ-4", title: "Do this", priority: 2, blocked: false },
      ],
    });
    expect(actions[0]).toContain("Unblock PRJ-1");
    expect(actions[1]).toContain("Fix CI on PR-9");
    expect(actions.some((line) => line.includes("Restart PRJ-2"))).toBe(true);
    expect(actions.some((line) => line.includes("Review 2 open pull requests"))).toBe(true);
    expect(actions.some((line) => line.includes("Pick up PRJ-4 (Do this) [High]"))).toBe(true);
    expect(actions.every((line) => !line.includes("PRJ-3"))).toBe(true);
  });

  it("handles an empty project and blocked work with no root", () => {
    expect(
      suggestProjectNextActions({
        open: 0, blocked: 0, stale: [], roots: [], failingPulls: [], readyPulls: 0, next: [],
      }),
    ).toEqual(["No open work remains; confirm milestones and wrap up the project."]);
    const missingRoot = suggestProjectNextActions({
      open: 2, blocked: 2, stale: [], roots: [], failingPulls: [], readyPulls: 0, next: [],
    });
    expect(missingRoot.some((line) => line.includes("marked blocked without a root blocker"))).toBe(true);
  });
});
