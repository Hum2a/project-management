import { describe, expect, it } from "vitest";
import { applySearchToParams, issueFilterSql, splitSearch } from "../src/issue-query.ts";
import { startOfZonedDay } from "../src/scope.ts";

describe("search operators", () => {
  it("parses known operators and leaves unknown ones in the text", () => {
    const parsed = splitSearch('agent:muse widget foo:bar project:"Herald App" -state:review');
    expect(parsed.text).toBe("widget foo:bar");
    expect(parsed.tokens).toEqual([
      { key: "agent", value: "muse", exclude: false },
      { key: "project", value: "Herald App", exclude: false },
      { key: "state", value: "review", exclude: true },
    ]);
  });

  it("treats unknown is: and has: values as text", () => {
    expect(splitSearch("is:open has:design note").text).toBe("is:open has:design note");
  });

  it("writes operators into URL params", () => {
    const next = applySearchToParams(new URLSearchParams("project=p1&blocked=1"), "agent:muse -agent:dot is:archived has:pr");
    expect(next.get("q")).toBeNull();
    expect(next.get("project")).toBe("p1");
    expect(next.get("agent")).toBe("muse");
    expect(next.get("notAgent")).toBe("dot");
    expect(next.get("archived")).toBe("only");
    expect(next.get("hasPr")).toBe("1");
    expect(next.get("blocked")).toBe("1");
  });
});

describe("issue filter sql", () => {
  it("filters priority, estimate, team, assignee, cycle, and linked PRs", () => {
    const sql = issueFilterSql({
      priority: "high",
      estimate: "none",
      team: "MUD",
      assignee: "Ada",
      cycle: "12",
      hasPr: "1",
      notAgent: "dot",
    });
    expect(sql.whereSql).toContain("i.priority IS NOT DISTINCT FROM $5");
    expect(sql.params).toContain(2);
    expect(sql.whereSql).toContain("i.estimate IS NULL");
    expect(sql.whereSql).toContain("filter_team");
    expect(sql.whereSql).toContain("filter_user");
    expect(sql.whereSql).toContain("filter_cycle");
    expect(sql.whereSql).toContain("github\\.com/.+/pull/");
    expect(sql.whereSql).toContain("NOT (");
    expect(sql.whereSql).toContain("i.deleted_at IS NULL");
  });

  it("ORs comma-separated agents and keeps deleted rows only when asked", () => {
    const sql = issueFilterSql({ agent: "muse, grok", deleted: "show", q: "is:blocked ship" });
    expect(sql.text).toBe("ship");
    expect(sql.whereSql).toContain(" OR ");
    expect(sql.whereSql).toContain("i.blocked");
    expect(sql.whereSql).not.toContain("i.deleted_at IS NULL");
  });

  it("whitelists sort columns and direction", () => {
    const safe = issueFilterSql({ sort: "cycle", dir: "asc" });
    expect(safe.orderSql).toBe("ORDER BY (i.completed_at - i.picked_up_at) ASC NULLS LAST, i.id ASC");
    const injected = issueFilterSql({ sort: "updated; drop table issues", dir: "desc; drop" });
    expect(injected.orderSql).toBe("ORDER BY i.updated_at DESC NULLS LAST, i.id ASC");
  });

  it("includes stored aliases when filtering an agent", () => {
    const sql = issueFilterSql({ agent: "grok", noagent: "1", noproject: "1" });
    expect(sql.params).toEqual(expect.arrayContaining(["grok", "mudkip"]));
    expect(sql.whereSql).toContain("i.agent_key IS NULL OR i.agent_key = ''");
    expect(sql.whereSql).toContain("i.project_id IS NULL");
  });

  it("ignores dates that are not timestamps", () => {
    const sql = issueFilterSql({ from: "yesterday", to: "2026-01-02" });
    expect(sql.whereSql).not.toContain("yesterday");
    expect(sql.params).toContain(startOfZonedDay("2026-01-03"));
  });

  it("filters completed_at by completedRange and ignores unsupported values", () => {
    const sql = issueFilterSql({ completedRange: "7d", tz: "Europe/London" });
    expect(sql.whereSql).toContain("i.completed_at >=");
    expect(sql.whereSql).toContain("i.completed_at <");
    expect(sql.params.length).toBe(2);
    const ignored = issueFilterSql({ completedRange: "5y" });
    expect(ignored.whereSql).not.toContain("i.completed_at");
  });
});
