/**
 * Character sheets and reference packs (PRJ-1838, epic PRJ-1834). Same rules
 * through the UI, REST and MCP. References are library assets; the pack only
 * carries current, live references and every open flag.
 */
import {
  SLOT_LABEL, buildReferencePack, characterFlags, parseCharacterDraft, parseExpectedVersion, parseReferences, referencePackText, renameTag,
  type PaletteColour, type ReferenceSlot, type Relationship,
} from "@pm/core";
import type { Hono } from "hono";
import { assetRow, type Asset } from "./content-library.ts";
import { recordEvent, viaOf } from "./content.ts";
import { type Sql, num, text } from "./db.ts";
import type { Env } from "./env.ts";
import { agentWrite, dbJson } from "./http.ts";

type Via = ReturnType<typeof viaOf>;
const list = (value: unknown): string[] => (Array.isArray(value) ? value.map(String) : []);
const json = <T>(value: unknown, fallback: T): T => {
  if (value == null) return fallback;
  if (typeof value === "string") { try { return JSON.parse(value) as T; } catch { return fallback; } }
  return value as T;
};
const asRecord = (body: unknown): Record<string, unknown> => (body && typeof body === "object" && !Array.isArray(body) ? body as Record<string, unknown> : {});

export interface Character {
  id: string; number: number; name: string; aliases: string[]; series: string | null; description: string | null; personality: string | null; voice: string | null;
  palette: PaletteColour[]; relationships: Relationship[]; rightsOrigin: string; rightsStatus: string; ipRisk: string; franchises: string[];
  owner: string | null; notes: string | null; version: number; createdBy: string; createdAt: string | null; updatedAt: string | null; archivedAt: string | null;
}

const COLUMNS = `id, number, name, aliases, series, description, personality, voice, palette, relationships, rights_origin, rights_status, ip_risk, franchises,
  owner, notes, version, created_by, created_at, updated_at, archived_at`;
const ASSET_COLUMNS = `a.id, a.number, a.title, a.kind, a.role, a.storage, a.filename, a.content_type, a.size_bytes, a.sha256, a.url, a.link_host, a.description,
  a.tags, a.characters, a.franchises, a.series, a.item_id, a.family_id, a.is_current, a.is_final, a.provider, a.model, a.prompt, a.cost_pence, a.rights_origin,
  a.rights_status, a.ip_risk, a.ai_generated, a.owner, a.media, a.notes, a.version, a.created_by, a.created_at, a.updated_at, a.archived_at`;

export function characterRow(row: Record<string, unknown>): Character {
  return {
    id: String(row.id), number: num(row.number), name: String(row.name ?? ""), aliases: list(row.aliases), series: text(row.series),
    description: text(row.description), personality: text(row.personality), voice: text(row.voice),
    palette: json<PaletteColour[]>(row.palette, []), relationships: json<Relationship[]>(row.relationships, []),
    rightsOrigin: String(row.rights_origin ?? "unknown"), rightsStatus: String(row.rights_status ?? "unknown"), ipRisk: String(row.ip_risk ?? "unknown"),
    franchises: list(row.franchises), owner: text(row.owner), notes: text(row.notes), version: num(row.version) || 1, createdBy: String(row.created_by ?? ""),
    createdAt: text(row.created_at), updatedAt: text(row.updated_at), archivedAt: text(row.archived_at),
  };
}

export async function loadCharacter(sql: Sql, ref: string): Promise<Character | null> {
  const id = /^\d+$/.test(ref) ? `CHAR-${ref}` : /^char-\d+$/i.test(ref) ? ref.toUpperCase() : null;
  const rows = id
    ? await sql.query(`SELECT ${COLUMNS} FROM content_characters WHERE id = $1`, [id])
    // A name works too, for agents: "Water hero" finds the live sheet.
    : await sql.query(`SELECT ${COLUMNS} FROM content_characters WHERE lower(name) = lower($1) AND archived_at IS NULL`, [decodeURIComponent(ref)]);
  return rows[0] ? characterRow(rows[0]) : null;
}

interface Reference { slot: ReferenceSlot; label: string | null; primary: boolean; position: number; asset: Asset }

async function loadReferences(sql: Sql, characterId: string): Promise<Reference[]> {
  const rows = await sql.query(`SELECT r.slot, r.label, r.is_primary, r.position, ${ASSET_COLUMNS}
    FROM content_character_references r JOIN content_assets a ON a.account_id = r.account_id AND a.id = r.asset_id
    WHERE r.character_id = $1 ORDER BY r.position`, [characterId]);
  return rows.map((r) => ({ slot: String(r.slot) as ReferenceSlot, label: text(r.label), primary: r.is_primary === true || r.is_primary === "t",
    position: num(r.position), asset: assetRow(r) }));
}

const flagsFor = (c: Character, refs: { slot: string }[]) => characterFlags(c, refs);

async function allocate(sql: Sql): Promise<number> {
  const rows = await sql`INSERT INTO account_counters (name, value) VALUES ('content-character', 1)
    ON CONFLICT (account_id, name) DO UPDATE SET value = account_counters.value + 1 RETURNING value`;
  return num(rows[0]?.value);
}

/** Every name a character goes by, lower-cased, for matching assets and items. */
const namesOf = (c: Pick<Character, "name" | "aliases">) => [c.name, ...c.aliases].map((n) => n.toLowerCase());

export async function listCharacters(sql: Sql, query: { q: string | null; series: string | null; archived: string }) {
  const where: string[] = [];
  const params: unknown[] = [];
  if (query.archived === "hide") where.push("c.archived_at IS NULL");
  if (query.archived === "only") where.push("c.archived_at IS NOT NULL");
  if (query.series) { params.push(query.series); where.push(`lower(c.series) = lower($${params.length})`); }
  if (query.q) {
    params.push(`%${query.q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`);
    where.push(`(c.name ILIKE $${params.length} OR c.description ILIKE $${params.length} OR EXISTS (SELECT 1 FROM unnest(c.aliases) x WHERE x ILIKE $${params.length}))`);
  }
  const rows = await sql.query(`SELECT ${COLUMNS.split(",").map((col) => `c.${col.trim()}`).join(", ")},
      (SELECT count(*)::int FROM content_character_references r WHERE r.character_id = c.id) AS reference_count,
      (SELECT json_agg(json_build_object('slot', r.slot)) FROM content_character_references r WHERE r.character_id = c.id) AS slots,
      cover.id AS cover_id, cover.kind AS cover_kind
    FROM content_characters c
    -- Cover: the primary reference if it is a stored image, else the first stored image (links have no file to show).
    LEFT JOIN LATERAL (SELECT a.id, a.kind FROM content_character_references r JOIN content_assets a ON a.account_id = r.account_id AND a.id = r.asset_id
      WHERE r.character_id = c.id AND a.archived_at IS NULL AND a.storage <> 'link' AND a.kind IN ('image', 'video')
      ORDER BY r.is_primary DESC, (a.kind = 'image') DESC, r.position LIMIT 1) cover ON true
    ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY lower(c.name) LIMIT 500`, params);
  return {
    characters: rows.map((r) => {
      const c = characterRow(r);
      const cover = r.cover_id ? `/api/content/library/${encodeURIComponent(String(r.cover_id))}/file` : null;
      return { ...c, referenceCount: num(r.reference_count), cover: cover ? { assetId: String(r.cover_id), kind: String(r.cover_kind), fileUrl: cover } : null,
        flags: flagsFor(c, json<{ slot: string }[]>(r.slots, [])) };
    }),
  };
}

export async function characterDetail(sql: Sql, c: Character) {
  const names = namesOf(c);
  const [references, featured, items, events] = await Promise.all([
    loadReferences(sql, c.id),
    sql.query(`SELECT ${ASSET_COLUMNS} FROM content_assets a
      WHERE a.archived_at IS NULL AND EXISTS (SELECT 1 FROM unnest(a.characters) x WHERE lower(x) = ANY($1)) ORDER BY a.created_at DESC LIMIT 60`, [names]),
    sql.query(`SELECT id, title, type, stage FROM content_items
      WHERE archived_at IS NULL AND EXISTS (SELECT 1 FROM unnest(characters) x WHERE lower(x) = ANY($1)) ORDER BY updated_at DESC LIMIT 60`, [names]),
    sql`SELECT id, actor, via, action, after, note, created_at FROM content_events WHERE character_id = ${c.id} ORDER BY created_at DESC LIMIT 50`,
  ]);
  return {
    character: c,
    flags: flagsFor(c, references),
    references: references.map((r) => ({ slot: r.slot, slotLabel: SLOT_LABEL[r.slot], label: r.label, primary: r.primary, asset: r.asset })),
    featured: featured.map(assetRow),
    items: items.map((r) => ({ id: String(r.id), title: String(r.title), type: String(r.type), stage: String(r.stage) })),
    events: events.map((r) => ({ id: String(r.id), actor: String(r.actor), via: String(r.via), action: String(r.action), after: json(r.after, null), note: text(r.note), at: text(r.created_at) })),
  };
}

async function createCharacter(sql: Sql, body: Record<string, unknown>, actor: string, via: Via) {
  const parsed = parseCharacterDraft(body, "create");
  if (!parsed.ok) return { status: 400, body: { error: parsed.error } };
  const d = parsed.value;
  const clash = await sql`SELECT id FROM content_characters WHERE lower(name) = lower(${d.name!}) AND archived_at IS NULL`;
  if (clash[0]) return { status: 409, body: { error: `${d.name} already has a sheet (${clash[0].id})`, existing: String(clash[0].id) } };
  const number = await allocate(sql);
  const id = `CHAR-${number}`;
  const rows = await sql.query(
    `INSERT INTO content_characters (id, number, name, aliases, series, description, personality, voice, palette, relationships, rights_origin, rights_status, ip_risk,
       franchises, owner, notes, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10::jsonb,$11,$12,$13,$14,$15,$16,$17) RETURNING ${COLUMNS}`,
    [id, number, d.name, d.aliases ?? [], d.series ?? null, d.description ?? null, d.personality ?? null, d.voice ?? null, JSON.stringify(d.palette ?? []),
      JSON.stringify(d.relationships ?? []), d.rightsOrigin ?? "unknown", d.rightsStatus ?? "unknown",
      d.ipRisk ?? (d.rightsOrigin === "fan-inspired" ? "medium" : "unknown"), d.franchises ?? [], d.owner ?? null, d.notes ?? null, actor],
  );
  const c = characterRow(rows[0]!);
  await recordEvent(sql, { characterId: c.id, actor, via, action: "character_created", after: { id: c.id, name: c.name } });
  return { status: 201, body: await characterDetail(sql, c) };
}

const PATCH_COLUMNS: Record<string, string> = {
  name: "name", aliases: "aliases", series: "series", description: "description", personality: "personality", voice: "voice", rightsOrigin: "rights_origin",
  rightsStatus: "rights_status", ipRisk: "ip_risk", franchises: "franchises", owner: "owner", notes: "notes",
};

/** Renames the character on library assets and content items too, so search and the sheet keep matching. */
async function renameEverywhere(sql: Sql, from: string, to: string) {
  let changed = 0;
  for (const table of ["content_assets", "content_items"] as const) {
    const rows = await sql.query(`SELECT id, characters FROM ${table} WHERE EXISTS (SELECT 1 FROM unnest(characters) x WHERE lower(x) = lower($1))`, [from]);
    for (const row of rows) {
      await sql.query(`UPDATE ${table} SET characters = $1, updated_at = now() WHERE id = $2`, [renameTag(list(row.characters), from, to), String(row.id)]);
    }
    changed += rows.length;
  }
  return changed;
}

async function patchCharacter(sql: Sql, ref: string, body: Record<string, unknown>, actor: string, via: Via) {
  const c = await loadCharacter(sql, ref);
  if (!c) return { status: 404, body: { error: "not found" } };
  const expected = parseExpectedVersion(body);
  if (expected == null) return { status: 400, body: { error: "expectedVersion is required, so edits never overwrite each other" } };
  if (expected !== c.version) return { status: 409, body: { error: `someone else changed this sheet (now version ${c.version}); reload and try again`, currentVersion: c.version } };
  const { expectedVersion: _v, ...rest } = body;
  const parsed = parseCharacterDraft(rest, "edit");
  if (!parsed.ok) return { status: 400, body: { error: parsed.error } };
  const d = parsed.value;
  if ((d.rightsOrigin ?? c.rightsOrigin) === "fan-inspired" && (d.ipRisk ?? c.ipRisk) === "none") return { status: 400, body: { error: "fan-inspired characters cannot be IP risk none" } };
  if (d.name && d.name.toLowerCase() !== c.name.toLowerCase()) {
    const clash = await sql`SELECT id FROM content_characters WHERE lower(name) = lower(${d.name}) AND archived_at IS NULL AND id <> ${c.id}`;
    if (clash[0]) return { status: 409, body: { error: `${d.name} already has a sheet (${clash[0].id})` } };
  }
  const sets: string[] = [];
  const params: unknown[] = [];
  const changed: Record<string, unknown> = {};
  for (const [key, column] of Object.entries(PATCH_COLUMNS)) {
    if (!(key in d)) continue;
    params.push((d as Record<string, unknown>)[key]);
    sets.push(`${column} = $${params.length}`);
    changed[key] = (d as Record<string, unknown>)[key];
  }
  for (const key of ["palette", "relationships"] as const) {
    if (!(key in d)) continue;
    params.push(JSON.stringify(d[key]));
    sets.push(`${key} = $${params.length}::jsonb`);
    changed[key] = d[key];
  }
  if (!sets.length) return { status: 200, body: await characterDetail(sql, c) };
  params.push(c.id, c.version);
  const rows = await sql.query(`UPDATE content_characters SET ${sets.join(", ")}, version = version + 1, updated_at = now()
    WHERE id = $${params.length - 1} AND version = $${params.length} RETURNING ${COLUMNS}`, params);
  if (!rows[0]) return { status: 409, body: { error: "someone else changed this sheet; reload and try again" } };
  let note: string | null = null;
  if (d.name && d.name !== c.name) {
    const count = await renameEverywhere(sql, c.name, d.name);
    note = `Renamed from ${c.name}; updated on ${count} file${count === 1 ? "" : "s"} and item${count === 1 ? "" : "s"}`;
  }
  const after = characterRow(rows[0]);
  await recordEvent(sql, { characterId: c.id, actor, via, action: "character_edited", after: changed, note });
  return { status: 200, body: await characterDetail(sql, after) };
}

async function setReferences(sql: Sql, ref: string, body: Record<string, unknown>, actor: string, via: Via) {
  const c = await loadCharacter(sql, ref);
  if (!c) return { status: 404, body: { error: "not found" } };
  const parsed = parseReferences(body);
  if (!parsed.ok) return { status: 400, body: { error: parsed.error } };
  const ids = [...new Set(parsed.value.map((r) => r.assetId))];
  const known = ids.length ? (await sql`SELECT id FROM content_assets WHERE id = ANY(${ids})`).map((r) => String(r.id)) : [];
  const missing = ids.filter((id) => !known.includes(id));
  if (missing.length) return { status: 400, body: { error: `unknown asset(s): ${missing.join(", ")}` } };
  await sql`DELETE FROM content_character_references WHERE character_id = ${c.id}`;
  for (const [position, r] of parsed.value.entries()) {
    await sql`INSERT INTO content_character_references (character_id, asset_id, slot, label, is_primary, position)
      VALUES (${c.id}, ${r.assetId}, ${r.slot}, ${r.label ?? ""}, ${r.primary}, ${position})`;
  }
  // Referencing a file on a sheet also tags the file with the character, so the library finds it.
  if (ids.length) {
    const rows = await sql`SELECT id, characters FROM content_assets WHERE id = ANY(${ids})`;
    for (const row of rows) {
      const names = list(row.characters);
      if (!names.some((n) => n.toLowerCase() === c.name.toLowerCase())) {
        await sql`UPDATE content_assets SET characters = ${[...names, c.name]}, updated_at = now() WHERE id = ${String(row.id)}`;
      }
    }
  }
  await sql`UPDATE content_characters SET updated_at = now() WHERE id = ${c.id}`;
  await recordEvent(sql, { characterId: c.id, actor, via, action: "character_references", after: { references: parsed.value } });
  return { status: 200, body: await characterDetail(sql, c) };
}

async function setArchived(sql: Sql, ref: string, archive: boolean, actor: string, via: Via) {
  const c = await loadCharacter(sql, ref);
  if (!c) return { status: 404, body: { error: "not found" } };
  if (Boolean(c.archivedAt) === archive) return { status: 409, body: { error: archive ? "already archived" : "not archived" } };
  if (!archive) {
    const clash = await sql`SELECT id FROM content_characters WHERE lower(name) = lower(${c.name}) AND archived_at IS NULL`;
    if (clash[0]) return { status: 409, body: { error: `${c.name} already has a live sheet (${clash[0].id}); rename one first` } };
  }
  await sql`UPDATE content_characters SET archived_at = ${archive ? new Date().toISOString() : null}, version = version + 1, updated_at = now() WHERE id = ${c.id}`;
  await recordEvent(sql, { characterId: c.id, actor, via, action: archive ? "character_archived" : "character_restored" });
  return { status: 200, body: await characterDetail(sql, (await loadCharacter(sql, c.id))!) };
}

export async function referencePack(sql: Sql, ref: string, origin: string) {
  const c = await loadCharacter(sql, ref);
  if (!c) return { error: "not found" };
  // Raw references (including ones whose asset left the library) so the pack can say what it skipped.
  const raw = await sql`SELECT asset_id, slot, label, is_primary FROM content_character_references WHERE character_id = ${c.id} ORDER BY position`;
  const assets = new Map((await loadReferences(sql, c.id)).map((r) => [r.asset.id, r.asset]));
  const refs = raw.map((r) => ({ assetId: String(r.asset_id), slot: String(r.slot) as ReferenceSlot, label: text(r.label), primary: r.is_primary === true || r.is_primary === "t",
    asset: assets.get(String(r.asset_id)) ?? null }));
  const pack = buildReferencePack({ ...c, flags: flagsFor(c, refs) }, refs, origin);
  return { ...pack, text: referencePackText(pack) };
}

export function registerContentCharacterRoutes(app: Hono<{ Bindings: Env }>) {
app.get("/api/content/characters", (c) => dbJson(c, async (sql) => {
  const archived = c.req.query("archived") ?? "hide";
  if (!["hide", "only", "include"].includes(archived)) return { error: "archived must be hide, only or include" };
  const clean = (v: string | undefined) => (v?.trim() ? v.trim().slice(0, 200) : null);
  return listCharacters(sql, { q: clean(c.req.query("q")), series: clean(c.req.query("series")), archived });
}));
app.post("/api/content/characters", (c) => agentWrite(c, "content-characters", 30, (sql, agent, body, auth) => createCharacter(sql, asRecord(body), agent, viaOf(auth))));
app.get("/api/content/characters/:id", (c) => dbJson(c, async (sql) => {
  const found = await loadCharacter(sql, c.req.param("id"));
  return found ? characterDetail(sql, found) : { error: "not found" };
}));
app.get("/api/content/characters/:id/pack", (c) => dbJson(c, (sql) => referencePack(sql, c.req.param("id"), c.env.SITE_ORIGIN ?? new URL(c.req.url).origin)));
app.patch("/api/content/characters/:id", (c) => agentWrite(c, "content-characters", 120, (sql, agent, body, auth) => patchCharacter(sql, c.req.param("id"), asRecord(body), agent, viaOf(auth))));
app.put("/api/content/characters/:id/references", (c) => agentWrite(c, "content-characters", 60, (sql, agent, body, auth) => setReferences(sql, c.req.param("id"), asRecord(body), agent, viaOf(auth))));
app.post("/api/content/characters/:id/archive", (c) => agentWrite(c, "content-characters", 30, (sql, agent, _body, auth) => setArchived(sql, c.req.param("id"), true, agent, viaOf(auth))));
app.post("/api/content/characters/:id/restore", (c) => agentWrite(c, "content-characters", 30, (sql, agent, _body, auth) => setArchived(sql, c.req.param("id"), false, agent, viaOf(auth))));
}
