import type { Route } from "@playwright/test";
import { allowsSpend, budgetStatus, parseCost, parsePrompt, parseProvider, type ProviderPlan } from "@pm/core";

/** Canned prompts, providers and costs (PRJ-1846) for e2e. The browser here acts as an agent, so spend is refused like the real API. */
const now = "2026-12-21T12:00:00.000Z";
type Provider = Record<string, unknown> & { key: string; plan: ProviderPlan; monthlyBudgetPence: number };
export interface CostsState { prompts: (Record<string, unknown> & { id: string; body: string; version: number; history: string[] })[]; providers: Provider[]; costs: (Record<string, unknown> & { provider: string; amountPence: number })[] }
export function newCostsState(): CostsState {
  return {
    prompts: [{ id: "PRM-1", title: "Moonlit duel, wide", body: "Two rivals duel on moonlit ruins, wide shot", kind: "video", tags: ["duel"], characters: [], series: "Bounce Reels",
      provider: "kling", model: null, notes: null, version: 2, history: ["Two rivals duel on moonlit ruins, wide shot", "Two rivals duel at night"], createdBy: "humza", createdAt: now, updatedAt: now, archivedAt: null }],
    providers: [{ key: "kling", name: "Kling", kind: "video", website: "https://klingai.com/", plan: "free", credentialRef: "KLING_API_KEY", monthlyBudgetPence: 0,
      spendApprovedBy: null, spendApprovedAt: null, notes: null, createdBy: "humza", createdAt: now, updatedAt: now, archivedAt: null }],
    costs: [],
  };
}
const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
const SPEND = "Spending needs Humza's approval: only a person signed in to Projects can make a provider paid or give it a budget. Free tier only until then.";

export function fulfillCosts(route: Route, path: string, state: CostsState): Promise<void> | null {
  const method = route.request().method();
  const body = () => JSON.parse(route.request().postData() ?? "{}") as Record<string, unknown>;
  const spent = (key: string) => state.costs.filter((c) => c.provider === key).reduce((n, c) => n + c.amountPence, 0);
  const view = (p: Provider) => ({ ...p, credential: p.credentialRef ? `Worker secret ${String(p.credentialRef)}` : "none", month: budgetStatus(p.plan, p.monthlyBudgetPence, spent(p.key)) });
  const promptView = ({ history: _h, ...p }: CostsState["prompts"][number]) => p;
  if (path === "/api/content/prompts") {
    if (method === "GET") {
      const q = new URL(route.request().url()).searchParams.get("q")?.toLowerCase() ?? "";
      return json(route, { prompts: state.prompts.filter((p) => !q || `${String(p.title)} ${p.body} ${(p.tags as string[]).join(" ")}`.toLowerCase().includes(q)).map(promptView) });
    }
    const v = parsePrompt(body(), "create");
    if (!v.ok) return json(route, { error: v.error }, 400);
    const p = { id: `PRM-${state.prompts.length + 1}`, tags: [], characters: [], series: null, provider: null, model: null, notes: null, ...v.value, version: 1, history: [v.value.body!],
      createdBy: "humza", createdAt: now, updatedAt: now, archivedAt: null } as CostsState["prompts"][number];
    state.prompts.unshift(p);
    return json(route, promptView(p), 201);
  }
  const pm = path.match(/^\/api\/content\/prompts\/([^/]+)$/);
  if (pm) {
    const p = state.prompts.find((x) => x.id === decodeURIComponent(pm[1]!)) ?? (pm[1] === ":id" ? state.prompts[0] : undefined);
    if (!p) return json(route, { error: "not found" }, 404);
    if (method === "PATCH") {
      const v = parsePrompt(body(), "patch");
      if (!v.ok) return json(route, { error: v.error }, 400);
      if (v.value.body && v.value.body !== p.body) { p.version += 1; p.history.unshift(v.value.body); }
      Object.assign(p, v.value);
      if (v.value.archived) state.prompts.splice(state.prompts.indexOf(p), 1);
      return json(route, promptView(p));
    }
    const mine = state.costs.filter((c) => c.promptId === p.id);
    return json(route, { prompt: promptView(p), versions: p.history.map((b, i) => ({ version: p.version - i, body: b, changedBy: "humza", changedAt: now })),
      costs: { totalPence: mine.reduce((n, c) => n + c.amountPence, 0), entries: mine.length } });
  }
  if (path === "/api/content/providers") {
    if (method === "GET") return json(route, { month: "2026-12", providers: state.providers.map(view) });
    const v = parseProvider(body(), "create");
    if (!v.ok) return json(route, { error: v.error }, 400);
    if (allowsSpend(null, v.value)) return json(route, { error: SPEND }, 403);
    if (state.providers.some((p) => p.key === v.value.key)) return json(route, { error: "exists" }, 409);
    const p = { kind: "other", website: null, credentialRef: null, notes: null, ...v.value, plan: "free", monthlyBudgetPence: 0, spendApprovedBy: null, spendApprovedAt: null,
      createdBy: "humza", createdAt: now, updatedAt: now, archivedAt: null } as Provider;
    state.providers.push(p);
    return json(route, view(p), 201);
  }
  const pv = path.match(/^\/api\/content\/providers\/([^/]+)$/);
  if (pv) {
    const p = state.providers.find((x) => x.key === decodeURIComponent(pv[1]!)) ?? (pv[1] === ":id" ? state.providers[0] : undefined);
    if (!p) return json(route, { error: "not found" }, 404);
    const v = parseProvider(body(), "patch");
    if (!v.ok) return json(route, { error: v.error }, 400);
    if (allowsSpend(p, v.value)) return json(route, { error: SPEND }, 403);
    Object.assign(p, v.value);
    return json(route, view(p));
  }
  if (path === "/api/content/costs") {
    if (method === "GET") {
      const by = new Map<string, number>();
      for (const c of state.costs) by.set(c.provider, (by.get(c.provider) ?? 0) + c.amountPence);
      return json(route, { from: "2026-12-01", to: "2026-12-21", entries: state.costs, totalPence: state.costs.reduce((n, c) => n + c.amountPence, 0),
        byProvider: [...by].map(([provider, pence]) => ({ provider, pence })), byMonth: [], onAssets: { totalPence: 0, assets: 0 } });
    }
    const v = parseCost(body(), "2026-12-21");
    if (!v.ok) return json(route, { error: v.error }, 400);
    const p = state.providers.find((x) => x.key === v.value.provider);
    if (!p) return json(route, { error: "unknown provider" }, 400);
    const cost = { id: `cost-${state.costs.length + 1}`, ...v.value, recordedBy: "claude", via: "ui", recordedAt: now };
    state.costs.unshift(cost);
    return json(route, { cost, month: budgetStatus(p.plan, p.monthlyBudgetPence, spent(p.key)) }, 201);
  }
  return null;
}
