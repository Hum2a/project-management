import type { Route } from "@playwright/test";
import { engagementRate, groupMetrics, parseMetrics, totalMetrics } from "@pm/core";

/** Canned analytics (PRJ-1847) for e2e: two posts, one with numbers. */
type Snap = Record<string, unknown> & { itemId: string; platformAccount: string; views: number | null; likes: number | null; engagementRate: number | null };
export interface AnalyticsState { snapshots: Snap[] }
const posts = [
  { itemId: "CNT-1", title: "Moonlit ruins duel", type: "reel", series: "Bounce Reels", platformAccount: "instagram-bounceyballer", platform: "instagram", postUrl: "https://www.instagram.com/reel/abc/", postedAt: "2026-12-03T09:00:00.000Z" },
  { itemId: "CNT-2", title: "Bounce reel 12", type: "reel", series: "Bounce Reels", platformAccount: "instagram-bounceyballer", platform: "instagram", postUrl: "https://www.instagram.com/reel/def/", postedAt: "2026-12-12T18:00:00.000Z" },
];
const blank = { comments: null, shares: null, saves: null, followersGained: null, watchSeconds: null, note: null, recordedBy: "humza", recordedAt: "2026-12-20T09:00:00.000Z" };
export function newAnalyticsState(): AnalyticsState {
  return { snapshots: [{ ...blank, itemId: "CNT-1", platformAccount: "instagram-bounceyballer", capturedOn: "2026-12-20", views: 4200, likes: 310, engagementRate: engagementRate({ views: 4200, likes: 310 }) }] };
}
const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

export function fulfillAnalytics(route: Route, path: string, state: AnalyticsState): Promise<void> | null {
  if (path === "/api/content/analytics") {
    const url = new URL(route.request().url());
    const rows = posts.map((p) => ({ ...p, latest: state.snapshots.find((s) => s.itemId === p.itemId && s.platformAccount === p.platformAccount) ?? null }));
    const measured = rows.filter((r) => r.latest).map((r) => ({ ...r.latest!, platform: r.platform, series: r.series, type: r.type }));
    return json(route, { from: url.searchParams.get("from"), to: url.searchParams.get("to"), posts: rows.length, measured: measured.length, totals: totalMetrics(measured as never[]),
      byPlatform: groupMetrics(measured as never[], (r: { platform: string }) => r.platform), bySeries: groupMetrics(measured as never[], (r: { series: string }) => r.series),
      byType: groupMetrics(measured as never[], (r: { type: string }) => r.type), top: rows.filter((r) => r.latest), needsNumbers: rows.filter((r) => !r.latest).map(({ latest: _l, ...r }) => r) });
  }
  const m = path.match(/^\/api\/content\/([^/]+)\/metrics\/([^/]+)$/);
  if (m && route.request().method() === "PUT") {
    const v = parseMetrics(JSON.parse(route.request().postData() ?? "{}"), "2026-12-21");
    if (!v.ok) return json(route, { error: v.error }, 400);
    const post = posts.find((p) => p.itemId === decodeURIComponent(m[1]!) && p.platformAccount === decodeURIComponent(m[2]!)) ?? (m[1] === ":id" ? posts[0] : undefined);
    if (!post) return json(route, { error: "no post is recorded for that platform: record the post first, then its numbers" }, 409);
    const snap = { ...blank, ...v.value, itemId: post.itemId, platformAccount: post.platformAccount, engagementRate: engagementRate(v.value) } as Snap;
    state.snapshots = [snap, ...state.snapshots.filter((s) => !(s.itemId === snap.itemId && s.platformAccount === snap.platformAccount))];
    return json(route, snap);
  }
  return null;
}
