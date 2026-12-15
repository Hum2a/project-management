import { beforeEach, describe, expect, it } from "vitest";
import {
  countLinearActiveIssues,
  linearCapacityResponse,
  resetLinearCapacityCache,
} from "../src/linear-capacity.ts";
import type { Sql } from "../src/db.ts";
import type { Env } from "../src/env.ts";

function page(count: number, hasNextPage: boolean, endCursor: string | null) {
  return new Response(
    JSON.stringify({
      data: {
        issues: {
          nodes: Array.from({ length: count }, (_, index) => ({ id: `issue-${index}` })),
          pageInfo: { hasNextPage, endCursor },
        },
      },
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}

const env = (overrides: Partial<Env> = {}): Env =>
  ({ ASSETS: { fetch: async () => new Response("asset") }, ...overrides }) as Env;

function fakeSql(active: number): Sql {
  const sql = (async () => [{ active, last_sync_at: "2026-12-15T09:00:00.000Z" }]) as unknown as Sql;
  return sql;
}

beforeEach(() => resetLinearCapacityCache());

describe("countLinearActiveIssues", () => {
  it("paginates the count-only query without printing the key", async () => {
    const seen: { authorization: string | null; body: string }[] = [];
    const pages = [page(50, true, "cursor-1"), page(50, true, "cursor-2"), page(32, false, null)];
    const fetchFn = async (_input: string, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      seen.push({ authorization: headers.get("authorization"), body: String(init?.body ?? "") });
      return pages.shift() as Response;
    };
    await expect(countLinearActiveIssues("Bearer test-key", fetchFn)).resolves.toBe(132);
    expect(seen).toHaveLength(3);
    expect(seen[0]?.authorization).toBe("test-key");
    expect(seen[0]?.body).toContain("includeArchived: false");
    expect(seen[1]?.body).toContain("cursor-1");
  });

  it("throws on a GraphQL error body", async () => {
    const fetchFn = async () =>
      new Response(JSON.stringify({ errors: [{ message: "unauthorized" }] }), { status: 401 });
    await expect(countLinearActiveIssues("bad", fetchFn)).rejects.toThrow("unauthorized");
  });
});

describe("linearCapacityResponse", () => {
  it("serves the live count and caches it for five minutes", async () => {
    let calls = 0;
    const fetchFn = async () => {
      calls += 1;
      return page(132, false, null);
    };
    const now = Date.parse("2026-12-15T10:00:00.000Z");
    const first = await linearCapacityResponse(env({ LINEAR_API_KEY: "k" }), null, { fetchFn, now });
    expect(first).toMatchObject({ active: 132, cap: 250, remaining: 118, source: "linear", stale: false });
    const second = await linearCapacityResponse(env({ LINEAR_API_KEY: "k" }), null, {
      fetchFn,
      now: now + 4 * 60_000,
    });
    expect(second.active).toBe(132);
    expect(calls).toBe(1);
  });

  it("falls back to the synced archive count, marked stale, when Linear fails", async () => {
    const fetchFn = async () => new Response(JSON.stringify({ errors: [{ message: "down" }] }), { status: 500 });
    const body = await linearCapacityResponse(env({ LINEAR_API_KEY: "k" }), fakeSql(241), {
      fetchFn,
      now: Date.parse("2026-12-15T10:00:00.000Z"),
    });
    expect(body).toMatchObject({
      active: 241,
      remaining: 9,
      level: "critical",
      source: "archive",
      stale: true,
      lastSyncAt: "2026-12-15T09:00:00.000Z",
    });
    expect(body.error).toContain("down");
  });

  it("is unavailable (not an exception) with no key and no database", async () => {
    const body = await linearCapacityResponse(env(), null, {
      now: Date.parse("2026-12-15T10:00:00.000Z"),
    });
    expect(body).toMatchObject({ active: null, cap: 250, source: "unavailable", stale: true });
  });
});
