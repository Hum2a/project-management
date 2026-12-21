/**
 * Content library routes (PRJ-1837, epic PRJ-1834): import, browse, search,
 * versions, collections and tag tidy-up for existing animations, images,
 * audio and documents. Same rules through the UI, REST and MCP.
 *
 * Storage is honest: R2 when the ARCHIVE bucket is bound, otherwise small
 * files in Postgres under a quota, and everything else as an https link.
 * Links are stored, never fetched, so the Worker cannot be used to scrape.
 */
import {
  ASSET_KINDS,
  LIBRARY_LIMITS,
  assetIpFlags,
  assetKindOf,
  assetQaFlags,
  bearerToken,
  checkAssetUrl,
  chooseStorage,
  decodeBase64Attachment,
  linkSource,
  parseAssetDraft,
  parseExpectedVersion,
  renameTag,
  titleFromFilename,
  type AssetDraft,
  type AssetMedia,
} from "@pm/core";
import type { Hono } from "hono";
import { principalOf } from "./accounts/session.ts";
import { resolveAgentAuth } from "./agent-auth.ts";
import { type Sql, getSql, num, text } from "./db.ts";
import type { Env } from "./env.ts";
import { agentWrite, dbJson, limited, serverError } from "./http.ts";
import { loadItem, recordEvent, viaOf } from "./content.ts";

type Via = ReturnType<typeof viaOf>;
const list = (value: unknown): string[] => (Array.isArray(value) ? value.map(String) : []);
const obj = <T>(value: unknown, fallback: T): T => {
  if (value == null) return fallback;
  if (typeof value === "string") { try { return JSON.parse(value) as T; } catch { return fallback; } }
  return value as T;
};
const bool = (value: unknown): boolean | null => (value == null ? null : value === true || value === "t" || value === "true");

export interface Asset {
  id: string; number: number; title: string; kind: string; role: string; storage: string;
  filename: string | null; contentType: string | null; sizeBytes: number | null; sha256: string | null;
  url: string | null; source: string | null; fileUrl: string | null; downloadUrl: string | null;
  description: string | null; tags: string[]; characters: string[]; franchises: string[]; series: string | null;
  itemId: string | null; familyId: string; isCurrent: boolean; isFinal: boolean;
  provider: string | null; model: string | null; prompt: string | null; costPence: number | null;
  rightsOrigin: string; rightsStatus: string; ipRisk: string; aiGenerated: boolean | null; owner: string | null;
  media: AssetMedia; qaFlags: string[]; ipFlags: string[]; notes: string | null;
  version: number; createdBy: string; createdAt: string | null; updatedAt: string | null; archivedAt: string | null;
}

export const COLUMNS = `id, number, title, kind, role, storage, filename, content_type, size_bytes, sha256, url, link_host, description, tags, characters,
  franchises, series, item_id, family_id, is_current, is_final, provider, model, prompt, cost_pence, rights_origin, rights_status, ip_risk,
  ai_generated, owner, media, notes, version, created_by, created_at, updated_at, archived_at`;

export function assetRow(row: Record<string, unknown>): Asset {
  const id = String(row.id);
  const kind = String(row.kind ?? "other");
  const storage = String(row.storage ?? "link");
  const media = obj<AssetMedia>(row.media, {});
  const sizeBytes = row.size_bytes == null ? null : num(row.size_bytes);
  const franchises = list(row.franchises);
  const rightsOrigin = String(row.rights_origin ?? "unknown");
  const rightsStatus = String(row.rights_status ?? "unknown");
  const ipRisk = String(row.ip_risk ?? "unknown");
  const host = text(row.link_host);
  const fileUrl = storage === "link" ? null : `/api/content/library/${encodeURIComponent(id)}/file`;
  return {
    id, number: num(row.number), title: String(row.title ?? ""), kind, role: String(row.role ?? "other"), storage,
    filename: text(row.filename), contentType: text(row.content_type), sizeBytes, sha256: text(row.sha256),
    url: text(row.url), source: host ? linkSource(host) : storage === "r2" ? "Library (R2)" : "Library",
    fileUrl, downloadUrl: fileUrl ? `${fileUrl}?download=1` : text(row.url),
    description: text(row.description), tags: list(row.tags), characters: list(row.characters), franchises, series: text(row.series),
    itemId: text(row.item_id), familyId: String(row.family_id ?? id), isCurrent: bool(row.is_current) ?? true, isFinal: bool(row.is_final) ?? false,
    provider: text(row.provider), model: text(row.model), prompt: text(row.prompt), costPence: row.cost_pence == null ? null : num(row.cost_pence),
    rightsOrigin, rightsStatus, ipRisk, aiGenerated: bool(row.ai_generated), owner: text(row.owner),
    media, qaFlags: assetQaFlags(kind as never, media, sizeBytes), ipFlags: assetIpFlags({ rightsOrigin, rightsStatus, ipRisk, franchises }), notes: text(row.notes),
    version: num(row.version) || 1, createdBy: String(row.created_by ?? ""), createdAt: text(row.created_at), updatedAt: text(row.updated_at), archivedAt: text(row.archived_at),
  };
}

async function assetEvent(sql: Sql, assetId: string, actor: string, via: Via, action: string, after?: unknown, note?: string | null, itemId?: string | null) {
  await recordEvent(sql, { itemId: itemId ?? null, assetId, actor, via, action, after, note });
}

export async function loadAsset(sql: Sql, ref: string): Promise<Asset | null> {
  const id = /^\d+$/.test(ref) ? `ASSET-${ref}` : /^asset-\d+$/i.test(ref) ? ref.toUpperCase() : null;
  if (!id) return null;
  const rows = await sql.query(`SELECT ${COLUMNS} FROM content_assets WHERE id = $1`, [id]);
  return rows[0] ? assetRow(rows[0]) : null;
}

export interface LibraryQuery {
  q: string | null; kind: string | null; tag: string | null; character: string | null; series: string | null; collection: string | null;
  item: string | null; role: string | null; currentOnly: boolean; archived: "hide" | "only" | "include"; limit: number; offset: number;
}
export function parseLibraryQuery(get: (key: string) => string | undefined): LibraryQuery | { error: string } {
  const kind = get("kind") ?? null;
  if (kind && !(ASSET_KINDS as readonly string[]).includes(kind)) return { error: `kind must be one of ${ASSET_KINDS.join(", ")}` };
  const archived = (get("archived") ?? "hide") as LibraryQuery["archived"];
  if (!["hide", "only", "include"].includes(archived)) return { error: "archived must be hide, only or include" };
  const limit = Math.min(Math.max(Number(get("limit") ?? 60) || 60, 1), 200);
  const offset = Math.max(Number(get("offset") ?? 0) || 0, 0);
  const clean = (value: string | undefined) => (value?.trim() ? value.trim().slice(0, 200) : null);
  return { q: clean(get("q")), kind, tag: clean(get("tag")), character: clean(get("character")), series: clean(get("series")),
    collection: clean(get("collection")), item: clean(get("item")), role: clean(get("role")), currentOnly: get("current") === "1",
    archived, limit, offset };
}

const like = (value: string) => `%${value.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;

export async function listAssets(sql: Sql, q: LibraryQuery) {
  const where: string[] = [];
  const params: unknown[] = [];
  const add = (clause: string, value: unknown) => { params.push(value); where.push(clause.replaceAll("$?", `$${params.length}`)); };
  if (q.archived === "hide") where.push("a.archived_at IS NULL");
  if (q.archived === "only") where.push("a.archived_at IS NOT NULL");
  if (q.kind) add("a.kind = $?", q.kind);
  if (q.role) add("a.role = $?", q.role);
  if (q.series) add("lower(a.series) = lower($?)", q.series);
  if (q.item) add("a.item_id = upper($?)", q.item);
  if (q.tag) add("EXISTS (SELECT 1 FROM unnest(a.tags) t WHERE lower(t) = lower($?))", q.tag);
  if (q.character) add("EXISTS (SELECT 1 FROM unnest(a.characters) t WHERE lower(t) = lower($?))", q.character);
  if (q.collection) add("EXISTS (SELECT 1 FROM content_collection_assets ca WHERE ca.asset_id = a.id AND ca.collection_id = upper($?))", q.collection);
  if (q.currentOnly) where.push("a.is_current");
  if (q.q) add(`(a.title ILIKE $? OR a.description ILIKE $? OR a.filename ILIKE $? OR a.prompt ILIKE $? OR a.notes ILIKE $?
    OR EXISTS (SELECT 1 FROM unnest(a.tags || a.characters || a.franchises) t WHERE t ILIKE $?))`, like(q.q));
  const filter = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const rows = await sql.query(`SELECT ${COLUMNS.split(",").map((c) => `a.${c.trim()}`).join(", ")}, count(*) OVER () AS total
    FROM content_assets a ${filter} ORDER BY a.created_at DESC, a.number DESC LIMIT ${q.limit} OFFSET ${q.offset}`, params);
  return { assets: rows.map(assetRow), total: rows[0] ? num(rows[0].total) : 0, limit: q.limit, offset: q.offset };
}

export async function libraryFacets(sql: Sql, r2: boolean) {
  const [tags, characters, kinds, storage, collections] = await Promise.all([
    sql`SELECT t AS name, count(*)::int AS count FROM content_assets, unnest(tags) t WHERE archived_at IS NULL GROUP BY t ORDER BY count DESC, t LIMIT 100`,
    sql`SELECT t AS name, count(*)::int AS count FROM content_assets, unnest(characters) t WHERE archived_at IS NULL GROUP BY t ORDER BY count DESC, t LIMIT 100`,
    sql`SELECT kind AS name, count(*)::int AS count FROM content_assets WHERE archived_at IS NULL GROUP BY kind`,
    sql`SELECT coalesce(sum(size_bytes) FILTER (WHERE storage = 'postgres'), 0)::bigint AS pg, count(*)::int AS total FROM content_assets`,
    sql`SELECT c.id, c.name, c.description, (SELECT count(*)::int FROM content_collection_assets ca WHERE ca.collection_id = c.id) AS count
      FROM content_collections c WHERE c.archived_at IS NULL ORDER BY c.name`,
  ]);
  const facet = (rows: Record<string, unknown>[]) => rows.map((r) => ({ name: String(r.name), count: num(r.count) }));
  return {
    tags: facet(tags), characters: facet(characters), kinds: facet(kinds),
    collections: collections.map((r) => ({ id: String(r.id), name: String(r.name), description: text(r.description), count: num(r.count) })),
    storage: {
      mode: r2 ? "r2" : "postgres", maxFileBytes: r2 ? LIBRARY_LIMITS.r2MaxBytes : LIBRARY_LIMITS.postgresMaxBytes,
      postgresUsedBytes: num(storage[0]?.pg), postgresQuotaBytes: LIBRARY_LIMITS.postgresQuotaBytes, totalAssets: num(storage[0]?.total),
      note: r2 ? "Files are stored in R2." : "No R2 bucket is bound: files up to 5 MB are kept in the database; import anything larger as a link.",
    },
  };
}

export async function allocate(sql: Sql, name: string): Promise<number> {
  const rows = await sql`INSERT INTO account_counters (name, value) VALUES (${name}, 1)
    ON CONFLICT (account_id, name) DO UPDATE SET value = account_counters.value + 1 RETURNING value`;
  return num(rows[0]?.value);
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
const toHex = (bytes: Uint8Array) => [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");

async function resolveRefs(sql: Sql, draft: AssetDraft): Promise<string | null> {
  if (draft.itemId) {
    const item = await loadItem(sql, draft.itemId);
    if (!item) return `unknown content item ${draft.itemId}`;
    draft.itemId = item.id;
  }
  if (draft.familyId) {
    const family = await loadAsset(sql, draft.familyId);
    if (!family) return `unknown asset ${draft.familyId} to add a version to`;
    draft.familyId = family.familyId;
  }
  return null;
}

export interface ImportFile { filename: string; contentType: string; bytes: Uint8Array }

/**
 * Imports one asset from a file or an https link. Metadata is optional:
 * the title defaults to the filename or the link. A new version (familyId)
 * becomes current and the older ones stop being current.
 */
/** A file already in R2 from a chunked upload (PRJ-1848), checked against its SHA-256. */
export interface StoredFile { objectKey: string; filename: string; contentType: string; sizeBytes: number; sha256: string }

export async function importAsset(sql: Sql, input: { body: Record<string, unknown>; file: ImportFile | null; stored?: StoredFile; reserved?: { id: string; number: number } }, actor: string, via: Via, bucket?: R2Bucket) {
  const { url: rawUrl, filename: _f, contentType: _c, dataBase64: _d, collection, expectedVersion: _e, ...meta } = input.body;
  const parsed = parseAssetDraft(meta);
  if (!parsed.ok) return { status: 400, body: { error: parsed.error } };
  const draft = parsed.value;
  const refError = await resolveRefs(sql, draft);
  if (refError) return { status: 400, body: { error: refError } };

  let storage: "r2" | "postgres" | "link";
  let link: { url: string; host: string } | null = null;
  const file = input.file;
  let sha: string | null = null;
  if (file) {
    const used = await sql`SELECT coalesce(sum(size_bytes), 0)::bigint AS used FROM content_assets WHERE storage = 'postgres'`;
    const choice = chooseStorage(file.bytes.length, { r2: Boolean(bucket), postgresUsedBytes: num(used[0]?.used) });
    if (!choice.ok) return { status: choice.status, body: { error: choice.error } };
    storage = choice.storage;
    sha = await sha256Hex(file.bytes);
  } else if (input.stored) {
    storage = "r2";
    sha = input.stored.sha256;
  } else {
    const checked = checkAssetUrl(rawUrl);
    if (!checked.ok) return { status: 400, body: { error: `${checked.error}. Send a file or an https link.` } };
    link = { url: checked.url, host: checked.host };
    storage = "link";
  }

  // Duplicates are allowed (a re-import is never refused) but reported.
  const duplicates = sha ? (await sql`SELECT id FROM content_assets WHERE sha256 = ${sha} LIMIT 5`).map((r) => String(r.id))
    : (await sql`SELECT id FROM content_assets WHERE url = ${link!.url} LIMIT 5`).map((r) => String(r.id));

  const stored = input.stored ?? null;
  const number = input.reserved?.number ?? await allocate(sql, "content-asset");
  const id = input.reserved?.id ?? `ASSET-${number}`;
  const filename = (file?.filename ?? stored?.filename)?.slice(0, 200) ?? null;
  const title = draft.title ?? (filename ? titleFromFilename(filename) : titleFromFilename(decodeURIComponent(new URL(link!.url).pathname.split("/").filter(Boolean).pop() ?? link!.host)));
  const kind = draft.kind ?? assetKindOf(file?.contentType ?? stored?.contentType ?? null, filename ?? link?.url ?? null);
  const familyId = draft.familyId ?? id;
  const objectKey = storage === "r2" ? stored?.objectKey ?? `content-library/${id}` : null;
  if (objectKey && bucket && file) await bucket.put(objectKey, file.bytes, { httpMetadata: { contentType: file.contentType || "application/octet-stream" } });
  let rows;
  try {
    if (draft.familyId) await sql`UPDATE content_assets SET is_current = false, updated_at = now() WHERE family_id = ${familyId} AND is_current`;
    rows = await sql.query(
      `INSERT INTO content_assets (id, number, title, kind, role, storage, filename, content_type, size_bytes, sha256, object_key, data, url, link_host,
         description, tags, characters, franchises, series, item_id, family_id, is_current, provider, model, prompt, cost_pence, rights_origin, rights_status,
         ip_risk, ai_generated, owner, media, notes, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11, CASE WHEN $12::text IS NULL THEN NULL ELSE decode($12, 'hex') END, $13,$14,$15,$16,$17,$18,$19,$20,$21,true,
         $22,$23,$24,$25,$26,$27,$28,$29,$30,$31::jsonb,$32,$33) RETURNING ${COLUMNS}`,
      [id, number, title, kind, draft.role ?? (draft.familyId ? "take" : "other"), storage, filename, file?.contentType || stored?.contentType || null, file ? file.bytes.length : stored?.sizeBytes ?? null, sha,
        objectKey, storage === "postgres" && file ? toHex(file.bytes) : null, link?.url ?? null, link?.host ?? null,
        draft.description ?? null, draft.tags ?? [], draft.characters ?? [], draft.franchises ?? [], draft.series ?? null, draft.itemId ?? null, familyId,
        draft.provider ?? null, draft.model ?? null, draft.prompt ?? null, draft.costPence ?? null, draft.rightsOrigin ?? "unknown", draft.rightsStatus ?? "unknown",
        draft.ipRisk ?? (draft.rightsOrigin === "fan-inspired" ? "medium" : "unknown"), draft.aiGenerated ?? null, draft.owner ?? null,
        JSON.stringify(draft.media ?? {}), draft.notes ?? null, actor],
    );
  } catch (error) {
    // A chunked upload keeps its stored file so finishing can be tried again.
    if (objectKey && bucket && file) await bucket.delete(objectKey).catch(() => undefined);
    throw error;
  }
  const asset = assetRow(rows[0]!);
  if (typeof collection === "string" && collection.trim()) await addToCollection(sql, collection, [asset.id]);
  await assetEvent(sql, asset.id, actor, via, draft.familyId ? "asset_version" : "asset_imported",
    { id: asset.id, title: asset.title, storage, familyId }, duplicates.length ? `Same file or link as ${duplicates.join(", ")}` : null, asset.itemId);
  return { status: 201, body: { asset, duplicates } };
}

export async function assetDetail(sql: Sql, asset: Asset) {
  const [family, collections, events, item] = await Promise.all([
    sql.query(`SELECT ${COLUMNS} FROM content_assets WHERE family_id = $1 ORDER BY number`, [asset.familyId]),
    sql`SELECT c.id, c.name FROM content_collection_assets ca JOIN content_collections c ON c.account_id = ca.account_id AND c.id = ca.collection_id
      WHERE ca.asset_id = ${asset.id} ORDER BY c.name`,
    sql`SELECT id, actor, via, action, after, note, created_at FROM content_events WHERE asset_id = ${asset.id} ORDER BY created_at DESC LIMIT 50`,
    asset.itemId ? loadItem(sql, asset.itemId) : Promise.resolve(null),
  ]);
  return {
    asset,
    versions: family.map(assetRow).map((v) => ({ id: v.id, title: v.title, isCurrent: v.isCurrent, isFinal: v.isFinal, createdAt: v.createdAt, qaFlags: v.qaFlags })),
    collections: collections.map((r) => ({ id: String(r.id), name: String(r.name) })),
    item: item ? { id: item.id, title: item.title, stage: item.stage, type: item.type } : null,
    events: events.map((r) => ({ id: String(r.id), actor: String(r.actor), via: String(r.via), action: String(r.action), after: obj(r.after, null), note: text(r.note), at: text(r.created_at) })),
  };
}

const PATCH_COLUMNS: Record<string, string> = {
  title: "title", kind: "kind", role: "role", description: "description", tags: "tags", characters: "characters", franchises: "franchises",
  series: "series", itemId: "item_id", provider: "provider", model: "model", prompt: "prompt", costPence: "cost_pence", rightsOrigin: "rights_origin",
  rightsStatus: "rights_status", ipRisk: "ip_risk", aiGenerated: "ai_generated", owner: "owner", notes: "notes",
};

export async function patchAsset(sql: Sql, ref: string, body: Record<string, unknown>, actor: string, via: Via) {
  const asset = await loadAsset(sql, ref);
  if (!asset) return { status: 404, body: { error: "not found" } };
  const expected = parseExpectedVersion(body);
  if (expected != null && expected !== asset.version) return { status: 409, body: { error: `someone else changed this asset (now version ${asset.version}); reload and try again`, currentVersion: asset.version } };
  const { expectedVersion: _v, ...rest } = body;
  if ("url" in rest || "dataBase64" in rest || "familyId" in rest) return { status: 400, body: { error: "the file or link of an asset cannot change; import a new version instead" } };
  const parsed = parseAssetDraft(rest);
  if (!parsed.ok) return { status: 400, body: { error: parsed.error } };
  const draft = parsed.value;
  const refError = await resolveRefs(sql, draft);
  if (refError) return { status: 400, body: { error: refError } };
  const origin = draft.rightsOrigin ?? asset.rightsOrigin;
  const risk = draft.ipRisk ?? asset.ipRisk;
  if (origin === "fan-inspired" && risk === "none") return { status: 400, body: { error: "fan-inspired assets cannot be IP risk none" } };
  const sets: string[] = [];
  const params: unknown[] = [];
  const changed: Record<string, unknown> = {};
  for (const [key, column] of Object.entries(PATCH_COLUMNS)) {
    if (!(key in draft)) continue;
    params.push((draft as Record<string, unknown>)[key]);
    sets.push(`${column} = $${params.length}`);
    changed[key] = (draft as Record<string, unknown>)[key];
  }
  if (draft.media) {
    // A recorded measurement keeps who checked it.
    const media: AssetMedia = { ...asset.media, ...draft.media, ...(draft.media.fpsMeasured != null ? { fpsCheckedBy: actor } : {}) };
    params.push(JSON.stringify(media));
    sets.push(`media = $${params.length}::jsonb`);
    changed.media = media;
  }
  if (!sets.length) return { status: 200, body: await assetDetail(sql, asset) };
  params.push(asset.id, asset.version);
  const rows = await sql.query(`UPDATE content_assets SET ${sets.join(", ")}, version = version + 1, updated_at = now()
    WHERE id = $${params.length - 1} AND version = $${params.length} RETURNING ${COLUMNS}`, params);
  if (!rows[0]) return { status: 409, body: { error: "someone else changed this asset; reload and try again" } };
  const after = assetRow(rows[0]);
  await assetEvent(sql, after.id, actor, via, "asset_edited", changed, draft.media?.fpsMeasured != null ? `Frame rate measured: ${draft.media.fpsMeasured} fps (${draft.media.fpsMethod})` : null, after.itemId);
  return { status: 200, body: await assetDetail(sql, after) };
}

async function setFlag(sql: Sql, ref: string, flag: "current" | "final" | "archive" | "restore", actor: string, via: Via) {
  const asset = await loadAsset(sql, ref);
  if (!asset) return { status: 404, body: { error: "not found" } };
  if (flag === "current") {
    await sql`UPDATE content_assets SET is_current = (id = ${asset.id}), updated_at = now() WHERE family_id = ${asset.familyId}`;
  } else if (flag === "final") {
    await sql`UPDATE content_assets SET is_final = (id = ${asset.id} AND NOT ${asset.isFinal}), updated_at = now() WHERE family_id = ${asset.familyId}`;
  } else {
    await sql`UPDATE content_assets SET archived_at = ${flag === "archive" ? new Date().toISOString() : null}, updated_at = now() WHERE id = ${asset.id}`;
  }
  const label = flag === "final" ? (asset.isFinal ? "asset_unfinal" : "asset_final") : `asset_${flag}`;
  await assetEvent(sql, asset.id, actor, via, label, { familyId: asset.familyId }, null, asset.itemId);
  return { status: 200, body: await assetDetail(sql, (await loadAsset(sql, asset.id))!) };
}

export async function readAssetFile(sql: Sql, ref: string, bucket?: R2Bucket, range?: string | null) {
  const asset = await loadAsset(sql, ref);
  if (!asset || asset.storage === "link") return null;
  if (asset.storage === "r2") {
    if (!bucket) return null;
    const object = await bucket.get(`content-library/${asset.id}`, range ? { range: parseRange(range, asset.sizeBytes ?? 0) ?? undefined } : undefined);
    if (!object) return null;
    return { asset, body: object.body as ReadableStream, range: object.range as { offset: number; length: number } | undefined };
  }
  const rows = await sql`SELECT encode(data, 'hex') AS hex FROM content_assets WHERE id = ${asset.id}`;
  const hex = String(rows[0]?.hex ?? "");
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return { asset, body: bytes, range: undefined };
}

function parseRange(header: string, size: number): { offset: number; length: number } | null {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m || size <= 0) return null;
  const start = m[1] ? Number(m[1]) : Math.max(size - Number(m[2]), 0);
  const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  return start <= end ? { offset: start, length: end - start + 1 } : null;
}

export async function addToCollection(sql: Sql, ref: string, assetIds: string[]) {
  const id = ref.toUpperCase();
  const exists = await sql`SELECT id FROM content_collections WHERE id = ${id}`;
  if (!exists[0]) return false;
  for (const [index, assetId] of assetIds.entries()) {
    await sql`INSERT INTO content_collection_assets (collection_id, asset_id, position) VALUES (${id}, ${assetId}, ${index}) ON CONFLICT DO NOTHING`;
  }
  return true;
}

async function createCollection(sql: Sql, body: Record<string, unknown>, actor: string, via: Via) {
  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (!name || name.length > 120) return { status: 400, body: { error: "name is required (max 120 characters)" } };
  const description = typeof body.description === "string" ? body.description.trim().slice(0, 1000) || null : null;
  const id = `COL-${await allocate(sql, "content-collection")}`;
  const rows = await sql`INSERT INTO content_collections (id, name, description, created_by) VALUES (${id}, ${name}, ${description}, ${actor}) RETURNING id, name, description`;
  await recordEvent(sql, { actor, via, action: "collection_created", after: { id, name } });
  return { status: 201, body: { id: String(rows[0]!.id), name, description, count: 0 } };
}

/**
 * Replace a collection's assets (assets: [...] in order), or change it in
 * place with add: [...] and remove: [...] so one asset can be added from
 * its own page without reading the whole collection first.
 */
async function setCollectionAssets(sql: Sql, ref: string, body: Record<string, unknown>, actor: string, via: Via) {
  const id = ref.toUpperCase();
  const lists: Record<"assets" | "add" | "remove", string[] | undefined> = { assets: undefined, add: undefined, remove: undefined };
  for (const key of ["assets", "add", "remove"] as const) {
    const value = body[key];
    if (value === undefined) continue;
    if (!Array.isArray(value) || value.length > 500 || value.some((a) => typeof a !== "string")) return { status: 400, body: { error: `${key} must be a list of up to 500 asset ids` } };
    lists[key] = [...new Set((value as string[]).map((a) => a.toUpperCase()))];
  }
  if (!lists.assets && !lists.add && !lists.remove) return { status: 400, body: { error: "send assets (replace), or add and/or remove" } };
  if (lists.assets && (lists.add || lists.remove)) return { status: 400, body: { error: "send either assets or add/remove, not both" } };
  const exists = await sql`SELECT id, name FROM content_collections WHERE id = ${id}`;
  if (!exists[0]) return { status: 404, body: { error: "not found" } };
  const wanted = [...(lists.assets ?? []), ...(lists.add ?? [])];
  const known = wanted.length ? (await sql`SELECT id FROM content_assets WHERE id = ANY(${wanted})`).map((r) => String(r.id)) : [];
  const missing = wanted.filter((a) => !known.includes(a));
  if (missing.length) return { status: 400, body: { error: `unknown asset(s): ${missing.join(", ")}` } };
  if (lists.assets) {
    await sql`DELETE FROM content_collection_assets WHERE collection_id = ${id}`;
    await addToCollection(sql, id, lists.assets);
  } else {
    if (lists.remove?.length) await sql`DELETE FROM content_collection_assets WHERE collection_id = ${id} AND asset_id = ANY(${lists.remove})`;
    if (lists.add?.length) {
      const top = await sql`SELECT coalesce(max(position), -1)::int AS top FROM content_collection_assets WHERE collection_id = ${id}`;
      const base = num(top[0]?.top) + 1;
      for (const [index, assetId] of lists.add.entries()) {
        await sql`INSERT INTO content_collection_assets (collection_id, asset_id, position) VALUES (${id}, ${assetId}, ${base + index}) ON CONFLICT DO NOTHING`;
      }
    }
  }
  const assets = (await sql`SELECT asset_id FROM content_collection_assets WHERE collection_id = ${id} ORDER BY position, added_at`).map((r) => String(r.asset_id));
  await recordEvent(sql, { actor, via, action: "collection_assets", after: { id, ...(lists.assets ? { assets } : { add: lists.add ?? [], remove: lists.remove ?? [] }) } });
  return { status: 200, body: { id, name: String(exists[0].name), assets } };
}

/** Renames (or merges into an existing tag) across library assets and content items. */
export async function renameTagEverywhere(sql: Sql, body: Record<string, unknown>, actor: string, via: Via) {
  const from = typeof body.from === "string" ? body.from.trim() : "";
  const to = typeof body.to === "string" ? body.to.trim().replace(/\s+/g, " ") : "";
  if (!from || !to || to.length > 80) return { status: 400, body: { error: "from and to are required (to max 80 characters)" } };
  let assets = 0;
  let items = 0;
  for (const table of ["content_assets", "content_items"] as const) {
    const rows = await sql.query(`SELECT id, tags FROM ${table} WHERE EXISTS (SELECT 1 FROM unnest(tags) t WHERE lower(t) = lower($1))`, [from]);
    for (const row of rows) {
      await sql.query(`UPDATE ${table} SET tags = $1, updated_at = now() WHERE id = $2`, [renameTag(list(row.tags), from, to), String(row.id)]);
    }
    if (table === "content_assets") assets = rows.length; else items = rows.length;
  }
  await recordEvent(sql, { actor, via, action: "tag_renamed", after: { from, to, assets, items } });
  return { status: 200, body: { from, to, assets, items } };
}

/** Assets linked to a content item, for the item page (two-way links). */
export async function assetsForItem(sql: Sql, itemId: string) {
  const rows = await sql.query(`SELECT ${COLUMNS} FROM content_assets WHERE item_id = $1 AND archived_at IS NULL ORDER BY is_current DESC, number DESC LIMIT 100`, [itemId]);
  return rows.map(assetRow);
}

const UPLOAD_PAYLOAD = Math.ceil(LIBRARY_LIMITS.postgresMaxBytes * 1.4) + 64_000;

export function registerContentLibraryRoutes(app: Hono<{ Bindings: Env }>) {
app.get("/api/content/library", (c) => dbJson(c, async (sql) => {
  const query = parseLibraryQuery((key) => c.req.query(key));
  if ("error" in query) return query;
  const [result, facets] = await Promise.all([listAssets(sql, query), libraryFacets(sql, Boolean(c.env.ARCHIVE))]);
  return { ...result, facets };
}));
// JSON import: an https link, or a small file as base64 (MCP-friendly).
app.post("/api/content/library", (c) => agentWrite(c, "content-library-import", 60, async (sql, agent, body, auth) => {
  const raw = body && typeof body === "object" && !Array.isArray(body) ? body as Record<string, unknown> : {};
  let file: ImportFile | null = null;
  if (raw.dataBase64 != null) {
    const bytes = decodeBase64Attachment(raw.dataBase64);
    if (!bytes) return { status: 400, body: { error: "dataBase64 must be base64 file contents (max 5 MB here; use the upload route for larger files)" } };
    if (typeof raw.filename !== "string" || !raw.filename.trim()) return { status: 400, body: { error: "filename is required with dataBase64" } };
    file = { filename: raw.filename.trim(), contentType: typeof raw.contentType === "string" ? raw.contentType : "", bytes };
  }
  return importAsset(sql, { body: raw, file }, agent, viaOf(auth), c.env.ARCHIVE);
}, UPLOAD_PAYLOAD));
// Multipart import from the UI: drag and drop, many files or a folder, one request per file.
app.post("/api/content/library/upload", async (c) => {
  c.header("cache-control", "private, no-store");
  if (await limited(c.req.raw, c.env, "content-library-import", 60)) return c.json({ error: "rate limited" }, 429);
  const principal = principalOf(c.req.raw)?.kind;
  if (principal !== "session" && principal !== "mcp" && !bearerToken(c.req.header("authorization") ?? null)) return c.json({ error: "unauthorized" }, 401);
  if (!c.env.DATABASE_URL) return c.json({ error: "database not configured" }, 503);
  const max = c.env.ARCHIVE ? LIBRARY_LIMITS.r2MaxBytes : LIBRARY_LIMITS.postgresMaxBytes;
  if (Number(c.req.header("content-length") ?? 0) > max + 200_000) {
    return c.json({ error: c.env.ARCHIVE ? "file is too large; import it as a link instead" : "file storage is not set up for files over 5 MB yet; import it as a link instead" }, 413);
  }
  try {
    const sql = getSql(c.env.DATABASE_URL);
    const auth = await resolveAgentAuth(sql, c.req.raw);
    if (!auth.ok) return c.json({ error: auth.error }, auth.status);
    const form = await c.req.raw.formData().catch(() => null);
    const upload = form?.get("file") as File | string | null | undefined;
    if (!form || !upload || typeof upload === "string") return c.json({ error: "multipart upload needs a file field" }, 400);
    let meta: Record<string, unknown> = {};
    const rawMeta = form.get("meta");
    if (typeof rawMeta === "string" && rawMeta.trim()) {
      try { meta = JSON.parse(rawMeta) as Record<string, unknown>; } catch { return c.json({ error: "meta must be JSON" }, 400); }
      if (!meta || typeof meta !== "object" || Array.isArray(meta)) return c.json({ error: "meta must be a JSON object" }, 400);
    }
    const file = { filename: upload.name || "upload", contentType: upload.type, bytes: new Uint8Array(await upload.arrayBuffer()) };
    const result = await importAsset(sql, { body: meta, file }, auth.value.agent, viaOf(auth.value), c.env.ARCHIVE);
    return c.json(result.body, result.status as 201);
  } catch (error) {
    return serverError(c, error);
  }
});
app.post("/api/content/tags/rename", (c) => agentWrite(c, "content-tags", 20, (sql, agent, body, auth) => renameTagEverywhere(sql, asRecord(body), agent, viaOf(auth))));
app.get("/api/content/collections", (c) => dbJson(c, async (sql) => ({ collections: (await libraryFacets(sql, Boolean(c.env.ARCHIVE))).collections })));
app.post("/api/content/collections", (c) => agentWrite(c, "content-collections", 30, (sql, agent, body, auth) => createCollection(sql, asRecord(body), agent, viaOf(auth))));
app.put("/api/content/collections/:id/assets", (c) => agentWrite(c, "content-collections", 60, (sql, agent, body, auth) => setCollectionAssets(sql, c.req.param("id"), asRecord(body), agent, viaOf(auth))));
app.get("/api/content/library/:id", (c) => dbJson(c, async (sql) => {
  const asset = await loadAsset(sql, c.req.param("id"));
  return asset ? assetDetail(sql, asset) : { error: "not found" };
}));
app.get("/api/content/library/:id/file", async (c) => {
  if (!c.env.DATABASE_URL) return c.json({ error: "database not configured" }, 503);
  try {
    const range = c.req.header("range") ?? null;
    const file = await readAssetFile(getSql(c.env.DATABASE_URL), c.req.param("id"), c.env.ARCHIVE, range);
    if (!file) return c.json({ error: "not found" }, 404);
    const { asset } = file;
    const inline = c.req.query("download") !== "1" && /^(image|video|audio)\//.test(asset.contentType ?? "") && asset.contentType !== "image/svg+xml";
    const name = (asset.filename ?? asset.id).replace(/["\\\r\n]/g, "_");
    const headers: Record<string, string> = {
      "content-type": asset.contentType || "application/octet-stream",
      "content-disposition": `${inline ? "inline" : "attachment"}; filename="${name}"`,
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
      "cache-control": "private, max-age=300",
      "accept-ranges": asset.storage === "r2" ? "bytes" : "none",
      ...(asset.sha256 ? { etag: `"${asset.sha256}"` } : {}),
    };
    if (file.range && asset.sizeBytes) {
      headers["content-range"] = `bytes ${file.range.offset}-${file.range.offset + file.range.length - 1}/${asset.sizeBytes}`;
      headers["content-length"] = String(file.range.length);
      return new Response(file.body as BodyInit, { status: 206, headers });
    }
    if (asset.sizeBytes != null) headers["content-length"] = String(asset.sizeBytes);
    return new Response(file.body as BodyInit, { headers });
  } catch (error) {
    return serverError(c, error);
  }
});
app.patch("/api/content/library/:id", (c) => agentWrite(c, "content-library-edit", 120, (sql, agent, body, auth) => patchAsset(sql, c.req.param("id"), asRecord(body), agent, viaOf(auth))));
app.post("/api/content/library/:id/current", (c) => agentWrite(c, "content-library-edit", 120, (sql, agent, _body, auth) => setFlag(sql, c.req.param("id"), "current", agent, viaOf(auth))));
app.post("/api/content/library/:id/final", (c) => agentWrite(c, "content-library-edit", 120, (sql, agent, _body, auth) => setFlag(sql, c.req.param("id"), "final", agent, viaOf(auth))));
app.post("/api/content/library/:id/archive", (c) => agentWrite(c, "content-library-edit", 60, (sql, agent, _body, auth) => setFlag(sql, c.req.param("id"), "archive", agent, viaOf(auth))));
app.post("/api/content/library/:id/restore", (c) => agentWrite(c, "content-library-edit", 60, (sql, agent, _body, auth) => setFlag(sql, c.req.param("id"), "restore", agent, viaOf(auth))));
}

const asRecord = (body: unknown): Record<string, unknown> => (body && typeof body === "object" && !Array.isArray(body) ? body as Record<string, unknown> : {});
