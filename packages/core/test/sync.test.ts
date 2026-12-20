import { describe, expect, it } from "vitest";
import { INITIAL_CURSOR, ISSUE_COMMENTS_QUERY, ISSUES_QUERY, ISSUES_SINCE_QUERY, TRASHED_QUERY, linearApiKey, linearErrorMessage, pauseForLimit, runSyncSlice } from "../src/linear.ts";
import { linearProvider } from "../src/providers.ts";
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
    expect(first.query).toContain("reactions { id emoji");
    expect(first.query).not.toContain("reactions { nodes");
    expect(ISSUE_COMMENTS_QUERY).not.toContain("reactions { nodes");
    expect(TRASHED_QUERY).not.toContain("trashed:");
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

  it("skips the removed trashed filter and reports the GraphQL error text", async () => {
    const queries: string[] = [];
    const skipped = await runSyncSlice({
      fetchImpl: async (_input, init) => {
        const payload = JSON.parse(String(init?.body)) as { query: string };
        queries.push(payload.query);
        return new Response(JSON.stringify(issuesPage([], { hasNextPage: false, endCursor: null })), { status: 200 });
      },
      apiKey: "lin_test_key",
      cursor: { ...INITIAL_CURSOR, phase: "trashed", extras: [] },
      maxRequests: 1,
    });
    expect(queries).toHaveLength(1);
    expect(queries[0]).toBe(ISSUES_QUERY);
    expect(queries[0]).not.toContain("trashed:");
    expect(skipped.cursor.phase).not.toBe("trashed");

    const failed = await runSyncSlice({
      fetchImpl: async () => new Response(JSON.stringify({
        errors: [{ message: "Cannot query field \"nodes\" on type \"Reaction\"." }],
      }), { status: 400 }),
      apiKey: "lin_test_key",
      cursor: { ...INITIAL_CURSOR, phase: "issues", extras: [] },
      maxRequests: 1,
    });
    expect(failed.error).toBe("Cannot query field \"nodes\" on type \"Reaction\".");
    expect(linearErrorMessage({ errors: [{ message: "Query too complex" }] }, 400)).toBe("Query too complex");
  });
});

describe("incremental Linear errors", () => {
  it("keeps the GraphQL message instead of a bare HTTP status", async () => {
    const result = await linearProvider.fetchIncremental({
      source: { id: "linear", kind: "linear", name: "Linear", config: {} },
      cursor: { backfill: { ...INITIAL_CURSOR, phase: "done", extras: [] }, since: "2026-12-01T00:00:00.000Z" },
      credentials: { apiKey: "lin_test_key" },
      fetchImpl: async (_input, init) => {
        const payload = JSON.parse(String(init?.body)) as { query: string };
        expect(payload.query).toBe(ISSUES_SINCE_QUERY);
        expect(payload.query).toContain("$since: DateTimeOrDuration!");
        expect(payload.query).not.toContain("DateTime!");
        expect(payload.query).not.toContain("reactions { nodes");
        return new Response(JSON.stringify({ errors: [{ message: "The query is too complex. Complexity: 12000." }] }), { status: 400 });
      },
    });
    expect(result.error).toBe("The query is too complex. Complexity: 12000.");
  });

  it("sends a Linear personal key without a Bearer prefix", async () => {
    expect(linearApiKey("Bearer lin_api_test")).toBe("lin_api_test");
    expect(linearApiKey("lin_api_test")).toBe("lin_api_test");
    let authorization: string | null = null;
    await linearProvider.fetchIncremental({
      source: { id: "linear:lifesmart", kind: "linear", name: "LifeSmart", config: {} },
      cursor: { backfill: { ...INITIAL_CURSOR, phase: "done", extras: [] }, since: "2026-12-01T00:00:00.000Z" },
      credentials: { apiKey: "Bearer lin_api_lifesmart_test" },
      fetchImpl: async (_input, init) => {
        authorization = new Headers(init?.headers).get("authorization");
        return new Response(JSON.stringify({ errors: [{ message: "unauthorized" }] }), { status: 401 });
      },
    });
    expect(authorization).toBe("lin_api_lifesmart_test");
  });

  it("follows incremental pages up to maxRequests and keeps the after cursor", async () => {
    const afters: Array<string | null> = [];
    const fetchImpl: typeof fetch = async (_input, init) => {
      const payload = JSON.parse(String(init?.body)) as { query: string; variables: { after: string | null; since: string } };
      expect(payload.query).toBe(ISSUES_SINCE_QUERY);
      afters.push(payload.variables.after);
      const page = payload.variables.after == null
        ? { nodes: [{ ...issueNode("15"), identifier: "ENG-15" }], pageInfo: { hasNextPage: true, endCursor: "page-2" } }
        : payload.variables.after === "page-2"
          ? { nodes: [{ ...issueNode("18"), identifier: "ENG-18" }], pageInfo: { hasNextPage: true, endCursor: "page-3" } }
          : { nodes: [{ ...issueNode("19"), identifier: "ENG-19" }], pageInfo: { hasNextPage: true, endCursor: "page-4" } };
      return new Response(JSON.stringify({ data: { issues: page } }), { status: 200, headers: { "content-type": "application/json" } });
    };
    const first = await linearProvider.fetchIncremental({
      source: { id: "linear:lifesmart", kind: "linear", name: "LifeSmart", config: { workspace: "lifesmart" } },
      cursor: { backfill: { ...INITIAL_CURSOR, phase: "done", extras: [] }, since: "2026-12-01T00:00:00.000Z" },
      credentials: { apiKey: "lin_api_lifesmart_test" },
      maxRequests: 1,
      fetchImpl,
    });
    expect(afters).toEqual([null]);
    expect(first.done).toBe(false);
    expect(first.requests).toBe(1);
    expect(first.cursor).toMatchObject({ since: "2026-12-01T00:00:00.000Z", after: "page-2" });
    expect(first.change.issues.map((issue) => issue.displayId)).toEqual(["linear:lifesmart:ENG-15"]);

    const continued = await linearProvider.fetchIncremental({
      source: { id: "linear:lifesmart", kind: "linear", name: "LifeSmart", config: { workspace: "lifesmart" } },
      cursor: first.cursor,
      credentials: { apiKey: "lin_api_lifesmart_test" },
      maxRequests: 2,
      fetchImpl,
    });
    expect(afters).toEqual([null, "page-2", "page-3"]);
    expect(continued.done).toBe(false);
    expect(continued.requests).toBe(2);
    expect(continued.cursor).toMatchObject({ after: "page-4" });
    expect(continued.change.issues.map((issue) => issue.identifier)).toEqual(["ENG-18", "ENG-19"]);
  });

  it("drains remaining incremental pages in one call when the request budget allows", async () => {
    let calls = 0;
    const fetchImpl: typeof fetch = async (_input, init) => {
      calls += 1;
      const payload = JSON.parse(String(init?.body)) as { variables: { after: string | null } };
      if (calls === 1) {
        expect(payload.variables.after).toBeNull();
        return new Response(JSON.stringify({
          data: { issues: { nodes: [{ ...issueNode("15"), identifier: "ENG-15" }], pageInfo: { hasNextPage: true, endCursor: "page-2" } } },
        }), { status: 200 });
      }
      expect(payload.variables.after).toBe("page-2");
      return new Response(JSON.stringify({
        data: { issues: { nodes: [{ ...issueNode("19"), identifier: "ENG-19" }], pageInfo: { hasNextPage: false, endCursor: null } } },
      }), { status: 200 });
    };
    const page = await linearProvider.fetchIncremental({
      source: { id: "linear:lifesmart", kind: "linear", name: "LifeSmart", config: { workspace: "lifesmart" } },
      cursor: { backfill: { ...INITIAL_CURSOR, phase: "done", extras: [] }, since: "2026-12-01T00:00:00.000Z", after: null },
      credentials: { apiKey: "lin_api_lifesmart_test" },
      maxRequests: 4,
      now: () => Date.parse("2026-12-20T03:00:00.000Z"),
      fetchImpl,
    });
    expect(calls).toBe(2);
    expect(page.done).toBe(true);
    expect(page.requests).toBe(2);
    expect(page.cursor).toMatchObject({ after: null, since: "2026-12-20T03:00:00.000Z" });
    expect(page.change.issues.map((issue) => issue.displayId)).toEqual([
      "linear:lifesmart:ENG-15",
      "linear:lifesmart:ENG-19",
    ]);
  });

  it("namespaces a second workspace and leaves the original display id alone", async () => {
    let authorization: string | null = null;
    const fetchImpl: typeof fetch = async (_input, init) => {
      authorization = new Headers(init?.headers).get("authorization");
      return new Response(JSON.stringify({
        data: {
          issues: {
            nodes: [{ ...issueNode("15"), identifier: "ENG-15", labels: { nodes: [{ id: "ls-label", name: "agent:lifesmart-junior", parent: { id: "ls-group" } }] } }],
            pageInfo: { hasNextPage: false, endCursor: null },
          },
        },
      }), { status: 200, headers: { "content-type": "application/json" } });
    };
    const page = await linearProvider.fetchBackfillPage({
      source: { id: "linear:lifesmart", kind: "linear", name: "LifeSmart", config: { workspace: "lifesmart" } },
      cursor: { ...INITIAL_CURSOR, phase: "issues", after: null, extras: [] },
      credentials: { apiKey: "lin_api_lifesmart_test" },
      catalog: [{ id: "ls-group", name: "Agent", parentId: null, isGroup: true }, { id: "ls-label", name: "agent:lifesmart-junior", parentId: "ls-group", isGroup: false }],
      maxRequests: 1,
      fetchImpl,
    });
    expect(authorization).toBe("lin_api_lifesmart_test");
    expect(page.change.issues[0]?.displayId).toBe("linear:lifesmart:ENG-15");
    expect(page.change.issues[0]?.sourceId).toBe("linear:lifesmart");
    expect(page.change.issues[0]?.agentKey).toBe("lifesmart-junior");

    const original = await linearProvider.fetchBackfillPage({
      source: { id: "linear", kind: "linear", name: "Linear", config: {} },
      cursor: { ...INITIAL_CURSOR, phase: "issues", after: null, extras: [] },
      credentials: { apiKey: "lin_api_original" },
      maxRequests: 1,
      fetchImpl,
    });
    expect(original.change.issues[0]?.displayId).toBe("linear:ENG-15");
    expect(original.change.issues[0]?.sourceId).toBe("linear");
  });
});
