import { parseReorderIds, parseSavedViewBody, type SavedViewDraft } from "@pm/core";
import type { Sql } from "./db.ts";
import { text } from "./db.ts";

export interface SavedViewRow {
  id: string;
  name: string;
  query: string;
  icon: string | null;
  pinned: boolean;
  sort: number;
  updatedAt: string | null;
}

export async function listSavedViews(sql: Sql): Promise<{ views: SavedViewRow[] }> {
  const rows = await sql`SELECT id, name, query, icon, pinned, sort_order, updated_at
    FROM saved_views ORDER BY sort_order ASC, name ASC`;
  return { views: rows.map(viewRow) };
}

export async function createSavedView(sql: Sql, draft: SavedViewDraft): Promise<SavedViewRow> {
  const id = crypto.randomUUID();
  const next = await sql`SELECT coalesce(max(sort_order), -1) + 1 AS sort_order FROM saved_views`;
  const sort = Number(next[0]?.sort_order ?? 0);
  const rows = await sql`INSERT INTO saved_views (id, name, query, icon, pinned, sort_order)
    VALUES (${id}, ${draft.name ?? "View"}, ${draft.query ?? ""}, ${draft.icon ?? null}, ${draft.pinned ?? false}, ${sort})
    RETURNING id, name, query, icon, pinned, sort_order, updated_at`;
  return viewRow(rows[0] ?? {});
}

export async function updateSavedView(sql: Sql, id: string, draft: SavedViewDraft): Promise<SavedViewRow | null> {
  const existing = await sql`SELECT id FROM saved_views WHERE id = ${id}`;
  if (!existing[0]) return null;
  if (draft.name !== undefined) await sql`UPDATE saved_views SET name = ${draft.name}, updated_at = now() WHERE id = ${id}`;
  if (draft.query !== undefined) await sql`UPDATE saved_views SET query = ${draft.query}, updated_at = now() WHERE id = ${id}`;
  if (draft.icon !== undefined) await sql`UPDATE saved_views SET icon = ${draft.icon}, updated_at = now() WHERE id = ${id}`;
  if (draft.pinned !== undefined) await sql`UPDATE saved_views SET pinned = ${draft.pinned}, updated_at = now() WHERE id = ${id}`;
  const rows = await sql`SELECT id, name, query, icon, pinned, sort_order, updated_at FROM saved_views WHERE id = ${id}`;
  return rows[0] ? viewRow(rows[0]) : null;
}

export async function deleteSavedView(sql: Sql, id: string): Promise<boolean> {
  const rows = await sql`DELETE FROM saved_views WHERE id = ${id} RETURNING id`;
  return rows.length > 0;
}

export async function reorderSavedViews(sql: Sql, ids: string[]): Promise<{ views: SavedViewRow[] }> {
  for (const [index, id] of ids.entries()) {
    await sql`UPDATE saved_views SET sort_order = ${index}, updated_at = now() WHERE id = ${id}`;
  }
  return listSavedViews(sql);
}

export function readSavedViewBody(body: Record<string, unknown>, mode: "create" | "patch") {
  return parseSavedViewBody(body, mode);
}

export function readReorderBody(body: Record<string, unknown>) {
  return parseReorderIds(body);
}

function viewRow(row: Record<string, unknown>): SavedViewRow {
  return {
    id: String(row.id ?? ""),
    name: String(row.name ?? ""),
    query: String(row.query ?? ""),
    icon: text(row.icon),
    pinned: row.pinned === true || row.pinned === "t" || row.pinned === "true",
    sort: Number(row.sort_order ?? 0),
    updatedAt: text(row.updated_at),
  };
}
