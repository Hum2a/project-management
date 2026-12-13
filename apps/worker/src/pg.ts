import pg from "pg";

const RAW = Symbol("raw");

interface RawSql {
  [RAW]: string;
}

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

/** Tagged-template client for a normal Postgres URL. Neon hosts stay on the serverless driver. */
export function localSql(databaseUrl: string) {
  const existing = clients.get(databaseUrl);
  if (existing) return existing;
  const created = createLocalSql(databaseUrl);
  clients.set(databaseUrl, created);
  return created;
}

function createLocalSql(databaseUrl: string) {
  const pool = new pg.Pool({ connectionString: databaseUrl, max: 4 });
  const run = (text: string, params: unknown[] = []) => {
    let pending: Promise<Record<string, unknown>[]> | null = null;
    const start = () => {
      pending ??= pool.query(text, params).then((result) => result.rows as Record<string, unknown>[]);
      return pending;
    };
    return {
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
      transaction: async (queries: { then: (onFulfilled?: (value: unknown) => unknown) => Promise<unknown> }[]) => {
        const results = [];
        for (const query of queries) results.push(await query);
        return results;
      },
    },
  );
  return sql;
}

export function useLocalPostgres(databaseUrl: string): boolean {
  return /^postgres(ql)?:\/\//i.test(databaseUrl) && !databaseUrl.includes("neon.tech");
}
