import pg from "pg";
import { currentAccount } from "./account-scope.ts";
import type { SpaceDbScope } from "./db.ts";

const RAW = Symbol("raw");
const DESCRIPTOR = Symbol("descriptor");

interface RawSql {
  [RAW]: string;
}

type Descriptor = { text: string; params: unknown[] };

function isRaw(value: unknown): value is RawSql {
  return typeof value === "object" && value != null && RAW in value;
}

function compile(strings: TemplateStringsArray, values: unknown[]): { text: string; params: unknown[] } {
  let text = "";
  const params: unknown[] = [];
  strings.forEach((part, index) => {
    text += part;
    if (index >= values.length) return;
    const value = values[index];
    if (isRaw(value)) {
      text += value[RAW];
      return;
    }
    params.push(value);
    text += `$${params.length}`;
  });
  return { text, params };
}

const clients = new Map<string, ReturnType<typeof createLocalSql>>();
const pools = new Map<string, pg.Pool>();

// Scoped and system clients never share connections: a scoped connection
// carries its account in a session setting between queries.
function poolFor(key: string, databaseUrl: string): pg.Pool {
  let pool = pools.get(key);
  if (!pool) {
    pool = new pg.Pool({ connectionString: databaseUrl, max: 4 });
    pools.set(key, pool);
  }
  return pool;
}

// The account each scoped connection is currently set to.
const connectionAccount = new WeakMap<pg.PoolClient, string>();

/**
 * One scoped statement on a pooled connection. The connection keeps
 * app.account as a session setting, so it is written only when this
 * connection last served a different account (one round trip, not four).
 * Every scoped statement goes through here or inTransaction, so the setting
 * always matches the account of the query that runs next.
 */
async function scopedQuery(pool: pg.Pool, account: string, text: string, params: unknown[], space?: SpaceDbScope) {
  if (space) return inTransaction(pool, account, space, (client) => client.query(text, params)).then((result) => result.rows);
  const client = await pool.connect();
  try {
    if (connectionAccount.get(client) !== account) {
      connectionAccount.delete(client);
      await client.query("SELECT set_config('app.account', $1, false)", [account]);
      connectionAccount.set(client, account);
    }
    return await client.query(text, params);
  } finally {
    client.release();
  }
}

/**
 * Tagged-template client for a normal Postgres URL (local development and
 * CI). Neon hosts stay on the serverless driver. Every scoped query runs with
 * app.account set to the caller's account, unless this is the system
 * (account-free) client used only for auth and account tables.
 */
export function localSql(databaseUrl: string, options: { system?: boolean; space?: SpaceDbScope } = {}) {
  const key = (options.system ? "system:" : "scoped:") + databaseUrl;
  if (options.space) return createLocalSql(poolFor(key, databaseUrl), false, options.space);
  const existing = clients.get(key);
  if (existing) return existing;
  const created = createLocalSql(poolFor(key, databaseUrl), Boolean(options.system), options.space);
  clients.set(key, created);
  return created;
}

async function inTransaction<T>(pool: pg.Pool, account: string | null, space: SpaceDbScope | undefined, work: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    // Local to this transaction; the connection's session setting returns after it.
    if (account !== null) await client.query("SELECT set_config('app.account', $1, true)", [account]);
    if (space) {
      await client.query("SELECT set_config('app.space_id', $1, true)", [space.spaceId]);
      if ("pluginKeyId" in space) {
        await client.query("SELECT set_config('app.space_plugin_key', $1, true)", [space.pluginKeyId]);
        await client.query("SET LOCAL ROLE pm_space_plugin_reader");
      } else if ("credentialId" in space) {
        await client.query("SELECT set_config('app.space_credential', $1, true)", [space.credentialId]);
        await client.query("SET LOCAL ROLE pm_space_service");
      } else {
        await client.query("SELECT set_config('app.space_user', $1, true)", [space.userId]);
        await client.query("SET LOCAL ROLE pm_space_app");
      }
    }
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

function createLocalSql(pool: pg.Pool, system: boolean, space?: SpaceDbScope) {
  const run = (text: string, params: unknown[] = []) => {
    // Read the scope now, while still inside the caller's async context.
    const account = system ? null : currentAccount();
    let pending: Promise<Record<string, unknown>[]> | null = null;
    const start = () => {
      pending ??= (account === null
        ? pool.query(text, params)
        : scopedQuery(pool, account, text, params, space)
      ).then((result) => (Array.isArray(result) ? result : result.rows) as Record<string, unknown>[]);
      return pending;
    };
    return {
      [DESCRIPTOR]: { text, params } as Descriptor,
      then: (onFulfilled?: (value: Record<string, unknown>[]) => unknown, onRejected?: (reason: unknown) => unknown) => start().then(onFulfilled, onRejected),
      catch: (onRejected: (reason: unknown) => unknown) => start().catch(onRejected),
    };
  };
  const sql = Object.assign(
    (strings: TemplateStringsArray, ...values: unknown[]) => {
      const compiled = compile(strings, values);
      return run(compiled.text, compiled.params);
    },
    {
      query: (text: string, params: unknown[] = []) => run(text, params),
      unsafe: (value: string) => ({ [RAW]: value }),
      // One connection, one real transaction: set_config and every statement share it.
      transaction: async (queries: { [DESCRIPTOR]?: Descriptor }[]) => {
        const list = queries.map((query) => {
          const descriptor = query[DESCRIPTOR];
          if (!descriptor) throw new Error("transaction queries must come from this client");
          return descriptor;
        });
        return inTransaction(pool, system ? null : currentAccount(), space, async (client) => {
          const results = [];
          for (const query of list) results.push((await client.query(query.text, query.params)).rows);
          return results;
        });
      },
    },
  );
  return sql;
}

export function useLocalPostgres(databaseUrl: string): boolean {
  return /^postgres(ql)?:\/\//i.test(databaseUrl) && !databaseUrl.includes("neon.tech");
}
