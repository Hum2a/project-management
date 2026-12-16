import pg from "pg";
import { currentAccount } from "./account-scope.ts";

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

function poolFor(databaseUrl: string): pg.Pool {
  let pool = pools.get(databaseUrl);
  if (!pool) {
    pool = new pg.Pool({ connectionString: databaseUrl, max: 4 });
    pools.set(databaseUrl, pool);
  }
  return pool;
}

/**
 * Tagged-template client for a normal Postgres URL. Neon hosts stay on the
 * serverless driver. Like the Neon client in db.ts, every query runs in a
 * transaction that sets app.account first, unless this is the system
 * (account-free) client used only for auth and account tables.
 */
export function localSql(databaseUrl: string, options: { system?: boolean } = {}) {
  const key = (options.system ? "system:" : "scoped:") + databaseUrl;
  const existing = clients.get(key);
  if (existing) return existing;
  const created = createLocalSql(poolFor(databaseUrl), Boolean(options.system));
  clients.set(key, created);
  return created;
}

async function inTransaction<T>(pool: pg.Pool, account: string | null, work: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    if (account !== null) await client.query("SELECT set_config('app.account', $1, true)", [account]);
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

function createLocalSql(pool: pg.Pool, system: boolean) {
  const run = (text: string, params: unknown[] = []) => {
    // Read the scope now, while still inside the caller's async context.
    const account = system ? null : currentAccount();
    let pending: Promise<Record<string, unknown>[]> | null = null;
    const start = () => {
      pending ??= (account === null
        ? pool.query(text, params)
        : inTransaction(pool, account, (client) => client.query(text, params))
      ).then((result) => result.rows as Record<string, unknown>[]);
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
        return inTransaction(pool, system ? null : currentAccount(), async (client) => {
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
