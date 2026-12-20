import { describe, expect, it } from "vitest";
import { OPEN_APPROVAL_TICKETS, TICKET_WORKFLOWS, suggestWorkflowAgent, workflowBody } from "./ticket-workflows";

describe("ticket workflows", () => {
  const feature = TICKET_WORKFLOWS[0];

  it("preserves a draft and adds missing headings only once", () => {
    const body = workflowBody(feature, "Keep this draft.\n\n## Scope\nExisting scope.");
    expect(body).toContain("Keep this draft.\n\n## Scope\nExisting scope.");
    expect(body).toContain("## Acceptance criteria");
    expect(workflowBody(feature, body)).toBe(body);
  });

  it("suggests the least loaded eligible agent for the workflow", () => {
    const counts = new Map([["claude", 5], ["opencode", 2]]);
    const roster = ["claude", "opencode", "antigravity", "dot"];
    expect(suggestWorkflowAgent(feature, counts, roster, ["claude", "opencode", "dot"])).toBe("opencode");
    expect(suggestWorkflowAgent(feature, counts, roster, ["dot"])).toBeUndefined();
    expect(suggestWorkflowAgent(feature, counts, ["claude", "opencode"], [])).toBe("opencode");
  });

  it("opens only approval tickets and excludes completed and cancelled tickets", () => {
    const url = new URL(OPEN_APPROVAL_TICKETS, "https://projects.example");
    expect(url.pathname).toBe("/issues");
    expect(url.searchParams.get("type")).toBe("approval");
    expect(url.searchParams.get("notState")?.split(",")).toEqual(["Done", "Cancelled"]);
  });
});
