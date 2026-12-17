import { describe, expect, it, vi } from "vitest";
import type { Sql } from "../src/db.ts";
import { narrate } from "../src/ai.ts";
import { meta, pendingIssues, resetSearchReadyCacheForTest, search } from "../src/read.ts";

/**
 * PRJ-609/610/612/613/614 worker side with a fake Sql: subset queries,
 * pagination SQL, cached search readiness, cache-only narratives.
 * DB-backed behaviour runs in CI against Postgres (api.test.ts).
 */

function fakeSql(handler: (text: string) => Record<string, unknown>[] = () => []) {
  const statements: string[] = [];
  const queryStatements: { text: string; params: unknown[] }[] = [];
  const sql = Object.assign(
    async (strings: TemplateStringsArray, ..._values: unknown[]) => {
      const text = strings.join("?");
      statements.push(text);
      return handler(text);
    },
    {
      query: async (text: string, params: unknown[] = []) => {
        queryStatements.push({ text, params });
        return handler(text);
      },
      transaction: async (queries: Promise<unknown>[]) => Promise.all(queries),
      unsafe: (value: string) => value,
    },
  );
  return { sql: sql as unknown as Sql, statements, queryStatements };
}

describe("meta include subsets (PRJ-614)", () => {
  it("shell preset only queries agents/scopes and returns only those", async () => {
    const { sql, statements } = fakeSql((text) =>
      text.includes("DISTINCT") && text.includes("agent_key") ? [{ agent_key: "muse" }] : [],
    );
    const result = await meta(sql, { source: null, scope: null }, "shell") as Record<string, unknown>;
    expect(result.include).toEqual(["agents", "scopes"]);
    expect(result.agents).toEqual(["muse"]);
    expect(result).not.toHaveProperty("sources");
    expect(result).not.toHaveProperty("agentIdentities");
    expect(result.scopes).toEqual([]);
    expect(result).not.toHaveProperty("projects");
    expect(result).not.toHaveProperty("milestones");
    expect(statements.filter((text) => !text.includes("WHERE false"))).toHaveLength(2);
  });

  it("no include keeps the full backwards-compatible shape", async () => {
    const { sql, statements } = fakeSql(() => []);
    const result = await meta(sql) as Record<string, unknown>;
    for (const key of ["agents", "agentIdentities", "projects", "milestones", "states", "labels", "teams", "assignees", "cycles", "estimates", "sources", "scopes"]) {
      expect(result).toHaveProperty(key);
    }
    expect(statements.filter((text) => !text.includes("WHERE false"))).toHaveLength(11);
  });

  it("unknown include is an error, not a silent full load", async () => {
    const { sql, statements } = fakeSql(() => []);
    const result = await meta(sql, { source: null, scope: null }, "nope") as Record<string, unknown>;
    expect(String(result.error)).toContain("nope");
    expect(statements).toHaveLength(0);
  });
});

describe("pending pagination (PRJ-610/612)", () => {
  it("defaults to limit 50, no body column, returns total/facets", async () => {
    const { sql, queryStatements } = fakeSql((text) => {
      if (text.includes("max(p.synced_at)")) return [{ synced_at: "2026-12-17T00:00:00Z", total: 120, overall: 130 }];
      if (text.includes("facet")) return [
        { facet: "repo", key: "Hum2a/x", count: 120 },
        { facet: "agent", key: "(unassigned)", count: 5 },
      ];
      return [{ repo: "Hum2a/x", number: 1, title: "t", url: null, state: "open", updated_at: null, labels: [], agent_key: null, prj_number: 9 }];
    });
    const result = await pendingIssues(sql, {});
    expect(result).toMatchObject({ total: 120, overall: 130, limit: 50, offset: 0 });
    expect(result.facets.repo).toEqual([{ key: "Hum2a/x", count: 120 }]);
    expect(result.issues[0]).toMatchObject({ repo: "Hum2a/x", prjKey: "PRJ-9" });
    expect(result.issues[0]).not.toHaveProperty("body");
    const rowsQuery = queryStatements.find((entry) => entry.text.includes("github_pending_issues p\n"));
    expect(rowsQuery?.text).toContain("LIMIT $1 OFFSET $2");
    expect(rowsQuery?.text).not.toContain("p.body");
    expect(rowsQuery?.params).toEqual([50, 0]);
  });

  it("limit/offset/include=body are honoured and clamped", async () => {
    const { sql, queryStatements } = fakeSql((text) =>
      text.includes("max(p.synced_at)") ? [{ total: 1, overall: 1 }]
        : text.includes("facet") ? []
          : [{ repo: "r", number: 2, title: "t", body: "hello", labels: [], agent_key: "muse", prj_number: null }],
    );
    const result = await pendingIssues(sql, { limit: "500", offset: "10", include: "body", agent: "muse" });
    expect(result).toMatchObject({ limit: 200, offset: 10 });
    expect(result.issues[0]).toMatchObject({ body: "hello" });
    const rowsQuery = queryStatements.find((entry) => entry.text.includes("LIMIT"));
    expect(rowsQuery?.text).toContain("p.body");
    expect(rowsQuery?.params).toEqual(["muse", 200, 10]);
  });
});

describe("search readiness cache (PRJ-613)", () => {
  it("information_schema is queried once across searches", async () => {
    resetSearchReadyCacheForTest();
    const { sql, statements } = fakeSql((text) =>
      text.includes("information_schema") ? [{ ready: 3 }] : [],
    );
    const first = await search(sql, "projects");
    const second = await search(sql, "blockers");
    expect(first.mode).toBe("fulltext");
    expect(second.mode).toBe("fulltext");
    expect(statements.filter((text) => text.includes("information_schema"))).toHaveLength(1);
    // 5 section queries per search, concurrently issued.
    expect(statements.length).toBe(1 + 5 + 5);
  });
});

describe("narrate cache-only (PRJ-609)", () => {
  it("cache miss + cacheOnly never runs the model and reports pending", async () => {
    const run = vi.fn(async () => ({ response: "should not happen" }));
    const { sql } = fakeSql(() => []);
    const result = await narrate({ AI: { run } } as never, sql, {
      kind: "standup", subjectId: "muse:2026-12-14", facts: { counts: { completed: 1 } }, cacheOnly: true,
    });
    expect(run).not.toHaveBeenCalled();
    expect(result).toMatchObject({ text: null, cached: false, pending: true });
  });

  it("cached narrative is served with generatedAt, model untouched", async () => {
    const run = vi.fn(async () => ({ response: "nope" }));
    const { sql } = fakeSql((text) =>
      text.includes("ai_cache") ? [{ body: "Cached text", model: "m", created_at: "2026-12-16T10:00:00Z" }] : [],
    );
    const result = await narrate({ AI: { run } } as never, sql, {
      kind: "project", subjectId: "p1", facts: { name: "P" }, cacheOnly: true,
    });
    expect(run).not.toHaveBeenCalled();
    expect(result).toMatchObject({ text: "Cached text", cached: true, pending: false, generatedAt: "2026-12-16T10:00:00Z" });
  });
});
