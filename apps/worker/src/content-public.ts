/**
 * Published videos for public sites (PRJ-1849), such as moonpost.humza.website.
 *
 * No sign-in, read-only, cached for five minutes. Only items with a recorded
 * post appear, and every recorded post was approved for that exact version.
 * Words any platform account keeps out of public text (forbiddenWords) are
 * removed from titles and series. The data is the owner's account.
 */
import { publicVideo, type PublicPostInput } from "@pm/core";
import type { Hono } from "hono";
import { OWNER_ACCOUNT, withAccount } from "./account-scope.ts";
import { accountRow } from "./content.ts";
import { getSql, text } from "./db.ts";
import type { Env } from "./env.ts";
import { limited, serverError } from "./http.ts";

export function registerContentPublicRoutes(app: Hono<{ Bindings: Env }>) {
app.get("/api/public/content/videos", async (c) => {
  if (await limited(c.req.raw, c.env, "public-content", 60)) return c.json({ error: "rate limited" }, 429);
  if (!c.env.DATABASE_URL) return c.json({ error: "database not configured" }, 503);
  const handle = (c.req.query("account") ?? "").trim().replace(/^@+/, "").toLowerCase() || null;
  const series = (c.req.query("series") ?? "").trim() || null;
  try {
    const body = await withAccount(OWNER_ACCOUNT, async () => {
      const sql = getSql(c.env.DATABASE_URL!);
      const accounts = (await sql`SELECT * FROM content_platform_accounts`).map(accountRow);
      const forbidden = [...new Set(accounts.flatMap((a) => a.rules.forbiddenWords))];
      const rows = await sql`SELECT i.id, i.title, i.type, i.series, p.post_url, p.posted_at, a.platform, a.handle, a.key
        FROM content_publications p
        JOIN content_items i ON i.id = p.item_id
        JOIN content_platform_accounts a ON a.key = p.platform_account
        WHERE i.archived_at IS NULL
          AND (${handle}::text IS NULL OR lower(a.handle) = ${handle} OR lower(a.key) = ${handle})
          AND (${series}::text IS NULL OR lower(i.series) = lower(${series}))
        ORDER BY p.posted_at DESC LIMIT 500`;
      const byItem = new Map<string, { id: string; title: string; type: string; series: string | null; posts: PublicPostInput[] }>();
      for (const r of rows) {
        const id = String(r.id);
        const entry = byItem.get(id) ?? { id, title: String(r.title), type: String(r.type), series: text(r.series), posts: [] };
        if (!entry.posts.some((p) => p.postUrl === String(r.post_url))) {
          entry.posts.push({ platform: String(r.platform), handle: String(r.handle), postUrl: String(r.post_url), postedAt: r.posted_at ? new Date(String(r.posted_at)).toISOString() : null });
        }
        byItem.set(id, entry);
      }
      const videos = [...byItem.values()].map((v) => publicVideo(v, forbidden));
      return { videos, count: videos.length };
    });
    c.header("cache-control", "public, max-age=300");
    return c.json(body);
  } catch (error) {
    return serverError(c, error);
  }
});
}
