/**
 * Chunked uploads for agents (PRJ-1848, epic PRJ-1834).
 *
 * An MCP call cannot carry a file (even a 62 KB JPEG was refused), so:
 *   1. start: POST /api/content/library/uploads (one file) or
 *      /api/content/library/manifest (up to 50), over MCP. A file the library
 *      already holds is reported as a duplicate and not stored again.
 *   2. send: PUT each 5 MiB part to its single-use link, straight to the
 *      Worker (curl), which writes it to R2 as a multipart upload. Any part
 *      can be sent again; the link works for 24 hours.
 *   3. finish: POST /api/content/library/uploads/:id/complete, over MCP. The
 *      stored file's size and SHA-256 are checked before the asset is made.
 * Running the same manifest again resumes: it issues fresh links for files
 * still open, and reports files already in the library as duplicates.
 */
import { partCount, partSize, parseManifest, parseUploadInit, UPLOAD_LIMITS, type UploadInit } from "@pm/core";
import type { Context, Hono } from "hono";
import { withAccount } from "./account-scope.ts";
import { loadCharacter } from "./content-characters.ts";
import { addToCollection, allocate, importAsset, loadAsset } from "./content-library.ts";
import { recordEvent, viaOf } from "./content.ts";
import { type Sql, getSql, getSystemSql, num, text } from "./db.ts";
import type { Env } from "./env.ts";
import { agentWrite, dbJson, limited, serverError } from "./http.ts";

type Via = ReturnType<typeof viaOf>;
type Result = { status: number; body: unknown };
interface Part { partNumber: number; etag: string }

const TOKEN_PATH = /^\/api\/content\/uploads\/([A-Za-z0-9_-]{20,100})\/parts\/(\d{1,4})$/;
/** Part links carry their own single-use token instead of a sign-in. */
export const UPLOAD_PART_PATHS = TOKEN_PATH;

function newToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
async function sha256Hex(data: Uint8Array | string): Promise<string> {
  const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
  const digest = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function partsOf(value: unknown): Part[] {
  const list = typeof value === "string" ? JSON.parse(value) as unknown : value;
  return Array.isArray(list) ? (list as Part[]).filter((p) => Number.isInteger(p?.partNumber) && typeof p.etag === "string") : [];
}

function uploadView(row: Record<string, unknown>) {
  const sizeBytes = num(row.size_bytes);
  const total = partCount(sizeBytes);
  const received = partsOf(row.parts).map((p) => p.partNumber).sort((a, b) => a - b);
  return {
    id: String(row.id), assetId: String(row.asset_id), filename: String(row.filename), contentType: String(row.content_type), sizeBytes,
    sha256: String(row.sha256), status: String(row.status), partBytes: UPLOAD_LIMITS.partBytes, partsTotal: total, partsReceived: received,
    missing: Array.from({ length: total }, (_, i) => i + 1).filter((n) => !received.includes(n)),
    expiresAt: text(row.expires_at), completedAt: text(row.completed_at), error: text(row.error), createdBy: String(row.created_by),
  };
}

const UPLOAD_COLUMNS = "id, number, asset_id, asset_number, object_key, r2_upload_id, filename, content_type, size_bytes, sha256, parts, meta, status, error, created_by, expires_at, completed_at";

async function loadUpload(sql: Sql, ref: string) {
  const id = /^\d+$/.test(ref) ? `UPL-${ref}` : ref.toUpperCase();
  const rows = await sql.query(`SELECT ${UPLOAD_COLUMNS} FROM content_uploads WHERE id = $1`, [id]);
  return rows[0] ?? null;
}

function links(origin: string, token: string, sizeBytes: number) {
  return Array.from({ length: partCount(sizeBytes) }, (_, i) => ({ part: i + 1, bytes: partSize(sizeBytes, i + 1)!, url: `${origin}/api/content/uploads/${token}/parts/${i + 1}` }));
}

const HOW_TO = "Send each part's bytes with: curl -X PUT --data-binary @<part file> <url>. Split with: split -b 5242880 -d -a 3 <file> part- (part 1 is part-000). Then finish with POST /api/content/library/uploads/<id>/complete.";

/** Links an asset to a character sheet and tags the asset with the character's name. Idempotent. */
async function linkCharacterSheet(sql: Sql, assetId: string, sheet: { character: string; slot: string; label: string }, actor: string, via: Via) {
  const character = await loadCharacter(sql, sheet.character);
  if (!character) return null;
  const position = num((await sql`SELECT coalesce(max(position) + 1, 0) AS next FROM content_character_references WHERE character_id = ${character.id}`)[0]?.next);
  const inserted = await sql`INSERT INTO content_character_references (character_id, asset_id, slot, label, is_primary, position)
    VALUES (${character.id}, ${assetId}, ${sheet.slot}, ${sheet.label}, false, ${position}) ON CONFLICT DO NOTHING RETURNING asset_id`;
  const row = (await sql`SELECT characters FROM content_assets WHERE id = ${assetId}`)[0];
  const names = Array.isArray(row?.characters) ? (row.characters as string[]) : [];
  if (!names.some((n) => n.toLowerCase() === character.name.toLowerCase())) {
    await sql`UPDATE content_assets SET characters = ${[...names, character.name]}, updated_at = now() WHERE id = ${assetId}`;
  }
  if (inserted[0]) {
    await sql`UPDATE content_characters SET updated_at = now() WHERE id = ${character.id}`;
    await recordEvent(sql, { characterId: character.id, actor, via, action: "character_reference_added", after: { assetId, slot: sheet.slot, label: sheet.label } });
  }
  return { character: character.id, name: character.name, slot: sheet.slot, label: sheet.label, added: Boolean(inserted[0]) };
}

/** Starts (or resumes) one file. Never stores a file the library already holds unless asked. */
async function startOne(sql: Sql, f: UploadInit, actor: string, via: Via, bucket: R2Bucket, origin: string) {
  const existing = (await sql`SELECT id, title FROM content_assets WHERE sha256 = ${f.sha256} ORDER BY number LIMIT 5`).map((r) => ({ id: String(r.id), title: String(r.title) }));
  if (existing.length && !f.allowDuplicate) {
    const keep = existing[0]!.id;
    const characterSheet = f.characterSheet ? await linkCharacterSheet(sql, keep, f.characterSheet, actor, via) : null;
    if (f.collection) await addToCollection(sql, f.collection, [keep]);
    return { filename: f.filename, status: "duplicate", assetId: keep, duplicates: existing, characterSheet,
      note: `Already in the library as ${existing.map((e) => e.id).join(", ")}; not uploaded again. Send allowDuplicate: true to keep a second copy.` };
  }
  if (f.characterSheet && !(await loadCharacter(sql, f.characterSheet.character))) return { filename: f.filename, status: "error", error: `unknown character ${f.characterSheet.character}` };
  if (f.collection && !(await sql`SELECT id FROM content_collections WHERE id = ${f.collection.toUpperCase()}`)[0]) return { filename: f.filename, status: "error", error: `unknown collection ${f.collection}` };

  const token = newToken();
  const tokenHash = await sha256Hex(token);
  const expiresAt = new Date(Date.now() + UPLOAD_LIMITS.linkHours * 3_600_000).toISOString();
  const open = (await sql.query(`SELECT ${UPLOAD_COLUMNS} FROM content_uploads WHERE sha256 = $1 AND status = 'open' ORDER BY number DESC LIMIT 1`, [f.sha256]))[0];
  if (open && num(open.size_bytes) === f.sizeBytes) {
    await sql`UPDATE content_uploads SET token_hash = ${tokenHash}, expires_at = ${expiresAt}::timestamptz WHERE id = ${String(open.id)}`;
    const view = uploadView({ ...open, expires_at: expiresAt });
    return { filename: f.filename, status: "resumed", upload: view, uploadId: view.id, assetId: view.assetId,
      parts: links(origin, token, f.sizeBytes).filter((p) => view.missing.includes(p.part)), howTo: HOW_TO };
  }
  const assetNumber = await allocate(sql, "content-asset");
  const assetId = `ASSET-${assetNumber}`;
  const number = await allocate(sql, "content-upload");
  const id = `UPL-${number}`;
  const objectKey = `content-library/${assetId}`;
  const multipart = await bucket.createMultipartUpload(objectKey, { httpMetadata: { contentType: f.contentType } });
  const meta = { draft: f.draft, collection: f.collection, characterSheet: f.characterSheet };
  const rows = await sql.query(
    `INSERT INTO content_uploads (id, number, asset_id, asset_number, token_hash, object_key, r2_upload_id, filename, content_type, size_bytes, sha256, meta, created_by, via, expires_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13,$14,$15::timestamptz) RETURNING ${UPLOAD_COLUMNS}`,
    [id, number, assetId, assetNumber, tokenHash, objectKey, multipart.uploadId, f.filename, f.contentType, f.sizeBytes, f.sha256, JSON.stringify(meta), actor, via, expiresAt]);
  const view = uploadView(rows[0]!);
  return { filename: f.filename, status: "started", upload: view, uploadId: id, assetId, parts: links(origin, token, f.sizeBytes), howTo: HOW_TO };
}

async function startUpload(sql: Sql, body: unknown, actor: string, via: Via, bucket: R2Bucket | undefined, origin: string): Promise<Result> {
  if (!bucket) return { status: 503, body: { error: "file storage (R2) is not set up, so uploads are off; import a link instead" } };
  const parsed = parseUploadInit(body);
  if (!parsed.ok) return { status: 400, body: { error: parsed.error } };
  const result = await startOne(sql, parsed.value, actor, via, bucket, origin);
  if (result.status === "error") return { status: 400, body: { error: (result as { error: string }).error } };
  return { status: result.status === "started" ? 201 : 200, body: result };
}

async function startManifest(sql: Sql, body: unknown, actor: string, via: Via, bucket: R2Bucket | undefined, origin: string): Promise<Result> {
  if (!bucket) return { status: 503, body: { error: "file storage (R2) is not set up, so uploads are off; import links instead" } };
  const parsed = parseManifest(body);
  if (!parsed.ok) return { status: 400, body: { error: parsed.error } };
  const results: Awaited<ReturnType<typeof startOne>>[] = [];
  for (const file of parsed.value.files) results.push(await startOne(sql, file, actor, via, bucket, origin));
  const count = (s: string) => results.filter((r) => r.status === s).length;
  return { status: 200, body: { results, repeated: parsed.value.repeated, summary: { started: count("started"), resumed: count("resumed"), duplicate: count("duplicate"), error: count("error") }, howTo: HOW_TO } };
}

/** Reads a stored object's SHA-256 without holding it all in memory where the runtime allows. */
async function storedSha256(object: R2ObjectBody): Promise<string> {
  const Digest = (crypto as unknown as { DigestStream?: new (algorithm: string) => WritableStream & { digest: Promise<ArrayBuffer> } }).DigestStream;
  if (Digest) {
    const stream = new Digest("SHA-256");
    await object.body.pipeTo(stream);
    return [...new Uint8Array(await stream.digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  }
  return sha256Hex(new Uint8Array(await object.arrayBuffer()));
}

async function completeUpload(sql: Sql, ref: string, actor: string, via: Via, bucket: R2Bucket | undefined): Promise<Result> {
  if (!bucket) return { status: 503, body: { error: "file storage (R2) is not set up" } };
  const row = await loadUpload(sql, ref);
  if (!row) return { status: 404, body: { error: "not found" } };
  const view = uploadView(row);
  if (view.status === "complete") {
    const asset = await loadAsset(sql, view.assetId);
    return { status: 200, body: { status: "complete", upload: view, asset, note: "Already finished." } };
  }
  if (view.status === "cancelled") return { status: 409, body: { error: `this upload was cancelled${view.error ? `: ${view.error}` : ""}; start it again` } };
  if (view.missing.length) return { status: 409, body: { error: `parts still to send: ${view.missing.join(", ")}`, upload: view } };

  const objectKey = String(row.object_key);
  const parts = partsOf(row.parts).sort((a, b) => a.partNumber - b.partNumber);
  try {
    await bucket.resumeMultipartUpload(objectKey, String(row.r2_upload_id)).complete(parts);
  } catch (error) {
    // A finish that stored the file but failed afterwards can be run again.
    const head = await bucket.head(objectKey);
    if (!head || head.size !== view.sizeBytes) throw error;
  }
  const object = await bucket.get(objectKey);
  if (!object) return { status: 409, body: { error: "the stored file is missing; start the upload again" } };
  const actual = object.size === view.sizeBytes ? await storedSha256(object) : null;
  if (actual !== view.sha256) {
    const why = actual ? `the file sent has SHA-256 ${actual}, not ${view.sha256}` : `the file sent is ${object.size} bytes, not ${view.sizeBytes}`;
    await bucket.delete(objectKey).catch(() => undefined);
    await sql`UPDATE content_uploads SET status = 'cancelled', error = ${why} WHERE id = ${view.id}`;
    return { status: 409, body: { error: `${why}; nothing was added. Start the upload again.` } };
  }

  const meta = (typeof row.meta === "string" ? JSON.parse(row.meta) : row.meta) as { draft: Record<string, unknown>; collection: string | null; characterSheet: { character: string; slot: string; label: string } | null };
  const imported = await importAsset(sql, {
    body: { ...meta.draft, ...(meta.collection ? { collection: meta.collection } : {}) }, file: null,
    stored: { objectKey, filename: view.filename, contentType: view.contentType, sizeBytes: view.sizeBytes, sha256: view.sha256 },
    reserved: { id: view.assetId, number: num(row.asset_number) },
  }, actor, via, bucket);
  if (imported.status !== 201) return imported;
  const characterSheet = meta.characterSheet ? await linkCharacterSheet(sql, view.assetId, meta.characterSheet, actor, via) : null;
  await sql`UPDATE content_uploads SET status = 'complete', completed_at = now() WHERE id = ${view.id}`;
  const done = uploadView((await loadUpload(sql, view.id))!);
  // Linking the sheet tags the asset with the character, so send it back as it is now.
  const asset = characterSheet ? await loadAsset(sql, view.assetId) : (imported.body as { asset: unknown }).asset;
  return { status: 201, body: { status: "complete", upload: done, ...(imported.body as object), asset, characterSheet } };
}

async function cancelUpload(sql: Sql, ref: string, bucket: R2Bucket | undefined): Promise<Result> {
  const row = await loadUpload(sql, ref);
  if (!row) return { status: 404, body: { error: "not found" } };
  if (row.status === "complete") return { status: 409, body: { error: "this upload is finished; archive the asset instead" } };
  if (row.status === "open" && bucket && row.r2_upload_id) await bucket.resumeMultipartUpload(String(row.object_key), String(row.r2_upload_id)).abort().catch(() => undefined);
  await sql`UPDATE content_uploads SET status = 'cancelled', error = coalesce(error, 'cancelled') WHERE id = ${String(row.id)}`;
  return { status: 200, body: { upload: uploadView((await loadUpload(sql, String(row.id)))!) } };
}

/** PUT one part. Authorised by the single-use link alone; the account comes from the link. */
async function putPart(c: Context<{ Bindings: Env }>, token: string, part: number): Promise<Response> {
  c.header("cache-control", "no-store");
  if (await limited(c.req.raw, c.env, "content-upload-part", 60)) return c.json({ error: "rate limited" }, 429);
  if (!c.env.DATABASE_URL || !c.env.ARCHIVE) return c.json({ error: "file storage is not set up" }, 503);
  const bucket = c.env.ARCHIVE;
  const found = (await getSystemSql(c.env.DATABASE_URL)`SELECT account_id, id FROM content_upload_for_token(${await sha256Hex(token)})`)[0];
  if (!found) return c.json({ error: "this upload link has expired or the upload is finished; run the manifest again for fresh links" }, 404);
  return withAccount(String(found.account_id), async () => {
    const sql = getSql(c.env.DATABASE_URL!);
    const row = await loadUpload(sql, String(found.id));
    if (!row || row.status !== "open") return c.json({ error: "this upload is not open" }, 409);
    const expected = partSize(num(row.size_bytes), part);
    if (expected == null) return c.json({ error: `part must be 1 to ${partCount(num(row.size_bytes))}` }, 400);
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    if (bytes.length !== expected) return c.json({ error: `part ${part} must be exactly ${expected} bytes; got ${bytes.length}` }, 400);
    const uploaded = await bucket.resumeMultipartUpload(String(row.object_key), String(row.r2_upload_id)).uploadPart(part, bytes);
    const entry = JSON.stringify([{ partNumber: part, etag: uploaded.etag }]);
    const updated = await sql`UPDATE content_uploads
      SET parts = (SELECT coalesce(jsonb_agg(p), '[]'::jsonb) FROM jsonb_array_elements(parts) p WHERE (p->>'partNumber')::int <> ${part}) || ${entry}::jsonb
      WHERE id = ${String(row.id)} RETURNING parts, size_bytes`;
    const received = partsOf(updated[0]?.parts).length;
    return c.json({ uploadId: String(row.id), part, received, of: partCount(num(row.size_bytes)) });
  });
}

const originOf = (c: Context<{ Bindings: Env }>) => new URL(c.req.url).origin;

export function registerContentUploadRoutes(app: Hono<{ Bindings: Env }>) {
app.post("/api/content/library/uploads", (c) => agentWrite(c, "content-uploads", 120, (sql, agent, body, auth) => startUpload(sql, body, agent, viaOf(auth), c.env.ARCHIVE, originOf(c))));
app.post("/api/content/library/manifest", (c) => agentWrite(c, "content-uploads", 120, (sql, agent, body, auth) => startManifest(sql, body, agent, viaOf(auth), c.env.ARCHIVE, originOf(c)), 400_000));
app.get("/api/content/library/uploads/:id", (c) => dbJson(c, async (sql) => {
  const row = await loadUpload(sql, c.req.param("id"));
  return row ? { upload: uploadView(row) } : { error: "not found" };
}));
app.post("/api/content/library/uploads/:id/complete", (c) => agentWrite(c, "content-uploads", 120, (sql, agent, _body, auth) => completeUpload(sql, c.req.param("id"), agent, viaOf(auth), c.env.ARCHIVE)));
app.post("/api/content/library/uploads/:id/cancel", (c) => agentWrite(c, "content-uploads", 60, (sql, _agent, _body) => cancelUpload(sql, c.req.param("id"), c.env.ARCHIVE)));
app.put("/api/content/uploads/:token/parts/:part", async (c) => {
  const match = TOKEN_PATH.exec(new URL(c.req.url).pathname);
  if (!match) return c.json({ error: "not found" }, 404);
  try {
    return await putPart(c, match[1]!, Number(match[2]));
  } catch (error) {
    return serverError(c, error);
  }
});
}
