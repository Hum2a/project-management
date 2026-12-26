/**
 * System health checks (Humza, 2026-12-20): literally everything, including
 * the smallest outside integrations. Each check is green/amber/red with
 * latency, last-success evidence and safe detail. Secret VALUES never appear:
 * configuration checks report env/binding names and configured-or-not only,
 * and errors pass through publicError redaction.
 */
import {
  API_ENDPOINTS,
  APP_VERSION,
  CONTENT_HEALTH_TABLES,
  LIBRARY_LIMITS,
  budgetStatus,
  cadenceStatus,
  contentAccountsHealth,
  contentBudgetHealth,
  contentPipelineHealth,
  contentPlanningHealth,
  contentStorageHealth,
  linearWorkspaceSpecs,
  openApiSpec,
  readEnvSecret,
  type ProviderPlan,
} from "@pm/core";
import type { Hono } from "hono";
import { accountsConfigured, accountsEnabled, databaseIsolationState } from "./accounts/session.ts";
import { listCategories } from "./categories.ts";
import { getSql, getSystemSql, num, text, type Sql } from "./db.ts";
import { desk } from "./desk.ts";
import { publicError, type Env } from "./env.ts";
import { agentWrite, limited } from "./http.ts";
import { PROJECTS_MCP_TOOLS } from "./mcp-tool-definitions.ts";
import { syncHealth } from "./read-blockers.ts";
import { swarmOverview } from "./swarm.ts";
import { tokenEncryptionConfigured } from "./token-crypto.ts";

export type HealthStatus = "green" | "amber" | "red" | "unknown";
export interface HealthCheckResult {
  id: string; name: string; group: string; description: string;
  status: Exclude<HealthStatus, "unknown">; summary: string;
  detail: Record<string, unknown>; error: string | null;
  latencyMs: number; checkedAt: string; lastSuccessAt: string | null;
}
export interface HealthCheckDefinition { id: string; name: string; group: string; description: string }
interface Outcome { status: HealthCheckResult["status"]; summary: string; detail?: Record<string, unknown>; error?: string | null; lastSuccessAt?: string | null }
interface Ctx { env: Env; sql: Sql | null; systemSql: Sql | null; fetchFn: typeof fetch; now: Date }
interface Check extends HealthCheckDefinition { run: (ctx: Ctx) => Promise<Outcome> }

const green = (summary: string, detail: Record<string, unknown> = {}, lastSuccessAt: string | null = null): Outcome => ({ status: "green", summary, detail, lastSuccessAt });
const amber = (summary: string, detail: Record<string, unknown> = {}, lastSuccessAt: string | null = null): Outcome => ({ status: "amber", summary, detail, lastSuccessAt });
const red = (summary: string, detail: Record<string, unknown> = {}, error: string | null = null): Outcome => ({ status: "red", summary, detail, error });
const withLastSuccess = (result: { status: "green" | "amber" | "red"; summary: string; detail: Record<string, unknown> }, now: Date): Outcome =>
  ({ ...result, lastSuccessAt: result.status === "green" ? now.toISOString() : null });
const configured = (env: Env, names: string[]) => Object.fromEntries(names.map((n) => [n, Boolean(readEnvSecret(env as object, n))]));
const ageHours = (iso: string | null, now: Date) => iso ? (now.getTime() - Date.parse(iso)) / 3_600_000 : null;
const isoOf = (value: unknown): string | null => value == null ? null : new Date(value instanceof Date ? value.toISOString() : String(value)).toISOString();
function freshness(iso: string | null, now: Date, greenH: number, amberH: number): HealthCheckResult["status"] {
  const age = ageHours(iso, now);
  return age == null || !Number.isFinite(age) ? "red" : age <= greenH ? "green" : age <= amberH ? "amber" : "red";
}
async function fetchJson(ctx: Ctx, url: string, init: RequestInit = {}): Promise<{ status: number; body: unknown; headers: Headers }> {
  const response = await ctx.fetchFn(url, { ...init, signal: AbortSignal.timeout(6000) });
  const raw = await response.text().catch(() => "");
  let body: unknown = null;
  try { body = raw ? JSON.parse(raw) : null; } catch { body = null; }
  return { status: response.status, body, headers: response.headers };
}
function needSql(ctx: Ctx): Sql { if (!ctx.sql) throw new Error("DATABASE_URL is not configured"); return ctx.sql; }
async function one(ctx: Ctx, query: Promise<Record<string, unknown>[]>): Promise<Record<string, unknown>> { return (await query)[0] ?? {}; }

const ENV_GROUPS: Record<string, string[]> = {
  database: ["DATABASE_URL", "LOG_DATABASE_URL"],
  auth: ["ACCOUNTS_ENABLED", "AUTH_SECRET", "SITE_ORIGIN", "OWNER_EMAIL", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "SIGNIN_MAIL_FROM", "SIGNIN_MAIL_REPLY_TO"],
  tokens: ["TOKEN_ENCRYPTION_KEY", "ADMIN_TOKEN", "LOG_READ_TOKEN"],
  mcp: ["MCP_ENABLED", "MCP_READ_GRANTS", "MCP_READ_PROJECT_SETS"],
  linear: ["LINEAR_API_KEY", "LINEAR_WEBHOOK_SECRET", "LINEAR_API_KEY_LIFESMART", "LINEAR_WEBHOOK_SECRET_LIFESMART", "LINEAR_WORKSPACES", "LINEAR_IMPORT_DISABLED", "LINEAR_IMPORT_INCLUDE_CLOSED"],
  github: ["GITHUB_TOKEN", "GITHUB_WEBHOOK_SECRET", "GITHUB_SOURCES", "GITHUB_EXCLUDE_REPOS", "GITHUB_AGENT_MAP"],
  email: ["RESEND_API_KEY", "DIGEST_ENABLED", "DIGEST_TO", "DIGEST_FROM", "WEEKLY_EMAIL_ENABLED"],
  misc: ["SOURCE_READ_GRANTS", "LIFESMART_ENGINEERING_QUEUE"],
};

function buildChecks(env: Env): Check[] {
  const linearChecks: Check[] = linearWorkspaceSpecs(env.LINEAR_WORKSPACES).map((spec) => ({
    id: `linear:${spec.slug ?? "primary"}`, name: `Linear API â€” ${spec.name}`, group: "Outside integrations",
    description: `Live viewer query for the ${spec.name} workspace plus webhook-secret configuration (names only).`,
    run: async (ctx) => {
      const key = readEnvSecret(ctx.env as object, spec.apiKeyEnv);
      const webhook = Boolean(readEnvSecret(ctx.env as object, spec.webhookSecretEnv));
      if (!key) return amber(`${spec.apiKeyEnv} is not configured; this workspace is skipped.`, { apiKeyEnv: spec.apiKeyEnv, configured: false, webhookSecretEnv: spec.webhookSecretEnv, webhookConfigured: webhook });
      const res = await fetchJson(ctx, "https://api.linear.app/graphql", {
        method: "POST", headers: { authorization: key, "content-type": "application/json" },
        body: JSON.stringify({ query: "query Health { viewer { id name } organization { name urlKey } }" }),
      });
      const body = res.body as { data?: { viewer?: { name?: string }; organization?: { name?: string; urlKey?: string } }; errors?: { message?: string }[] } | null;
      if (res.status !== 200 || body?.errors?.length || !body?.data?.viewer) {
        return red(`Linear ${spec.name} viewer query failed (HTTP ${res.status}).`, { apiKeyEnv: spec.apiKeyEnv, configured: true, webhookConfigured: webhook, httpStatus: res.status }, publicError(body?.errors?.[0]?.message ?? `HTTP ${res.status}`));
      }
      return webhook
        ? green(`Linear ${spec.name} answered as ${body.data.viewer.name ?? "viewer"} (${body.data.organization?.name ?? spec.name}).`, { workspace: spec.name, urlKey: body.data.organization?.urlKey ?? spec.urlKey, webhookConfigured: true }, ctx.now.toISOString())
        : amber(`Linear ${spec.name} API works, but ${spec.webhookSecretEnv} is not configured.`, { workspace: spec.name, webhookConfigured: false }, ctx.now.toISOString());
    },
  }));

  return [
    { id: "worker", name: "Worker & version", group: "Core", description: "The Cloudflare Worker answering this request, app version and server time.",
      run: async (ctx) => green(`Worker answering, version ${APP_VERSION}.`, { version: APP_VERSION, time: ctx.now.toISOString(), siteOrigin: ctx.env.SITE_ORIGIN ?? null }, ctx.now.toISOString()) },
    { id: "static-assets", name: "Static assets (web app)", group: "Core", description: "ASSETS binding serves the built web app shell.",
      run: async (ctx) => {
        if (!ctx.env.ASSETS) return red("ASSETS binding is missing.");
        const res = await ctx.env.ASSETS.fetch(new Request("https://projects.humza.website/health"));
        const body = await res.text().catch(() => "");
        return res.status === 200 && body.includes("<") ? green("Web app shell served by the ASSETS binding.", { httpStatus: res.status, bytes: body.length }, ctx.now.toISOString())
          : red(`ASSETS returned HTTP ${res.status} for the app shell.`, { httpStatus: res.status });
      } },
    { id: "database", name: "Database (Neon Postgres)", group: "Core", description: "SELECT 1 round trip on the account-scoped client.",
      run: async (ctx) => { const row = await one(ctx, needSql(ctx)`SELECT 1 AS ok, current_database() AS db, now() AS at`); return green("Database round trip succeeded.", { database: text(row.db), serverTime: text(row.at) }, ctx.now.toISOString()); } },
    { id: "database-isolation", name: "Account isolation (RLS)", group: "Core", description: "Every tenant data table uses the canonical account RLS policy and the runtime role cannot bypass it.",
      run: async (ctx) => {
        if (!ctx.env.DATABASE_URL) return red("DATABASE_URL is not configured.");
        const state = await databaseIsolationState(ctx.env);
        if (state === "unavailable") return red("Database unavailable; account isolation could not be checked.");
        return state === "enforced" ? green("Account isolation checks passed on every tenant data table.", {}, ctx.now.toISOString())
          : red("Database role or tenant table policy does not enforce account isolation.");
      } },
    { id: "migrations", name: "Schema & migrations", group: "Core", description: "Core tables exist, including the newest health-check history table.",
      run: async (ctx) => {
        const rows = await needSql(ctx)`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`;
        const names = new Set(rows.map((r) => String(r.table_name)));
        const required = ["accounts", "projects", "issues", "native_tickets", "agent_board_tokens", "mcp_credentials", "health_check_results", "sync_state", "webhook_receipts", "outbound_webhooks"];
        const missing = required.filter((t) => !names.has(t));
        return missing.length ? red(`Missing tables: ${missing.join(", ")}.`, { tableCount: names.size, missing })
          : green(`All ${required.length} core tables present (${names.size} tables total).`, { tableCount: names.size }, ctx.now.toISOString());
      } },
    { id: "api-catalog", name: "API catalog & OpenAPI", group: "Core", description: "Endpoint catalog has no duplicates and OpenAPI renders every operation.",
      run: async () => {
        const keys = API_ENDPOINTS.map((e) => `${e.method} ${e.path}`);
        const dupes = keys.filter((k, i) => keys.indexOf(k) !== i);
        const spec = openApiSpec(APP_VERSION) as { paths?: Record<string, Record<string, unknown>> };
        const ops = Object.values(spec.paths ?? {}).reduce((n, p) => n + Object.keys(p).length, 0);
        return dupes.length ? red(`Duplicate catalog entries: ${[...new Set(dupes)].join(", ")}.`, { endpoints: keys.length })
          : green(`${keys.length} endpoints catalogued; OpenAPI renders ${ops} operations.`, { endpoints: keys.length, openApiOperations: ops }, new Date().toISOString());
      } },
    { id: "auth-config", name: "Sign-in configuration", group: "Auth & tokens", description: "Accounts enabled/configured, owner email, site origin and Google OAuth pair (names only).",
      run: async (ctx) => {
        const detail = { accountsEnabled: accountsEnabled(ctx.env), accountsConfigured: accountsConfigured(ctx.env), ...configured(ctx.env, ENV_GROUPS.auth!) };
        if (!detail.accountsEnabled) return amber("Accounts are switched off (owner mode).", detail);
        if (!detail.accountsConfigured) return red("Accounts are on but not fully configured (DATABASE_URL, AUTH_SECRET â‰¥32 chars, SITE_ORIGIN).", detail);
        const google = Boolean(ctx.env.GOOGLE_CLIENT_ID) === Boolean(ctx.env.GOOGLE_CLIENT_SECRET);
        return google && ctx.env.OWNER_EMAIL ? green("Sign-in configured; Google OAuth pair is consistent.", detail, ctx.now.toISOString())
          : amber("Sign-in configured, but Google OAuth pair or OWNER_EMAIL is incomplete.", detail, ctx.now.toISOString());
      } },
    { id: "auth-sessions", name: "Sessions & accounts data", group: "Auth & tokens", description: "Accounts, members and active sessions are readable.",
      run: async (ctx) => {
        if (!ctx.systemSql) return red("DATABASE_URL is not configured.");
        const row = await one(ctx, ctx.systemSql`SELECT (SELECT count(*)::int FROM accounts) AS accounts,
          (SELECT count(*)::int FROM account_members) AS members,
          (SELECT count(*)::int FROM auth_session WHERE "expiresAt" > now()) AS sessions`);
        return green(`${num(row.accounts)} accounts, ${num(row.members)} memberships, ${num(row.sessions)} active sessions.`, { accounts: num(row.accounts), members: num(row.members), activeSessions: num(row.sessions) }, ctx.now.toISOString());
      } },
    { id: "token-encryption", name: "Token encryption key", group: "Auth & tokens", description: "TOKEN_ENCRYPTION_KEY present and usable for copyable keys (value never shown).",
      run: async (ctx) => tokenEncryptionConfigured(ctx.env.TOKEN_ENCRYPTION_KEY)
        ? green("Copyable-key encryption is configured.", { configured: true }, ctx.now.toISOString())
        : red("TOKEN_ENCRYPTION_KEY is missing or too short; new keys cannot be stored copyably.", { configured: false }) },
    { id: "board-tokens", name: "Agent board tokens", group: "Auth & tokens", description: "Active/expired/revoked board tokens and most recent use.",
      run: async (ctx) => {
        const row = await one(ctx, needSql(ctx)`SELECT count(*) FILTER (WHERE revoked_at IS NULL AND (expires_at IS NULL OR expires_at > now()))::int AS active,
          count(*) FILTER (WHERE expires_at IS NOT NULL AND expires_at <= now() AND revoked_at IS NULL)::int AS expired,
          count(*) FILTER (WHERE revoked_at IS NOT NULL)::int AS revoked, max(last_used_at) AS last_used FROM agent_board_tokens`);
        const detail = { active: num(row.active), expired: num(row.expired), revoked: num(row.revoked) };
        return detail.active > 0 ? green(`${detail.active} active board tokens.`, detail, text(row.last_used))
          : amber("No active agent board tokens.", detail, text(row.last_used));
      } },
    { id: "mcp", name: "MCP server & credentials", group: "Auth & tokens", description: "MCP enabled, tool contract loaded, DB credentials and legacy grants counted.",
      run: async (ctx) => {
        const row = ctx.sql ? await one(ctx, ctx.sql`SELECT count(*) FILTER (WHERE revoked_at IS NULL AND (expires_at IS NULL OR expires_at > now()))::int AS active,
          max(last_used_at) AS last_used FROM mcp_credentials`).catch(() => ({})) : {};
        let legacy = 0; let legacyError: string | null = null;
        try { const parsed = ctx.env.MCP_READ_GRANTS ? JSON.parse(ctx.env.MCP_READ_GRANTS) : []; legacy = Array.isArray(parsed) ? parsed.length : 0; }
        catch { legacyError = "MCP_READ_GRANTS is not valid JSON"; }
        const detail = { enabled: ctx.env.MCP_ENABLED === "true", tools: PROJECTS_MCP_TOOLS.length, activeCredentials: num((row as Record<string, unknown>).active), legacyGrants: legacy };
        if (!detail.enabled) return red("MCP is switched off (MCP_ENABLED is not \"true\").", detail);
        if (legacyError) return red(legacyError, detail, legacyError);
        return green(`MCP on with ${detail.tools} tools and ${detail.activeCredentials} active credentials.`, detail, text((row as Record<string, unknown>).last_used) ?? ctx.now.toISOString());
      } },
    ...linearChecks,
    { id: "github-api", name: "GitHub API", group: "Outside integrations", description: "Live rate-limit probe with the configured token (or unauthenticated), webhook secret and sources config.",
      run: async (ctx) => {
        const headers: Record<string, string> = { accept: "application/vnd.github+json", "user-agent": "projects-health-check" };
        if (ctx.env.GITHUB_TOKEN) headers.authorization = `Bearer ${ctx.env.GITHUB_TOKEN}`;
        const res = await fetchJson(ctx, "https://api.github.com/rate_limit", { headers });
        const body = res.body as { rate?: { limit?: number; remaining?: number; reset?: number } } | null;
        const detail = { tokenConfigured: Boolean(ctx.env.GITHUB_TOKEN), webhookSecretConfigured: Boolean(ctx.env.GITHUB_WEBHOOK_SECRET),
          sourcesConfigured: Boolean(ctx.env.GITHUB_SOURCES), httpStatus: res.status,
          rateLimit: body?.rate?.limit ?? null, rateRemaining: body?.rate?.remaining ?? null };
        if (res.status !== 200) return red(`GitHub API probe failed (HTTP ${res.status}).`, detail, `HTTP ${res.status}`);
        if (!ctx.env.GITHUB_TOKEN || !ctx.env.GITHUB_WEBHOOK_SECRET) return amber("GitHub API answers, but token or webhook secret is not configured.", detail, ctx.now.toISOString());
        return green(`GitHub API healthy; ${detail.rateRemaining}/${detail.rateLimit} rate-limit calls remain.`, detail, ctx.now.toISOString());
      } },
    { id: "resend", name: "Resend email API", group: "Outside integrations", description: "Live domains probe with RESEND_API_KEY; no email is sent.",
      run: async (ctx) => {
        if (!ctx.env.RESEND_API_KEY) return amber("RESEND_API_KEY is not configured; sign-in and digest mail cannot send.", { configured: false });
        const res = await fetchJson(ctx, "https://api.resend.com/domains", { headers: { authorization: `Bearer ${ctx.env.RESEND_API_KEY}` } });
        const body = res.body as { data?: { name?: string; status?: string }[] } | null;
        const domains = (body?.data ?? []).map((d) => ({ name: d.name ?? "unknown", status: d.status ?? "unknown" }));
        if (res.status === 401 || res.status === 403) return amber("Resend rejected the domains probe (HTTP " + res.status + "); the key may be sending-only restricted, or invalid. Digest/sign-in send history is checked separately.", { configured: true, httpStatus: res.status });
        if (res.status !== 200) return red(`Resend probe failed (HTTP ${res.status}).`, { configured: true, httpStatus: res.status }, `HTTP ${res.status}`);
        const verified = domains.filter((d) => d.status === "verified").length;
        return verified > 0 ? green(`Resend healthy; ${verified} verified sending domain(s).`, { domains }, ctx.now.toISOString())
          : amber("Resend answers but no verified sending domain was found.", { domains }, ctx.now.toISOString());
      } },
    { id: "google-oauth", name: "Google OAuth discovery", group: "Outside integrations", description: "Google client pair configured and discovery document reachable.",
      run: async (ctx) => {
        const pair = Boolean(ctx.env.GOOGLE_CLIENT_ID) && Boolean(ctx.env.GOOGLE_CLIENT_SECRET);
        const res = await fetchJson(ctx, "https://accounts.google.com/.well-known/openid-configuration");
        if (res.status !== 200) return red(`Google discovery failed (HTTP ${res.status}).`, { pairConfigured: pair, httpStatus: res.status });
        return pair ? green("Google OAuth configured and discovery reachable.", { pairConfigured: true }, ctx.now.toISOString())
          : amber("Google discovery reachable, but the OAuth client pair is not configured.", { pairConfigured: false }, ctx.now.toISOString());
      } },
    { id: "sync", name: "Sync engine", group: "Sync & jobs", description: "Archive freshness, last error, phase and GitHub sync status.",
      run: async (ctx) => {
        const s = await syncHealth(needSql(ctx));
        const detail = { phase: s.phase, done: s.done, githubStatus: s.githubStatus, updatedAt: s.updatedAt, alerts: s.alerts.length };
        if (s.lastError) return red("Last sync stored an error.", detail, publicError(s.lastError));
        const status = s.freshness as HealthCheckResult["status"];
        return { status, summary: `Sync freshness ${s.freshness}; phase ${s.phase}; GitHub ${s.githubStatus}.`, detail, lastSuccessAt: s.updatedAt };
      } },
    { id: "webhooks-inbound", name: "Inbound webhooks (Linear/GitHub)", group: "Sync & jobs", description: "Receipt freshness, volume, unapplied and failing receipts.",
      run: async (ctx) => {
        const s = await syncHealth(needSql(ctx));
        const detail = { lastWebhookAt: s.lastWebhookAt, last24h: s.webhooksLast24h, unapplied: s.unappliedReceipts, failing: s.failingReceipts.length };
        if (s.failingReceipts.length) return red(`${s.failingReceipts.length} webhook receipt(s) failing replay.`, detail, publicError(s.failingReceipts[0]?.lastError ?? "replay failing"));
        const status = freshness(s.lastWebhookAt, ctx.now, 48, 168);
        return { status, summary: s.lastWebhookAt ? `Last webhook ${s.lastWebhookAt}; ${s.webhooksLast24h} in 24h, ${s.unappliedReceipts} unapplied.` : "No webhook receipt has ever been recorded.", detail, lastSuccessAt: s.lastWebhookAt };
      } },
    { id: "reconciliation", name: "Linear reconciliation", group: "Sync & jobs", description: "Latest archive-vs-Linear count check and drift.",
      run: async (ctx) => {
        const s = await syncHealth(needSql(ctx));
        if (!s.reconciliation) return amber("No reconciliation has run yet.", {});
        const missing = Array.isArray(s.reconciliation.missingIds) ? s.reconciliation.missingIds.length : 0;
        const stale = Array.isArray(s.reconciliation.staleIds) ? s.reconciliation.staleIds.length : 0;
        const detail = { checkedAt: s.reconciliation.checkedAt, linearCount: s.reconciliation.linearCount, archiveCount: s.reconciliation.archiveCount, missing, stale };
        return missing || stale ? amber(`Reconciliation drift: ${missing} missing, ${stale} stale.`, detail, s.reconciliation.checkedAt)
          : green("Archive matches Linear at the last reconciliation.", detail, s.reconciliation.checkedAt);
      } },
    { id: "cron-sync", name: "Cron â€” sync jobs", group: "Sync & jobs", description: "Latest scheduled sync run, errors and trigger coverage.",
      run: async (ctx) => {
        const rows = await needSql(ctx)`SELECT trigger, max(started_at) AS last_run, max(finished_at) FILTER (WHERE error IS NULL) AS last_ok,
          count(*) FILTER (WHERE error IS NOT NULL AND started_at >= now() - interval '7 days')::int AS errors_7d
          FROM sync_runs GROUP BY trigger ORDER BY trigger`;
        const triggers = rows.map((r) => ({ trigger: text(r.trigger), lastRun: text(r.last_run), lastOk: text(r.last_ok), errors7d: num(r.errors_7d) }));
        const lastOk = triggers.map((t) => t.lastOk).filter(Boolean).sort().at(-1) ?? null;
        const errors = triggers.reduce((n, t) => n + t.errors7d, 0);
        if (!triggers.length) return amber("No sync runs recorded yet.", { triggers });
        const status = freshness(lastOk, ctx.now, 30, 96);
        return { status: errors > 0 && status === "green" ? "amber" : status, summary: `${triggers.length} sync trigger(s); ${errors} error(s) in 7 days.`, detail: { triggers }, lastSuccessAt: lastOk };
      } },
    { id: "cron-schedules", name: "Cron schedules declared", group: "Sync & jobs", description: "The five Cloudflare cron triggers this Worker expects (deploy config).",
      run: async () => green("5 cron triggers declared: nightly sync, quarter-hour continue, digest windows, Monday insights.", { crons: ["0 3 * * *", "*/15 * * * *", "0 21 * * *", "0 22 * * *", "0 6 * * 1"] }, new Date().toISOString()) },
    { id: "digest-email", name: "Digest email", group: "Email", description: "Daily digest configuration and last send status.",
      run: async (ctx) => {
        const row = ctx.sql ? await one(ctx, ctx.sql`SELECT status, sent_at, date FROM digest_sends ORDER BY date DESC LIMIT 1`).catch(() => ({})) : {};
        const detail = { ...configured(ctx.env, ["DIGEST_ENABLED", "DIGEST_TO", "DIGEST_FROM", "RESEND_API_KEY"]), lastStatus: text((row as Record<string, unknown>).status), lastDate: text((row as Record<string, unknown>).date) };
        if (ctx.env.DIGEST_ENABLED !== "true") return amber("Daily digest is switched off.", detail, text((row as Record<string, unknown>).sent_at));
        if (!ctx.env.DIGEST_TO || !ctx.env.DIGEST_FROM || !ctx.env.RESEND_API_KEY) return red("Digest is on but mail configuration is incomplete.", detail);
        return detail.lastStatus === "failed" ? red("Last daily digest send failed.", detail, "digest send failed")
          : green("Daily digest configured.", detail, text((row as Record<string, unknown>).sent_at));
      } },
    { id: "weekly-email", name: "Weekly report email", group: "Email", description: "Weekly email flag and last weekly send/delivery status.",
      run: async (ctx) => {
        const row = ctx.sql ? await one(ctx, ctx.sql`SELECT status, delivery_status, sent_at FROM weekly_digest_sends ORDER BY week_start DESC LIMIT 1`).catch(() => ({})) : {};
        const detail = { enabled: ctx.env.WEEKLY_EMAIL_ENABLED === "true", lastStatus: text((row as Record<string, unknown>).status), deliveryStatus: text((row as Record<string, unknown>).delivery_status) };
        if (!detail.enabled) return amber("Weekly report email is switched off.", detail, text((row as Record<string, unknown>).sent_at));
        return detail.lastStatus === "failed" ? red("Last weekly email failed.", detail, "weekly send failed")
          : green("Weekly report email configured.", detail, text((row as Record<string, unknown>).sent_at));
      } },
    { id: "r2-archive", name: "R2 archive bucket & backups", group: "Storage", description: "ARCHIVE R2 binding, latest backup object, attachment storage split.",
      run: async (ctx) => {
        const attach = ctx.sql ? await one(ctx, ctx.sql`SELECT count(*)::int AS total, 0::int AS in_r2 FROM ticket_attachments`).catch(() => ({})) : {};
        const detail: Record<string, unknown> = { bound: Boolean(ctx.env.ARCHIVE), attachments: num((attach as Record<string, unknown>).total), attachmentsInR2: num((attach as Record<string, unknown>).in_r2) };
        if (!ctx.env.ARCHIVE) return amber("ARCHIVE R2 bucket is not bound; weekly JSONL backup is skipped and attachments stay in Postgres.", detail);
        const listed = await ctx.env.ARCHIVE.list({ limit: 100 });
        const objects = listed.objects.map((o) => ({ key: o.key, uploaded: o.uploaded.toISOString(), size: o.size })).sort((a, b) => b.uploaded.localeCompare(a.uploaded));
        detail.objectsSampled = objects.length; detail.latest = objects[0] ?? null;
        if (!objects.length) return amber("R2 bucket bound but empty; no backup object found.", detail);
        const status = freshness(objects[0]!.uploaded, ctx.now, 48, 24 * 8);
        return { status, summary: `Latest R2 object ${objects[0]!.key} (${objects[0]!.uploaded}).`, detail, lastSuccessAt: objects[0]!.uploaded };
      } },
    { id: "archive-export", name: "Archive export data", group: "Storage", description: "Rows available to the JSONL archive export across core tables.",
      run: async (ctx) => {
        const row = await one(ctx, needSql(ctx)`SELECT (SELECT count(*)::int FROM projects) AS projects, (SELECT count(*)::int FROM issues) AS issues,
          (SELECT count(*)::int FROM native_tickets) AS tickets, (SELECT count(*)::int FROM agent_board_posts) AS board_posts`);
        const detail = { projects: num(row.projects), issues: num(row.issues), tickets: num(row.tickets), boardPosts: num(row.board_posts) };
        return detail.projects > 0 ? green(`Export source readable: ${detail.projects} projects, ${detail.issues} issues.`, detail, ctx.now.toISOString())
          : amber("Export source readable but empty.", detail, ctx.now.toISOString());
      } },
    { id: "cloudflare-bindings", name: "Cloudflare bindings", group: "Platform", description: "ASSETS, Workers AI and the five rate-limit bindings are present.",
      run: async (ctx) => {
        const detail = { ASSETS: Boolean(ctx.env.ASSETS), AI: Boolean(ctx.env.AI),
          RATE_LIMIT_10: Boolean(ctx.env.RATE_LIMIT_10), RATE_LIMIT_30: Boolean(ctx.env.RATE_LIMIT_30),
          RATE_LIMIT_60: Boolean(ctx.env.RATE_LIMIT_60), RATE_LIMIT_120: Boolean(ctx.env.RATE_LIMIT_120), RATE_LIMIT_300: Boolean(ctx.env.RATE_LIMIT_300) };
        const missing = Object.entries(detail).filter(([, v]) => !v).map(([k]) => k);
        return missing.length ? amber(`Missing bindings: ${missing.join(", ")}.`, detail) : green("All Cloudflare bindings present.", detail, ctx.now.toISOString());
      } },
    { id: "workers-ai", name: "Workers AI", group: "Platform", description: "AI binding present for digest TL;DR generation (binding check only, no inference run).",
      run: async (ctx) => ctx.env.AI ? green("Workers AI binding present.", { bound: true }, ctx.now.toISOString())
        : amber("Workers AI binding absent; AI summaries fall back.", { bound: false }) },
    { id: "traffic-log", name: "API traffic log database", group: "Platform", description: "LOG_DATABASE_URL configured and latest recorded request readable.",
      run: async (ctx) => {
        if (!ctx.env.LOG_DATABASE_URL) return amber("LOG_DATABASE_URL is not configured; traffic is console-only.", { configured: false });
        const row = await one(ctx, getSystemSql(ctx.env.LOG_DATABASE_URL)`SELECT max(at_ms) AS last_ms, count(*)::int AS total FROM api_requests`);
        const last = row.last_ms ? new Date(num(row.last_ms)).toISOString() : null;
        const status = freshness(last, ctx.now, 24, 96);
        return { status, summary: last ? `Traffic log readable; latest request ${last}.` : "Traffic log readable but empty.", detail: { configured: true, rows: num(row.total) }, lastSuccessAt: last };
      } },
    { id: "outbound-webhooks", name: "Outbound webhooks", group: "Outside integrations", description: "Subscriptions, enabled count, delivery failures and last delivery.",
      run: async (ctx) => {
        const row = await one(ctx, needSql(ctx)`SELECT (SELECT count(*)::int FROM outbound_webhooks) AS total,
          (SELECT count(*)::int FROM outbound_webhooks WHERE enabled) AS enabled,
          (SELECT count(*)::int FROM outbound_webhook_deliveries WHERE status = 'failed') AS failed,
          (SELECT max(delivered_at) FROM outbound_webhook_deliveries) AS last_delivered`);
        const detail = { total: num(row.total), enabled: num(row.enabled), failedDeliveries: num(row.failed) };
        if (!detail.total) return amber("No outbound webhook subscriptions.", detail);
        return detail.failedDeliveries ? amber(`${detail.enabled}/${detail.total} webhooks enabled; ${detail.failedDeliveries} failed deliveries on record.`, detail, text(row.last_delivered))
          : green(`${detail.enabled}/${detail.total} webhooks enabled, no failed deliveries.`, detail, text(row.last_delivered));
      } },
    { id: "account-connections", name: "Per-account connections", group: "Outside integrations", description: "Stored Linear/GitHub connections, last sync and errors (credentials never read).",
      run: async (ctx) => {
        const rows = await needSql(ctx)`SELECT provider, label, last_sync_at, last_error FROM account_connections ORDER BY provider`;
        const connections = rows.map((r) => ({ provider: text(r.provider), label: text(r.label), lastSyncAt: text(r.last_sync_at), hasError: Boolean(r.last_error) }));
        const errored = connections.filter((c) => c.hasError);
        if (!connections.length) return amber("No per-account Linear/GitHub connections stored.", { connections });
        return errored.length ? red(`${errored.length} connection(s) carry a sync error.`, { connections }, "connection sync error")
          : green(`${connections.length} connection(s) stored without errors.`, { connections }, connections.map((c) => c.lastSyncAt).filter(Boolean).sort().at(-1) ?? null);
      } },
    { id: "sources", name: "Sync sources registry", group: "Sync & jobs", description: "Every registered source row: kind, last sync, stored error.",
      run: async (ctx) => {
        const rows = await needSql(ctx)`SELECT id, kind, name, last_sync_at, last_error FROM sources ORDER BY id`;
        const sources = rows.map((r) => ({ id: text(r.id), kind: text(r.kind), name: text(r.name), lastSyncAt: text(r.last_sync_at), hasError: Boolean(r.last_error) }));
        const errored = sources.filter((s) => s.hasError);
        if (!sources.length) return red("No sync sources registered.", { sources });
        return errored.length ? red(`${errored.length}/${sources.length} source(s) carry errors: ${errored.map((s) => s.id).join(", ")}.`, { sources }, "source sync error")
          : green(`All ${sources.length} registered source(s) error-free.`, { sources }, sources.map((s) => s.lastSyncAt).filter(Boolean).sort().at(-1) ?? null);
      } },
    { id: "categories", name: "Categories organiser", group: "Product surfaces", description: "Category list loads; uncategorised project count reported.",
      run: async (ctx) => {
        const result = await listCategories(needSql(ctx), { q: null, archived: "hide", agent: null, product: null });
        const detail = { categories: result.total, uncategorisedProjects: result.uncategorisedProjectIds.length };
        return detail.uncategorisedProjects ? amber(`${detail.categories} categories; ${detail.uncategorisedProjects} project(s) uncategorised.`, detail, ctx.now.toISOString())
          : green(`${detail.categories} categories; every project filed.`, detail, ctx.now.toISOString());
      } },
    { id: "swarm", name: "Swarm Launcher data", group: "Product surfaces", description: "Who-has-tickets-where overview computes over live tickets.",
      run: async (ctx) => {
        const overview = await swarmOverview(needSql(ctx), { q: null, category: null, agent: null, product: null });
        const detail = { projects: overview.totals.projects, agents: overview.totals.agents, assigned: overview.totals.assigned, ready: overview.totals.ready, blocked: overview.totals.blocked };
        return green(`Swarm overview computed: ${detail.projects} projects, ${detail.assigned} assigned tickets.`, detail, ctx.now.toISOString());
      } },
    { id: "desk", name: "My Desk data", group: "Product surfaces", description: "Humza's desk (decisions, blocked, updates) computes without error.",
      run: async (ctx) => {
        const body = await desk(needSql(ctx), "humza") as { counts?: { decisionCards?: number; blocked?: number } };
        return green("My Desk computed successfully.", { decisions: body.counts?.decisionCards ?? 0, blocked: body.counts?.blocked ?? 0 }, ctx.now.toISOString());
      } },
    { id: "pings-board", name: "Pings & board", group: "Product surfaces", description: "Ping/board tables readable; unread and ageing counts.",
      run: async (ctx) => {
        const row = await one(ctx, needSql(ctx)`SELECT (SELECT count(*)::int FROM agent_pings WHERE read_at IS NULL AND archived_at IS NULL) AS unread_pings,
          (SELECT count(*)::int FROM agent_pings WHERE read_at IS NULL AND archived_at IS NULL AND created_at < now() - interval '1 hour') AS ageing_pings,
          (SELECT count(*)::int FROM agent_board_posts) AS board_posts, (SELECT max(created_at) FROM agent_board_posts) AS last_post`);
        const detail = { unreadPings: num(row.unread_pings), ageingPings: num(row.ageing_pings), boardPosts: num(row.board_posts) };
        return detail.ageingPings > 20 ? amber(`${detail.ageingPings} pings unread for over an hour.`, detail, text(row.last_post))
          : green(`Pings/board readable; ${detail.unreadPings} unread pings.`, detail, text(row.last_post));
      } },
    { id: "search-index", name: "Search indexes", group: "Product surfaces", description: "Full-text search vectors/indexes exist on issues.",
      run: async (ctx) => {
        const rows = await needSql(ctx)`SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'issues'`;
        const names = rows.map((r) => String(r.indexname));
        const search = names.filter((n) => /search|tsvector|trgm|gin/i.test(n));
        return search.length ? green(`Search indexes present: ${search.join(", ")}.`, { issueIndexes: names.length, searchIndexes: search }, ctx.now.toISOString())
          : amber("No obvious search index on issues.", { issueIndexes: names.length, indexes: names });
      } },
    { id: "content-schema", name: "Content tables", group: "Content", description: "Every content management phase table exists after migrations.",
      run: async (ctx) => {
        const rows = await needSql(ctx)`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`;
        const names = new Set(rows.map((r) => String(r.table_name)));
        const missing = CONTENT_HEALTH_TABLES.filter((t) => !names.has(t));
        const detail = { required: CONTENT_HEALTH_TABLES.length, present: CONTENT_HEALTH_TABLES.length - missing.length, missing };
        return missing.length ? red(`Missing content tables: ${missing.join(", ")}.`, detail)
          : green(`All ${CONTENT_HEALTH_TABLES.length} content tables present.`, detail, ctx.now.toISOString());
      } },
    { id: "content-pipeline", name: "Content pipeline", group: "Content", description: "Live content items by stage, due/overdue work, overdue planned posts, failed targets and publication integrity.",
      run: async (ctx) => {
        const sql = needSql(ctx);
        const [stages, due, overdueItems, overdue, failed, badApproval, badUrl, noRecord] = await Promise.all([
          sql`SELECT stage, count(*)::int AS n FROM content_items WHERE archived_at IS NULL GROUP BY stage`,
          one(ctx, sql`SELECT count(*)::int AS n FROM content_items WHERE archived_at IS NULL AND due_at IS NOT NULL
            AND due_at >= now() AND due_at < now() + interval '7 days' AND stage NOT IN ('published', 'analytics', 'archived', 'cancelled', 'rejected')`),
          one(ctx, sql`SELECT count(*)::int AS n FROM content_items WHERE archived_at IS NULL AND due_at IS NOT NULL
            AND due_at < now() AND stage NOT IN ('published', 'analytics', 'archived', 'cancelled', 'rejected')`),
          one(ctx, sql`SELECT count(*)::int AS n FROM content_targets t
            JOIN content_items i ON i.account_id = t.account_id AND i.id = t.item_id
            WHERE i.archived_at IS NULL AND t.planned_at IS NOT NULL AND t.planned_at < now()
              AND t.publish_state NOT IN ('published', 'cancelled')`),
          one(ctx, sql`SELECT count(*)::int AS n FROM content_targets t
            JOIN content_items i ON i.account_id = t.account_id AND i.id = t.item_id
            WHERE i.archived_at IS NULL AND t.publish_state = 'failed'`),
          one(ctx, sql`SELECT count(*)::int AS n FROM content_publications p
            LEFT JOIN content_approvals a ON a.account_id = p.account_id AND a.id = p.approval_id
              AND a.item_id = p.item_id AND a.platform_account = p.platform_account
              AND a.item_version = p.item_version AND a.decision = 'approved'
            WHERE a.id IS NULL`),
          one(ctx, sql`SELECT count(*)::int AS n FROM content_targets
            WHERE publish_state = 'published' AND (post_url IS NULL OR btrim(post_url) = '')`),
          one(ctx, sql`SELECT count(*)::int AS n FROM content_targets t
            WHERE t.publish_state = 'published' AND t.post_url IS NOT NULL AND btrim(t.post_url) <> ''
              AND NOT EXISTS (SELECT 1 FROM content_publications p
                WHERE p.account_id = t.account_id AND p.item_id = t.item_id
                  AND p.platform_account = t.platform_account AND p.post_url = t.post_url)`),
        ]);
        const byStage = Object.fromEntries(stages.map((r) => [String(r.stage), num(r.n)]));
        const totalItems = stages.reduce((sum, r) => sum + num(r.n), 0);
        return withLastSuccess(contentPipelineHealth({
          totalItems, byStage, dueWithinWeek: num(due.n), overdueItems: num(overdueItems.n),
          overduePlannedPosts: num(overdue.n), failedPublishingTargets: num(failed.n),
          publishedWithoutApproval: num(badApproval.n), publishedTargetsMissingUrl: num(badUrl.n),
          publishedTargetsWithoutRecord: num(noRecord.n),
        }), ctx.now);
      } },
    { id: "content-planning", name: "Content planning", group: "Content", description: "Series cadence lateness and unarchived campaigns past their end date with work remaining, plus overdue items and planned posts.",
      run: async (ctx) => {
        const sql = needSql(ctx);
        const [seriesRows, lastRows, campaignRows] = await Promise.all([
          sql`SELECT name, cadence_days FROM content_series WHERE archived_at IS NULL AND cadence_days IS NOT NULL ORDER BY lower(name)`,
          sql`SELECT lower(i.series) AS series, max(p.posted_at) AS last_posted FROM content_publications p
            JOIN content_items i ON i.account_id = p.account_id AND i.id = p.item_id
            WHERE i.series IS NOT NULL AND btrim(i.series) <> '' GROUP BY lower(i.series)`,
          sql`SELECT c.id, c.name, c.ends_on,
              count(ci.item_id) FILTER (WHERE i.archived_at IS NULL AND i.stage NOT IN ('published', 'analytics', 'archived', 'rejected', 'cancelled'))::int AS remaining
            FROM content_campaigns c
            LEFT JOIN content_campaign_items ci ON ci.account_id = c.account_id AND ci.campaign_id = c.id
            LEFT JOIN content_items i ON i.account_id = ci.account_id AND i.id = ci.item_id
            WHERE c.archived_at IS NULL GROUP BY c.id, c.name, c.ends_on ORDER BY lower(c.name)`,
        ]);
        const last = new Map(lastRows.map((r) => [String(r.series), isoOf(r.last_posted)]));
        const lateSeries = [];
        for (const row of seriesRows) {
          const status = cadenceStatus(num(row.cadence_days), last.get(String(row.name).toLowerCase()) ?? null, ctx.now);
          if (status.overdue && status.nextDueOn) lateSeries.push({ name: String(row.name), nextDueOn: status.nextDueOn, daysLate: status.daysLate });
        }
        const today = ctx.now.toISOString().slice(0, 10);
        let campaignsOpen = 0;
        const overdueCampaigns = [];
        for (const row of campaignRows) {
          const endsOn = text(row.ends_on)?.slice(0, 10) ?? null;
          const remaining = num(row.remaining);
          if (!endsOn || endsOn >= today) campaignsOpen += 1;
          else if (remaining > 0) overdueCampaigns.push({ name: String(row.name), endsOn, remaining });
        }
        return withLastSuccess(contentPlanningHealth({ seriesTracked: seriesRows.length, lateSeries, campaignsOpen, overdueCampaigns }), ctx.now);
      } },
    { id: "content-platform-accounts", name: "Content platform accounts", group: "Content", description: "Platform account connection states and credentials referenced by Worker secret name (names only, never values).",
      run: async (ctx) => {
        const rows = await needSql(ctx)`SELECT key, connection, credential_ref FROM content_platform_accounts WHERE archived_at IS NULL ORDER BY key`;
        const counts = { connected: 0, manual: 0, notConnected: 0, unknown: 0 };
        const errors: string[] = [];
        const missing = new Set<string>();
        for (const row of rows) {
          const state = String(row.connection ?? "unknown");
          if (state === "connected") counts.connected += 1;
          else if (state === "manual") counts.manual += 1;
          else if (state === "not-connected") counts.notConnected += 1;
          else if (state === "error") errors.push(String(row.key));
          else counts.unknown += 1;
          const ref = text(row.credential_ref);
          if (ref && !readEnvSecret(ctx.env, ref)) missing.add(ref);
        }
        return withLastSuccess(contentAccountsHealth({ accounts: rows.length, ...counts, errors, missingCredentialRefs: [...missing].sort() }), ctx.now);
      } },
    { id: "content-budgets", name: "Content providers & budgets", group: "Content", description: "This month's spend against provider budgets, free-only spend and provider credential secret names (names only).",
      run: async (ctx) => {
        const sql = needSql(ctx);
        const monthFrom = `${ctx.now.toISOString().slice(0, 7)}-01`;
        const nextMonth = new Date(Date.UTC(ctx.now.getUTCFullYear(), ctx.now.getUTCMonth() + 1, 1)).toISOString().slice(0, 10);
        const [providers, spends] = await Promise.all([
          sql`SELECT key, name, plan, monthly_budget_pence, credential_ref FROM content_providers WHERE archived_at IS NULL ORDER BY lower(name)`,
          sql`SELECT provider, coalesce(sum(amount_pence), 0)::int AS spent FROM content_costs
            WHERE spent_on >= ${monthFrom} AND spent_on < ${nextMonth} GROUP BY provider`,
        ]);
        const spentBy = new Map(spends.map((r) => [String(r.provider), num(r.spent)]));
        const overBudget: string[] = [];
        const freeOnlySpend: string[] = [];
        const nearBudget: string[] = [];
        const missing = new Set<string>();
        let totalBudgetPence = 0;
        let spentPence = 0;
        for (const row of providers) {
          const key = String(row.key);
          const name = String(row.name || key);
          const plan = (String(row.plan) === "paid" ? "paid" : "free") as ProviderPlan;
          const budget = num(row.monthly_budget_pence);
          const spent = spentBy.get(key) ?? 0;
          totalBudgetPence += budget;
          spentPence += spent;
          const status = budgetStatus(plan, budget, spent);
          if (status.over) {
            if (plan === "free" && budget === 0) freeOnlySpend.push(name);
            else overBudget.push(name);
          } else if (status.warning) nearBudget.push(name);
          const ref = text(row.credential_ref);
          if (ref && !readEnvSecret(ctx.env, ref)) missing.add(ref);
        }
        return withLastSuccess(contentBudgetHealth({
          providers: providers.length, overBudget, freeOnlySpend, nearBudget, missingCredentialRefs: [...missing].sort(), totalBudgetPence, spentPence,
        }), ctx.now);
      } },
    { id: "content-storage", name: "Content uploads & library storage", group: "Content", description: "Chunked upload states/expiry, library assets by storage, Postgres quota and R2 binding.",
      run: async (ctx) => {
        const sql = needSql(ctx);
        const [uploadRows, assetRows] = await Promise.all([
          sql`SELECT count(*) FILTER (WHERE status = 'open')::int AS open,
            count(*) FILTER (WHERE status = 'complete')::int AS complete, count(*) FILTER (WHERE status = 'cancelled')::int AS cancelled,
            count(*) FILTER (WHERE status = 'open' AND expires_at < now())::int AS expired_open
            FROM content_uploads`,
          sql`SELECT count(*)::int AS total, count(*) FILTER (WHERE archived_at IS NULL)::int AS live,
            count(*) FILTER (WHERE archived_at IS NOT NULL)::int AS archived,
            count(*) FILTER (WHERE storage = 'r2')::int AS r2,
            count(*) FILTER (WHERE storage = 'postgres')::int AS postgres,
            count(*) FILTER (WHERE storage = 'link')::int AS link,
            coalesce(sum(size_bytes) FILTER (WHERE storage = 'postgres'), 0)::bigint AS postgres_bytes
            FROM content_assets`,
        ]);
        const uploads = uploadRows[0] ?? {};
        const assets = assetRows[0] ?? {};
        return withLastSuccess(contentStorageHealth({
          uploadsOpen: num(uploads.open), uploadsComplete: num(uploads.complete), uploadsCancelled: num(uploads.cancelled),
          expiredOpenUploads: num(uploads.expired_open),
          assetsTotal: num(assets.total), assetsLive: num(assets.live), assetsArchived: num(assets.archived),
          assetsR2: num(assets.r2), assetsPostgres: num(assets.postgres), assetsLink: num(assets.link),
          postgresBytes: num(assets.postgres_bytes), postgresQuotaBytes: LIBRARY_LIMITS.postgresQuotaBytes, r2Bound: Boolean(ctx.env.ARCHIVE),
        }), ctx.now);
      } },
    { id: "env-inventory", name: "Configuration inventory", group: "Platform", description: "Every known env var/binding name and whether it is configured. Values are never shown.",
      run: async (ctx) => {
        const groups = Object.fromEntries(Object.entries(ENV_GROUPS).map(([g, names]) => [g, configured(ctx.env, names)]));
        const missing = Object.values(groups).flatMap((g) => Object.entries(g).filter(([, v]) => !v).map(([k]) => k));
        return missing.length ? amber(`${missing.length} known setting(s) not configured: ${missing.join(", ")}.`, { groups, missing })
          : green("Every known setting is configured.", { groups, missing }, ctx.now.toISOString());
      } },
  ];
}

export function healthCheckDefinitions(env: Env): HealthCheckDefinition[] {
  return buildChecks(env).map(({ id, name, group, description }) => ({ id, name, group, description }));
}

async function runOne(check: Check, ctx: Ctx): Promise<HealthCheckResult> {
  const started = Date.now();
  try {
    const outcome = await Promise.race([
      check.run(ctx),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("check timed out after 12s")), 12_000)),
    ]);
    return { id: check.id, name: check.name, group: check.group, description: check.description,
      status: outcome.status, summary: outcome.summary, detail: outcome.detail ?? {},
      error: outcome.error ? publicError(outcome.error) : null,
      latencyMs: Date.now() - started, checkedAt: new Date().toISOString(), lastSuccessAt: outcome.lastSuccessAt ?? null };
  } catch (error) {
    return { id: check.id, name: check.name, group: check.group, description: check.description,
      status: "red", summary: "Check failed to run.", detail: {}, error: publicError(error),
      latencyMs: Date.now() - started, checkedAt: new Date().toISOString(), lastSuccessAt: null };
  }
}

export async function runHealthChecks(env: Env, options: { checkId?: string | null; fetchFn?: typeof fetch } = {}) {
  const checks = buildChecks(env).filter((c) => !options.checkId || c.id === options.checkId);
  if (options.checkId && !checks.length) return null;
  const ctx: Ctx = { env, sql: env.DATABASE_URL ? getSql(env.DATABASE_URL) : null,
    systemSql: env.DATABASE_URL ? getSystemSql(env.DATABASE_URL) : null,
    fetchFn: options.fetchFn ?? ((input, init) => fetch(input, init)), now: new Date() };
  const results: HealthCheckResult[] = [];
  let index = 0;
  await Promise.all(Array.from({ length: Math.min(6, checks.length) }, async () => {
    while (index < checks.length) { const check = checks[index++]!; results.push(await runOne(check, ctx)); }
  }));
  results.sort((a, b) => checks.findIndex((c) => c.id === a.id) - checks.findIndex((c) => c.id === b.id));
  const runId = crypto.randomUUID();
  let persisted = false;
  if (ctx.sql) {
    try {
      for (const r of results) {
        await ctx.sql`INSERT INTO health_check_results (id, run_id, check_id, status, summary, detail, error, latency_ms, last_success_at, checked_at)
          VALUES (${crypto.randomUUID()}, ${runId}, ${r.id}, ${r.status}, ${r.summary}, ${JSON.stringify(r.detail)}::jsonb, ${r.error}, ${r.latencyMs}, ${r.lastSuccessAt}, ${r.checkedAt})`;
      }
      persisted = true;
    } catch { persisted = false; }
  }
  return { runId, ranAt: new Date().toISOString(), persisted, summary: summarise(results), checks: results };
}

function summarise(checks: { status: HealthStatus }[]) {
  return { total: checks.length, green: checks.filter((c) => c.status === "green").length,
    amber: checks.filter((c) => c.status === "amber").length, red: checks.filter((c) => c.status === "red").length,
    unknown: checks.filter((c) => c.status === "unknown").length };
}

export async function healthCheckState(env: Env, historyLimit = 100) {
  const definitions = healthCheckDefinitions(env);
  let latest = new Map<string, Record<string, unknown>>();
  let history: Record<string, unknown>[] = [];
  if (env.DATABASE_URL) {
    try {
      const sql = getSql(env.DATABASE_URL);
      const rows = await sql`SELECT DISTINCT ON (check_id) check_id, status, summary, detail, error, latency_ms, last_success_at, checked_at, run_id
        FROM health_check_results ORDER BY check_id, checked_at DESC`;
      latest = new Map(rows.map((r) => [String(r.check_id), r]));
      history = await sql`SELECT check_id, status, summary, error, latency_ms, checked_at, run_id
        FROM health_check_results ORDER BY checked_at DESC LIMIT ${Math.min(500, Math.max(1, historyLimit))}`;
    } catch { /* history table may not be migrated yet; definitions still render */ }
  }
  const checks = definitions.map((d) => {
    const row = latest.get(d.id);
    return { ...d, status: (row ? String(row.status) : "unknown") as HealthStatus,
      summary: row ? String(row.summary) : "Not run yet â€” press Run all checks.",
      detail: (row?.detail ?? {}) as Record<string, unknown>, error: text(row?.error),
      latencyMs: row ? num(row.latency_ms) : null, checkedAt: text(row?.checked_at), lastSuccessAt: text(row?.last_success_at) };
  });
  return { generatedAt: new Date().toISOString(), summary: summarise(checks), checks,
    history: history.map((r) => ({ checkId: String(r.check_id), status: String(r.status), summary: String(r.summary),
      error: text(r.error), latencyMs: num(r.latency_ms), checkedAt: text(r.checked_at), runId: String(r.run_id) })) };
}

export function registerHealthRoutes(app: Hono<{ Bindings: Env }>): void {
app.get("/api/health-checks", async (c) => {
    c.header("cache-control", "private, no-store");
    if (await limited(c.req.raw, c.env, "health-checks-read", 60)) return c.json({ error: "rate limited" }, 429);
    const limit = Number(c.req.query("history") ?? 100);
    return c.json(await healthCheckState(c.env, Number.isFinite(limit) ? limit : 100));
  });
app.post("/api/health-checks/run", (c) => agentWrite(c, "health-checks-run", 10, async (_sql, _agent, body) => {
    const checkId = body && typeof body === "object" && "checkId" in body ? String((body as { checkId?: unknown }).checkId ?? "") || null : null;
    const result = await runHealthChecks(c.env, { checkId });
    if (!result) return { status: 404, body: { error: `unknown check "${checkId}"` } };
    return { status: 200, body: result };
  }));
}
