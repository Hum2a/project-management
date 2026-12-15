import { describe, expect, it } from "vitest";
import {
  LINEAR_CAPACITY_QUERY,
  LINEAR_FREE_ISSUE_CAP,
  linearCapacity,
  parseLinearCapacityPage,
} from "../src/linear-capacity.ts";

describe("linearCapacity", () => {
  it("reports remaining against the 250 free-plan cap", () => {
    expect(LINEAR_FREE_ISSUE_CAP).toBe(250);
    expect(linearCapacity(132)).toEqual({
      active: 132,
      cap: 250,
      remaining: 118,
      overBy: 0,
      percentUsed: 52.8,
      level: "ok",
    });
  });

  it("warns near the cap and reports over-cap honestly", () => {
    expect(linearCapacity(225).level).toBe("warning");
    expect(linearCapacity(240).level).toBe("critical");
    expect(linearCapacity(250)).toMatchObject({ remaining: 0, overBy: 0, level: "critical" });
    expect(linearCapacity(265)).toMatchObject({ remaining: 0, overBy: 15, level: "over" });
  });

  it("clamps nonsense counts", () => {
    expect(linearCapacity(-3).active).toBe(0);
    expect(linearCapacity(Number.NaN).active).toBe(0);
  });
});

describe("parseLinearCapacityPage", () => {
  it("counts a page and follows the cursor", () => {
    const page = parseLinearCapacityPage({
      data: {
        issues: {
          nodes: [{ id: "a" }, { id: "b" }],
          pageInfo: { hasNextPage: true, endCursor: "cursor-1" },
        },
      },
    });
    expect(page).toEqual({ count: 2, hasNextPage: true, endCursor: "cursor-1" });
  });

  it("rejects GraphQL errors, malformed bodies, and cursorless next pages", () => {
    expect(parseLinearCapacityPage({ errors: [{ message: "bad key" }] })).toBeNull();
    expect(parseLinearCapacityPage(null)).toBeNull();
    expect(parseLinearCapacityPage({ data: {} })).toBeNull();
    expect(
      parseLinearCapacityPage({
        data: { issues: { nodes: [], pageInfo: { hasNextPage: true, endCursor: null } } },
      }),
    ).toBeNull();
  });

  it("explicitly excludes archived issues", () => {
    expect(LINEAR_CAPACITY_QUERY).toContain("includeArchived: false");
  });
});
