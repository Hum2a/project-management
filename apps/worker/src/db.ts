import { neon, type NeonQueryFunction } from "@neondatabase/serverless";
import { statementsFor, type Statement } from "@pm/core";
import { currentAccount } from "./account-scope.ts";
import { localSql, useLocalPostgres } from "./pg.ts";

export type Sql = NeonQueryFunction<false, false>;

/**
 * The account-scoped database client. Every query (and every explicit
 * transaction) is sent as one HTTP transaction whose first statement sets
 * `app.account` for that transaction only. Row-level security does the rest.
 */
export type SpaceDbScope = { spaceId: string; userId: string } | { kind: "service"; spaceId: string; credentialId: string } | { kind: "plugin"; spaceId: string; pluginKeyId: string };

export function getSql(databaseUrl: string, space?: SpaceDbScope): Sql {
  if (useLocalPostgres(databaseUrl)) return localSql(databaseUrl, { space }) as unknown as Sql;
  return scopeNeon(neon(databaseUrl), space);
}

/** Unscoped client for account-free tables (auth, accounts). Never for data tables. */
export function getSystemSql(databaseUrl: string): Sql {
  if (useLocalPostgres(databaseUrl)) return localSql(databaseUrl, { system: true }) as unknown as Sql;
  return neon(databaseUrl);
}

const RAW = Symbol("raw-query");

type Lazy = PromiseLike<unknown> & { [RAW]: unknown };

function scopeNeon(base: Sql, space?: SpaceDbScope): Sql {
  const setting = (account: string) => base.query("SELECT set_config('app.account', $1, true)", [account]);
  const prelude = (account: string) => space ? [setting(account),
    base.query("SELECT set_config('app.space_id', $1, true)", [space.spaceId]),
    "pluginKeyId" in space ? base.query("SELECT set_config('app.space_plugin_key', $1, true)", [space.pluginKeyId])
      : "credentialId" in space ? base.query("SELECT set_config('app.space_credential', $1, true)", [space.credentialId])
      : base.query("SELECT set_config('app.space_user', $1, true)", [space.userId]),
    base.query("pluginKeyId" in space ? "SET LOCAL ROLE pm_space_plugin_reader" : "credentialId" in space ? "SET LOCAL ROLE pm_space_service" : "SET LOCAL ROLE pm_space_app"),
  ] : [setting(account)];
  const lazy = (raw: unknown): Lazy => {
    // Read the scope now, while still inside the caller's async context.
    const account = currentAccount();
    let pending: Promise<unknown> | null = null;
    const run = () => {
      const start = prelude(account);
      pending ??= (base.transaction([...start, raw as never]) as Promise<unknown[]>).then((rows) => rows[start.length]);
      return pending;
    };
    return {
      [RAW]: raw,
      then: (ok, fail) => run().then(ok, fail),
      catch: (fail: (reason: unknown) => unknown) => run().catch(fail),
      finally: (done: () => void) => run().finally(done),
    } as Lazy;
  };
  const tagged = (strings: TemplateStringsArray, ...values: unknown[]) => lazy(base(strings, ...values));
  const scoped: Sql = Object.assign(tagged, {
    query: (text: string, params?: unknown[], options?: unknown) => lazy(base.query(text, params as never, options as never)),
    unsafe: (text: string) => base.unsafe(text),
    transaction: (queries: unknown, options?: unknown) => {
      const list = (typeof queries === "function" ? (queries as (sql: unknown) => unknown[])(scoped) : queries) as Lazy[];
      const raws = list.map((query) => {
        if (!query || !(RAW in query)) throw new Error("transaction queries must come from the scoped client");
        return query[RAW];
      });
      const account = currentAccount();
      const start = prelude(account);
      return (base.transaction([...start, ...raws] as never, options as never) as Promise<unknown[]>)
        .then((rows) => rows.slice(start.length));
    },
  }) as unknown as Sql;
  return scoped;
}

/**
 * Independent reads sent as one transaction: one round trip on Neon instead of
 * one per query. Returns one row list per query, in order.
 */
export async function readAll<const Queries extends readonly unknown[]>(
  sql: Sql,
  queries: Queries,
): Promise<{ -readonly [Index in keyof Queries]: Record<string, unknown>[] }> {
  return (await sql.transaction(queries as never)) as never;
}

export async function runStatements(sql: Sql, statements: readonly Statement[]): Promise<void> {
  if (statements.length === 0) return;
  await sql.transaction(statements.map((statement) => sql.query(statement.text, statement.params)));
}

export async function applyChangeSet(sql: Sql, change: Parameters<typeof statementsFor>[0]): Promise<void> {
  await runStatements(sql, statementsFor(change));
}

export function num(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return 0;
}

export function nullableNum(value: unknown): number | null {
  if (value == null || value === "") return null;
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function text(value: unknown): string | null {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "string" && value.length > 0) return value;
  return null;
}

export function day(value: unknown): string | null {
  const valueText = text(value);
  return valueText ? valueText.slice(0, 10) : null;
}
