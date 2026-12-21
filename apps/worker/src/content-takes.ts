/**
 * Takes compare and the animation archive (PRJ-1839, epic PRJ-1834).
 * Reviews and choices live in their own tables so a library asset never
 * changes shape; choosing a take makes it current (and optionally final)
 * through the same family rules as the library.
 */
import { compareTakes, parseArchiveQuery, parseTakeChoice, parseTakeReview, takeStory, type ArchiveQuery, type TakeVerdict } from "@pm/core";
import type { Hono } from "hono";
import { COLUMNS, assetRow, loadAsset, type Asset } from "./content-library.ts";
import { loadItem, recordEvent, viaOf } from "./content.ts";
import { type Sql, text } from "./db.ts";
import type { Env } from "./env.ts";
import { agentWrite, dbJson } from "./http.ts";

type Via = ReturnType<typeof viaOf>;
const asRecord = (body: unknown): Record<string, unknown> => (body && typeof body === "object" && !Array.isArray(body) ? body as Record<string, unknown> : {});
const prefixed = COLUMNS.split(",").map((c) => `a.${c.trim()}`).join(", ");

interface Review { verdict: TakeVerdict | null; note: string | null; reviewedBy: string; reviewedAt: string | null }
interface Choice { assetId: string; reason: string; chosenBy: string; chosenAt: string | null }

async function reviewsFor(sql: Sql, ids: string[]): Promise<Map<string, Review>> {
  if (!ids.length) return new Map();
  const rows = await sql`SELECT asset_id, verdict, note, reviewed_by, reviewed_at FROM content_take_reviews WHERE asset_id = ANY(${ids})`;
  return new Map(rows.map((r) => [String(r.asset_id), { verdict: (text(r.verdict) as TakeVerdict | null), note: text(r.note), reviewedBy: String(r.reviewed_by), reviewedAt: text(r.reviewed_at) }]));
}

async function choiceFor(sql: Sql, familyId: string): Promise<Choice | null> {
  const rows = await sql`SELECT asset_id, reason, chosen_by, chosen_at FROM content_take_choices WHERE family_id = ${familyId}`;
  return rows[0] ? { assetId: String(rows[0].asset_id), reason: String(rows[0].reason), chosenBy: String(rows[0].chosen_by), chosenAt: text(rows[0].chosen_at) } : null;
}

export async function takesFor(sql: Sql, asset: Asset) {
  const family = (await sql.query(`SELECT ${COLUMNS} FROM content_assets WHERE family_id = $1 ORDER BY number`, [asset.familyId])).map(assetRow);
  const [reviews, choice] = await Promise.all([reviewsFor(sql, family.map((a) => a.id)), choiceFor(sql, asset.familyId)]);
  return {
    familyId: asset.familyId,
    takes: family.map((a) => ({ asset: a, review: reviews.get(a.id) ?? null, chosen: choice?.assetId === a.id })),
    choice,
    compare: compareTakes(family.filter((a) => !a.archivedAt)),
  };
}

async function review(sql: Sql, ref: string, body: Record<string, unknown>, actor: string, via: Via) {
  const asset = await loadAsset(sql, ref);
  if (!asset) return { status: 404, body: { error: "not found" } };
  const parsed = parseTakeReview(body);
  if (!parsed.ok) return { status: 400, body: { error: parsed.error } };
  const prior = (await reviewsFor(sql, [asset.id])).get(asset.id);
  const verdict = "verdict" in body ? parsed.value.verdict : prior?.verdict ?? null;
  const note = "note" in body ? parsed.value.note : prior?.note ?? null;
  await sql`INSERT INTO content_take_reviews (asset_id, verdict, note, reviewed_by) VALUES (${asset.id}, ${verdict}, ${note}, ${actor})
    ON CONFLICT (account_id, asset_id) DO UPDATE SET verdict = EXCLUDED.verdict, note = EXCLUDED.note, reviewed_by = EXCLUDED.reviewed_by, reviewed_at = now()`;
  await recordEvent(sql, { itemId: asset.itemId, assetId: asset.id, actor, via, action: "take_reviewed", before: prior ? { verdict: prior.verdict } : null, after: { verdict }, note });
  return { status: 200, body: await takesFor(sql, asset) };
}

async function choose(sql: Sql, ref: string, body: Record<string, unknown>, actor: string, via: Via) {
  const asset = await loadAsset(sql, ref);
  if (!asset) return { status: 404, body: { error: "not found" } };
  if (asset.archivedAt) return { status: 409, body: { error: "this take is archived; restore it before choosing it" } };
  const parsed = parseTakeChoice(body);
  if (!parsed.ok) return { status: 400, body: { error: parsed.error } };
  const { reason, final } = parsed.value;
  await sql`UPDATE content_assets SET is_current = (id = ${asset.id}), updated_at = now() WHERE family_id = ${asset.familyId}`;
  if (final) await sql`UPDATE content_assets SET is_final = (id = ${asset.id}), updated_at = now() WHERE family_id = ${asset.familyId}`;
  await sql`INSERT INTO content_take_choices (family_id, asset_id, reason, chosen_by) VALUES (${asset.familyId}, ${asset.id}, ${reason}, ${actor})
    ON CONFLICT (account_id, family_id) DO UPDATE SET asset_id = EXCLUDED.asset_id, reason = EXCLUDED.reason, chosen_by = EXCLUDED.chosen_by, chosen_at = now()`;
  // The winner is a keep; its note stays as it was.
  await sql`INSERT INTO content_take_reviews (asset_id, verdict, reviewed_by) VALUES (${asset.id}, 'keep', ${actor})
    ON CONFLICT (account_id, asset_id) DO UPDATE SET verdict = 'keep', reviewed_by = EXCLUDED.reviewed_by, reviewed_at = now()`;
  await recordEvent(sql, { itemId: asset.itemId, assetId: asset.id, actor, via, action: "take_chosen", after: { familyId: asset.familyId, final }, note: reason });
  return { status: 200, body: await takesFor(sql, (await loadAsset(sql, asset.id))!) };
}

export async function listArchive(sql: Sql, q: ArchiveQuery) {
  const where = ["a.is_final", "a.archived_at IS NULL"];
  const params: unknown[] = [];
  const add = (value: unknown, clause: (n: number) => string) => { params.push(value); where.push(clause(params.length)); };
  if (q.year) add(q.year, (n) => `extract(year FROM a.created_at) = $${n}`);
  if (q.series) add(q.series, (n) => `(lower(a.series) = lower($${n}) OR lower(i.series) = lower($${n}))`);
  if (q.character) add(q.character, (n) => `EXISTS (SELECT 1 FROM unnest(a.characters) x WHERE lower(x) = lower($${n}))`);
  if (q.q) add(`%${q.q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`, (n) => `(a.title ILIKE $${n} OR a.prompt ILIKE $${n} OR i.title ILIKE $${n})`);
  const from = `FROM content_assets a LEFT JOIN content_items i ON i.account_id = a.account_id AND i.id = a.item_id WHERE ${where.join(" AND ")}`;
  const [rows, total, years, series, characters] = await Promise.all([
    sql.query(`SELECT ${prefixed}, i.title AS item_title, i.type AS item_type, i.stage AS item_stage,
        (SELECT count(*)::int FROM content_assets f WHERE f.family_id = a.family_id) AS takes_tried,
        (SELECT reason FROM content_take_choices c WHERE c.family_id = a.family_id) AS chosen_reason
      ${from} ORDER BY a.created_at DESC LIMIT ${q.limit} OFFSET ${q.offset}`, params),
    sql.query(`SELECT count(*)::int AS n ${from}`, params),
    sql`SELECT extract(year FROM created_at)::int AS year, count(*)::int AS n FROM content_assets WHERE is_final AND archived_at IS NULL GROUP BY 1 ORDER BY 1 DESC`,
    sql`SELECT series AS name, count(*)::int AS n FROM content_assets WHERE is_final AND archived_at IS NULL AND series IS NOT NULL GROUP BY 1 ORDER BY 1`,
    sql`SELECT x AS name, count(*)::int AS n FROM content_assets, unnest(characters) x WHERE is_final AND archived_at IS NULL GROUP BY 1 ORDER BY 1`,
  ]);
  return {
    entries: rows.map((r) => ({
      asset: assetRow(r), takesTried: Number(r.takes_tried ?? 1), chosenReason: text(r.chosen_reason),
      item: r.item_id ? { id: String(r.item_id), title: String(r.item_title ?? ""), type: String(r.item_type ?? ""), stage: String(r.item_stage ?? "") } : null,
    })),
    total: Number(total[0]?.n ?? 0), limit: q.limit, offset: q.offset,
    facets: {
      years: years.map((r) => ({ year: Number(r.year), count: Number(r.n) })),
      series: series.map((r) => ({ name: String(r.name), count: Number(r.n) })),
      characters: characters.map((r) => ({ name: String(r.name), count: Number(r.n) })),
    },
  };
}

export async function archiveEntry(sql: Sql, ref: string) {
  const asset = await loadAsset(sql, ref);
  if (!asset) return { status: 404, body: { error: "not found" } };
  if (!asset.isFinal || asset.archivedAt) return { status: 404, body: { error: `${asset.id} is not in the archive: mark a take final first` } };
  const names = asset.characters.map((c) => c.toLowerCase());
  const [takes, item, sheets, events] = await Promise.all([
    takesFor(sql, asset),
    asset.itemId ? loadItem(sql, asset.itemId) : Promise.resolve(null),
    names.length
      ? sql`SELECT id, name FROM content_characters WHERE archived_at IS NULL AND (lower(name) = ANY(${names}) OR EXISTS (SELECT 1 FROM unnest(aliases) x WHERE lower(x) = ANY(${names}))) ORDER BY name`
      : Promise.resolve([]),
    sql`SELECT e.id, e.asset_id, e.actor, e.via, e.action, e.note, e.created_at FROM content_events e
      JOIN content_assets f ON f.account_id = e.account_id AND f.id = e.asset_id WHERE f.family_id = ${asset.familyId} ORDER BY e.created_at DESC LIMIT 100`,
  ]);
  return {
    status: 200,
    body: {
      asset, item: item ? { id: item.id, title: item.title, type: item.type, stage: item.stage } : null,
      characters: sheets.map((r) => ({ id: String(r.id), name: String(r.name) })),
      ...takes,
      story: takeStory(takes.takes.map((t) => ({ id: t.asset.id, title: t.asset.title, verdict: t.review?.verdict ?? null, note: t.review?.note ?? null, chosen: t.chosen }))),
      events: events.map((r) => ({ id: String(r.id), assetId: String(r.asset_id), actor: String(r.actor), via: String(r.via), action: String(r.action), note: text(r.note), at: text(r.created_at) })),
    },
  };
}

export function registerContentTakeRoutes(app: Hono<{ Bindings: Env }>) {
app.get("/api/content/library/:id/takes", (c) => dbJson(c, async (sql) => {
  const asset = await loadAsset(sql, c.req.param("id"));
  return asset ? takesFor(sql, asset) : { error: "not found" };
}));
app.post("/api/content/library/:id/review", (c) => agentWrite(c, "content-takes", 240, (sql, agent, body, auth) => review(sql, c.req.param("id"), asRecord(body), agent, viaOf(auth))));
app.post("/api/content/library/:id/choose", (c) => agentWrite(c, "content-takes", 60, (sql, agent, body, auth) => choose(sql, c.req.param("id"), asRecord(body), agent, viaOf(auth))));
app.get("/api/content/archive", (c) => dbJson(c, async (sql) => {
  const q = parseArchiveQuery((key) => c.req.query(key));
  return "error" in q ? q : listArchive(sql, q);
}));
app.get("/api/content/archive/:id", async (c) => {
  // A non-final asset is a 404 with a reason, not an empty entry.
  let status = 200;
  const response = await dbJson(c, async (sql) => {
    const result = await archiveEntry(sql, c.req.param("id"));
    status = result.status;
    return result.body;
  });
  return status === 404 ? new Response(response.body, { status: 404, headers: response.headers }) : response;
});
}
