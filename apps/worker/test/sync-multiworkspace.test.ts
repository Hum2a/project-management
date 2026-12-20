import { INITIAL_CURSOR } from "@pm/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env.ts";
import type { Sql } from "../src/db.ts";

const fake = vi.hoisted(() => ({ sql: null as unknown as Sql }));
vi.mock("../src/db.ts", async (original) => ({
  ...(await original<typeof import("../src/db.ts")>()),
  getSql: () => fake.sql,
}));

import {
  executeSync,
  initialBackfillFor,
  linearKeyForSource,
  reconcileSlice,
  resetSyncState,
  runScheduled,
  scheduledShouldSync,
} from "../src/sync.ts";

interface SourceMem {
  id: string;
  kind: string;
  name: string;
  config: Record<string, unknown>;
  sync_state: Record<string, unknown>;
  last_error: string | null;
}

interface ReconcileMem {
  source_id: string;
  after: string | null;
  linear_count: number;
  missing_ids: unknown;
  stale_ids: unknown;
  finished: boolean;
}

function compile(strings: TemplateStringsArray, values: unknown[]): { text: string; params: unknown[] } {
  let text = "";
  const params: unknown[] = [];
  strings.forEach((part, index) => {
    text += part;
    if (index >= values.length) return;
    params.push(values[index]);
    text += `$${params.length}`;
  });
  return { text, params };
}

function parseJson(value: unknown): Record<string, unknown> {
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value) as unknown;
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
    } catch {
      return {};
    }
  }
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function createMemorySql(seed: SourceMem[]) {
  const sources = new Map(seed.map((row) => [row.id, { ...row, config: { ...row.config }, sync_state: { ...row.sync_state } }]));
  const reconcile = new Map<string, ReconcileMem>();
  const reconciliations: Record<string, unknown>[] = [];
  let syncCursor: Record<string, unknown> = { phase: "done", after: null, extras: [] };
  const queries: string[] = [];

  const run = async (text: string, params: unknown[] = []): Promise<Record<string, unknown>[]> => {
    const sql = text.replace(/\s+/g, " ").trim();
    queries.push(sql);
    if (sql.includes("INSERT INTO sync_state")) return [];
    if (sql.includes("SELECT cursor, github_status, last_error, updated_at FROM sync_state")) {
      return [{ cursor: syncCursor, github_status: "unknown", last_error: null, updated_at: null }];
    }
    if (sql.includes("SELECT cursor FROM sync_state WHERE id = 1")) return [{ cursor: syncCursor }];
    if (sql.includes("UPDATE sync_state SET cursor")) {
      syncCursor = parseJson(params[0]);
      return [];
    }
    if (sql.includes("UPDATE sync_state SET last_error")) return [];
    if (sql.includes("UPDATE sync_runs")) return [];
    if (sql.includes("SELECT id FROM sync_runs")) return [];
    if (sql.includes("INSERT INTO sync_runs")) return [{ id: "1" }];
    if (sql.includes("INSERT INTO sources")) {
      const id = String(params[0]);
      if (!sources.has(id)) {
        sources.set(id, {
          id,
          kind: String(params[1]),
          name: String(params[2]),
          config: parseJson(params[3]),
          sync_state: parseJson(params[4]),
          last_error: null,
        });
      } else if (sql.includes("ON CONFLICT (id) DO UPDATE SET config")) {
        const row = sources.get(id)!;
        row.config = parseJson(params[3]);
        row.name = String(params[2]);
      }
      return [];
    }
    if (sql.includes("SELECT id, kind, name, config, sync_state, last_error FROM sources WHERE id")) {
      const row = sources.get(String(params[0]));
      return row ? [{ ...row }] : [];
    }
    if (sql.includes("SELECT id, kind, name, config, sync_state, last_error FROM sources ORDER BY")) {
      return [...sources.values()].map((row) => ({ ...row, sync_state: { ...row.sync_state } }));
    }
    if (sql.includes("SELECT 1 FROM sources WHERE last_error IS NOT NULL")) {
      return [...sources.values()].some((row) => row.last_error) ? [{ "?column?": 1 }] : [];
    }
    if (sql.includes("kind = 'linear' AND id <> 'linear'") && sql.includes("backfill")) {
      return [...sources.values()].some((row) => {
        if (row.kind !== "linear" || row.id === "linear") return false;
        const backfill = parseJson(row.sync_state.backfill);
        return (typeof backfill.phase === "string" ? backfill.phase : "") !== "done";
      }) ? [{ "?column?": 1 }] : [];
    }
    if (sql.includes("sync_state->>'after' IS NOT NULL")) {
      return [...sources.values()].some((row) => typeof row.sync_state.after === "string" && row.sync_state.after.length > 0)
        ? [{ "?column?": 1 }]
        : [];
    }
    if (sql.includes("SELECT id FROM sources WHERE kind = 'linear'")) {
      return [...sources.values()].filter((row) => row.kind === "linear").map((row) => ({ id: row.id }));
    }
    if (sql.includes("UPDATE sources SET sync_state") && sql.includes("last_error")) {
      const state = parseJson(params[0]);
      const error = params[1] == null ? null : String(params[1]);
      const id = String(params[2]);
      const row = sources.get(id);
      if (row) {
        row.sync_state = state;
        row.last_error = error;
      }
      return [];
    }
    if (sql.includes("UPDATE sources SET sync_state") && !sql.includes("last_error")) {
      const state = parseJson(params[0]);
      const id = String(params[1]);
      const row = sources.get(id);
      if (row) row.sync_state = state;
      return [];
    }
    if (sql.includes("UPDATE sources SET last_error")) {
      const row = sources.get(String(params[params.length - 1]));
      if (row) row.last_error = sql.includes("last_error = NULL") ? null : String(params[0]);
      return [];
    }
    if (sql.includes("FROM labels")) return [];
    if (sql.includes("FROM issues") && sql.includes("identifier, display_id")) return [];
    if (sql.includes("INSERT INTO reconcile_state")) {
      const sourceId = String(params[0] ?? "linear");
      if (!reconcile.has(sourceId)) {
        reconcile.set(sourceId, {
          source_id: sourceId,
          after: null,
          linear_count: 0,
          missing_ids: [],
          stale_ids: [],
          finished: false,
        });
      }
      return [];
    }
    if (sql.includes("FROM reconcile_state WHERE source_id")) {
      const row = reconcile.get(String(params[0]));
      return row ? [{ ...row }] : [];
    }
    if (sql.includes("UPDATE reconcile_state SET after") && sql.includes("WHERE source_id")) {
      const sourceId = String(params[5]);
      reconcile.set(sourceId, {
        source_id: sourceId,
        after: params[0] == null ? null : String(params[0]),
        linear_count: Number(params[1] ?? 0),
        missing_ids: parseJsonList(params[2]),
        stale_ids: parseJsonList(params[3]),
        finished: params[4] === true,
      });
      return [];
    }
    if (sql.includes("UPDATE reconcile_state SET after = NULL")) {
      for (const row of reconcile.values()) {
        row.after = null;
        row.linear_count = 0;
        row.missing_ids = [];
        row.stale_ids = [];
        row.finished = false;
      }
      return [];
    }
    if (sql.includes("count(*)") && sql.includes("FROM issues")) return [{ archive_count: 0 }];
    if (sql.includes("INSERT INTO reconciliations")) {
      reconciliations.push({ linear_count: params[0], archive_count: params[1] });
      return [];
    }
    if (sql.includes("FROM notification_rules")) return [];
    if (sql.includes("FROM webhook_receipts")) return [];
    return [];
  };

  const tagged = Object.assign(
    (strings: TemplateStringsArray, ...values: unknown[]) => {
      const compiled = compile(strings, values);
      return run(compiled.text, compiled.params);
    },
    {
      query: (text: string, params: unknown[] = []) => run(text, params),
      transaction: async (queries: Promise<unknown>[]) => Promise.all(queries),
      unsafe: (value: string) => value,
    },
  );

  return {
    sql: tagged as unknown as Sql,
    sources,
    reconcile,
    reconciliations,
    queries,
    getCursor: () => syncCursor,
  };
}

function parseJsonList(value: unknown): unknown {
  if (typeof value === "string") {
    try {
      return JSON.parse(value) as unknown;
    } catch {
      return [];
    }
  }
  return value ?? [];
}

function doneLinear(id: string, name: string, extra: Record<string, unknown> = {}): SourceMem {
  return {
    id,
    kind: "linear",
    name,
    config: id === "linear" ? {} : { workspace: "lifesmart" },
    sync_state: { backfill: { ...INITIAL_CURSOR, phase: "done", extras: [] }, since: "2026-12-01T00:00:00.000Z", after: null, ...extra },
    last_error: null,
  };
}

function env(overrides: Partial<Env> = {}): Env {
  return {
    ASSETS: { fetch: () => Promise.resolve(new Response("asset")) } as Env["ASSETS"],
    DATABASE_URL: "postgres://fixture",
    LINEAR_API_KEY: "lin_api_original",
    LINEAR_API_KEY_LIFESMART: "lin_api_lifesmart",
    LINEAR_IMPORT_DISABLED: "true",
    ...overrides,
  };
}

function graphqlPage(connection: string, hasNextPage: boolean, endCursor: string | null, nodes: unknown[] = []) {
  return {
    data: {
      [connection]: { nodes, pageInfo: { hasNextPage, endCursor } },
      teams: { nodes: [], pageInfo: { hasNextPage, endCursor } },
      users: { nodes: [], pageInfo: { hasNextPage, endCursor } },
      projects: { nodes: [], pageInfo: { hasNextPage, endCursor } },
      issueLabels: { nodes: [], pageInfo: { hasNextPage, endCursor } },
      cycles: { nodes: [], pageInfo: { hasNextPage, endCursor } },
      issues: { nodes, pageInfo: { hasNextPage, endCursor } },
    },
  };
}

describe("multi-workspace Linear sync helpers", () => {
  it("resets Linear and GitHub backfill cursors and clears an unfinished incremental after", () => {
    const linear = resetSyncState({
      kind: "linear",
      config: {},
      sync_state: { backfill: { ...INITIAL_CURSOR, phase: "done" }, after: "page-2", since: "2026-12-01T00:00:00.000Z" },
    });
    expect(linear.backfill).toEqual({ ...INITIAL_CURSOR, extras: [] });
    expect(linear.after).toBeNull();
    expect(initialBackfillFor({ kind: "github", config: { owner: "Hum2a", repo: "project-management" } })).toMatchObject({
      phase: "list",
      repos: [{ owner: "Hum2a", name: "project-management", archived: false, listEtag: null }],
    });
  });

  it("reads the LifeSmart API key for linear:lifesmart and the primary key for linear", () => {
    const keys = env();
    expect(linearKeyForSource(keys, "linear")).toBe("lin_api_original");
    expect(linearKeyForSource(keys, "linear:lifesmart")).toBe("lin_api_lifesmart");
  });

  it("keeps a quarter-hour cron syncing while an incremental after cursor is stored", () => {
    expect(scheduledShouldSync("done", false, false, false, false)).toBe(false);
    expect(scheduledShouldSync("done", false, false, false, true)).toBe(true);
  });
});

describe("nightly backfill reset across Linear workspaces", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    globalThis.fetch = vi.fn(async (_input, init) => {
      const payload = JSON.parse(String(init?.body ?? "{}")) as { query?: string };
      const query = payload.query ?? "";
      if (query.includes("Reconcile")) {
        return new Response(JSON.stringify({ data: { issues: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } } } }), { status: 200 });
      }
      return new Response(JSON.stringify(graphqlPage("teams", true, "still-going")), { status: 200 });
    }) as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("persists INITIAL_CURSOR for linear:lifesmart even when primary Linear spends the request budget", async () => {
    const memory = createMemorySql([
      doneLinear("linear", "Linear"),
      doneLinear("linear:lifesmart", "LifeSmart"),
    ]);
    fake.sql = memory.sql;
    const result = await executeSync(env(), { nightly: true });
    expect(result.requests).toBeGreaterThanOrEqual(8);
    const lifesmart = memory.sources.get("linear:lifesmart");
    expect(lifesmart?.sync_state.backfill).toMatchObject({ phase: "teams", after: null });
    const primary = memory.sources.get("linear");
    expect(parseJson(primary?.sync_state.backfill).phase).not.toBe("done");
  });

  it("lets a continuation backfill linear:lifesmart after a starved nightly slice", async () => {
    const memory = createMemorySql([
      doneLinear("linear", "Linear"),
      doneLinear("linear:lifesmart", "LifeSmart"),
    ]);
    fake.sql = memory.sql;
    await executeSync(env(), { nightly: true });
    const keys: string[] = [];
    globalThis.fetch = vi.fn(async (_input, init) => {
      keys.push(new Headers(init?.headers).get("authorization") ?? "");
      const payload = JSON.parse(String(init?.body ?? "{}")) as { query?: string };
      if ((payload.query ?? "").includes("Reconcile") || (payload.query ?? "").includes("SyncIssuesSince")) {
        return new Response(JSON.stringify({
          data: { issues: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } } },
        }), { status: 200 });
      }
      return new Response(JSON.stringify(graphqlPage("teams", false, null)), { status: 200 });
    }) as typeof fetch;
    // Primary Linear still ranks first, so finish its reset backfill before
    // the continuation can spend leftover budget on linear:lifesmart.
    for (let slice = 0; slice < 6; slice += 1) {
      await executeSync(env(), { nightly: false });
      if (keys.includes("lin_api_lifesmart")) break;
    }
    expect(keys).toContain("lin_api_lifesmart");
    expect(parseJson(memory.sources.get("linear:lifesmart")?.sync_state.backfill).phase).not.toBe("done");
  });
});

describe("runScheduled incremental pagination", () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("resumes an unfinished incremental after cursor on the quarter-hour cron", async () => {
    const memory = createMemorySql([
      doneLinear("linear", "Linear"),
      doneLinear("linear:lifesmart", "LifeSmart", { after: "page-2" }),
    ]);
    fake.sql = memory.sql;
    const afters: Array<string | null> = [];
    const keys: string[] = [];
    globalThis.fetch = vi.fn(async (_input, init) => {
      const payload = JSON.parse(String(init?.body ?? "{}")) as { query?: string; variables?: { after?: string | null } };
      keys.push(new Headers(init?.headers).get("authorization") ?? "");
      if ((payload.query ?? "").includes("SyncIssuesSince")) {
        afters.push(payload.variables?.after ?? null);
        return new Response(JSON.stringify({
          data: { issues: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } } },
        }), { status: 200 });
      }
      if ((payload.query ?? "").includes("Reconcile")) {
        return new Response(JSON.stringify({ data: { issues: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } } } }), { status: 200 });
      }
      return new Response(JSON.stringify(graphqlPage("issues", false, null)), { status: 200 });
    }) as typeof fetch;

    await runScheduled({ cron: "*/15 * * * *" } as ScheduledController, env());
    expect(afters).toContain("page-2");
    expect(keys).toContain("lin_api_lifesmart");
    expect(memory.sources.get("linear:lifesmart")?.sync_state.after).toBeNull();
  });

  it("does not start a sync slice when every source is done and no after cursor remains", async () => {
    const memory = createMemorySql([
      doneLinear("linear", "Linear"),
      doneLinear("linear:lifesmart", "LifeSmart"),
    ]);
    fake.sql = memory.sql;
    let incremental = 0;
    globalThis.fetch = vi.fn(async (_input, init) => {
      const payload = JSON.parse(String(init?.body ?? "{}")) as { query?: string };
      if ((payload.query ?? "").includes("SyncIssuesSince")) incremental += 1;
      return new Response(JSON.stringify({ data: { issues: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } } } }), { status: 200 });
    }) as typeof fetch;
    await runScheduled({ cron: "*/15 * * * *" } as ScheduledController, env());
    expect(incremental).toBe(0);
  });
});

describe("multi-workspace reconcileSlice", () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("reconciles primary Linear and linear:lifesmart with their own API keys", async () => {
    const memory = createMemorySql([
      doneLinear("linear", "Linear"),
      doneLinear("linear:lifesmart", "LifeSmart"),
    ]);
    fake.sql = memory.sql;
    const seen: { key: string; after: string | null }[] = [];
    globalThis.fetch = vi.fn(async (_input, init) => {
      const payload = JSON.parse(String(init?.body ?? "{}")) as { query?: string; variables?: { after?: string | null } };
      expect(payload.query).toContain("Reconcile");
      seen.push({
        key: new Headers(init?.headers).get("authorization") ?? "",
        after: payload.variables?.after ?? null,
      });
      return new Response(JSON.stringify({
        data: {
          issues: {
            nodes: [{ id: seen.length === 1 ? "primary-1" : "lifesmart-15", updatedAt: "2026-12-20T00:00:00.000Z" }],
            pageInfo: { hasNextPage: false, endCursor: null },
          },
        },
      }), { status: 200 });
    }) as typeof fetch;

    await reconcileSlice(env(), memory.sql);
    expect(seen.map((row) => row.key)).toEqual(["lin_api_original", "lin_api_lifesmart"]);
    expect(memory.reconciliations).toHaveLength(1);
    expect(memory.reconciliations[0]?.linear_count).toBe(2);
  });

  it("skips LifeSmart reconciliation when its API key is unset", async () => {
    const memory = createMemorySql([doneLinear("linear", "Linear")]);
    fake.sql = memory.sql;
    const keys: string[] = [];
    globalThis.fetch = vi.fn(async (_input, init) => {
      keys.push(new Headers(init?.headers).get("authorization") ?? "");
      return new Response(JSON.stringify({
        data: { issues: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } } },
      }), { status: 200 });
    }) as typeof fetch;
    await reconcileSlice(env({ LINEAR_API_KEY_LIFESMART: undefined }), memory.sql);
    expect(keys).toEqual(["lin_api_original"]);
  });
});
