import {
  STARTER_VIEWS,
  normalizeIssueViewQuery,
  parseReorderIds,
  parseSavedViewBody,
  validateIssueViewQuery,
  type SavedViewDraft,
} from "@pm/core";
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

export interface StarterSeedResult {
  created: SavedViewRow[];
  skipped: { name: string; query: string; reason: string }[];
  views: SavedViewRow[];
}

/**
 * Create and pin the curated starter views. Existing views are never edited:
 * a starter is skipped when its name (case-insensitive) or normalised query
 * already exists. Safe to call repeatedly.
 */
export async function seedStarterViews(sql: Sql): Promise<StarterSeedResult> {
  const existing = (await listSavedViews(sql)).views;
  const names = new Set(existing.map((view) => view.name.trim().toLowerCase()));
  const queries = new Set(existing.map((view) => normalizeIssueViewQuery(view.query)));
  const created: SavedViewRow[] = [];
  const skipped: StarterSeedResult["skipped"] = [];
  for (const starter of STARTER_VIEWS) {
    const validation = validateIssueViewQuery(starter.query);
    if (!validation.ok) {
      skipped.push({ name: starter.name, query: starter.query, reason: `invalid query: ${validation.error}` });
      continue;
    }
    const nameKey = starter.name.trim().toLowerCase();
    const queryKey = normalizeIssueViewQuery(starter.query);
    if (names.has(nameKey)) {
      skipped.push({ name: starter.name, query: starter.query, reason: "name already exists" });
      continue;
    }
    if (queries.has(queryKey)) {
      skipped.push({ name: starter.name, query: starter.query, reason: "query already exists" });
      continue;
    }
    const view = await createSavedView(sql, {
      name: starter.name,
      query: starter.query,
      icon: starter.icon ?? null,
      pinned: starter.pinned,
    });
    created.push(view);
    names.add(nameKey);
    queries.add(queryKey);
  }
  return { created, skipped, views: (await listSavedViews(sql)).views };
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
