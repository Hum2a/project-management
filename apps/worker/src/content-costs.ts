/**
 * Prompt library, provider registry, costs and budgets (PRJ-1846, epic PRJ-1834).
 *
 * No secrets: a provider stores only the name of the Worker secret holding its
 * key. Free tier only unless Humza approves spend: making a provider paid or
 * raising its budget is refused (403) for agents. Recording a cost is
 * bookkeeping; anything over budget, or spent on a free-only provider, is
 * flagged in the response and on the providers list, never hidden.
 */
import { allowsSpend, budgetStatus, parseCost, parsePrompt, parseProvider, type ProviderPlan } from "@pm/core";
import type { Hono } from "hono";
import { isPerson } from "./content-approvals.ts";
import { loadItem, recordEvent, viaOf } from "./content.ts";
import { num, type Sql, text } from "./db.ts";
import type { Env } from "./env.ts";
import { agentWrite, dbJson } from "./http.ts";

const notFound = { status: 404, body: { error: "not found" } };
const list = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);
const iso = (v: unknown): string | null => (v == null ? null : v instanceof Date ? v.toISOString() : new Date(String(v)).toISOString());
const day = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10);
const SPEND_REFUSED = "Spending needs Humza's approval: only a person signed in to Projects can make a provider paid or give it a budget. Free tier only until then.";

async function counter(sql: Sql, name: string): Promise<number> {
  const rows = await sql`INSERT INTO account_counters (name, value) VALUES (${name}, 1)
    ON CONFLICT (account_id, name) DO UPDATE SET value = account_counters.value + 1 RETURNING value`;
  return num(rows[0]?.value);
}

function monthBounds(now = new Date()) {
  const from = `${now.toISOString().slice(0, 7)}-01`;
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString().slice(0, 10);
  return { from, next };
}

// ---- Prompts -------------------------------------------------------------------

const promptRow = (r: Record<string, unknown>) => ({
  id: String(r.id), title: String(r.title), body: String(r.body), kind: String(r.kind), tags: list(r.tags), characters: list(r.characters),
  series: text(r.series), provider: text(r.provider), model: text(r.model), notes: text(r.notes), version: num(r.version),
  createdBy: String(r.created_by), createdAt: iso(r.created_at), updatedAt: iso(r.updated_at), archivedAt: iso(r.archived_at),
});

async function findPrompt(sql: Sql, ref: string) {
  const rows = await sql`SELECT * FROM content_prompts WHERE id = ${ref.toUpperCase()} LIMIT 1`;
  return rows[0] ? promptRow(rows[0]) : null;
}

async function listPrompts(sql: Sql, q: string | null, kind: string | null, archived: boolean) {
  const like = q ? `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%` : null;
  const rows = await sql`SELECT * FROM content_prompts WHERE (${archived} OR archived_at IS NULL) AND (${kind}::text IS NULL OR kind = ${kind})
    AND (${like}::text IS NULL OR title ILIKE ${like} OR body ILIKE ${like} OR ${q ?? ""} = ANY(tags)) ORDER BY updated_at DESC LIMIT 200`;
  return { prompts: rows.map(promptRow) };
}

async function promptDetail(sql: Sql, ref: string) {
  const p = await findPrompt(sql, ref);
  if (!p) return { error: "not found" };
  const [versions, costs] = await Promise.all([
    sql`SELECT version, body, changed_by, changed_at FROM content_prompt_versions WHERE prompt_id = ${p.id} ORDER BY version DESC LIMIT 50`,
    sql`SELECT coalesce(sum(amount_pence), 0)::int AS total, count(*)::int AS n FROM content_costs WHERE prompt_id = ${p.id}`,
  ]);
  return {
    prompt: p,
    versions: versions.map((r) => ({ version: num(r.version), body: String(r.body), changedBy: String(r.changed_by), changedAt: iso(r.changed_at) })),
    costs: { totalPence: num(costs[0]?.total), entries: num(costs[0]?.n) },
  };
}

async function createPrompt(sql: Sql, body: unknown, actor: string) {
  const parsed = parsePrompt(body, "create");
  if (!parsed.ok) return { status: 400, body: { error: parsed.error } };
  const v = parsed.value;
  const number = await counter(sql, "content-prompt");
  const id = `PRM-${number}`;
  const rows = await sql`INSERT INTO content_prompts (id, number, title, body, kind, tags, characters, series, provider, model, notes, created_by)
    VALUES (${id}, ${number}, ${v.title!}, ${v.body!}, ${v.kind ?? "other"}, ${v.tags ?? []}, ${v.characters ?? []}, ${v.series ?? null},
      ${v.provider ?? null}, ${v.model ?? null}, ${v.notes ?? null}, ${actor}) RETURNING *`;
  await sql`INSERT INTO content_prompt_versions (prompt_id, version, body, changed_by) VALUES (${id}, 1, ${v.body!}, ${actor})`;
  return { status: 201, body: promptRow(rows[0]!) };
}

async function patchPrompt(sql: Sql, ref: string, body: unknown, actor: string) {
  const p = await findPrompt(sql, ref);
  if (!p) return notFound;
  const parsed = parsePrompt(body, "patch");
  if (!parsed.ok) return { status: 400, body: { error: parsed.error } };
  const v = parsed.value;
  const m = { ...p, ...v };
  // A changed body is a new version; the old wording stays in the history.
  const version = v.body !== undefined && v.body !== p.body ? p.version + 1 : p.version;
  const archivedAt = v.archived === undefined ? p.archivedAt : v.archived ? (p.archivedAt ?? new Date().toISOString()) : null;
  const rows = await sql`UPDATE content_prompts SET title = ${m.title}, body = ${m.body}, kind = ${m.kind}, tags = ${m.tags}, characters = ${m.characters},
    series = ${m.series}, provider = ${m.provider}, model = ${m.model}, notes = ${m.notes}, version = ${version}, archived_at = ${archivedAt}, updated_at = now()
    WHERE id = ${p.id} RETURNING *`;
  if (version !== p.version) await sql`INSERT INTO content_prompt_versions (prompt_id, version, body, changed_by) VALUES (${p.id}, ${version}, ${m.body}, ${actor})`;
  return { status: 200, body: promptRow(rows[0]!) };
}

// ---- Providers -----------------------------------------------------------------

const providerRow = (r: Record<string, unknown>) => ({
  key: String(r.key), name: String(r.name), kind: String(r.kind), website: text(r.website), plan: String(r.plan) as ProviderPlan,
  credentialRef: text(r.credential_ref), monthlyBudgetPence: num(r.monthly_budget_pence), spendApprovedBy: text(r.spend_approved_by),
  spendApprovedAt: iso(r.spend_approved_at), notes: text(r.notes), createdBy: String(r.created_by), createdAt: iso(r.created_at),
  updatedAt: iso(r.updated_at), archivedAt: iso(r.archived_at),
});

async function spentThisMonth(sql: Sql, provider?: string): Promise<Map<string, number>> {
  const { from, next } = monthBounds();
  const rows = await sql`SELECT provider, coalesce(sum(amount_pence), 0)::int AS spent FROM content_costs
    WHERE spent_on >= ${from} AND spent_on < ${next} AND (${provider ?? null}::text IS NULL OR provider = ${provider ?? null}) GROUP BY provider`;
  return new Map(rows.map((r) => [String(r.provider), num(r.spent)]));
}

const withBudget = (p: ReturnType<typeof providerRow>, spent: Map<string, number>) => ({
  ...p,
  // The key itself is never sent or stored. This only says which Worker secret to look in.
  credential: p.credentialRef ? `Worker secret ${p.credentialRef}` : "none",
  month: budgetStatus(p.plan, p.monthlyBudgetPence, spent.get(p.key) ?? 0),
});

async function findProvider(sql: Sql, key: string) {
  const rows = await sql`SELECT * FROM content_providers WHERE key = ${key.toLowerCase()} LIMIT 1`;
  return rows[0] ? providerRow(rows[0]) : null;
}

async function listProviders(sql: Sql, archived: boolean) {
  const rows = await sql`SELECT * FROM content_providers WHERE (${archived} OR archived_at IS NULL) ORDER BY lower(name)`;
  const spent = await spentThisMonth(sql);
  return { month: monthBounds().from.slice(0, 7), providers: rows.map((r) => withBudget(providerRow(r), spent)) };
}

async function createProvider(sql: Sql, body: unknown, actor: string, person: boolean) {
  const parsed = parseProvider(body, "create");
  if (!parsed.ok) return { status: 400, body: { error: parsed.error } };
  const v = parsed.value;
  const spend = allowsSpend(null, v);
  if (spend && !person) return { status: 403, body: { error: SPEND_REFUSED } };
  if (await findProvider(sql, v.key!)) return { status: 409, body: { error: `a provider called ${v.key} already exists` } };
  const rows = await sql`INSERT INTO content_providers (key, name, kind, website, plan, credential_ref, monthly_budget_pence, spend_approved_by, spend_approved_at, notes, created_by)
    VALUES (${v.key!}, ${v.name!}, ${v.kind ?? "other"}, ${v.website ?? null}, ${v.plan ?? "free"}, ${v.credentialRef ?? null}, ${v.monthlyBudgetPence ?? 0},
      ${spend ? actor : null}, ${spend ? new Date().toISOString() : null}, ${v.notes ?? null}, ${actor}) RETURNING *`;
  return { status: 201, body: withBudget(providerRow(rows[0]!), new Map()) };
}

async function patchProvider(sql: Sql, key: string, body: unknown, actor: string, person: boolean) {
  const p = await findProvider(sql, key);
  if (!p) return notFound;
  const parsed = parseProvider(body, "patch");
  if (!parsed.ok) return { status: 400, body: { error: parsed.error } };
  const v = parsed.value;
  const spend = allowsSpend(p, v);
  if (spend && !person) return { status: 403, body: { error: SPEND_REFUSED } };
  const m = { ...p, ...v };
  const archivedAt = v.archived === undefined ? p.archivedAt : v.archived ? (p.archivedAt ?? new Date().toISOString()) : null;
  const backToFree = m.plan === "free" && m.monthlyBudgetPence === 0;
  const approvedBy = spend ? actor : backToFree ? null : p.spendApprovedBy;
  const approvedAt = spend ? new Date().toISOString() : backToFree ? null : p.spendApprovedAt;
  const rows = await sql`UPDATE content_providers SET name = ${m.name}, kind = ${m.kind}, website = ${m.website}, plan = ${m.plan}, credential_ref = ${m.credentialRef},
    monthly_budget_pence = ${m.monthlyBudgetPence}, spend_approved_by = ${approvedBy}, spend_approved_at = ${approvedAt}, notes = ${m.notes},
    archived_at = ${archivedAt}, updated_at = now() WHERE key = ${p.key} RETURNING *`;
  return { status: 200, body: withBudget(providerRow(rows[0]!), await spentThisMonth(sql, p.key)) };
}

// ---- Costs ---------------------------------------------------------------------

const costRow = (r: Record<string, unknown>) => ({
  id: String(r.id), provider: String(r.provider), amountPence: num(r.amount_pence), spentOn: day(r.spent_on), itemId: text(r.item_id),
  assetId: text(r.asset_id), promptId: text(r.prompt_id), note: text(r.note), recordedBy: String(r.recorded_by), via: String(r.via), recordedAt: iso(r.recorded_at),
});

async function listCosts(sql: Sql, query: { from?: string; to?: string; provider?: string; item?: string }) {
  const { from: monthFrom } = monthBounds();
  const from = query.from ?? monthFrom;
  const to = query.to ?? new Date().toISOString().slice(0, 10);
  const valid = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`));
  if (!valid(from) || !valid(to)) return { error: "from and to must be dates like 2027-01-31" };
  if (from > to) return { error: "from must be on or before to" };
  if (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`) > 366 * 86_400_000) return { error: "at most a year at a time" };
  const provider = query.provider?.toLowerCase() ?? null;
  const item = query.item?.toUpperCase() ?? null;
  const [rows, assets] = await Promise.all([
    sql`SELECT * FROM content_costs WHERE spent_on >= ${from} AND spent_on <= ${to} AND (${provider}::text IS NULL OR provider = ${provider})
      AND (${item}::text IS NULL OR item_id = ${item}) ORDER BY spent_on DESC, recorded_at DESC LIMIT 500`,
    sql`SELECT coalesce(sum(cost_pence), 0)::int AS total, count(*)::int AS n FROM content_assets
      WHERE cost_pence IS NOT NULL AND created_at >= ${`${from}T00:00:00Z`} AND created_at < ${new Date(Date.parse(`${to}T00:00:00Z`) + 86_400_000).toISOString()}
      AND (${provider}::text IS NULL OR lower(provider) = ${provider}) AND (${item}::text IS NULL OR item_id = ${item})`,
  ]);
  const entries = rows.map(costRow);
  const byProvider = new Map<string, number>();
  const byMonth = new Map<string, number>();
  for (const e of entries) {
    byProvider.set(e.provider, (byProvider.get(e.provider) ?? 0) + e.amountPence);
    byMonth.set(e.spentOn.slice(0, 7), (byMonth.get(e.spentOn.slice(0, 7)) ?? 0) + e.amountPence);
  }
  return {
    from, to, entries, totalPence: entries.reduce((n, e) => n + e.amountPence, 0),
    byProvider: [...byProvider].map(([p, pence]) => ({ provider: p, pence })).sort((a, b) => b.pence - a.pence),
    byMonth: [...byMonth].map(([month, pence]) => ({ month, pence })).sort((a, b) => (a.month < b.month ? -1 : 1)),
    // Costs typed on library assets, shown apart so nothing is counted twice.
    onAssets: { totalPence: num(assets[0]?.total), assets: num(assets[0]?.n) },
  };
}

async function recordCost(sql: Sql, body: unknown, actor: string, via: ReturnType<typeof viaOf>) {
  const parsed = parseCost(body);
  if (!parsed.ok) return { status: 400, body: { error: parsed.error } };
  const v = parsed.value;
  const provider = await findProvider(sql, v.provider);
  if (!provider) return { status: 400, body: { error: `${v.provider} is not in the provider registry: add it first` } };
  if (v.itemId && !(await loadItem(sql, v.itemId))) return { status: 400, body: { error: `${v.itemId} does not exist` } };
  if (v.assetId && !(await sql`SELECT 1 FROM content_assets WHERE id = ${v.assetId}`)[0]) return { status: 400, body: { error: `${v.assetId} does not exist` } };
  if (v.promptId && !(await findPrompt(sql, v.promptId))) return { status: 400, body: { error: `${v.promptId} does not exist` } };
  const rows = await sql`INSERT INTO content_costs (provider, amount_pence, spent_on, item_id, asset_id, prompt_id, note, recorded_by, via)
    VALUES (${provider.key}, ${v.amountPence}, ${v.spentOn}, ${v.itemId}, ${v.assetId}, ${v.promptId}, ${v.note}, ${actor}, ${via}) RETURNING *`;
  const month = budgetStatus(provider.plan, provider.monthlyBudgetPence, (await spentThisMonth(sql, provider.key)).get(provider.key) ?? 0);
  if (v.itemId) await recordEvent(sql, { itemId: v.itemId, actor, via, action: "cost_recorded", after: { provider: provider.key, amountPence: v.amountPence, over: month.over } });
  return { status: 201, body: { cost: costRow(rows[0]!), month } };
}

export function registerContentCostRoutes(app: Hono<{ Bindings: Env }>) {
app.get("/api/content/prompts", (c) => dbJson(c, (sql) => listPrompts(sql, c.req.query("q")?.trim() || null, c.req.query("kind") || null, c.req.query("archived") === "true")));
app.post("/api/content/prompts", (c) => agentWrite(c, "content-prompt", 60, (sql, agent, body) => createPrompt(sql, body, agent)));
app.get("/api/content/prompts/:id", (c) => dbJson(c, (sql) => promptDetail(sql, c.req.param("id"))));
app.patch("/api/content/prompts/:id", (c) => agentWrite(c, "content-prompt", 60, (sql, agent, body) => patchPrompt(sql, c.req.param("id"), body, agent)));
app.get("/api/content/providers", (c) => dbJson(c, (sql) => listProviders(sql, c.req.query("archived") === "true")));
app.post("/api/content/providers", (c) => agentWrite(c, "content-provider", 30, (sql, agent, body, auth) => createProvider(sql, body, agent, isPerson(auth))));
app.patch("/api/content/providers/:key", (c) => agentWrite(c, "content-provider", 30, (sql, agent, body, auth) => patchProvider(sql, c.req.param("key"), body, agent, isPerson(auth))));
app.get("/api/content/costs", (c) => dbJson(c, (sql) => listCosts(sql, { from: c.req.query("from"), to: c.req.query("to"), provider: c.req.query("provider"), item: c.req.query("item") })));
app.post("/api/content/costs", (c) => agentWrite(c, "content-cost", 120, (sql, agent, body, auth) => recordCost(sql, body, agent, viaOf(auth))));
}
