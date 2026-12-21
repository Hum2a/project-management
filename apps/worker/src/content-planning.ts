/**
 * Calendar, series, campaigns and templates (PRJ-1842, epic PRJ-1834).
 *
 * A planned date on a platform target is a plan only. Nothing here approves,
 * schedules for real or posts: that stays with approvals (phase 6) and the
 * manual publish record (phase 7).
 */
import {
  cadenceStatus, campaignProgress, parseCalendarRange, parseCampaign, parseContentDraft, parseIdList, parsePlan, parseSeries, parseTemplate,
  sortCalendar, templateDraft, type CalendarEntry,
} from "@pm/core";
import type { Hono } from "hono";
import { createItem, loadItem, recordEvent, viaOf } from "./content.ts";
import { num, type Sql, text } from "./db.ts";
import type { Env } from "./env.ts";
import { agentWrite, dbJson } from "./http.ts";

type Via = ReturnType<typeof viaOf>;
const notFound = { status: 404, body: { error: "not found" } };
const list = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);
const day = (v: unknown): string | null => {
  if (v == null) return null;
  const s = v instanceof Date ? v.toISOString() : String(v);
  return s.slice(0, 10);
};
const iso = (v: unknown): string | null => (v == null ? null : v instanceof Date ? v.toISOString() : new Date(String(v)).toISOString());

async function counter(sql: Sql, name: string): Promise<number> {
  const rows = await sql`INSERT INTO account_counters (name, value) VALUES (${name}, 1)
    ON CONFLICT (account_id, name) DO UPDATE SET value = account_counters.value + 1 RETURNING value`;
  return num(rows[0]?.value);
}

// ---- Calendar ------------------------------------------------------------------

async function lastPostedBySeries(sql: Sql): Promise<Map<string, string>> {
  const rows = await sql`SELECT lower(i.series) AS series, max(p.posted_at) AS last FROM content_publications p
    JOIN content_items i ON i.account_id = p.account_id AND i.id = p.item_id WHERE i.series IS NOT NULL GROUP BY lower(i.series)`;
  return new Map(rows.map((r) => [String(r.series), iso(r.last)!]));
}

async function calendar(sql: Sql, from: string, to: string) {
  const start = `${from}T00:00:00Z`;
  const end = new Date(Date.parse(`${to}T00:00:00Z`) + 86_400_000).toISOString();
  const [due, planned, posted, series, last] = await Promise.all([
    sql`SELECT id, title, stage, series, due_at FROM content_items WHERE archived_at IS NULL AND due_at >= ${start} AND due_at < ${end}`,
    sql`SELECT t.item_id, t.platform_account, t.planned_at, t.publish_state, i.title, i.stage, i.series FROM content_targets t
      JOIN content_items i ON i.account_id = t.account_id AND i.id = t.item_id
      WHERE i.archived_at IS NULL AND t.planned_at >= ${start} AND t.planned_at < ${end}`,
    sql`SELECT p.item_id, p.platform_account, p.posted_at, p.post_url, i.title, i.stage, i.series FROM content_publications p
      JOIN content_items i ON i.account_id = p.account_id AND i.id = p.item_id WHERE p.posted_at >= ${start} AND p.posted_at < ${end}`,
    sql`SELECT name, cadence_days FROM content_series WHERE archived_at IS NULL AND cadence_days IS NOT NULL`,
    lastPostedBySeries(sql),
  ]);
  const entries: CalendarEntry[] = [
    ...due.map((r) => ({ date: day(r.due_at)!, at: iso(r.due_at), kind: "due" as const, itemId: String(r.id), title: String(r.title), platformAccount: null, stage: String(r.stage), series: text(r.series), url: null })),
    ...planned.map((r) => ({ date: day(r.planned_at)!, at: iso(r.planned_at), kind: "planned" as const, itemId: String(r.item_id), title: String(r.title), platformAccount: String(r.platform_account), stage: String(r.stage), series: text(r.series), url: null })),
    ...posted.map((r) => ({ date: day(r.posted_at)!, at: iso(r.posted_at), kind: "posted" as const, itemId: String(r.item_id), title: String(r.title), platformAccount: String(r.platform_account), stage: String(r.stage), series: text(r.series), url: text(r.post_url) })),
  ];
  for (const s of series) {
    const status = cadenceStatus(num(s.cadence_days), last.get(String(s.name).toLowerCase()) ?? null);
    if (status.nextDueOn && status.nextDueOn >= from && status.nextDueOn <= to) {
      entries.push({ date: status.nextDueOn, at: null, kind: "series_due", itemId: null, title: `${String(s.name)}: next one due`, platformAccount: null, stage: null, series: String(s.name), url: null });
    }
  }
  return { from, to, entries: sortCalendar(entries) };
}

async function planTarget(sql: Sql, ref: string, account: string, body: unknown, actor: string, via: Via) {
  const item = await loadItem(sql, ref);
  if (!item) return notFound;
  if (item.archivedAt) return { status: 409, body: { error: "archived items are not planned" } };
  const parsed = parsePlan(body);
  if (!parsed.ok) return { status: 400, body: { error: parsed.error } };
  const rows = await sql`UPDATE content_targets SET planned_at = ${parsed.value.plannedAt}, updated_at = now()
    WHERE item_id = ${item.id} AND platform_account = ${account} RETURNING platform_account, planned_at, publish_state`;
  if (!rows[0]) return { status: 400, body: { error: `${account} is not one of this item's platforms` } };
  await recordEvent(sql, { itemId: item.id, platformAccount: account, actor, via, action: "planned", after: { plannedAt: parsed.value.plannedAt }, note: "A plan only: posting still needs approval" });
  return { status: 200, body: { itemId: item.id, platformAccount: account, plannedAt: iso(rows[0].planned_at), publishState: String(rows[0].publish_state),
    note: "Planning is not approval. Posting still needs a recorded approval and a manual publish record." } };
}

// ---- Series --------------------------------------------------------------------

const seriesRow = (r: Record<string, unknown>) => ({
  id: String(r.id), name: String(r.name), description: text(r.description), cadenceDays: r.cadence_days == null ? null : num(r.cadence_days),
  defaultType: text(r.default_type), defaultTargets: list(r.default_targets), owner: text(r.owner), characters: list(r.characters),
  createdBy: String(r.created_by), createdAt: iso(r.created_at), updatedAt: iso(r.updated_at), archivedAt: iso(r.archived_at),
});

async function findSeries(sql: Sql, ref: string) {
  const rows = await sql`SELECT * FROM content_series WHERE id = ${ref.toUpperCase()} OR lower(name) = lower(${ref}) LIMIT 1`;
  return rows[0] ? seriesRow(rows[0]) : null;
}

async function seriesSummary(sql: Sql, s: ReturnType<typeof seriesRow>, last: Map<string, string>) {
  const counts = await sql`SELECT count(*)::int AS n, count(*) FILTER (WHERE stage IN ('published', 'analytics'))::int AS done
    FROM content_items WHERE archived_at IS NULL AND lower(series) = lower(${s.name})`;
  const lastPostedAt = last.get(s.name.toLowerCase()) ?? null;
  return { ...s, itemCount: num(counts[0]?.n), publishedCount: num(counts[0]?.done), lastPostedAt, ...cadenceStatus(s.cadenceDays, lastPostedAt) };
}

async function listSeries(sql: Sql, archived: boolean) {
  const rows = await sql`SELECT * FROM content_series WHERE (${archived} OR archived_at IS NULL) ORDER BY lower(name)`;
  const last = await lastPostedBySeries(sql);
  return { series: await Promise.all(rows.map((r) => seriesSummary(sql, seriesRow(r), last))) };
}

async function seriesDetail(sql: Sql, ref: string) {
  const s = await findSeries(sql, ref);
  if (!s) return { error: "not found" };
  const items = await sql`SELECT id, title, type, stage, due_at, updated_at FROM content_items
    WHERE archived_at IS NULL AND lower(series) = lower(${s.name}) ORDER BY coalesce(due_at, updated_at) DESC LIMIT 200`;
  return {
    series: await seriesSummary(sql, s, await lastPostedBySeries(sql)),
    items: items.map((r) => ({ id: String(r.id), title: String(r.title), type: String(r.type), stage: String(r.stage), dueAt: iso(r.due_at) })),
  };
}

async function createSeries(sql: Sql, body: unknown, actor: string) {
  const parsed = parseSeries(body, "create");
  if (!parsed.ok) return { status: 400, body: { error: parsed.error } };
  const v = parsed.value;
  if (await findSeries(sql, v.name!)) return { status: 409, body: { error: `a series called ${v.name} already exists` } };
  const number = await counter(sql, "content-series");
  const rows = await sql`INSERT INTO content_series (id, number, name, description, cadence_days, default_type, default_targets, owner, characters, created_by)
    VALUES (${`SER-${number}`}, ${number}, ${v.name!}, ${v.description ?? null}, ${v.cadenceDays ?? null}, ${v.defaultType ?? null}, ${v.defaultTargets ?? []},
      ${v.owner ?? null}, ${v.characters ?? []}, ${actor}) RETURNING *`;
  return { status: 201, body: await seriesSummary(sql, seriesRow(rows[0]!), await lastPostedBySeries(sql)) };
}

async function patchSeries(sql: Sql, ref: string, body: unknown) {
  const s = await findSeries(sql, ref);
  if (!s) return notFound;
  const parsed = parseSeries(body, "patch");
  if (!parsed.ok) return { status: 400, body: { error: parsed.error } };
  const v = parsed.value;
  if (v.name && v.name.toLowerCase() !== s.name.toLowerCase() && await findSeries(sql, v.name)) return { status: 409, body: { error: `a series called ${v.name} already exists` } };
  const m = { ...s, ...v };
  const archivedAt = v.archived === undefined ? s.archivedAt : v.archived ? (s.archivedAt ?? new Date().toISOString()) : null;
  const rows = await sql`UPDATE content_series SET name = ${m.name}, description = ${m.description}, cadence_days = ${m.cadenceDays}, default_type = ${m.defaultType},
    default_targets = ${m.defaultTargets}, owner = ${m.owner}, characters = ${m.characters}, archived_at = ${archivedAt}, updated_at = now() WHERE id = ${s.id} RETURNING *`;
  // Renaming a series carries its items with it, since items name their series.
  if (v.name && v.name !== s.name) await sql`UPDATE content_items SET series = ${v.name}, updated_at = now() WHERE lower(series) = lower(${s.name})`;
  return { status: 200, body: await seriesSummary(sql, seriesRow(rows[0]!), await lastPostedBySeries(sql)) };
}

// ---- Campaigns -------------------------------------------------------------------

const campaignRow = (r: Record<string, unknown>) => ({
  id: String(r.id), name: String(r.name), goal: text(r.goal), startsOn: day(r.starts_on), endsOn: day(r.ends_on), owner: text(r.owner), notes: text(r.notes),
  createdBy: String(r.created_by), createdAt: iso(r.created_at), updatedAt: iso(r.updated_at), archivedAt: iso(r.archived_at),
});

async function campaignItems(sql: Sql, id: string) {
  return sql`SELECT i.id, i.title, i.type, i.stage, i.due_at, ci.added_at FROM content_campaign_items ci
    JOIN content_items i ON i.account_id = ci.account_id AND i.id = ci.item_id WHERE ci.campaign_id = ${id} ORDER BY coalesce(i.due_at, ci.added_at)`;
}

async function campaignSummary(sql: Sql, c: ReturnType<typeof campaignRow>) {
  const items = await campaignItems(sql, c.id);
  return { ...c, progress: campaignProgress(items.map((r) => String(r.stage))) };
}

async function findCampaign(sql: Sql, ref: string) {
  const rows = await sql`SELECT * FROM content_campaigns WHERE id = ${ref.toUpperCase()} LIMIT 1`;
  return rows[0] ? campaignRow(rows[0]) : null;
}

async function campaignDetail(sql: Sql, ref: string) {
  const c = await findCampaign(sql, ref);
  if (!c) return { error: "not found" };
  const items = await campaignItems(sql, c.id);
  const posts = items.length ? await sql`SELECT item_id, platform_account, post_url, posted_at FROM content_publications WHERE item_id = ANY(${items.map((r) => String(r.id))}) ORDER BY posted_at DESC` : [];
  return {
    campaign: { ...c, progress: campaignProgress(items.map((r) => String(r.stage))) },
    items: items.map((r) => ({ id: String(r.id), title: String(r.title), type: String(r.type), stage: String(r.stage), dueAt: iso(r.due_at),
      posts: posts.filter((p) => String(p.item_id) === String(r.id)).map((p) => ({ platformAccount: String(p.platform_account), postUrl: String(p.post_url), postedAt: iso(p.posted_at) })) })),
  };
}

async function createCampaign(sql: Sql, body: unknown, actor: string) {
  const parsed = parseCampaign(body, "create");
  if (!parsed.ok) return { status: 400, body: { error: parsed.error } };
  const v = parsed.value;
  const number = await counter(sql, "content-campaign");
  const rows = await sql`INSERT INTO content_campaigns (id, number, name, goal, starts_on, ends_on, owner, notes, created_by)
    VALUES (${`CMP-${number}`}, ${number}, ${v.name!}, ${v.goal ?? null}, ${v.startsOn ?? null}, ${v.endsOn ?? null}, ${v.owner ?? null}, ${v.notes ?? null}, ${actor}) RETURNING *`;
  return { status: 201, body: await campaignSummary(sql, campaignRow(rows[0]!)) };
}

async function patchCampaign(sql: Sql, ref: string, body: unknown) {
  const c = await findCampaign(sql, ref);
  if (!c) return notFound;
  const parsed = parseCampaign(body, "patch");
  if (!parsed.ok) return { status: 400, body: { error: parsed.error } };
  const m = { ...c, ...parsed.value };
  if (m.startsOn && m.endsOn && m.endsOn < m.startsOn) return { status: 400, body: { error: "endsOn must be on or after startsOn" } };
  const archivedAt = parsed.value.archived === undefined ? c.archivedAt : parsed.value.archived ? (c.archivedAt ?? new Date().toISOString()) : null;
  const rows = await sql`UPDATE content_campaigns SET name = ${m.name}, goal = ${m.goal}, starts_on = ${m.startsOn}, ends_on = ${m.endsOn}, owner = ${m.owner},
    notes = ${m.notes}, archived_at = ${archivedAt}, updated_at = now() WHERE id = ${c.id} RETURNING *`;
  return { status: 200, body: await campaignSummary(sql, campaignRow(rows[0]!)) };
}

async function setCampaignItems(sql: Sql, ref: string, body: unknown, actor: string, via: Via) {
  const c = await findCampaign(sql, ref);
  if (!c) return notFound;
  const parsed = parseIdList(body);
  if (!parsed.ok) return { status: 400, body: { error: parsed.error } };
  const known = new Set((await sql`SELECT id FROM content_items WHERE id = ANY(${parsed.value.add})`).map((r) => String(r.id)));
  const missing = parsed.value.add.filter((id) => !known.has(id));
  if (missing.length) return { status: 400, body: { error: `not found: ${missing.join(", ")}` } };
  for (const id of parsed.value.add) {
    const added = await sql`INSERT INTO content_campaign_items (campaign_id, item_id, added_by) VALUES (${c.id}, ${id}, ${actor}) ON CONFLICT DO NOTHING RETURNING item_id`;
    if (added[0]) await recordEvent(sql, { itemId: id, actor, via, action: "campaign_added", after: { campaign: c.id } });
  }
  if (parsed.value.remove.length) {
    const removed = await sql`DELETE FROM content_campaign_items WHERE campaign_id = ${c.id} AND item_id = ANY(${parsed.value.remove}) RETURNING item_id`;
    for (const r of removed) await recordEvent(sql, { itemId: String(r.item_id), actor, via, action: "campaign_removed", after: { campaign: c.id } });
  }
  return { status: 200, body: await campaignDetail(sql, c.id) };
}

// ---- Templates -------------------------------------------------------------------

const templateRow = (r: Record<string, unknown>) => ({
  id: String(r.id), name: String(r.name), type: String(r.type), summary: text(r.summary), series: text(r.series), tags: list(r.tags), targets: list(r.targets),
  captions: (typeof r.captions === "string" ? JSON.parse(r.captions) : r.captions ?? {}) as Record<string, { text: string; hashtags: string[]; title?: string | null; altText?: string | null; aiLabel?: boolean }>,
  createdBy: String(r.created_by), createdAt: iso(r.created_at), updatedAt: iso(r.updated_at), archivedAt: iso(r.archived_at),
});

async function findTemplate(sql: Sql, ref: string) {
  const rows = await sql`SELECT * FROM content_templates WHERE id = ${ref.toUpperCase()} LIMIT 1`;
  return rows[0] ? templateRow(rows[0]) : null;
}

async function unknownAccounts(sql: Sql, keys: string[]) {
  if (!keys.length) return [];
  const known = new Set((await sql`SELECT key FROM content_platform_accounts WHERE key = ANY(${keys})`).map((r) => String(r.key)));
  return keys.filter((k) => !known.has(k));
}

async function createTemplate(sql: Sql, body: unknown, actor: string) {
  const parsed = parseTemplate(body, "create");
  if (!parsed.ok) return { status: 400, body: { error: parsed.error } };
  const v = parsed.value;
  const missing = await unknownAccounts(sql, [...new Set([...(v.targets ?? []), ...Object.keys(v.captions ?? {})])]);
  if (missing.length) return { status: 400, body: { error: `unknown platform account(s): ${missing.join(", ")}` } };
  const number = await counter(sql, "content-template");
  const rows = await sql`INSERT INTO content_templates (id, number, name, type, summary, series, tags, targets, captions, created_by)
    VALUES (${`TPL-${number}`}, ${number}, ${v.name!}, ${v.type!}, ${v.summary ?? null}, ${v.series ?? null}, ${v.tags ?? []}, ${v.targets ?? []},
      ${JSON.stringify(v.captions ?? {})}::jsonb, ${actor}) RETURNING *`;
  return { status: 201, body: templateRow(rows[0]!) };
}

async function patchTemplate(sql: Sql, ref: string, body: unknown) {
  const t = await findTemplate(sql, ref);
  if (!t) return notFound;
  const parsed = parseTemplate(body, "patch");
  if (!parsed.ok) return { status: 400, body: { error: parsed.error } };
  const m = { ...t, ...parsed.value };
  const missing = await unknownAccounts(sql, [...new Set([...m.targets, ...Object.keys(m.captions)])]);
  if (missing.length) return { status: 400, body: { error: `unknown platform account(s): ${missing.join(", ")}` } };
  const archivedAt = parsed.value.archived === undefined ? t.archivedAt : parsed.value.archived ? (t.archivedAt ?? new Date().toISOString()) : null;
  const rows = await sql`UPDATE content_templates SET name = ${m.name}, type = ${m.type}, summary = ${m.summary}, series = ${m.series}, tags = ${m.tags},
    targets = ${m.targets}, captions = ${JSON.stringify(m.captions)}::jsonb, archived_at = ${archivedAt}, updated_at = now() WHERE id = ${t.id} RETURNING *`;
  return { status: 200, body: templateRow(rows[0]!) };
}

async function useTemplate(sql: Sql, ref: string, body: unknown, actor: string, via: Via) {
  const t = await findTemplate(sql, ref);
  if (!t) return notFound;
  if (t.archivedAt) return { status: 409, body: { error: "this template is archived" } };
  const draftBody = templateDraft(t, body);
  if (!draftBody.ok) return { status: 400, body: { error: draftBody.error } };
  const parsed = parseContentDraft(draftBody.value, "create");
  if (!parsed.ok) return { status: 400, body: { error: parsed.error } };
  const created = await createItem(sql, parsed.value, actor, via);
  if (created.status !== 201) return created;
  const itemId = (created.body as { item: { id: string } }).item.id;
  // Template captions are a starting draft on a new item; nothing has been approved, so the version stays 1.
  for (const [account, c] of Object.entries(t.captions)) {
    if (!t.targets.includes(account)) continue;
    await sql`INSERT INTO content_captions (item_id, platform_account, text, title, hashtags, alt_text, ai_label, updated_by)
      VALUES (${itemId}, ${account}, ${c.text}, ${c.title ?? null}, ${c.hashtags}, ${c.altText ?? null}, ${c.aiLabel === true}, ${actor}) ON CONFLICT DO NOTHING`;
  }
  await recordEvent(sql, { itemId, actor, via, action: "from_template", after: { template: t.id } });
  return created;
}

export function registerContentPlanningRoutes(app: Hono<{ Bindings: Env }>) {
app.get("/api/content/calendar", (c) => dbJson(c, async (sql) => {
  const range = parseCalendarRange(c.req.query("from") ?? null, c.req.query("to") ?? null);
  return range.ok ? calendar(sql, range.value.from, range.value.to) : { error: range.error };
}));
app.put("/api/content/:id/targets/:account/plan", (c) => agentWrite(c, "content-plan", 120, (sql, agent, body, auth) => planTarget(sql, c.req.param("id"), c.req.param("account"), body, agent, viaOf(auth))));
app.get("/api/content/series", (c) => dbJson(c, (sql) => listSeries(sql, c.req.query("archived") === "true")));
app.post("/api/content/series", (c) => agentWrite(c, "content-series", 60, (sql, agent, body) => createSeries(sql, body, agent)));
app.get("/api/content/series/:id", (c) => dbJson(c, (sql) => seriesDetail(sql, c.req.param("id"))));
app.patch("/api/content/series/:id", (c) => agentWrite(c, "content-series", 60, (sql, _agent, body) => patchSeries(sql, c.req.param("id"), body)));
app.get("/api/content/campaigns", (c) => dbJson(c, async (sql) => {
  const rows = await sql`SELECT * FROM content_campaigns WHERE (${c.req.query("archived") === "true"} OR archived_at IS NULL) ORDER BY coalesce(starts_on, created_at::date) DESC`;
  return { campaigns: await Promise.all(rows.map((r) => campaignSummary(sql, campaignRow(r)))) };
}));
app.post("/api/content/campaigns", (c) => agentWrite(c, "content-campaign", 60, (sql, agent, body) => createCampaign(sql, body, agent)));
app.get("/api/content/campaigns/:id", (c) => dbJson(c, (sql) => campaignDetail(sql, c.req.param("id"))));
app.patch("/api/content/campaigns/:id", (c) => agentWrite(c, "content-campaign", 60, (sql, _agent, body) => patchCampaign(sql, c.req.param("id"), body)));
app.put("/api/content/campaigns/:id/items", (c) => agentWrite(c, "content-campaign", 60, (sql, agent, body, auth) => setCampaignItems(sql, c.req.param("id"), body, agent, viaOf(auth))));
app.get("/api/content/templates", (c) => dbJson(c, async (sql) => {
  const rows = await sql`SELECT * FROM content_templates WHERE (${c.req.query("archived") === "true"} OR archived_at IS NULL) ORDER BY lower(name)`;
  return { templates: rows.map(templateRow) };
}));
app.post("/api/content/templates", (c) => agentWrite(c, "content-template", 60, (sql, agent, body) => createTemplate(sql, body, agent)));
app.patch("/api/content/templates/:id", (c) => agentWrite(c, "content-template", 60, (sql, _agent, body) => patchTemplate(sql, c.req.param("id"), body)));
app.post("/api/content/templates/:id/use", (c) => agentWrite(c, "content-create", 60, (sql, agent, body, auth) => useTemplate(sql, c.req.param("id"), body, agent, viaOf(auth))));
}
