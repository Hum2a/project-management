import { describe, expect, it } from "vitest";
import { toInsightIssues, type ProjectInsightIssue } from "./insights";

describe("project insight mapping", () => {
  it("fills the unused InsightIssue fields for the shared chart helpers", () => {
    const issue: ProjectInsightIssue = {
      id: "projects:PRJ-1",
      identifier: "PRJ-1",
      displayId: "PRJ-1",
      title: "Chart me",
      stateName: "In Progress",
      stateType: "started",
      estimate: 3,
      projectId: "projects:project:project-management",
      blocked: true,
      createdAt: "2026-12-01T00:00:00.000Z",
      startedAt: "2026-12-02T00:00:00.000Z",
      completedAt: null,
      updatedAt: "2026-12-03T00:00:00.000Z",
      deletedAt: null,
    };
    expect(toInsightIssues([issue])).toEqual([
      {
        ...issue,
        priority: null,
        agentKey: null,
        projectName: null,
        milestoneId: null,
        milestoneName: null,
        cycleId: null,
        labels: [],
        pickedUpAt: null,
        canceledAt: null,
        archivedAt: null,
        url: null,
        parentId: null,
      },
    ]);
    expect(toInsightIssues(undefined)).toBeUndefined();
  });
});
