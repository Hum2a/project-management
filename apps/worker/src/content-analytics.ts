/**
 * Analytics (PRJ-1847, epic PRJ-1834): numbers per post, typed in by hand.
 *
 * No scraping and no platform automation. A snapshot can only be recorded for
 * a platform once the post itself is recorded, so every number belongs to a
 * real, approved post. One snapshot per post per day.
 */
import { engagementRate, groupMetrics, latestSnapshots, parseAnalyticsRange, parseMetrics, totalMetrics, type Snapshot } from "@pm/core";
import type { Hono } from "hono";
import { loadItem, recordEvent, viaOf } from "./content.ts";
import { type Sql, text } from "./db.ts";
import type { Env } from "./env.ts";
import { agentWrite, dbJson } from "./http.ts";

const n = (v: unknown): number | null => (v == null ? null : Number(v));
const iso = (v: unknown): string | null => (v == null ? null : v instanceof Date ? v.toISOString() : new Date(String(v)).toISOString());
const day = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10);

const snapshotRow = (r: Record<string, unknown>) => {
  const s = {
    itemId: String(r.item_id), platformAccount: String(r.platform_account), capturedOn: day(r.captured_on),
    views: n(r.views), likes: n(r.likes), comments: n(r.comments), shares: n(r.shares), saves: n(r.saves),
    followersGained: n(r.followers_gained), watchSeconds: n(r.watch_seconds), note: text(r.note), recordedBy: String(r.recorded_by), recordedAt: iso(r.recorded_at),
  };
  return { ...s, engagementRate: engagementRate(s) };
};

async function recordMetrics(sql: Sql, ref: string, account: string, body: unknown, actor: string, via: ReturnType<typeof viaOf>) {
  const item = await loadItem(sql, ref);
  if (!item) return { status: 404, body: { error: "not found" } };
  const parsed = parseMetrics(body);
  if (!parsed.ok) return { status: 400, body: { error: parsed.error } };
  const posted = await sql`SELECT 1 FROM content_publications WHERE item_id = ${item.id} AND platform_account = ${account} LIMIT 1`;
  if (!posted[0]) return { status: 409, body: { error: `no post is recorded for ${item.id} on ${account}: record the post first, then its numbers` } };
  const v = parsed.value;
  const rows = await sql`INSERT INTO content_metrics (item_id, platform_account, captured_on, views, likes, comments, shares, saves, followers_gained, watch_seconds, note, recorded_by, via)
    VALUES (${item.id}, ${account}, ${v.capturedOn}, ${v.views}, ${v.likes}, ${v.comments}, ${v.shares}, ${v.saves}, ${v.followersGained}, ${v.watchSeconds}, ${v.note}, ${actor}, ${via})
    ON CONFLICT (account_id, item_id, platform_account, captured_on) DO UPDATE SET views = EXCLUDED.views, likes = EXCLUDED.likes, comments = EXCLUDED.comments,
      shares = EXCLUDED.shares, saves = EXCLUDED.saves, followers_gained = EXCLUDED.followers_gained, watch_seconds = EXCLUDED.watch_seconds, note = EXCLUDED.note,
      recorded_by = EXCLUDED.recorded_by, via = EXCLUDED.via, recorded_at = now()
    RETURNING *`;
  await recordEvent(sql, { itemId: item.id, platformAccount: account, actor, via, action: "metrics_recorded", after: { capturedOn: v.capturedOn, views: v.views } });
  return { status: 200, body: snapshotRow(rows[0]!) };
}

async function itemAnalytics(sql: Sql, ref: string) {
  const item = await loadItem(sql, ref);
  if (!item) return { error: "not found" };
  const [posts, snaps] = await Promise.all([
    sql`SELECT DISTINCT ON (platform_account) platform_account, post_url, posted_at FROM content_publications WHERE item_id = ${item.id} ORDER BY platform_account, posted_at DESC`,
    sql`SELECT * FROM content_metrics WHERE item_id = ${item.id} ORDER BY captured_on DESC LIMIT 500`,
  ]);
  const all = snaps.map(snapshotRow);
  const platforms = posts.map((p) => {
    const history = all.filter((s) => s.platformAccount === String(p.platform_account));
    return { platformAccount: String(p.platform_account), postUrl: String(p.post_url), postedAt: iso(p.posted_at), latest: history[0] ?? null, history };
  });
  return { item: { id: item.id, title: item.title, type: item.type, series: item.series, stage: item.stage },
    platforms, totals: totalMetrics(platforms.map((p) => p.latest).filter((s): s is NonNullable<typeof s> => Boolean(s))) };
}

async function overview(sql: Sql, from: string, to: string) {
  const end = new Date(Date.parse(`${to}T00:00:00Z`) + 86_400_000).toISOString();
  const posts = await sql`SELECT DISTINCT ON (p.item_id, p.platform_account) p.item_id, p.platform_account, p.post_url, p.posted_at, i.title, i.type, i.series, a.platform
    FROM content_publications p JOIN content_items i ON i.account_id = p.account_id AND i.id = p.item_id
    LEFT JOIN content_platform_accounts a ON a.account_id = p.account_id AND a.key = p.platform_account
    WHERE p.posted_at >= ${`${from}T00:00:00Z`} AND p.posted_at < ${end} ORDER BY p.item_id, p.platform_account, p.posted_at DESC`;
  const ids = [...new Set(posts.map((p) => String(p.item_id)))];
  const snaps = ids.length ? (await sql`SELECT * FROM content_metrics WHERE item_id = ANY(${ids})`).map(snapshotRow) : [];
  const latest = new Map(latestSnapshots(snaps as (Snapshot & ReturnType<typeof snapshotRow>)[]).map((s) => [`${s.itemId}\u0000${s.platformAccount}`, s]));
  const rows = posts.map((p) => {
    const s = latest.get(`${String(p.item_id)}\u0000${String(p.platform_account)}`) ?? null;
    return { itemId: String(p.item_id), title: String(p.title), type: String(p.type), series: text(p.series), platformAccount: String(p.platform_account),
      platform: text(p.platform) ?? "other", postUrl: String(p.post_url), postedAt: iso(p.posted_at), latest: s };
  });
  const measured = rows.filter((r) => r.latest).map((r) => ({ ...r.latest!, platform: r.platform, series: r.series, type: r.type }));
  return {
    from, to, posts: rows.length, measured: measured.length, totals: totalMetrics(measured),
    byPlatform: groupMetrics(measured, (r) => r.platform), bySeries: groupMetrics(measured, (r) => r.series), byType: groupMetrics(measured, (r) => r.type),
    top: rows.filter((r) => r.latest?.views != null).sort((a, b) => (b.latest!.views ?? 0) - (a.latest!.views ?? 0)).slice(0, 10),
    // Posts with no numbers yet: someone should read them off the platform's own dashboard.
    needsNumbers: rows.filter((r) => !r.latest).map(({ latest: _l, ...r }) => r),
  };
}

export function registerContentAnalyticsRoutes(app: Hono<{ Bindings: Env }>) {
app.get("/api/content/analytics", (c) => dbJson(c, async (sql) => {
  const range = parseAnalyticsRange(c.req.query("from") ?? null, c.req.query("to") ?? null);
  return range.ok ? overview(sql, range.value.from, range.value.to) : { error: range.error };
}));
app.get("/api/content/:id/analytics", (c) => dbJson(c, (sql) => itemAnalytics(sql, c.req.param("id"))));
app.put("/api/content/:id/metrics/:account", (c) => agentWrite(c, "content-metrics", 120, (sql, agent, body, auth) => recordMetrics(sql, c.req.param("id"), c.req.param("account"), body, agent, viaOf(auth))));
}
