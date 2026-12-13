import { describe, expect, it } from "vitest";
import { INITIAL_CURSOR, ISSUES_QUERY, pauseForLimit, runSyncSlice } from "../src/linear.ts";
import { SAMPLE_CATALOG } from "../src/sample.ts";

function issueNode(id: string) {
  return {
    id,
    identifier: `LAB-${id}`,
    title: `Synthetic ${id}`,
    description: null,
    url: `https://example.test/${id}`,
    priority: 0,
    estimate: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-02T00:00:00.000Z",
    startedAt: null,
    completedAt: null,
    canceledAt: null,
    archivedAt: null,
    state: { id: "state-1", name: "Todo", type: "unstarted" },
    team: { id: "team-1", key: "LAB", name: "Sample" },
    project: null,
    projectMilestone: null,
    assignee: null,
    creator: { id: "user-1", name: "Sample User", displayName: "Sample User", email: "sample@example.test" },
    labels: { nodes: [] },
    cycle: null,
    comments: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } },
    history: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } },
    attachments: { nodes: [] },
    relations: { nodes: [] },
    inverseRelations: { nodes: [] },
  };
}

function issuesPage(ids: string[], page: { hasNextPage: boolean; endCursor: string | null }) {
  return {
    data: {
      issues: {
        nodes: ids.map(issueNode),
        pageInfo: page,
      },
    },
  };
}

describe("backfill pagination", () => {
  it("follows endCursor and asks Linear for archived issues", async () => {
    const bodies: unknown[] = [];
    const fetchImpl: typeof fetch = async (_input, init) => {
      const payload = JSON.parse(String(init?.body)) as { query: string; variables: { after: string | null } };
      bodies.push(payload);
      const page = bodies.length === 1
        ? issuesPage(["issue-a"], { hasNextPage: true, endCursor: "cursor-2" })
        : issuesPage(["issue-b"], { hasNextPage: false, endCursor: null });
      return new Response(JSON.stringify(page), { status: 200, headers: { "content-type": "application/json" } });
    };

    const result = await runSyncSlice({
      fetchImpl,
      apiKey: "lin_test_key",
      cursor: { ...INITIAL_CURSOR, phase: "issues", after: null, extras: [] },
      catalog: SAMPLE_CATALOG,
      maxRequests: 2,
    });

    expect(bodies).toHaveLength(2);
    const first = bodies[0] as { query: string; variables: { after: string | null } };
    const second = bodies[1] as { query: string; variables: { after: string | null } };
    expect(first.query).toBe(ISSUES_QUERY);
    expect(first.query).toContain("includeArchived: true");
    expect(first.query).toContain("slaStartedAt");
    expect(first.query).toContain("branchName");
    expect(first.query).toContain("subscribers");
    expect(first.query).toContain("reactions");
    expect(first.query).toContain("parent");
    expect(result.batches[0]?.issues[0]?.displayId).toBe("linear:LAB-issue-a");
    expect(result.batches[0]?.issues[0]?.sourceKind).toBe("linear");
    expect(first.variables.after).toBeNull();
    expect(second.variables.after).toBe("cursor-2");
    expect(result.batches[0]?.issues.map((issue) => issue.id)).toEqual(["issue-a"]);
    expect(result.batches[1]?.issues.map((issue) => issue.id)).toEqual(["issue-b"]);
    expect(result.cursor.phase).not.toBe("issues");
    expect(result.error).toBeUndefined();
  });

  it("resumes from a stored cursor", async () => {
    let after: string | null = "unset";
    const fetchImpl: typeof fetch = async (_input, init) => {
      const payload = JSON.parse(String(init?.body)) as { variables: { after: string | null } };
      after = payload.variables.after;
      return new Response(JSON.stringify(issuesPage(["issue-c"], { hasNextPage: false, endCursor: null })), {
        status: 200,
      });
    };
    await runSyncSlice({
      fetchImpl,
      apiKey: "lin_test_key",
      cursor: { ...INITIAL_CURSOR, phase: "issues", after: "cursor-2", extras: [] },
      maxRequests: 1,
    });
    expect(after).toBe("cursor-2");
  });

  it("does not advance the cursor when Linear responds 429", async () => {
    let calls = 0;
    const fetchImpl: typeof fetch = async () => {
      calls += 1;
      if (calls === 1) {
        return new Response(JSON.stringify(issuesPage(["issue-a"], { hasNextPage: true, endCursor: "cursor-2" })), {
          status: 200,
          headers: {
            "X-RateLimit-Requests-Remaining": "20",
            "X-RateLimit-Complexity-Remaining": "5000",
          },
        });
      }
      return new Response("slow down", {
        status: 429,
        headers: { "retry-after": "30" },
      });
    };
    const result = await runSyncSlice({
      fetchImpl,
      apiKey: "lin_test_key",
      cursor: { ...INITIAL_CURSOR, phase: "issues", after: null, extras: [] },
      maxRequests: 5,
    });
    expect(result.paused).toBe(true);
    expect(result.pauseMs).toBe(30_000);
    expect(result.cursor).toMatchObject({ phase: "issues", after: "cursor-2" });
    expect(result.batches).toHaveLength(1);
  });

  it("pauses before the next page when the remaining request budget is exhausted", async () => {
    let calls = 0;
    const fetchImpl: typeof fetch = async () => {
      calls += 1;
      return new Response(JSON.stringify(issuesPage(["issue-a"], { hasNextPage: true, endCursor: "cursor-2" })), {
        status: 200,
        headers: {
          "x-ratelimit-requests-remaining": "0",
          "x-ratelimit-requests-reset": "1700000060",
        },
      });
    };
    const result = await runSyncSlice({
      fetchImpl,
      apiKey: "lin_test_key",
      cursor: { ...INITIAL_CURSOR, phase: "issues", after: null, extras: [] },
      maxRequests: 5,
      now: () => 1_700_000_000_000,
    });
    expect(calls).toBe(1);
    expect(result.paused).toBe(true);
    expect(result.cursor.after).toBe("cursor-2");
    expect(pauseForLimit({ requestRemaining: 0, complexityRemaining: 100, resetAtMs: 1_700_000_060_000 }, 1_700_000_000_000)).toBe(60_000);
  });

  it("skips GitHub when no token is configured", async () => {
    let calls = 0;
    const fetchImpl: typeof fetch = async () => {
      calls += 1;
      return new Response("{}", { status: 500 });
    };
    const result = await runSyncSlice({
      fetchImpl,
      apiKey: "lin_test_key",
      githubToken: null,
      cursor: { ...INITIAL_CURSOR, phase: "github", extras: [] },
    });
    expect(calls).toBe(0);
    expect(result.done).toBe(true);
    expect(result.githubStatus).toBe("skipped");
  });
});
