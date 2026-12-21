import type { Route } from "@playwright/test";
import { campaignProgress, parseCampaign, parseSeries, parseTemplate } from "@pm/core";

/** Canned calendar, series, campaigns and templates (PRJ-1842) for e2e. */
const now = "2026-12-21T12:00:00.000Z";
export interface PlanningState {
  series: Record<string, unknown>[]; campaigns: (Record<string, unknown> & { id: string; items: string[] })[]; templates: Record<string, unknown>[]; next: number; createdFromTemplate: number;
}
export function newPlanningState(): PlanningState {
  return {
    series: [{ id: "SER-1", name: "Bounce Reels", description: null, cadenceDays: 7, defaultType: "reel", defaultTargets: ["instagram-bounceyballer"], owner: "humza", characters: [],
      itemCount: 2, publishedCount: 1, lastPostedAt: "2026-12-10T10:00:00.000Z", nextDueOn: "2026-12-17", overdue: true, daysLate: 4, createdBy: "humza", createdAt: now, updatedAt: now, archivedAt: null }],
    campaigns: [], templates: [], next: 1, createdFromTemplate: 0,
  };
}
const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

export function fulfillPlanning(route: Route, path: string, state: PlanningState, items: { id: string; title: string; stage: string }[]): Promise<void> | null {
  const method = route.request().method();
  const body = () => JSON.parse(route.request().postData() ?? "{}") as Record<string, unknown>;
  if (path === "/api/content/calendar") {
    const url = new URL(route.request().url());
    const from = url.searchParams.get("from") ?? "2026-12-01";
    const d = (n: number) => `${from.slice(0, 8)}${String(n).padStart(2, "0")}`;
    return json(route, { from, to: url.searchParams.get("to") ?? from, entries: [
      { date: d(3), at: `${d(3)}T09:00:00.000Z`, kind: "posted", itemId: "CNT-1", title: "Moonlit ruins duel", platformAccount: "instagram-bounceyballer", stage: "published", series: "Bounce Reels", url: "https://www.instagram.com/reel/abc/" },
      { date: d(12), at: null, kind: "due", itemId: "CNT-2", title: "Bounce reel 12", platformAccount: null, stage: "review", series: "Bounce Reels", url: null },
      { date: d(12), at: `${d(12)}T18:00:00.000Z`, kind: "planned", itemId: "CNT-2", title: "Bounce reel 12", platformAccount: "instagram-bounceyballer", stage: "review", series: "Bounce Reels", url: null },
      { date: d(17), at: null, kind: "series_due", itemId: null, title: "Bounce Reels: next one due", platformAccount: null, stage: null, series: "Bounce Reels", url: null },
    ] });
  }
  if (path === "/api/content/series") {
    if (method === "GET") return json(route, { series: state.series });
    const p = parseSeries(body(), "create");
    if (!p.ok) return json(route, { error: p.error }, 400);
    const s = { id: `SER-${state.series.length + 1}`, description: null, defaultType: null, defaultTargets: [], owner: null, characters: [], cadenceDays: null, ...p.value,
      itemCount: 0, publishedCount: 0, lastPostedAt: null, nextDueOn: p.value.cadenceDays ? "2026-12-21" : null, overdue: false, daysLate: 0, createdBy: "humza", createdAt: now, updatedAt: now, archivedAt: null };
    state.series.push(s);
    return json(route, s, 201);
  }
  const summary = (c: PlanningState["campaigns"][number]) => {
    const { items: ids, ...rest } = c;
    return { ...rest, progress: campaignProgress(ids.map((id) => items.find((i) => i.id === id)?.stage ?? "idea")) };
  };
  if (path === "/api/content/campaigns") {
    if (method === "GET") return json(route, { campaigns: state.campaigns.map(summary) });
    const p = parseCampaign(body(), "create");
    if (!p.ok) return json(route, { error: p.error }, 400);
    const c = { id: `CMP-${state.campaigns.length + 1}`, goal: null, startsOn: null, endsOn: null, owner: null, notes: null, ...p.value, createdBy: "humza", createdAt: now, updatedAt: now, archivedAt: null, items: [] as string[] };
    state.campaigns.push(c as PlanningState["campaigns"][number]);
    return json(route, summary(c as PlanningState["campaigns"][number]), 201);
  }
  const camp = path.match(/^\/api\/content\/campaigns\/([^/]+)(\/items)?$/);
  if (camp) {
    const probe = { id: "CMP-0", name: "Probe", goal: null, startsOn: null, endsOn: null, owner: null, notes: null, createdBy: "humza", createdAt: now, updatedAt: now, archivedAt: null, items: [] as string[] };
    const c = state.campaigns.find((x) => x.id === decodeURIComponent(camp[1]!)) ?? (camp[1] === ":id" ? (state.campaigns[0] ?? probe) : undefined);
    if (!c) return json(route, { error: "not found" }, 404);
    if (camp[2] && method === "PUT") {
      const b = body() as { add?: string[]; remove?: string[] };
      for (const raw of b.add ?? []) {
        const id = raw.toUpperCase();
        if (!items.some((i) => i.id === id)) return json(route, { error: `not found: ${id}` }, 400);
        if (!c.items.includes(id)) c.items.push(id);
      }
      c.items = c.items.filter((id) => !(b.remove ?? []).map((x) => x.toUpperCase()).includes(id));
    }
    return json(route, { campaign: summary(c), items: c.items.map((id) => { const i = items.find((x) => x.id === id)!; return { id, title: i.title, type: "reel", stage: i.stage, dueAt: null, posts: [] }; }) });
  }
  if (path === "/api/content/templates") {
    if (method === "GET") return json(route, { templates: state.templates });
    const p = parseTemplate(body(), "create");
    if (!p.ok) return json(route, { error: p.error }, 400);
    const t = { id: `TPL-${state.templates.length + 1}`, summary: null, series: null, tags: [], targets: [], captions: {}, ...p.value, createdBy: "humza", createdAt: now, updatedAt: now, archivedAt: null };
    state.templates.push(t);
    return json(route, t, 201);
  }
  const use = path.match(/^\/api\/content\/templates\/([^/]+)\/use$/);
  if (use && method === "POST") {
    state.createdFromTemplate += 1;
    return json(route, { item: { id: "CNT-2" } }, 201);
  }
  if (/^\/api\/content\/templates\/[^/]+$/.test(path) && method === "PATCH") return json(route, state.templates[0] ?? { error: "not found" }, state.templates[0] ? 200 : 404);
  if (/^\/api\/content\/series\/[^/]+$/.test(path)) return json(route, { series: state.series[0], items: [] });
  if (/^\/api\/content\/[^/]+\/targets\/[^/]+\/plan$/.test(path)) return json(route, { itemId: "CNT-2", platformAccount: "instagram-bounceyballer", plannedAt: body().plannedAt ?? null, publishState: "planned", note: "Planning is not approval." });
  return null;
}
