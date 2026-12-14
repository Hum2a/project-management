import { describe, expect, it } from "vitest";
import { groupIssues, issuePageSize, pageLimit, parseReorderIds, parseSavedViewBody } from "../src/saved-views.ts";

const id = "11111111-1111-4111-8111-111111111111";

describe("saved views", () => {
  it("accepts a named query and rejects a blank name", () => {
    expect(parseSavedViewBody({ name: " Review ", query: "?state=started", pinned: true }, "create")).toEqual({
      ok: true,
      value: { name: "Review", query: "state=started", pinned: true },
    });
    expect(parseSavedViewBody({ name: "  ", query: "" }, "create").ok).toBe(false);
    expect(parseSavedViewBody({ pinned: "yes" }, "patch").ok).toBe(false);
  });

  it("requires unique view ids to reorder", () => {
    expect(parseReorderIds({ ids: [id, id] }).ok).toBe(false);
    expect(parseReorderIds({ ids: [id] })).toEqual({ ok: true, ids: [id] });
    expect(pageLimit("200")).toBe(200);
    expect(pageLimit("201")).toBe(40);
    expect(pageLimit("nope")).toBe(40);
    expect(issuePageSize({})).toBe(40);
    expect(issuePageSize({ pageSize: "100" })).toBe(100);
    expect(issuePageSize({ pageSize: "500" })).toBe(100);
    expect(issuePageSize({ limit: "80" })).toBe(80);
    expect(issuePageSize({ pageSize: "100", limit: "10" })).toBe(100);
    expect(issuePageSize({ pageSize: "0" })).toBe(40);
  });

  it("orders board columns by Linear state type and keeps cards in place", () => {
    const groups = groupIssues(
      [
        issue("a", { stateType: "completed", stateName: "Done" }),
        issue("b", { stateType: "started", stateName: "In Progress" }),
        issue("c", { stateType: "started", stateName: "In Review" }),
        issue("d", { stateType: "started", stateName: "In Progress" }),
      ],
      "state",
    );
    expect(groups.map((group) => group.label)).toEqual(["In Progress", "In Review", "Done"]);
    expect(groups[0]?.issues.map((row) => row.id)).toEqual(["b", "d"]);
  });

  it("groups by agent, project, and priority without dropping empty keys", () => {
    const rows = [
      issue("a", { agentKey: "muse", projectId: "p1", projectName: "Herald", priority: 2 }),
      issue("b", { agentKey: null, projectId: null, projectName: null, priority: null }),
    ];
    expect(groupIssues(rows, "agent").map((group) => group.label)).toEqual(["muse", "No agent"]);
    expect(groupIssues(rows, "project").map((group) => group.label)).toEqual(["Herald", "No project"]);
    expect(groupIssues(rows, "priority").map((group) => group.label)).toEqual(["High", "—"]);
  });
});

function issue(
  id: string,
  extra: Partial<{ agentKey: string | null; projectId: string | null; projectName: string | null; stateName: string | null; stateType: string | null; priority: number | null }>,
) {
  return {
    id,
    agentKey: extra.agentKey ?? null,
    projectId: extra.projectId ?? null,
    projectName: extra.projectName ?? null,
    stateName: extra.stateName ?? null,
    stateType: extra.stateType ?? null,
    priority: extra.priority ?? null,
  };
}
