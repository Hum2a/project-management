import { archiveLine, archiveObjectKey, expiredArchiveKeys } from "@pm/core";
import { getSql, type Sql } from "./db.ts";
import type { Env } from "./env.ts";

function cell(value: unknown): unknown {
  if (value instanceof Date) return value.toISOString();
  return value;
}

function normalize(row: Record<string, unknown>): Record<string, unknown> {
  const next: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) next[key] = cell(value);
  return next;
}

/** Every public table, one JSON object per row. */
export async function exportArchive(sql: Sql): Promise<string> {
  const tables = await sql`SELECT table_name FROM information_schema.tables
    WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
    ORDER BY table_name`;
  const lines: string[] = [];
  for (const table of tables) {
    const name = String(table.table_name);
    if (!/^[a-z_][a-z0-9_]*$/.test(name)) continue;
    const rows = await sql`SELECT * FROM ${sql.unsafe(name)}`;
    for (const row of rows) lines.push(archiveLine(name, normalize(row)));
  }
  return lines.length ? `${lines.join("\n")}\n` : "";
}

/** Nightly copy. No-op until an R2 bucket is bound as ARCHIVE. */
export async function writeNightlyArchive(env: Env, now = new Date()): Promise<void> {
  if (!env.ARCHIVE || !env.DATABASE_URL) return;
  const body = await exportArchive(getSql(env.DATABASE_URL));
  const key = archiveObjectKey(now.toISOString().slice(0, 10));
  await env.ARCHIVE.put(key, body);
  const listed = await env.ARCHIVE.list({ prefix: "archive/" });
  const stale = expiredArchiveKeys(
    listed.objects.map((object) => ({ key: object.key, uploadedAt: object.uploaded.toISOString() })),
    now,
  );
  if (stale.length > 0) await env.ARCHIVE.delete(stale);
}
