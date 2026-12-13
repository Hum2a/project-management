import { neon, type NeonQueryFunction } from "@neondatabase/serverless";
import { statementsFor, type Statement } from "@pm/core";
import { localSql, useLocalPostgres } from "./pg.ts";

export type Sql = NeonQueryFunction<false, false>;

export function getSql(databaseUrl: string): Sql {
  if (useLocalPostgres(databaseUrl)) return localSql(databaseUrl) as unknown as Sql;
  return neon(databaseUrl);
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
