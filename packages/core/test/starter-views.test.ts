import { describe, expect, it } from "vitest";
import {
  STARTER_VIEWS,
  normalizeIssueViewQuery,
  validateIssueViewQuery,
} from "../src/starter-views.ts";

describe("starter saved views", () => {
  it("has unique names and valid /api/issues queries", () => {
    const names = STARTER_VIEWS.map((view) => view.name.toLowerCase());
    expect(new Set(names).size).toBe(names.length);
    expect(names).toEqual([
      "needs humza",
      "native tickets: todo + backlog",
      "blocked",
      "in review",
      "stale work",
      "completed last 7 days",
    ]);
    for (const view of STARTER_VIEWS) {
      expect(view.pinned, view.name).toBe(true);
      expect(validateIssueViewQuery(view.query), view.name).toMatchObject({ ok: true });
    }
  });

  it("validates queries against supported issue filters", () => {
    expect(validateIssueViewQuery("agent=humza&state=started&sort=priority&dir=asc")).toMatchObject({ ok: true });
    expect(validateIssueViewQuery("source=projects&state=todo,backlog")).toMatchObject({ ok: true });
    expect(validateIssueViewQuery("blocked=1&stale=0&hasPr=1")).toMatchObject({ ok: true });
    expect(validateIssueViewQuery("completedRange=7d&completedFrom=2026-12-01&priority=high,2")).toMatchObject({ ok: true });
    expect(validateIssueViewQuery("estimate=2,none&tz=Europe/London")).toMatchObject({ ok: true });

    expect(validateIssueViewQuery("")).toMatchObject({ ok: false });
    expect(validateIssueViewQuery("wat=1")).toMatchObject({ ok: false, error: expect.stringContaining("unsupported") });
    expect(validateIssueViewQuery("sort=drop")).toMatchObject({ ok: false });
    expect(validateIssueViewQuery("dir=up")).toMatchObject({ ok: false });
    expect(validateIssueViewQuery("priority=urgent,wat")).toMatchObject({ ok: false });
    expect(validateIssueViewQuery("range=5y")).toMatchObject({ ok: false });
    expect(validateIssueViewQuery("completedRange=5y")).toMatchObject({ ok: false });
    expect(validateIssueViewQuery("blocked=yes")).toMatchObject({ ok: false });
    expect(validateIssueViewQuery("archived=all")).toMatchObject({ ok: false });
    expect(validateIssueViewQuery("deleted=only")).toMatchObject({ ok: false });
    expect(validateIssueViewQuery("from=yesterday")).toMatchObject({ ok: false });
    expect(validateIssueViewQuery("tz=Not/AZone")).toMatchObject({ ok: false });
    expect(validateIssueViewQuery("agent=")).toMatchObject({ ok: false });
    expect(validateIssueViewQuery("page=0")).toMatchObject({ ok: false });
  });

  it("normalises query order and encoding for duplicate checks", () => {
    expect(normalizeIssueViewQuery("dir=asc&agent=humza&state=todo,backlog")).toBe(
      normalizeIssueViewQuery("?agent=humza&state=todo%2Cbacklog&dir=asc"),
    );
    expect(normalizeIssueViewQuery("agent=humza")).not.toBe(normalizeIssueViewQuery("agent=muse"));
  });
});
