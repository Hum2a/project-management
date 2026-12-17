import { OWNER_ACCOUNT, currentAccount, withAccount } from "./account-scope.ts";
import { registerAccountRoutes } from "./accounts/routes.ts";
import {
  accountsConfigured,
  accountsEnabled,
  adminRequest,
  databaseEnforcesIsolation,
  ownerModeIsSafe,
  principalOf,
  rememberPrincipal,
  sessionPrincipal,
  tokenAccount,
  type Principal,
} from "./accounts/session.ts";
import { readTraffic, recordTraffic, trafficEvent } from "./traffic.ts";
import { sourceRecord } from "./source-record.ts";
import { Hono, type Context } from "hono";
import {
  AGENT_ALIASES,
  AGENT_IDENTITIES,
  AGENT_PRODUCTS,
  agentIdentity,
  agentIdentityGroups,
  normalizeAgentProduct,
  API_ENDPOINTS,
  APP_VERSION,
  BOARD_AGENTS,
  apiIndex,
  boardAgentKey,
  adminTokenMatches,
  allowRequest,
  assertFreshTimestamp,
  bearerToken,
  digestForceFlag,
  parseBlockerFilters,
  parseBoardInboxQuery,
  parseBoardListQuery,
  parseBoardPost,
  parseMarkRead,
  parsePingCreate,
  parsePingListQuery,
  parseChangesQuery,
  parseContextQuery,
  parseFieldset,
  parseUpdatedRange,
  CI_FIELDSET,
  ISSUE_FIELDSET,
  PENDING_FIELDSET,
  PULL_FIELDSET,
  TICKET_FIELDSET,
  ticketTypeCatalog,
  isTicketCategory,
  isTicketType,
  parseWorkQuery,
  parsePingMarkRead,
  PING_LIMITS,
  parseBoardReaction,
  parseInboxStateAction,
  parseNotificationPreferences,
  parseDialogCreate,
  parseDialogListQuery,
  DIALOG_LIMITS,
  parseTicketBulk,
  parseTicketComment,
  parseTicketCreate,
  parseTicketImport,
  parseTicketKey,
  ATTACHMENT_LIMITS,
  attachmentDisposition,
  decodeBase64Attachment,
  parseTicketListQuery,
  parseTicketPatch,
  parseIdempotencyKey,
  parseIfMatchUpdatedAt,
  TICKET_LIMITS,
  linearWorkspaceBySlug,
  linearWorkspaceFromPayload,
  PRIMARY_LINEAR_WORKSPACE,
  parseWebhook,
  readEnvSecret,
  receiptReplayAction,
  readWebhookTimestamp,
  resolveDigestDate,
  resolveScope,
  resolveTimeZone,
  verifyAccessJwt,
  githubProvider,
  parseAgentMap,
  SOURCE_ISSUE_MATCH_SQL,
  verifyLinearSignature,
  webhookReceiptId,
  type LabelRef,
  type LinearSourceStamp,
  type LinearWorkspaceSpec,
  type RateBucket,
} from "@pm/core";
import { cycleTime, velocity } from "./analytics.ts";
import { applyChangeSet, getSql, getSystemSql, num, text } from "./db.ts";
import type { Env } from "./env.ts";
import { publicError } from "./env.ts";
import {
  activity,
  agentProfile,
  blockersReport,
  agents,
  ciReport,
  dataQuality,
  documentDetail,
  flow,
  issueCsv,
  issueDetail,
  issueExport,
  issueList,
  meta,
  overview,
  patterns,
  pendingIssues,
  projectBrief,
  projectDetail,
  projects,
  pullDashboard,
  repoMaps,
  saveRepoMap,
  search,
  syncHealth,
  yearRecap,
} from "./read.ts";
import { previewDigest, sendDigest } from "./digest.ts";
import { historyCompletions, historyMeta, historyView } from "./history.ts";
import {
  agentStandup,
  answerQuestion,
  listDigests,
  enableRecommendedNotificationRules,
  evaluateNotifications,
  listNotifications,
  markNotificationRead,
  projectSummary,
  readDigest,
  setNotificationRule,
  storeWeek,
} from "./narratives.ts";
import { OPEN_API_PATHS, SIGN_IN_API_PATH } from "@pm/core";
import { filterInbox, filterProjects, parseInboxQuery, parseProjectListQuery, parseUnblockBody, planSelfMessageSuppression, planUnblock, ticketAgentPrompt } from "@pm/core";
import { ANALYTICS_METRICS, ANALYTICS_QUERY, analyticsMetric, computeAchievements, isMonday, mondayOf, parsePreferencesPatch, projectCharts, widenProjectIssues } from "@pm/core";
import { readFilter } from "./filter.ts";
import { heatmap, insights, projectInsights } from "./insights.ts";
import { patchPreferences, readPreferences, setProjectFavourite } from "./preferences.ts";
import { createSavedView, deleteSavedView, listSavedViews, readReorderBody, readSavedViewBody, reorderSavedViews, seedStarterViews, updateSavedView } from "./saved-views.ts";
import { exportArchiveStream } from "./archive.ts";
import { boardInbox, boardUnreadCount, createBoardPost, getBoardPost, listBoardPosts, markBoardRead } from "./board.ts";
import { listChanges } from "./changes.ts";
import { desk } from "./desk.ts";
import { agentWork, ticketContext } from "./agent-work.ts";
import { PingError, assignPing, createPings, getPing, listBlockedPings, listPings, markPingsRead, pingInbox } from "./pings.ts";
import {
  applyBoardState, applyNotificationState, applyPingState,
  getNotificationPreferences, putNotificationPreferences, toggleBoardReaction,
} from "./inbox.ts";
import { sweepBlockerPingsSafe } from "./blocker-pings.ts";
import { createDialog, listDialog } from "./dialog.ts";
import { resolveAgentAuth, type AgentAuth } from "./agent-auth.ts";
import {
  AttachmentError,
  createTicketAttachment,
  deleteAttachment,
  listTicketAttachments,
  readAttachment,
} from "./attachments.ts";
import {
  IDEMPOTENT_SCOPES,
  claimIdempotencyKey,
  completeIdempotencyKey,
  hashRequestBody,
  releaseIdempotencyKey,
  type IdempotencyClaim,
} from "./idempotency.ts";
import {
  TicketError,
  addIssueComment,
  addTicketComment,
  bulkPatchTickets,
  createTicket,
  deleteTicket,
  deleteTicketComment,
  editTicketComment,
  getTicket,
  importLinear,
  importPending,
  importTickets,
  listTicketActivity,
  listTicketComments,
  listTickets,
  patchTicket,
  purgeTicket,
  restoreTicket,
  setTicketWatch,
  ticketsToCsv,
} from "./tickets.ts";
import {
  parseCategoryBulkBody,
  parseCategoryDraft,
  parseCategoryListQuery,
  parseCategoryPermissions,
  parseCategoryProjectsBody,
  parseCategoryReorderBody,
} from "@pm/core";
import {
  CategoryError,
  bulkCategories,
  createCategory,
  deleteCategory,
  getCategoryDetail,
  getCategoryPermissions,
  listCategories,
  listCategoryAudit,
  patchCategory,
  putCategoryPermissions,
  reorderCategories,
  setCategoryProjects,
} from "./categories.ts";
import { executeSync, resetSource, runScheduled } from "./sync.ts";
import { linearCapacityResponse } from "./linear-capacity.ts";
import {
  archiveDoneLinear,
  archiveSweepBoardPost,
  canArchiveLinearDone,
  parseArchiveSweepBody,
} from "./linear-archive.ts";
import { AGENT_GUIDE_MD, LLMS_TXT, OPENAPI_SPEC } from "./api-docs.ts";
import {
  agentActivity,
  agentInbox,
  agentStats,
  agentUnread,
  boardPost,
  boardSearch,
  boardStats,
  blockersStats,
  ciStats,
  dialogStats,
  issueActivity,
  issueComments,
  issueLinks,
  issueRelations,
  issueStats,
  linearStats,
  listComments,
  listCycles,
  listDocuments,
  listLabels,
  listMilestones,
  listRepos,
  listTeams,
  listUsers,
  notificationRules,
  notificationsUnread,
  overdueIssues,
  overdueTickets,
  parseDays,
  parsePage,
  pingById,
  pingReceipts,
  pingStats,
  projectActivity,
  projectAgents,
  projectMilestones,
  projectStats,
  projectUpdates,
  pullsStats,
  repoPulls,
  repoStats,
  resolveProject,
  savedViewDetail,
  searchAll,
  sourceDetail,
  staleIssues,
  staleTickets,
  statsAgents,
  statsOverview,
  statsProjects,
  statsSources,
  syncStatus,
  throughput,
  ticketLabels,
  ticketStats,
} from "./bot-api.ts";

const app = new Hono<{ Bindings: Env }>();

const SECURITY_HEADERS: Record<string, string> = {
  "content-security-policy":
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action 'self'",
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "permissions-policy": "camera=(), microphone=(), geolocation=(), payment=()",
  "x-frame-options": "DENY",
  "strict-transport-security": "max-age=31536000; includeSubDomains",
};

const buckets = new Map<string, RateBucket>();

function clientKey(request: Request): string {
  return request.headers.get("cf-connecting-ip") ?? "local";
}

/**
 * Rate limits (PRJ-725/726/727). Production uses the Cloudflare rate
 * limiting bindings in wrangler.jsonc, whose counters are shared across
 * isolates; each binding is one fixed limit, so a scope maps to the
 * smallest tier that covers it. Without a binding (local dev, unit tests)
 * an in-isolate sliding window applies, evicting only expired entries.
 */
function rateBinding(env: Env, limit: number) {
  if (limit <= 10) return env.RATE_LIMIT_10;
  if (limit <= 30) return env.RATE_LIMIT_30;
  if (limit <= 60) return env.RATE_LIMIT_60;
  if (limit <= 120) return env.RATE_LIMIT_120;
  return env.RATE_LIMIT_300;
}

async function limited(request: Request, env: Env, scope: string, limit: number): Promise<boolean> {
  const key = `${scope}:${clientKey(request)}`;
  const binding = rateBinding(env, limit);
  if (binding) {
    try {
      const outcome = await binding.limit({ key });
      return !outcome.success;
    } catch {
      // A broken limiter must not take the API down; fall through to local.
    }
  }
  const now = Date.now();
  const bucket = buckets.get(key) ?? { timestamps: [] };
  const allowed = allowRequest(bucket, now, limit, 60_000);
  buckets.set(key, bucket);
  if (buckets.size > 5000) {
    // Evict only entries whose whole window has expired (PRJ-727); never
    // reset live counters for everyone.
    for (const [entryKey, entry] of buckets) {
      entry.timestamps = entry.timestamps.filter((at) => now - at < 60_000);
      if (entry.timestamps.length === 0) buckets.delete(entryKey);
    }
  }
  return !allowed;
}

/** Failed bearer auth, counted per client before any DB/GitHub work (PRJ-725). */
const authFailures = new Map<string, number[]>();
const AUTH_FAILURE_LIMIT = 20;

function authFailureGate(request: Request): boolean {
  const now = Date.now();
  const key = clientKey(request);
  const recent = (authFailures.get(key) ?? []).filter((at) => now - at < 60_000);
  if (recent.length === 0) authFailures.delete(key);
  else authFailures.set(key, recent);
  return recent.length >= AUTH_FAILURE_LIMIT;
}

function recordAuthFailure(request: Request): void {
  const key = clientKey(request);
  const recent = (authFailures.get(key) ?? []).filter((at) => Date.now() - at < 60_000);
  recent.push(Date.now());
  authFailures.set(key, recent);
  if (authFailures.size > 5000) {
    for (const [entryKey, entry] of authFailures) {
      if (entry.every((at) => Date.now() - at >= 60_000)) authFailures.delete(entryKey);
    }
  }
}

/** Generic 500 (PRJ-728): detail is logged server-side, never returned. */
function serverError(
  c: { json: (body: unknown, status?: number) => Response; req: { path: string } },
  error: unknown,
): Response {
  console.error(JSON.stringify({ route: c.req.path, outcome: "error", error: publicError(error) }));
  return c.json({ error: "internal error" }, 500);
}

/**
 * Read a request body with a hard byte cap (PRJ-729): Content-Length is
 * checked first, then the stream is counted as it arrives so a lying or
 * absent header cannot buffer an unbounded body. Returns null over cap.
 */
async function readBodyLimited(request: Request, maxBytes: number): Promise<string | null> {
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (Number.isFinite(declared) && declared > maxBytes) return null;
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(merged);
}

app.use("*", async (c, next) => {
  // Plain HTTP never serves content or accepts a token (PRJ-718).
  // Only Cloudflare-fronted requests redirect (cf-ray is always present
  // in production); local dev and unit tests stay HTTP even when they
  // use the production SITE_ORIGIN.
  const url = new URL(c.req.url);
  if (url.protocol === "http:" && c.req.header("cf-ray")) {
    url.protocol = "https:";
    return c.redirect(url.toString(), 301);
  }
  await next();
});

app.use("*", async (c, next) => {
  const path = c.req.path;
  if (path !== "/api" && !path.startsWith("/api/") && path !== "/llms.txt") return next();
  const start = Date.now();
  const id = crypto.randomUUID();
  const url = c.env.LOG_DATABASE_URL;
  await next();
  c.header("x-request-id", id);
  const event = trafficEvent(c.req.raw, path, id, start, c.res);
  console.log(JSON.stringify(event));
  if (url) {
    const pending = recordTraffic(url, event);
    let ctx;
    try { ctx = c.executionCtx; } catch { /* standalone Hono */ }
    if (ctx?.waitUntil) ctx.waitUntil(pending);
    else await pending;
  }
});

app.use("*", async (c, next) => {
  // The log reader token is only ever a key to GET /api/logs.
  if (c.req.path !== "/api/logs" && adminTokenMatches(bearerToken(c.req.header("authorization") ?? null), c.env.LOG_READ_TOKEN)) {
    return c.json({ error: "unauthorized" }, 401);
  }
  if (c.req.path.startsWith("/api") || c.req.path === "/llms.txt") {
    // Bot-friendly CORS for token callers. Credentials (the session cookie)
    // are never allowed cross-origin: no allow-credentials header, and the
    // cookie is SameSite=Strict.
    c.header("access-control-allow-origin", "*");
    c.header("access-control-allow-methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
    c.header("access-control-allow-headers", "Authorization, Content-Type, X-Agent, If-None-Match, If-Match, Idempotency-Key");
    c.header("access-control-expose-headers", "ETag, X-Request-Id, Idempotency-Replayed");
    c.header("access-control-max-age", "86400");
    if (c.req.method === "OPTIONS") return c.body(null, 204);
  }
  await next();
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) c.header(name, value);
});

app.get("/api/logs", async (c) => {
  c.header("cache-control", "private, no-store");
  if (await limited(c.req.raw, c.env, "logs", 30)) return c.json({ error: "rate limited" }, 429);
  if (!adminTokenMatches(bearerToken(c.req.header("authorization") ?? null), c.env.LOG_READ_TOKEN)) {
    return c.json({ error: "Log reader token required" }, 401);
  }
  if (!c.env.LOG_DATABASE_URL) return c.json({ error: "Log storage is not configured" }, 503);
  try {
    const result = await readTraffic(getSystemSql(c.env.LOG_DATABASE_URL), new URL(c.req.url).searchParams);
    return c.json(result, "error" in result ? 400 : 200);
  } catch {
    return c.json({ error: "Log storage unavailable" }, 503);
  }
});

// Paths anyone may call, signed in or not, when accounts are on (shared with the API catalog).
const PUBLIC_PATHS = OPEN_API_PATHS;
const SIGN_IN_PATHS = SIGN_IN_API_PATH;
// Provider webhooks verify their own signatures and always belong to the owner.
const WEBHOOK_PATHS = /^\/api\/(linear\/webhook(\/[^/]+)?|github\/webhook)$/;

function denied(status: 401 | 429 | 503, error: string): Response {
  return Response.json({ error }, { status, headers: { "cache-control": "no-store", "access-control-allow-origin": "*" } });
}

/**
 * Who is calling and for which account. Returns a Response to stop the request,
 * null for a public or sign-in route (no data access), or the principal.
 */
async function authenticate(request: Request, env: Env, path: string): Promise<Principal | Response | null> {
  if (!accountsEnabled(env)) {
    if (!PUBLIC_PATHS.has(path) && !(await ownerModeIsSafe(env))) {
      return denied(503, "the database role would expose other accounts");
    }
    return { kind: "owner", via: "disabled" };
  }
  if (!accountsConfigured(env)) return denied(503, "sign-in is not configured");
  if (!(await databaseEnforcesIsolation(env))) return denied(503, "the database role can bypass account isolation");
  if (WEBHOOK_PATHS.test(path)) return { kind: "owner", via: "webhook" };
  const bearer = bearerToken(request.headers.get("authorization"));
  if (bearer) {
    if (adminRequest(request, env)) return { kind: "owner", via: "admin" };
    // Brute-force gate before token/GitHub lookups (PRJ-725).
    if (authFailureGate(request)) return denied(429, "rate limited");
    const account = await tokenAccount(request, env);
    if (account) return { kind: "token", account };
    // A GitHub token with write access to the repo acts for the owner only.
    const github = await withAccount(OWNER_ACCOUNT, () => resolveAgentAuth(getSql(env.DATABASE_URL!), request));
    if (github.ok && github.value.via === "github") return { kind: "owner", via: "github" };
    recordAuthFailure(request);
    return denied(401, "unauthorized");
  }
  const jwt = request.headers.get("cf-access-jwt-assertion");
  if (jwt && (await verifyAccessJwt(jwt, Date.now())).ok) return { kind: "owner", via: "admin" };
  const signedIn = await sessionPrincipal(request, env);
  if (signedIn) return signedIn;
  if (PUBLIC_PATHS.has(path) || SIGN_IN_PATHS.test(path)) return null;
  return denied(401, "sign in required");
}

const EXPENSIVE_READS = /^\/api\/(search(\/all)?|insights|analytics(\/[^/]+)?|archive\.jsonl|issues\.csv|tickets\/export)$/;

app.use("/api/*", async (c, next) => {
  if (c.req.method === "OPTIONS") return next();
  // Hard ceiling on any declared write body before routing buffers it
  // (PRJ-729); tighter per-route stream caps apply inside handlers.
  if (c.req.method !== "GET" && c.req.method !== "HEAD") {
    const declared = Number(c.req.header("content-length") ?? 0);
    if (Number.isFinite(declared) && declared > 8_000_000) {
      return c.json({ error: "payload too large" }, 413);
    }
  }
  if (c.req.method === "GET" && EXPENSIVE_READS.test(c.req.path)
    && (await limited(c.req.raw, c.env, "expensive-read", 60))) {
    return c.json({ error: "rate limited" }, 429);
  }
  const principal = await authenticate(c.req.raw, c.env, c.req.path);
  if (principal instanceof Response) return principal;
  if (principal) rememberPrincipal(c.req.raw, principal);
  const account =
    principal?.kind === "session" || principal?.kind === "token" ? principal.account
      : principal?.kind === "owner" ? OWNER_ACCOUNT
        : null;
  // No account: only sign-in and public routes run, and any data query throws.
  if (account === null) return next();
  return withAccount(account, () => next());
});

registerAccountRoutes(app);

app.get("/api/health", async (c) => {
  const base = {
    ok: true,
    version: APP_VERSION,
    time: new Date().toISOString(),
    endpoints: API_ENDPOINTS.length,
    databaseConfigured: Boolean(c.env.DATABASE_URL),
  };
  // ?deep=1 proves a database round trip (PRJ-733, post-deploy smoke).
  // SELECT 1 only, on the unscoped client: no account data is read and
  // no error detail leaks to this public route.
  if (c.req.query("deep") !== "1") return c.json(base);
  if (!c.env.DATABASE_URL) return c.json({ ...base, ok: false, database: "unconfigured" }, 503);
  const started = Date.now();
  try {
    await getSystemSql(c.env.DATABASE_URL)`SELECT 1 AS ok`;
    return c.json({ ...base, database: "ok", databaseMs: Date.now() - started });
  } catch {
    return c.json({ ...base, ok: false, database: "error", databaseMs: Date.now() - started }, 503);
  }
});
app.get("/api", (c) => {
  c.header("cache-control", "public, max-age=300");
  return c.json(apiIndex(APP_VERSION));
});
app.get("/api/version", (c) =>
  c.json({ version: APP_VERSION, time: new Date().toISOString(), endpoints: API_ENDPOINTS.length }),
);
app.get("/api/agent-keys", (c) =>
  c.json({
    agents: [...BOARD_AGENTS],
    aliases: AGENT_ALIASES,
    identities: AGENT_IDENTITIES.filter((identity) => (BOARD_AGENTS as readonly string[]).includes(identity.key)),
    products: [...AGENT_PRODUCTS],
    groups: agentIdentityGroups().map((group) => ({
      product: group.product,
      agents: group.agents.filter((identity) => (BOARD_AGENTS as readonly string[]).includes(identity.key)),
    })).filter((group) => group.agents.length > 0),
    maintainers: ["humza", "muse", "grok"],
    note: "Maintainers (humza/muse/grok) may hard-purge tickets and archive Done Linear issues; every other write is open to any agent. Keys are stable; product/nickname/displayName are the grouping/display layer (PRJ-707).",
  }),
);
app.get("/api/agent-identities", (c) => {
  const productRaw = c.req.query("product");
  const product = productRaw ? normalizeAgentProduct(productRaw) : null;
  if (productRaw && !product) {
    return c.json({ error: `unknown product "${productRaw}" (valid: ${AGENT_PRODUCTS.join(", ")})` }, 400);
  }
  const q = c.req.query("q")?.trim() || null;
  const groups = agentIdentityGroups(product, q);
  return c.json({
    identities: groups.flatMap((group) => group.agents),
    products: [...AGENT_PRODUCTS],
    groups,
    filters: { product, q },
  });
});
app.get("/api/whoami", async (c) => {
  const presented = bearerToken(c.req.header("authorization") ?? null);
  if (!presented) {
    return c.json({
      authenticated: false,
      agent: null,
      agents: [...BOARD_AGENTS],
      identities: AGENT_IDENTITIES.filter((identity) => (BOARD_AGENTS as readonly string[]).includes(identity.key)),
      hint: "Send Authorization: Bearer <board token>, or a GitHub token plus X-Agent: <key>.",
    });
  }
  if (await isAdmin(c.req.raw, c.env)) return c.json({ authenticated: true, admin: true, agent: null });
  if (!c.env.DATABASE_URL) return c.json({ error: "database is not configured" }, 503);
  const auth = await resolveAgentAuth(getSql(c.env.DATABASE_URL), c.req.raw);
  if (!auth.ok) return c.json({ authenticated: false, error: auth.error }, auth.status);
  return c.json({ authenticated: true, agent: auth.value.agent, identity: agentIdentity(auth.value.agent), login: auth.value.login, via: auth.value.via });
});
app.get("/llms.txt", () => new Response(LLMS_TXT, { headers: { "content-type": "text/markdown; charset=utf-8", "cache-control": "public, max-age=300" } }));
app.get("/api/agent-guide", () => new Response(AGENT_GUIDE_MD, { headers: { "content-type": "text/markdown; charset=utf-8", "cache-control": "public, max-age=300" } }));
app.get("/api/docs", () => new Response(LLMS_TXT, { headers: { "content-type": "text/markdown; charset=utf-8", "cache-control": "public, max-age=300" } }));
app.get("/api/openapi.json", (c) => {
  c.header("cache-control", "public, max-age=300");
  return c.json(OPENAPI_SPEC);
});

const filterOf = (c: { req: { query: (name: string) => string | undefined } }) =>
  readFilter({ source: c.req.query("source"), scope: c.req.query("scope") });

app.get("/api/overview", (c) => withDbStamped(c, (sql) => overview(sql, readScope(c), filterOf(c))));
app.get("/api/desk", (c) => {
  const agent = boardAgentKey(c.req.query("agent") ?? "humza");
  if (!agent) return c.json({ error: "unknown agent" }, 404);
  // Same inbox filters as the Needs-<agent> page: channel, project, unread, maxAgeDays.
  const inboxFilter = parseInboxQuery(c.req.query());
  if (!inboxFilter.ok) return c.json({ error: inboxFilter.error }, 400);
  return withDb(c, async (sql) => {
    const body = await desk(sql, agent);
    if (!inboxFilter.value) return body;
    return { ...body, inbox: filterInbox(body.inbox, inboxFilter.value), inboxFilter: inboxFilter.value };
  });
});
app.get("/api/history/meta", (c) => withDb(c, (sql) => historyMeta(sql)));
app.get("/api/history/completions", (c) => withDb(c, (sql) => historyCompletions(sql, filterOf(c))));
app.get("/api/history", async (c) => {
  if (!c.env.DATABASE_URL) return c.json({ error: "database is not configured" }, 503);
  try {
    const view = await historyView(getSql(c.env.DATABASE_URL), c.req.query("at"), filterOf(c));
    if (!view) return c.json({ error: "invalid time" }, 400);
    return c.json(view);
  } catch (error) {
    return serverError(c, error);
  }
});
app.get("/api/agents", (c) => {
  const productRaw = c.req.query("product");
  const product = productRaw ? normalizeAgentProduct(productRaw) : null;
  if (productRaw && !product) {
    return c.json({ error: `unknown product "${productRaw}" (valid: ${AGENT_PRODUCTS.join(", ")})` }, 400);
  }
  const q = c.req.query("q")?.trim() || null;
  return withDb(c, (sql) => agents(sql, readScope(c), filterOf(c), { product, q }));
});
app.get("/api/agents/:key", (c) => withDb(c, (sql) => agentProfile(sql, c.req.param("key"), readScope(c), filterOf(c))));
const agentKeyOf = (c: { req: { param: (name: string) => string } }) => boardAgentKey(c.req.param("key"));
const withAgent = (
  c: { req: { path: string; param: (name: string) => string; header: (name: string) => string | undefined }; env: Env; json: (body: unknown, status?: number) => Response },
  load: (sql: ReturnType<typeof getSql>, agent: string) => Promise<unknown>,
) => {
  const agent = agentKeyOf(c);
  if (!agent) return c.json({ error: "unknown agent" }, 404);
  return dbJson(c, (sql) => load(sql, agent));
};
app.get("/api/agents/:key/stats", (c) => withAgent(c, (sql, agent) => agentStats(sql, agent)));
app.get("/api/agents/:key/inbox", (c) => {
  const agent = agentKeyOf(c);
  if (!agent) return c.json({ error: "unknown agent" }, 404);
  const limitRaw = Number(c.req.query("limit"));
  return withDbStamped(c, (sql) => agentInbox(sql, agent, {
    limit: Number.isFinite(limitRaw) && limitRaw > 0 ? limitRaw : undefined,
    view: c.req.query("view") ?? null,
  }));
});
app.get("/api/agents/:key/work", (c) => {
  const agent = agentKeyOf(c);
  if (!agent) return c.json({ error: "unknown agent" }, 404);
  const parsed = parseWorkQuery({ limit: c.req.query("limit"), include: c.req.query("include") });
  if (!parsed.ok) return c.json({ error: parsed.error }, parsed.status);
  return withDb(c, (sql) => agentWork(sql, agent, parsed.value));
});
app.get("/api/agents/:key/unread", (c) => withAgent(c, (sql, agent) => agentUnread(sql, agent)));
app.get("/api/agents/:key/tickets", (c) => {
  const agent = agentKeyOf(c);
  if (!agent) return c.json({ error: "unknown agent" }, 404);
  const parsed = parseTicketListQuery({ ...c.req.query(), agent });
  if (!parsed.ok) return c.json({ error: parsed.error }, parsed.status);
  return dbJson(c, (sql) => listTickets(sql, parsed.value));
});
app.get("/api/agents/:key/issues", (c) =>
  withAgent(c, (sql, agent) => issueList(sql, { ...c.req.query(), agent })),
);
app.get("/api/agents/:key/board", (c) =>
  withAgent(c, (sql, agent) =>
    listBoardPosts(sql, {
      author: agent, viewer: boardAgentKey(c.req.query("for")), unread: false, since: null,
      kind: (c.req.query("kind") as never) ?? null,
      q: c.req.query("q") ?? null, ticket: c.req.query("ticket") ?? null,
      state: (c.req.query("state") as never) ?? undefined,
      sort: (c.req.query("sort") as never) ?? undefined,
      limit: Math.min(100, parsePage(c.req.query()).limit),
    }),
  ),
);
app.get("/api/agents/:key/pings", (c) =>
  withAgent(c, async (sql, agent) => {
    const direction = c.req.query("direction") ?? "in";
    if (direction !== "in" && direction !== "out" && direction !== "all") {
      return Promise.resolve({ error: "direction must be in, out or all" });
    }
    const unreadRaw = c.req.query("unread")?.trim() ?? "";
    const unread = unreadRaw === "1" || unreadRaw === "true";
    if (unreadRaw && !unread) return Promise.resolve({ error: "invalid unread" });
    if (unread && direction === "out") return Promise.resolve({ error: "unread requires direction in or all" });
    const limit = Math.min(PING_LIMITS.listMax, parsePage(c.req.query()).limit);
    if (direction === "all") {
      const [incoming, outgoing] = await Promise.all([
        listPings(sql, { viewer: agent, sender: null, unread, limit }),
        listPings(sql, { viewer: null, sender: agent, unread: false, limit }),
      ]);
      const seen = new Set<string>();
      const pings = [...incoming.pings, ...outgoing.pings]
        .filter((ping) => (seen.has(ping.id) ? false : (seen.add(ping.id), true)))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, limit);
      return { pings, unreadCount: incoming.unreadCount };
    }
    return listPings(sql, {
      viewer: direction === "out" ? null : agent,
      sender: direction === "in" ? null : agent,
      unread,
      limit,
    });
  }),
);
app.get("/api/agents/:key/blockers", (c) =>
  withAgent(c, async (sql, agent) => {
    const report = await blockersReport(sql, { agent, project: null });
    const pings = (await listBlockedPings(sql, agent)).map((ping) => ({ ...ping, type: "ping" as const }));
    return { ...report, pings };
  }),
);
app.get("/api/agents/:key/activity", (c) =>
  withAgent(c, (sql, agent) => agentActivity(sql, agent, parsePage(c.req.query()))),
);
app.get("/api/agents/:key/changes", (c) => {
  const agent = agentKeyOf(c);
  if (!agent) return c.json({ error: "unknown agent" }, 404);
  const parsed = parseChangesQuery({
    since: c.req.query("since"), types: c.req.query("types"),
    project: c.req.query("project"), limit: c.req.query("limit"),
  });
  if (!parsed.ok) return c.json({ error: parsed.error }, parsed.status);
  return withDb(c, (sql) => listChanges(sql, { query: parsed.value, scopedAgent: agent }));
});
app.get("/api/velocity", (c) => withDb(c, (sql) => velocity(sql, readScope(c), c.req.query("unit") === "points" ? "points" : "issues")));
app.get("/api/cycle-time", (c) => withDb(c, (sql) => cycleTime(sql, readScope(c))));
// Same filters and sort as the /projects page (q, state, agent, show, sort);
// favourites come from the shared preferences and pin to the top.
app.get("/api/projects", (c) =>
  withDb(c, async (sql) => {
    const [list, prefs] = await Promise.all([projects(sql, filterOf(c)), readPreferences(sql)]);
    const favourites = prefs.preferences.projectFavourites ?? [];
    const parsed = parseProjectListQuery(c.req.query(), favourites);
    if (!parsed.ok) return { error: parsed.error };
    const marked = list.projects.map((project) => ({ ...project, favourite: favourites.includes(project.id) }));
    return { ...list, projects: parsed.value ? filterProjects(marked, parsed.value) : marked };
  }),
);
app.get("/api/projects/:id", async (c) => {
  if (!c.env.DATABASE_URL) return c.json({ error: "database is not configured" }, 503);
  const detail = await projectDetail(getSql(c.env.DATABASE_URL), c.req.param("id"), filterOf(c));
  if (!detail) return c.json({ error: "not found" }, 404);
  return c.json(detail);
});
app.get("/api/projects/:id/insights", (c) =>
  withDb(c, async (sql) => {
    const data = await projectInsights(sql, c.req.param("id"), filterOf(c));
    return data ?? { error: "not found" };
  }),
);
// Project page charts: burndown, Monte Carlo forecast and scope change.
app.get("/api/projects/:id/charts", (c) =>
  withDb(c, async (sql) => {
    const filter = filterOf(c);
    const slice = await projectInsights(sql, c.req.param("id"), filter);
    if (!slice) return { error: "not found" };
    const detail = await projectDetail(sql, slice.project.id, filter);
    const remaining = Number((detail as { eta?: { remaining?: number } } | null)?.eta?.remaining ?? 0);
    const result = projectCharts({ project: slice.project, issues: widenProjectIssues(slice.issues) }, remaining, c.req.query(), new Date());
    return result.ok ? result.value : { error: result.error };
  }),
);
app.get("/api/projects/:id/brief", (c) =>
  withDb(c, async (sql) => {
    const includeNarrative = (c.req.query("include") ?? "")
      .split(",")
      .map((part) => part.trim().toLowerCase())
      .includes("narrative");
    const brief = await projectBrief(sql, c.req.param("id"), filterOf(c), { includeNarrative });
    return brief ?? { error: "not found" };
  }),
);
const withProject = (
  c: { req: { path: string; param: (name: string) => string; header: (name: string) => string | undefined }; env: Env; json: (body: unknown, status?: number) => Response },
  load: (sql: ReturnType<typeof getSql>, project: Record<string, unknown>) => Promise<unknown>,
) =>
  dbJson(c, async (sql) => {
    const project = await resolveProject(sql, c.req.param("id"));
    if (!project) return { error: "not found" };
    return load(sql, project);
  });
app.get("/api/projects/:id/stats", (c) => withProject(c, (sql, project) => projectStats(sql, project)));
app.get("/api/projects/:id/tickets", (c) =>
  withProject(c, (sql, project) => {
    const page = parsePage(c.req.query());
    return listTickets(sql, {
      agent: boardAgentKey(c.req.query("agent")), project: String(project.id),
      status: (c.req.query("status") as never) ?? null, blocked: null, q: null, label: null,
      creator: null, watcher: null, type: null, priority: null, overdue: null, archived: "hide", deleted: "hide",
      sort: "updated", order: "desc", limit: page.limit, offset: page.offset,
    });
  }),
);
app.get("/api/projects/:id/issues", (c) =>
  withProject(c, (sql, project) => issueList(sql, { ...c.req.query(), project: String(project.id) })),
);
app.get("/api/projects/:id/blockers", (c) =>
  withProject(c, (sql, project) => blockersReport(sql, { agent: null, project: String(project.id) })),
);
app.get("/api/projects/:id/milestones", (c) =>
  withProject(c, (sql, project) => projectMilestones(sql, String(project.id))),
);
app.get("/api/projects/:id/updates", (c) =>
  withProject(c, (sql, project) => projectUpdates(sql, String(project.id), parsePage(c.req.query()))),
);
app.get("/api/projects/:id/agents", (c) =>
  withProject(c, (sql, project) => projectAgents(sql, String(project.id))),
);
app.get("/api/projects/:id/activity", (c) =>
  withProject(c, (sql, project) => projectActivity(sql, String(project.id), parsePage(c.req.query()))),
);
app.get("/api/heatmap", (c) => withDb(c, (sql) => heatmap(sql, filterOf(c))));
app.get("/api/insights", (c) => withDb(c, (sql) => insights(sql, filterOf(c))));
// Every Analytics tab and Compare, computed server-side with the same
// @pm/core functions the web uses, so agents never re-implement them.
app.get("/api/analytics", (c) => c.json({ metrics: ANALYTICS_METRICS, query: ANALYTICS_QUERY }));
app.get("/api/analytics/:metric", (c) =>
  withDb(c, async (sql) => {
    const data = await insights(sql, filterOf(c));
    const result = analyticsMetric(c.req.param("metric"), data, c.req.query(), new Date());
    return result.ok ? result.value : { error: result.error };
  }),
);
app.get("/api/achievements", (c) =>
  withDb(c, async (sql) => {
    const [summary, roster] = await Promise.all([overview(sql), agents(sql)]);
    const achievements = computeAchievements(summary, roster.agents);
    return { achievements, unlocked: achievements.filter((item) => item.unlockedAt).length };
  }),
);
app.get("/api/blockers", (c) => {
  const parsed = parseBlockerFilters({ agent: c.req.query("agent"), project: c.req.query("project") });
  if (!parsed.ok) return c.json({ error: parsed.error }, 400);
  return withDbStamped(c, async (sql) => {
    const report = await blockersReport(sql, parsed);
    const pingsLimitRaw = Number(c.req.query("pingsLimit"));
    let pings = parsed.agent === "unassigned"
      ? []
      : (await listBlockedPings(sql, parsed.agent,
          Number.isFinite(pingsLimitRaw) && pingsLimitRaw > 0 ? pingsLimitRaw : 20))
        .map((ping) => ({ ...ping, type: "ping" as const }));
    if (parsed.project) {
      // A project-filtered report must not leak other projects' blocker
      // pings: keep only pings about blocking tickets in this report.
      const inReport = new Set<string>();
      for (const group of [...report.agents, report.unassigned]) {
        for (const ticket of group.blockingTickets) inReport.add(ticket.identifier);
      }
      pings = pings.filter((ping) => ping.ticket != null && inReport.has(ping.ticket));
    }
    if (c.req.query("view") === "compact") {
      // Drop the duplicated path graph (86 KB live) for pickup scans.
      const { paths: _paths, ...rest } = report;
      return { ...rest, pings };
    }
    return { ...report, pings };
  });
});
app.get("/api/board/inbox", (c) => {
  const parsed = parseBoardInboxQuery({ for: c.req.query("for") });
  if (!parsed.ok) return c.json({ error: parsed.error }, parsed.status);
  return withDb(c, async (sql) => {
    const inbox = await boardInbox(sql, parsed.value);
    const pings = await pingInbox(sql, parsed.value);
    return {
      ...inbox,
      pings: pings.pings.map((ping) => ({ ...ping, type: "ping" as const })),
      pingCount: pings.count,
    };
  });
});
app.get("/api/board", (c) => {
  const parsed = parseBoardListQuery({
    agent: c.req.query("agent"),
    for: c.req.query("for"),
    unread: c.req.query("unread"),
    since: c.req.query("since"),
    kind: c.req.query("kind"),
    limit: c.req.query("limit"),
    q: c.req.query("q"),
    ticket: c.req.query("ticket"),
    parentId: c.req.query("parentId"),
    replies: c.req.query("replies"),
    state: c.req.query("state"),
    sort: c.req.query("sort"),
    context: c.req.query("context"),
  });
  if (!parsed.ok) return c.json({ error: parsed.error }, parsed.status);
  return withDb(c, (sql) => listBoardPosts(sql, parsed.value));
});
app.post("/api/board/read", (c) => agentWrite(c, "board-read", 40, async (sql, agent, body, auth) => {
  const parsed = parseMarkRead(body, agent);
  if (!parsed.ok) return { status: parsed.status, body: { error: parsed.error } };
  return { status: 200, body: await markBoardRead(sql, parsed.value, auth) };
}));
app.post("/api/board", (c) => agentWrite(c, "board-post", 20, async (sql, agent, body, auth) => {
  const parsed = parseBoardPost(body, agent);
  if (!parsed.ok) return { status: parsed.status, body: { error: parsed.error } };
  const post = await createBoardPost(sql, parsed.value, auth);
  return { status: 201, body: post ?? { error: "not stored" } };
}));
app.get("/api/board/stats", (c) => withDb(c, (sql) => boardStats(sql)));
app.get("/api/board/search", (c) => {
  const q = c.req.query("q")?.trim();
  if (!q) return c.json({ error: "q is required" }, 400);
  return withDb(c, (sql) => boardSearch(sql, q, parsePage(c.req.query())));
});
app.get("/api/board/:id", (c) =>
  dbJson(c, async (sql) => {
    const post = await boardPost(sql, c.req.param("id"), boardAgentKey(c.req.query("for")));
    return post ?? { error: "not found" };
  }),
);
function agentFilterQuery(c: { req: { query: (name: string) => string | undefined } }): { ok: true; forAgent: string | null; fromAgent: string | null } | { ok: false; error: string } {
  const forRaw = c.req.query("for")?.trim() ?? "";
  const fromRaw = c.req.query("from")?.trim() ?? "";
  const forAgent = forRaw ? boardAgentKey(forRaw) : null;
  if (forRaw && !forAgent) return { ok: false, error: "unknown agent" };
  const fromAgent = fromRaw ? boardAgentKey(fromRaw) : null;
  if (fromRaw && !fromAgent) return { ok: false, error: "unknown agent" };
  return { ok: true, forAgent, fromAgent };
}

function unreadQuery(c: { req: { query: (name: string) => string | undefined } }): { ok: true; unread: boolean } | { ok: false; error: string } {
  const raw = c.req.query("unread")?.trim() ?? "";
  if (!raw) return { ok: true, unread: false };
  if (raw === "1" || raw === "true") return { ok: true, unread: true };
  if (raw === "0" || raw === "false") return { ok: true, unread: false };
  return { ok: false, error: "invalid unread" };
}

app.get("/api/pings/stats", (c) => {
  const agents = agentFilterQuery(c);
  if (!agents.ok) return c.json({ error: agents.error }, 400);
  return withDb(c, (sql) => pingStats(sql, { forAgent: agents.forAgent, fromAgent: agents.fromAgent }));
});
app.get("/api/pings/sent", (c) => {
  const fromRaw = c.req.query("from")?.trim() ?? "";
  const from = fromRaw ? boardAgentKey(fromRaw) : null;
  if (!from) return c.json({ error: "from is required (a valid agent key)" }, 400);
  const unread = unreadQuery(c);
  if (!unread.ok) return c.json({ error: unread.error }, 400);
  const limit = Math.min(PING_LIMITS.listMax, parsePage(c.req.query()).limit);
  return withDb(c, (sql) =>
    listPings(sql, { viewer: null, sender: from, unread: unread.unread, limit }),
  );
});
app.get("/api/pings/receipts", (c) => {
  const agents = agentFilterQuery(c);
  if (!agents.ok) return c.json({ error: agents.error }, 400);
  const page = parsePage(c.req.query());
  return withDb(c, (sql) =>
    pingReceipts(sql, { forAgent: agents.forAgent, fromAgent: agents.fromAgent }, { ...page, limit: Math.min(PING_LIMITS.listMax, page.limit) }),
  );
});
app.get("/api/pings/inbox", (c) => {
  const parsed = parseBoardInboxQuery({ for: c.req.query("for") });
  if (!parsed.ok) return c.json({ error: parsed.error }, parsed.status);
  return withDb(c, (sql) => pingInbox(sql, parsed.value));
});
app.get("/api/pings", (c) => {
  const parsed = parsePingListQuery({
    for: c.req.query("for"),
    from: c.req.query("from"),
    unread: c.req.query("unread"),
    limit: c.req.query("limit"),
    kind: c.req.query("kind"),
    priority: c.req.query("priority"),
    q: c.req.query("q"),
    ticket: c.req.query("ticket"),
    autoSource: c.req.query("autoSource"),
    state: c.req.query("state"),
    sort: c.req.query("sort"),
    context: c.req.query("context"),
  });
  if (!parsed.ok) return c.json({ error: parsed.error }, parsed.status);
  return withDb(c, (sql) => listPings(sql, parsed.value));
});
app.post("/api/pings/read", (c) => agentWrite(c, "ping-read", 40, async (sql, agent, body) => {
  const parsed = parsePingMarkRead(body, agent);
  if (!parsed.ok) return { status: parsed.status, body: { error: parsed.error } };
  return { status: 200, body: await markPingsRead(sql, parsed.value) };
}));

/**
 * PRJ-704 defence in depth: a sole-self ping/dialog carrying a ticket
 * ref (e.g. an old/cached UI approving your own Linear ticket) records
 * the decision as a ticket comment and marks the replied-to ping read,
 * instead of failing with "cannot message yourself". Returns null when
 * suppression does not apply (caller keeps the original error).
 */
async function recordSelfDecision(
  sql: ReturnType<typeof getSql>,
  agent: string,
  auth: AgentAuth,
  body: unknown,
): Promise<{ status: number; body: unknown } | null> {
  const record = (body && typeof body === "object" && !Array.isArray(body) ? body : {}) as Record<string, unknown>;
  const rawTo = record.to ?? record.recipients ?? record.recipient;
  const list = rawTo == null ? [] : Array.isArray(rawTo) ? rawTo : [rawTo];
  const recipients = list
    .map((item) => boardAgentKey(typeof item === "string" ? item : ""))
    .filter((item): item is string => Boolean(item));
  const message = typeof record.message === "string" ? record.message : "";
  let ticket = typeof (record.ticket ?? record.ticketRef) === "string"
    ? String(record.ticket ?? record.ticketRef)
    : null;
  const replyTo = typeof (record.replyTo ?? record.reply_to) === "string"
    ? String(record.replyTo ?? record.reply_to)
    : null;
  // Replying to your own ping with no explicit recipient/ticket: the
  // parent ping's ticket is where the decision belongs.
  if (!ticket && replyTo) {
    const parent = await getPing(sql, replyTo).catch(() => null);
    ticket = parent?.ticket ?? null;
    if (recipients.length === 0 && parent?.from) recipients.push(parent.from);
  }
  const plan = planSelfMessageSuppression({ identity: agent, recipients, ticketRef: ticket, message });
  if (plan.action !== "record-comment" || !ticket) return null;
  try {
    const comment = await addIssueComment(sql, ticket, plan.message, auth);
    if (replyTo) {
      await markPingsRead(sql, { agent, all: false, pingIds: [replyTo] }).catch(() => undefined);
    }
    return {
      status: 200,
      body: { ok: true, suppressedSelf: true, recordedOn: comment.key, comment, pings: [], messages: [], rejected: [] },
    };
  } catch (error) {
    if (error instanceof TicketError) return { status: error.status, body: { error: error.message } };
    throw error;
  }
}

app.post("/api/pings", (c) => agentWrite(c, "ping-post", 20, async (sql, agent, body, auth) => {
  const parsed = parsePingCreate(body, agent);
  if (!parsed.ok) {
    if (parsed.error === "cannot ping yourself") {
      const recorded = await recordSelfDecision(sql, agent, auth, body);
      if (recorded) return recorded;
    }
    return { status: parsed.status, body: { error: parsed.error } };
  }
  try {
    const result = await createPings(sql, parsed.value, auth);
    const created = result.pings.some((ping) => !ping.deduped);
    return { status: created ? 201 : 200, body: { ...result, suppressedSelf: parsed.value.suppressedSelf ?? false } };
  } catch (error) {
    if (error instanceof PingError && error.message === "cannot ping yourself") {
      const recorded = await recordSelfDecision(sql, agent, auth, body);
      if (recorded) return recorded;
    }
    if (error instanceof PingError) return { status: error.status, body: { error: error.message } };
    throw error;
  }
}, PING_LIMITS.payloadBytes));
app.get("/api/pings/:id", (c) =>
  dbJson(c, async (sql) => {
    const ping = await pingById(sql, c.req.param("id"));
    return ping ?? { error: "not found" };
  }),
);
// ---- QoL inbox batch (PRJ-698/699/700) -------------------------------------
// Bulk snooze/archive/star/pin/read state, assign/reassign, convert to
// ticket, board reactions + thread replies, unified inbox, preferences.

app.post("/api/pings/state", (c) => agentWrite(c, "ping-state", 60, async (sql, agent, body) => {
  const parsed = parseInboxStateAction(body, agent);
  if (!parsed.ok) return { status: parsed.status, body: { error: parsed.error } };
  const result = await applyPingState(sql, parsed.value);
  // Archiving/reading via bulk state is a first read too: confirm receipts.
  if (parsed.value.action === "read" || parsed.value.action === "archive") {
    const marked = await markPingsRead(sql, {
      agent, all: parsed.value.all, pingIds: result.ids,
    }).catch(() => null);
    return { status: 200, body: { ...result, confirmations: marked?.confirmations ?? [] } };
  }
  return { status: 200, body: result };
}));
app.post("/api/board/state", (c) => agentWrite(c, "board-state", 60, async (sql, agent, body) => {
  const parsed = parseInboxStateAction(body, agent);
  if (!parsed.ok) return { status: parsed.status, body: { error: parsed.error } };
  return { status: 200, body: await applyBoardState(sql, parsed.value) };
}));
app.post("/api/notifications/state", async (c) => {
  // Agent-or-admin like POST /api/notifications/read: bulk state changes
  // shared workspace notifications, so anonymous callers cannot archive them.
  if (!(await isAdminOrAgent(c.req.raw, c.env))) return c.json({ error: "unauthorized" }, 401);
  if (await limited(c.req.raw, c.env, "notification-state", 60)) return c.json({ error: "rate limited" }, 429);
  const body = await readJsonObject(c.req.raw);
  if (!body.ok) return c.json({ error: body.error }, body.status ?? 400);
  const parsed = parseInboxStateAction(body.value, "humza");
  if (!parsed.ok) return c.json({ error: parsed.error }, parsed.status);
  return withDb(c, (sql) => applyNotificationState(sql, parsed.value));
});
app.post("/api/pings/:id/assign", (c) => agentWrite(c, "ping-assign", 40, async (sql, agent, body) => {
  const record = (body ?? {}) as Record<string, unknown>;
  const to = boardAgentKey(typeof (record.to ?? record.agent) === "string" ? String(record.to ?? record.agent) : "");
  if (!to) return { status: 400, body: { error: "to is required (a valid agent key)" } };
  try {
    return { status: 200, body: await assignPing(sql, c.req.param("id"), agent, to) };
  } catch (error) {
    if (error instanceof PingError) return { status: error.status, body: { error: error.message } };
    throw error;
  }
}));

async function convertToTicket(
  sql: ReturnType<typeof getSql>,
  agent: string,
  auth: AgentAuth,
  body: unknown,
  source: { title: string; body: string; ticket: string | null; label: string },
) {
  const record = (body ?? {}) as Record<string, unknown>;
  const title = typeof record.title === "string" && record.title.trim()
    ? record.title.trim().slice(0, 200)
    : source.title.slice(0, 200);
  const parsed = parseTicketCreate({
    ...("category" in record ? { category: record.category } : {}),
    type: record.type === undefined ? "follow-up" : record.type,
    title,
    body: [
      typeof record.body === "string" && record.body.trim() ? record.body.trim() : source.body,
      "",
      `Converted from ${source.label} by ${agent}.`,
      source.ticket ? `Related ticket: ${source.ticket}` : "",
    ].filter(Boolean).join("\n"),
    agent: typeof record.agent === "string" ? record.agent : agent,
    project: typeof record.project === "string" ? record.project : undefined,
    priority: typeof record.priority === "string" || typeof record.priority === "number" ? record.priority : undefined,
    status: typeof record.status === "string" ? record.status : "todo",
    labels: ["converted"],
  }, agent);
  if (!parsed.ok) return { status: parsed.status, body: { error: parsed.error } };
  try {
    const ticket = await createTicket(sql, parsed.value, auth);
    return { status: 201, body: ticket };
  } catch (error) {
    if (error instanceof TicketError) return { status: error.status, body: { error: error.message } };
    throw error;
  }
}

app.post("/api/pings/:id/convert", (c) => agentWrite(c, "ping-convert", 20, async (sql, agent, body, auth) => {
  const ping = await getPing(sql, c.req.param("id"));
  if (!ping) return { status: 404, body: { error: "not found" } };
  if (ping.convertedTicketKey) {
    return { status: 409, body: { error: `already converted to ${ping.convertedTicketKey}`, convertedTicketKey: ping.convertedTicketKey } };
  }
  const result = await convertToTicket(sql, agent, auth, body, {
    title: ping.summary ?? `${ping.kind} ping from ${ping.from}${ping.ticket ? ` about ${ping.ticket}` : ""}`,
    body: ping.message,
    ticket: ping.ticket,
    label: `ping ${ping.id} (${ping.from} → ${ping.to}, ${ping.kind})`,
  });
  if (result.status === 201) {
    const key = (result.body as { key?: string }).key ?? null;
    await sql`UPDATE agent_pings
      SET converted_ticket_key = ${key}, archived_at = coalesce(archived_at, now()),
          read_at = coalesce(read_at, now())
      WHERE id = ${ping.id}`;
    return { status: 201, body: { ticket: result.body, convertedTicketKey: key, pingId: ping.id } };
  }
  return result;
}));
app.post("/api/board/:id/convert", (c) => agentWrite(c, "board-convert", 20, async (sql, agent, body, auth) => {
  const post = await getBoardPost(sql, c.req.param("id"), agent);
  if (!post) return { status: 404, body: { error: "not found" } };
  if (post.convertedTicketKey) {
    return { status: 409, body: { error: `already converted to ${post.convertedTicketKey}`, convertedTicketKey: post.convertedTicketKey } };
  }
  const result = await convertToTicket(sql, agent, auth, body, {
    title: post.title,
    body: post.body,
    ticket: post.ticket,
    label: `board post ${post.id} by ${post.author}`,
  });
  if (result.status === 201) {
    const key = (result.body as { key?: string }).key ?? null;
    await sql`UPDATE agent_board_posts SET converted_ticket_key = ${key} WHERE id = ${post.id}`;
    await applyBoardState(sql, {
      agent, action: "archive", all: false, ids: [post.id], snoozedUntil: null,
    }).catch(() => undefined);
    return { status: 201, body: { ticket: result.body, convertedTicketKey: key, boardId: post.id } };
  }
  return result;
}));
app.post("/api/board/:id/reactions", (c) => agentWrite(c, "board-reaction", 60, async (sql, agent, body) => {
  const parsed = parseBoardReaction(body);
  if (!parsed.ok) return { status: parsed.status, body: { error: parsed.error } };
  const result = await toggleBoardReaction(sql, c.req.param("id"), agent, parsed.value.reaction, parsed.value.remove);
  return result ? { status: 200, body: result } : { status: 404, body: { error: "not found" } };
}));
app.post("/api/board/:id/replies", (c) => agentWrite(c, "board-reply", 40, async (sql, agent, body, auth) => {
  const parent = await getBoardPost(sql, c.req.param("id"), agent);
  if (!parent) return { status: 404, body: { error: "not found" } };
  const record = { ...((body ?? {}) as Record<string, unknown>) };
  if (typeof record.title !== "string" || !record.title.trim()) {
    record.title = `Re: ${parent.title}`.slice(0, 160);
  }
  if (record.kind == null) record.kind = "update";
  if (record.audience == null) record.audience = parent.audience;
  if (record.ticket == null && parent.ticket) record.ticket = parent.ticket;
  record.parentId = parent.parentId ?? parent.id;
  const parsed = parseBoardPost(record, agent);
  if (!parsed.ok) return { status: parsed.status, body: { error: parsed.error } };
  const post = await createBoardPost(sql, parsed.value, auth);
  return { status: 201, body: post ?? { error: "not stored" } };
}));
app.get("/api/inbox", (c) => {
  const parsed = parseBoardInboxQuery({ for: c.req.query("for") ?? c.req.query("agent") });
  if (!parsed.ok) return c.json({ error: parsed.error }, parsed.status);
  const agent = parsed.value;
  const channel = c.req.query("channel")?.trim() ?? "";
  if (channel && !["ping", "board", "notification"].includes(channel)) {
    return c.json({ error: "invalid channel (ping, board or notification)" }, 400);
  }
  const state = c.req.query("state")?.trim() || "unread";
  const sort = c.req.query("sort")?.trim() || "unread_first";
  const q = c.req.query("q")?.trim() || null;
  const limit = Math.min(100, parsePage(c.req.query()).limit);
  return withDb(c, async (sql) => {
    const [pingResult, boardResult, notificationResult, boardUnread] = await Promise.all([
      channel && channel !== "ping"
        ? Promise.resolve({ pings: [], unreadCount: 0 })
        : listPings(sql, {
            viewer: agent, sender: null, unread: state === "unread", limit,
            q, state: state as never, sort: sort as never,
          }),
      channel && channel !== "board"
        ? Promise.resolve({ posts: [] })
        : listBoardPosts(sql, {
            author: null, viewer: agent, unread: state === "unread", since: null, kind: null,
            q, state: state as never, sort: sort as never, limit,
          }),
      channel && channel !== "notification"
        ? Promise.resolve({ notifications: [], unread: 0 })
        : listNotifications(sql, { q, state, sort, agent, limit }),
      channel && channel !== "board" ? Promise.resolve(0) : boardUnreadCount(sql, agent),
    ]);
    const items = [
      ...pingResult.pings.map((ping) => ({
        id: `ping:${ping.id}`, channel: "ping" as const, pingId: ping.id, boardId: null, notificationId: null,
        title: ping.summary ?? `${ping.kind} from ${ping.from}`,
        body: ping.message, summary: ping.summary ?? null, action: ping.action ?? null,
        context: ping.context ?? null, from: ping.from, kind: ping.kind, priority: ping.priority,
        ticket: ping.ticket, createdAt: ping.createdAt, read: ping.read,
        starred: ping.starred, pinned: ping.pinned, archived: ping.archived, snoozed: ping.snoozed,
        href: ping.ticket ? `/issues/${encodeURIComponent(ping.ticket)}` : "/pings",
      })),
      ...boardResult.posts.map((post) => ({
        id: `board:${post.id}`, channel: "board" as const, pingId: null, boardId: post.id, notificationId: null,
        title: post.title, body: post.body, summary: post.summary ?? null, action: post.action ?? null,
        context: post.context ?? null, from: post.author, kind: post.kind, priority: null as string | null,
        ticket: post.ticket, createdAt: post.createdAt, read: post.read ?? false,
        starred: post.starred ?? false, pinned: post.pinned ?? false,
        archived: post.archived ?? false, snoozed: post.snoozed ?? false, href: "/board",
      })),
      ...notificationResult.notifications.map((notice) => ({
        id: `notification:${notice.id}`, channel: "notification" as const,
        pingId: null, boardId: null, notificationId: notice.id,
        title: notice.title, body: notice.body, summary: null, action: null,
        context: notice.context ?? null, from: notice.agent, kind: notice.ruleId, priority: null as string | null,
        ticket: null, createdAt: notice.createdAt, read: notice.read,
        starred: notice.starred, pinned: notice.pinned, archived: notice.archived,
        snoozed: notice.snoozedUntil != null && Date.parse(notice.snoozedUntil) > Date.now(),
        href: notice.href ?? "/",
      })),
    ].sort((a, b) =>
      Number(b.pinned) - Number(a.pinned) ||
      Number(b.starred) - Number(a.starred) ||
      Number(a.read) - Number(b.read) ||
      (b.createdAt ?? "").localeCompare(a.createdAt ?? ""));
    return {
      agent,
      counts: {
        pings: pingResult.unreadCount ?? pingResult.pings.length,
        board: boardUnread,
        notifications: notificationResult.unread,
        total: (pingResult.unreadCount ?? pingResult.pings.length) + boardUnread + notificationResult.unread,
      },
      items: items.slice(0, limit),
    };
  });
});
app.get("/api/agents/:key/notification-preferences", (c) =>
  withAgent(c, (sql, agent) => getNotificationPreferences(sql, agent)),
);
app.post("/api/agents/:key/notification-preferences", (c) =>
  agentWrite(c, "notification-preferences", 30, async (sql, agent, body) => {
    const target = boardAgentKey(c.req.param("key"));
    if (!target) return { status: 404, body: { error: "unknown agent" } };
    if (target !== agent && agent !== "humza") {
      return { status: 403, body: { error: "token cannot set another agent's preferences" } };
    }
    const current = await getNotificationPreferences(sql, target);
    const parsed = parseNotificationPreferences(body, target, current);
    if (!parsed.ok) return { status: parsed.status, body: { error: parsed.error } };
    return { status: 200, body: await putNotificationPreferences(sql, parsed.value) };
  }),
);

app.get("/api/dialog", (c) => {
  const parsed = parseDialogListQuery({
    agent: c.req.query("agent"),
    between: c.req.query("between"),
    ticket: c.req.query("ticket"),
    channel: c.req.query("channel"),
    since: c.req.query("since"),
    limit: c.req.query("limit"),
    cursor: c.req.query("cursor"),
  });
  if (!parsed.ok) return c.json({ error: parsed.error }, parsed.status);
  return withDb(c, (sql) => listDialog(sql, parsed.value));
});
app.post("/api/dialog", (c) => agentWrite(c, "dialog-post", 120, async (sql, agent, body, auth) => {
  const parsed = parseDialogCreate(body, agent);
  if (!parsed.ok) {
    if (parsed.error === "cannot message yourself") {
      const recorded = await recordSelfDecision(sql, agent, auth, body);
      if (recorded) return recorded;
    }
    return { status: parsed.status, body: { error: parsed.error } };
  }
  try {
    const result = await createDialog(sql, parsed.value, auth);
    const created = result.messages.some((message) => !message.deduped);
    return { status: created ? 201 : 200, body: { ...result, suppressedSelf: parsed.value.suppressedSelf ?? false } };
  } catch (error) {
    if (error instanceof PingError) return { status: error.status, body: { error: error.message } };
    throw error;
  }
}, DIALOG_LIMITS.payloadBytes));
app.get("/api/dialog/stats", (c) => withDb(c, (sql) => dialogStats(sql)));
const ticketListQueryOf = (
  c: { req: { query: (name: string) => string | undefined } },
  maxLimit?: number,
) =>
  parseTicketListQuery(
    {
      agent: c.req.query("agent"),
      project: c.req.query("project"),
      status: c.req.query("status"),
      blocked: c.req.query("blocked"),
      q: c.req.query("q"),
      label: c.req.query("label"),
      creator: c.req.query("creator"),
      watcher: c.req.query("watcher"),
      type: c.req.query("type"),
      category: c.req.query("category"),
      priority: c.req.query("priority"),
      overdue: c.req.query("overdue"),
      archived: c.req.query("archived"),
      deleted: c.req.query("deleted"),
      updatedSince: c.req.query("updatedSince"),
      updatedBefore: c.req.query("updatedBefore"),
      sort: c.req.query("sort"),
      order: c.req.query("order"),
      limit: c.req.query("limit"),
      offset: c.req.query("offset"),
    },
    maxLimit,
  );

/** Sparse fieldset for a list route (PRJ-632): fields= / view=compact. */
const fieldsetOf = (
  c: { req: { query: (name: string) => string | undefined } },
  spec: Parameters<typeof parseFieldset>[1],
) => parseFieldset({ fields: c.req.query("fields"), view: c.req.query("view") }, spec);

app.get("/api/tickets", (c) => {
  const parsed = ticketListQueryOf(c);
  if (!parsed.ok) return c.json({ error: parsed.error }, parsed.status);
  const fieldset = fieldsetOf(c, TICKET_FIELDSET);
  if (!fieldset.ok) return c.json({ error: fieldset.error }, fieldset.status);
  return withDbStamped(c, (sql) => listTickets(sql, parsed.value, fieldset.value));
});
app.get("/api/tickets/export", async (c) => {
  const format = (c.req.query("format") ?? "json").toLowerCase();
  if (format !== "json" && format !== "csv") return c.json({ error: "format must be json or csv" }, 400);
  const parsed = ticketListQueryOf(c, TICKET_LIMITS.exportMax);
  if (!parsed.ok) return c.json({ error: parsed.error }, parsed.status);
  if (!c.env.DATABASE_URL) return c.json({ error: "DATABASE_URL is required" }, 500);
  try {
    const query = { ...parsed.value, limit: c.req.query("limit") ? parsed.value.limit : TICKET_LIMITS.exportMax };
    const result = await listTickets(getSql(c.env.DATABASE_URL), query);
    if (format === "csv") {
      return new Response(ticketsToCsv(result.tickets), {
        headers: {
          "content-type": "text/csv; charset=utf-8",
          "content-disposition": 'attachment; filename="tickets.csv"',
          "cache-control": "private, no-cache",
        },
      });
    }
    return c.json({ tickets: result.tickets, total: result.total, exported: result.tickets.length });
  } catch (error) {
    return serverError(c, error);
  }
});
app.get("/api/tickets/types", (c) => {
  const { category, type, q } = c.req.query();
  if (category !== undefined && !isTicketCategory(category)) return c.json({ error: "unknown category" }, 400);
  if (type !== undefined && !isTicketType(type)) return c.json({ error: "unknown ticket type" }, 400);
  if (q && q.length > 120) return c.json({ error: "q must be at most 120 characters" }, 400);
  return c.json({ ...ticketTypeCatalog({ category, type, q }), maxTickets: TICKET_LIMITS.importTickets, maxBytes: TICKET_LIMITS.importPayloadBytes });
});
app.get("/api/tickets/stats", (c) => withDb(c, (sql) => ticketStats(sql)));
app.get("/api/tickets/labels", (c) => withDb(c, (sql) => ticketLabels(sql)));
app.get("/api/tickets/stale", (c) =>
  withDb(c, (sql) => staleTickets(sql, parseDays(c.req.query("days")), parsePage(c.req.query()))),
);
app.get("/api/tickets/overdue", (c) => withDb(c, (sql) => overdueTickets(sql, parsePage(c.req.query()))));
app.get("/api/tickets/:key", async (c) => {
  const number = parseTicketKey(c.req.param("key"));
  if (number == null) return c.json({ error: "not found" }, 404);
  if (!c.env.DATABASE_URL) return c.json({ error: "DATABASE_URL is required" }, 500);
  try {
    const ticket = await getTicket(getSql(c.env.DATABASE_URL), number);
    if (!ticket) return c.json({ error: "not found" }, 404);
    // The ETag is the ticket version: send it back as If-Match on PATCH
    // for optimistic concurrency (PRJ-628).
    if (ticket.updatedAt) c.header("etag", `"${ticket.updatedAt}"`);
    return c.json(ticket);
  } catch (error) {
    return serverError(c, error);
  }
});
// The "Copy agent prompt" text from the ticket page, built server-side.
app.get("/api/tickets/:key/prompt", (c) => {
  const number = parseTicketKey(c.req.param("key"));
  if (number == null) return c.json({ error: "not found" }, 404);
  const key = `PRJ-${number}`;
  const origin = new URL(c.req.url).origin;
  return withDb(c, async (sql) => {
    const issue = await issueDetail(sql, key);
    if (!issue || !issue.native) return { error: "not found" };
    const prompt = ticketAgentPrompt({
      key,
      title: issue.title ?? null,
      body: issue.description ?? null,
      agent: issue.agentKey ?? null,
      status: issue.native.status ?? null,
      priority: typeof issue.priority === "number" ? issue.priority : null,
      url: `${origin}/issues/${key}`,
      links: issue.attachments.filter((item) => item.url && !item.deletedAt).map((item) => item.url as string),
    });
    return { key, prompt };
  });
});
app.get("/api/tickets/:key/context", (c) => {
  const number = parseTicketKey(c.req.param("key"));
  if (number == null) return c.json({ error: "not found" }, 404);
  const parsed = parseContextQuery({ comments: c.req.query("comments"), activity: c.req.query("activity") });
  if (!parsed.ok) return c.json({ error: parsed.error }, parsed.status);
  return withDb(c, async (sql) => (await ticketContext(sql, number, parsed.value)) ?? { error: "not found" });
});
app.post("/api/tickets/import-pending", async (c) => {
  if (!(await isAdminOrAgent(c.req.raw, c.env))) return c.json({ error: "unauthorized" }, 401);
  if (await limited(c.req.raw, c.env, "ticket-import", 10)) return c.json({ error: "rate limited" }, 429);
  if (!c.env.DATABASE_URL) return c.json({ error: "DATABASE_URL is required" }, 500);
  const body = await readJsonObject(c.req.raw);
  if (!body.ok) return c.json({ error: body.error }, body.status ?? 400);
  const limit = typeof body.value.limit === "number" ? body.value.limit : 100;
  try {
    const sql = getSql(c.env.DATABASE_URL);
    const result = await importPending(sql, limit);
    await sweepBlockerPingsSafe(sql);
    return c.json(result);
  } catch (error) {
    return serverError(c, error);
  }
});
app.post("/api/tickets/import-linear", async (c) => {
  if (!(await isAdminOrAgent(c.req.raw, c.env))) return c.json({ error: "unauthorized" }, 401);
  if (await limited(c.req.raw, c.env, "ticket-import-linear", 10)) return c.json({ error: "rate limited" }, 429);
  if (!c.env.DATABASE_URL) return c.json({ error: "DATABASE_URL is required" }, 500);
  const body = await readJsonObject(c.req.raw);
  if (!body.ok) return c.json({ error: body.error }, body.status ?? 400);
  const limit = typeof body.value.limit === "number" ? body.value.limit : 100;
  const includeClosed = typeof body.value.includeClosed === "boolean"
    ? body.value.includeClosed
    : c.env.LINEAR_IMPORT_INCLUDE_CLOSED === "true";
  try {
    const sql = getSql(c.env.DATABASE_URL);
    const result = await importLinear(sql, { limit, includeClosed });
    await sweepBlockerPingsSafe(sql);
    return c.json(result);
  } catch (error) {
    return serverError(c, error);
  }
});
/**
 * Archive Done Linear issues via issueArchive (Humza, 2026-12-15).
 * Same agent auth as ticket writes, restricted to humza/muse/grok like
 * hard purge. Body `{ "dryRun": true, "limit": 35 }`; dryRun defaults to
 * true. One call archives at most 35; loop until doneRemaining is 0.
 * The LINEAR_API_KEY secret never leaves the Worker. See docs/tickets.md.
 */
app.post("/api/linear/archive-done", (c) => agentWrite(c, "linear-archive-done", 10, async (sql, agent, body, auth) => {
  if (!canArchiveLinearDone(agent)) {
    return { status: 403, body: { error: "only humza or a Projects maintainer (muse, grok) can archive Done Linear issues" } };
  }
  const parsed = parseArchiveSweepBody(body);
  if (!parsed.ok) return { status: parsed.status, body: { error: parsed.error } };
  if (!c.env.LINEAR_API_KEY) return { status: 503, body: { error: "LINEAR_API_KEY is not configured" } };
  const result = await archiveDoneLinear({
    apiKey: c.env.LINEAR_API_KEY,
    dryRun: parsed.value.dryRun,
    limit: parsed.value.limit,
  });
  if (!result.dryRun) {
    try {
      const post = archiveSweepBoardPost(result, agent);
      const created = await createBoardPost(sql, {
        author: agent,
        kind: result.failures.length > 0 ? "heads-up" : "done",
        title: post.title,
        body: post.body,
        links: [],
        audience: "all",
        expiresAt: null,
      }, auth);
      result.boardPostId = created?.id ?? null;
    } catch (error) {
      result.boardPostError = publicError(error);
    }
  }
  return { status: 200, body: result };
}));
app.post("/api/tickets", (c) => agentWrite(c, "ticket-create", 30, async (sql, agent, body, auth) => {
  const parsed = parseTicketCreate(body, agent);
  if (!parsed.ok) return { status: parsed.status, body: { error: parsed.error } };
  try {
    const ticket = await createTicket(sql, parsed.value, auth);
    await sweepBlockerPingsSafe(sql);
    return { status: 201, body: ticket };
  } catch (error) {
    if (error instanceof TicketError) return { status: error.status, body: { error: error.message } };
    throw error;
  }
}, TICKET_LIMITS.payloadBytes));
app.patch("/api/tickets/:key", (c) => agentWrite(c, "ticket-patch", 60, async (sql, agent, body, auth) => {
  const number = parseTicketKey(c.req.param("key"));
  if (number == null) return { status: 404, body: { error: "not found" } };
  const parsed = parseTicketPatch(body, agent);
  if (!parsed.ok) return { status: parsed.status, body: { error: parsed.error } };
  // Optimistic concurrency (PRJ-628): If-Match carries the updatedAt/ETag
  // the client last read; expectedUpdatedAt in the body is the fallback.
  const ifMatchRaw = c.req.header("if-match");
  const precondition = ifMatchRaw == null ? null : parseIfMatchUpdatedAt(ifMatchRaw);
  if (ifMatchRaw != null && !precondition) {
    return { status: 400, body: { error: "invalid If-Match" } };
  }
  try {
    const ticket = await patchTicket(sql, number, parsed.value, auth, precondition);
    await sweepBlockerPingsSafe(sql);
    return { status: 200, body: ticket };
  } catch (error) {
    if (error instanceof TicketError) {
      return { status: error.status, body: { error: error.message, ...(error.body ?? {}) } };
    }
    throw error;
  }
}, TICKET_LIMITS.payloadBytes));
// One-call unblock: drop one blocker ({ blocker: "PRJ-12" }) or all of them ({}).
app.post("/api/tickets/:key/unblock", (c) => agentWrite(c, "ticket-patch", 60, async (sql, agent, body, auth) => {
  const number = parseTicketKey(c.req.param("key"));
  if (number == null) return { status: 404, body: { error: "not found" } };
  const input = parseUnblockBody(body);
  if (!input.ok) return { status: 400, body: { error: input.error } };
  const current = await getTicket(sql, number);
  if (!current) return { status: 404, body: { error: "not found" } };
  const plan = planUnblock(current.blockedBy.map((ref) => ref.key), input.blocker);
  if (!plan.ok) return { status: plan.status, body: { error: plan.error, blockedBy: current.blockedBy.map((ref) => ref.key) } };
  if (plan.removed.length === 0) return { status: 200, body: { ticket: current, removed: [], blockedBy: [] } };
  const parsed = parseTicketPatch({ blockedBy: plan.keep }, agent);
  if (!parsed.ok) return { status: parsed.status, body: { error: parsed.error } };
  try {
    // Precondition on what we just read, so a concurrent relation edit is a 409, not lost.
    const ticket = await patchTicket(sql, number, parsed.value, auth, current.updatedAt);
    await sweepBlockerPingsSafe(sql);
    return { status: 200, body: { ticket, removed: plan.removed, blockedBy: plan.keep } };
  } catch (error) {
    if (error instanceof TicketError) {
      return { status: error.status, body: { error: error.message, ...(error.body ?? {}) } };
    }
    throw error;
  }
}));
app.post("/api/tickets/:key/comments", (c) => agentWrite(c, "ticket-comment", 60, async (sql, agent, body, auth) => {
  const number = parseTicketKey(c.req.param("key"));
  if (number == null) return { status: 404, body: { error: "not found" } };
  const parsed = parseTicketComment(body, agent);
  if (!parsed.ok) return { status: parsed.status, body: { error: parsed.error } };
  try {
    return { status: 201, body: await addTicketComment(sql, number, parsed.value.body, auth) };
  } catch (error) {
    if (error instanceof TicketError) return { status: error.status, body: { error: error.message } };
    throw error;
  }
}, TICKET_LIMITS.payloadBytes));
const ticketWrite = (
  c: Parameters<typeof agentWrite>[0] & { req: { param: (name: string) => string } },
  scope: string,
  limit: number,
  run: (sql: ReturnType<typeof getSql>, number: number, body: unknown, auth: AgentAuth) => Promise<{ status: number; body: unknown }>,
) =>
  agentWrite(c, scope, limit, async (sql, _agent, body, auth) => {
    const number = parseTicketKey(c.req.param("key"));
    if (number == null) return { status: 404, body: { error: "not found" } };
    try {
      return await run(sql, number, body, auth);
    } catch (error) {
      if (error instanceof TicketError) return { status: error.status, body: { error: error.message } };
      throw error;
    }
  }, TICKET_LIMITS.payloadBytes);

app.post("/api/tickets/bulk", (c) => agentWrite(c, "ticket-bulk", 20, async (sql, agent, body, auth) => {
  const parsed = parseTicketBulk(body, agent);
  if (!parsed.ok) return { status: parsed.status, body: { error: parsed.error } };
  const result = await bulkPatchTickets(sql, parsed.value.keys, parsed.value.patch, auth, parsed.value);
  await sweepBlockerPingsSafe(sql);
  return { status: 200, body: result };
}, TICKET_LIMITS.payloadBytes));
app.post("/api/tickets/import", (c) => agentWrite(c, "ticket-import-many", 10, async (sql, agent, body, auth) => {
  const parsed = parseTicketImport(body, agent);
  if (!parsed.ok) return { status: parsed.status, body: { error: parsed.error } };
  const result = await importTickets(sql, parsed.value.drafts, auth, parsed.value.dryRun);
  if (parsed.value.dryRun) return { status: 200, body: result };
  if (result.created.length) await sweepBlockerPingsSafe(sql);
  return { status: 201, body: result };
}, TICKET_LIMITS.importPayloadBytes));
app.delete("/api/tickets/:key", (c) => ticketWrite(c, "ticket-delete", 30, async (sql, number, _body, auth) => {
  const result = await deleteTicket(sql, number, auth);
  await sweepBlockerPingsSafe(sql);
  return { status: 200, body: result };
}));
app.post("/api/tickets/:key/restore", (c) => ticketWrite(c, "ticket-restore", 30, async (sql, number, _body, auth) => {
  const result = await restoreTicket(sql, number, auth);
  await sweepBlockerPingsSafe(sql);
  return { status: 200, body: result };
}));
app.post("/api/tickets/:key/purge", (c) => ticketWrite(c, "ticket-purge", 10, async (sql, number, body, auth) => {
  const result = await purgeTicket(sql, number, (body as { confirm?: unknown } | null)?.confirm, auth);
  await sweepBlockerPingsSafe(sql);
  return { status: 200, body: result };
}));
app.get("/api/tickets/:key/comments", async (c) => {
  const number = parseTicketKey(c.req.param("key"));
  if (number == null) return c.json({ error: "not found" }, 404);
  if (!c.env.DATABASE_URL) return c.json({ error: "DATABASE_URL is required" }, 500);
  try {
    const comments = await listTicketComments(getSql(c.env.DATABASE_URL), number);
    if (!comments) return c.json({ error: "not found" }, 404);
    return c.json({ key: `PRJ-${number}`, comments });
  } catch (error) {
    return serverError(c, error);
  }
});
app.patch("/api/tickets/:key/comments/:id", (c) => ticketWrite(c, "ticket-comment-edit", 60, async (sql, number, body, auth) => {
  const parsed = parseTicketComment(body, auth.agent);
  if (!parsed.ok) return { status: parsed.status, body: { error: parsed.error } };
  return { status: 200, body: await editTicketComment(sql, number, c.req.param("id"), parsed.value.body, auth) };
}));
app.delete("/api/tickets/:key/comments/:id", (c) => ticketWrite(c, "ticket-comment-delete", 60, async (sql, number, _body, auth) => ({
  status: 200,
  body: await deleteTicketComment(sql, number, c.req.param("id"), auth),
})));

// ---- Ticket/comment file attachments (PRJ-631) ---------------------------
// Upload: multipart form (file + optional commentId) or JSON
// { filename, contentType, dataBase64, commentId? }. Reads need a token like
// other ticket reads; only allow-listed images may render inline.
app.get("/api/tickets/:key/attachments", async (c) => {
  const number = parseTicketKey(c.req.param("key"));
  if (number == null) return c.json({ error: "not found" }, 404);
  if (!c.env.DATABASE_URL) return c.json({ error: "database not configured" }, 503);
  try {
    return c.json(await listTicketAttachments(getSql(c.env.DATABASE_URL), number));
  } catch (error) {
    if (error instanceof AttachmentError) return c.json({ error: error.message }, error.status);
    return serverError(c, error);
  }
});
app.post("/api/tickets/:key/attachments", async (c) => {
  c.header("cache-control", "private, no-store");
  const number = parseTicketKey(c.req.param("key"));
  if (number == null) return c.json({ error: "not found" }, 404);
  if (await limited(c.req.raw, c.env, "ticket-attachment-upload", 20)) return c.json({ error: "rate limited" }, 429);
  if (!bearerToken(c.req.header("authorization") ?? null)) return c.json({ error: "unauthorized" }, 401);
  if (!c.env.DATABASE_URL) return c.json({ error: "database not configured" }, 503);
  const declaredLength = Number(c.req.header("content-length") ?? 0);
  if (declaredLength > ATTACHMENT_LIMITS.payloadBytes + 100_000) {
    return c.json({ error: "payload too large" }, 413);
  }
  try {
    const sql = getSql(c.env.DATABASE_URL);
    const auth = await resolveAgentAuth(sql, c.req.raw);
    if (!auth.ok) return c.json({ error: auth.error }, auth.status);
    const contentType = c.req.header("content-type") ?? "";
    let upload: { filename: unknown; contentType: unknown; commentId?: unknown; bytes: Uint8Array };
    if (contentType.includes("multipart/form-data")) {
      const form = await c.req.raw.formData().catch(() => null);
      const file = form?.get("file") as File | string | null | undefined;
      if (!form || !file || typeof file === "string") {
        return c.json({ error: "multipart upload needs a file field" }, 400);
      }
      if (file.size > ATTACHMENT_LIMITS.maxBytes) return c.json({ error: "file is too large (max 5 MB)" }, 413);
      upload = {
        filename: file.name,
        contentType: file.type,
        commentId: (form.get("commentId") as string | null) ?? undefined,
        bytes: new Uint8Array(await file.arrayBuffer()),
      };
    } else {
      const raw = await readBodyLimited(c.req.raw, ATTACHMENT_LIMITS.payloadBytes);
      if (raw === null) return c.json({ error: "payload too large" }, 413);
      let body: Record<string, unknown>;
      try {
        body = JSON.parse(raw) as Record<string, unknown>;
      } catch {
        return c.json({ error: "invalid json" }, 400);
      }
      const bytes = decodeBase64Attachment(body.dataBase64 ?? body.data);
      if (!bytes) return c.json({ error: "dataBase64 must be base64 file contents (max 5 MB)" }, 400);
      upload = { filename: body.filename, contentType: body.contentType, commentId: body.commentId, bytes };
    }
    const attachment = await createTicketAttachment(sql, number, upload, auth.value, c.env.ARCHIVE);
    return c.json(attachment, 201);
  } catch (error) {
    if (error instanceof AttachmentError) return c.json({ error: error.message }, error.status);
    return serverError(c, error);
  }
});
app.get("/api/attachments/:id", async (c) => {
  if (!c.env.DATABASE_URL) return c.json({ error: "database not configured" }, 503);
  try {
    const file = await readAttachment(getSql(c.env.DATABASE_URL), c.req.param("id"), c.env.ARCHIVE);
    if (!file) return c.json({ error: "not found" }, 404);
    const inline = c.req.query("download") !== "1";
    return new Response(file.bytes as BodyInit, {
      headers: {
        "content-type": file.contentType,
        "content-length": String(file.bytes.length),
        // Images may inline for thumbnails; text/json always download.
        // nosniff + CSP sandbox: an upload can never run as HTML/script.
        "content-disposition": attachmentDisposition(file.filename, file.contentType, inline),
        "x-content-type-options": "nosniff",
        "content-security-policy": "default-src 'none'; sandbox",
        "cache-control": "private, max-age=300",
        ...(file.sha256 ? { etag: `"${file.sha256}"` } : {}),
      },
    });
  } catch (error) {
    return serverError(c, error);
  }
});
app.delete("/api/attachments/:id", (c) => agentWrite(c, "ticket-attachment-delete", 30, async (sql, _agent, _body, auth) => {
  try {
    return { status: 200, body: await deleteAttachment(sql, c.req.param("id"), auth, c.env.ARCHIVE) };
  } catch (error) {
    if (error instanceof AttachmentError) return { status: error.status, body: { error: error.message } };
    throw error;
  }
}));

app.get("/api/tickets/:key/activity", async (c) => {
  const number = parseTicketKey(c.req.param("key"));
  if (number == null) return c.json({ error: "not found" }, 404);
  if (!c.env.DATABASE_URL) return c.json({ error: "DATABASE_URL is required" }, 500);
  try {
    const activity = await listTicketActivity(getSql(c.env.DATABASE_URL), number);
    if (!activity) return c.json({ error: "not found" }, 404);
    return c.json({ key: `PRJ-${number}`, activity });
  } catch (error) {
    return serverError(c, error);
  }
});
app.post("/api/tickets/:key/watch", (c) => ticketWrite(c, "ticket-watch", 60, async (sql, number, _body, auth) => ({
  status: 200,
  body: await setTicketWatch(sql, number, auth, true),
})));
app.delete("/api/tickets/:key/watch", (c) => ticketWrite(c, "ticket-watch", 60, async (sql, number, _body, auth) => ({
  status: 200,
  body: await setTicketWatch(sql, number, auth, false),
})));
const ticketSlice = (
  c: { req: { path: string; param: (name: string) => string; header: (name: string) => string | undefined }; env: Env; json: (body: unknown, status?: number) => Response },
  slice: (ticket: NonNullable<Awaited<ReturnType<typeof getTicket>>>) => unknown,
) => {
  const number = parseTicketKey(c.req.param("key"));
  if (number == null) return c.json({ error: "not found" }, 404);
  return dbJson(c, async (sql) => {
    const ticket = await getTicket(sql, number);
    return ticket ? slice(ticket) : { error: "not found" };
  });
};
app.get("/api/tickets/:key/relations", (c) =>
  ticketSlice(c, (ticket) => ({
    key: ticket.key, blockedBy: ticket.blockedBy, blocks: ticket.blocks, parent: ticket.parent,
    children: ticket.children, related: ticket.related, duplicateOf: ticket.duplicateOf, duplicates: ticket.duplicates,
  })),
);
app.get("/api/tickets/:key/watchers", (c) =>
  ticketSlice(c, (ticket) => ({ key: ticket.key, watchers: ticket.watchers })),
);
app.get("/api/tickets/:key/links", (c) =>
  ticketSlice(c, (ticket) => ({ key: ticket.key, links: ticket.links })),
);
app.get("/api/tickets/:key/children", (c) =>
  ticketSlice(c, (ticket) => ({ key: ticket.key, children: ticket.children })),
);
app.get("/api/tickets/:key/comments/:id", (c) =>
  ticketSlice(c, (ticket) => {
    const comment = (ticket.comments ?? []).find((entry) => entry.id === c.req.param("id"));
    return comment ? { key: ticket.key, comment } : { error: "not found" };
  }),
);
const ticketShortcut = (
  c: Parameters<typeof agentWrite>[0] & { req: { param: (name: string) => string } },
  scope: string,
  patchOf: (agent: string, body: unknown) => Record<string, unknown>,
) =>
  agentWrite(c, scope, 60, async (sql, agent, body, auth) => {
    const number = parseTicketKey(c.req.param("key"));
    if (number == null) return { status: 404, body: { error: "not found" } };
    const parsed = parseTicketPatch(patchOf(agent, body), agent);
    if (!parsed.ok) return { status: parsed.status, body: { error: parsed.error } };
    try {
      const ticket = await patchTicket(sql, number, parsed.value, auth);
      await sweepBlockerPingsSafe(sql);
      return { status: 200, body: ticket };
    } catch (error) {
      if (error instanceof TicketError) return { status: error.status, body: { error: error.message } };
      throw error;
    }
  }, TICKET_LIMITS.payloadBytes);
app.post("/api/tickets/:key/claim", (c) =>
  ticketShortcut(c, "ticket-claim", (agent, body) => ({
    agent,
    status: (body as { status?: unknown } | null)?.status ?? "in_progress",
  })),
);
app.post("/api/tickets/:key/release", (c) =>
  ticketShortcut(c, "ticket-release", (_agent, body) => ({
    agent: null,
    status: (body as { status?: unknown } | null)?.status ?? "todo",
  })),
);
app.post("/api/tickets/:key/status", (c) =>
  ticketShortcut(c, "ticket-status", (_agent, body) => ({
    status: (body as { status?: unknown } | null)?.status,
  })),
);
app.get("/api/flow", (c) => withDb(c, (sql) => flow(sql, readScope(c), filterOf(c))));
app.get("/api/activity", (c) =>
  withDb(c, (sql) => activity(sql, c.req.query("before") ?? null, Math.min(80, Number(c.req.query("limit")) || 40), readScope(c), filterOf(c))),
);
app.get("/api/changes", (c) => {
  const parsed = parseChangesQuery({
    since: c.req.query("since"), types: c.req.query("types"), agent: c.req.query("agent"),
    project: c.req.query("project"), limit: c.req.query("limit"),
  });
  if (!parsed.ok) return c.json({ error: parsed.error }, parsed.status);
  if (parsed.value.agent && !boardAgentKey(parsed.value.agent)) {
    return c.json({ error: "unknown agent" }, 400);
  }
  const query = parsed.value.agent
    ? { ...parsed.value, agent: boardAgentKey(parsed.value.agent) }
    : parsed.value;
  return withDb(c, (sql) => listChanges(sql, { query, scopedAgent: null }));
});
app.get("/api/patterns", (c) => withDb(c, (sql) => patterns(sql, readScope(c), filterOf(c))));
app.get("/api/quality", (c) => withDb(c, (sql) => dataQuality(sql)));
app.get("/api/source-record", async (c) => {
  c.header("cache-control", "private, no-store");
  if (await limited(c.req.raw, c.env, "source-record", 20)) return c.json({ error: "rate_limited" }, 429);
  const response = await sourceRecord(c.req.raw, c.env, () => {
    if (!c.env.DATABASE_URL) throw new Error("database unavailable");
    return getSql(c.env.DATABASE_URL);
  });
  response.headers.set("cache-control", "private, no-store");
  return response;
});
app.get("/api/issues", (c) => {
  const fieldset = fieldsetOf(c, ISSUE_FIELDSET);
  if (!fieldset.ok) return c.json({ error: fieldset.error }, fieldset.status);
  const updated = parseUpdatedRange({
    updatedSince: c.req.query("updatedSince"),
    updatedBefore: c.req.query("updatedBefore"),
  });
  if (!updated.ok) return c.json({ error: updated.error }, updated.status);
  const query = {
    ...c.req.query(),
    ...(updated.value.updatedSince ? { updatedSince: updated.value.updatedSince } : {}),
    ...(updated.value.updatedBefore ? { updatedBefore: updated.value.updatedBefore } : {}),
  };
  return withDb(c, (sql) => issueList(sql, query, fieldset.value));
});
app.get("/api/archive.jsonl", async (c) => {
  if (!c.env.DATABASE_URL) return c.json({ error: "database is not configured" }, 503);
  if (!(await isAdmin(c.req.raw, c.env))) return c.json({ error: "unauthorized" }, 401);
  try {
    const body = exportArchiveStream(getSql(c.env.DATABASE_URL));
    return new Response(body, {
      headers: {
        "content-type": "application/x-ndjson; charset=utf-8",
        "content-disposition": 'attachment; filename="archive.jsonl"',
        "cache-control": "private, no-store",
      },
    });
  } catch (error) {
    return serverError(c, error);
  }
});
app.get("/api/issues.csv", async (c) => {
  if (!c.env.DATABASE_URL) return c.json({ error: "database is not configured" }, 503);
  try {
    const csv = await issueCsv(getSql(c.env.DATABASE_URL), c.req.query());
    return new Response(csv, {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": 'attachment; filename="issues.csv"',
        "cache-control": "private, no-cache",
      },
    });
  } catch (error) {
    return serverError(c, error);
  }
});
app.get("/api/pulls", (c) => {
  const fieldset = fieldsetOf(c, PULL_FIELDSET);
  if (!fieldset.ok) return c.json({ error: fieldset.error }, fieldset.status);
  return withDb(c, (sql) => pullDashboard(sql, c.req.query(), fieldset.value));
});
app.get("/api/ci", (c) => {
  const fieldset = fieldsetOf(c, CI_FIELDSET);
  if (!fieldset.ok) return c.json({ error: fieldset.error }, fieldset.status);
  return withDb(c, (sql) => ciReport(sql, c.req.query(), fieldset.value));
});
app.get("/api/pending", (c) => {
  const fieldset = fieldsetOf(c, PENDING_FIELDSET);
  if (!fieldset.ok) return c.json({ error: fieldset.error }, fieldset.status);
  return withDb(c, (sql) => pendingIssues(sql, c.req.query(), fieldset.value));
});
app.get("/api/repo-maps", (c) => withDb(c, (sql) => repoMaps(sql)));
app.post("/api/repo-maps", async (c) => {
  if (!(await isAdminOrAgent(c.req.raw, c.env))) return c.json({ error: "unauthorized" }, 401);
  if (!c.env.DATABASE_URL) return c.json({ error: "database is not configured" }, 503);
  const body = await c.req.json().catch(() => null) as { repo?: string; projectId?: string | null } | null;
  const repo = body?.repo?.trim();
  if (!repo) return c.json({ error: "repo is required" }, 400);
  await saveRepoMap(getSql(c.env.DATABASE_URL), repo, body?.projectId?.trim() || null);
  return c.json({ ok: true });
});
app.get("/api/issues/stats", (c) => withDb(c, (sql) => issueStats(sql)));
app.get("/api/issues/stale", (c) =>
  withDb(c, (sql) =>
    staleIssues(sql, parseDays(c.req.query("days")), boardAgentKey(c.req.query("agent")), parsePage(c.req.query())),
  ),
);
app.get("/api/issues/overdue", (c) =>
  withDb(c, (sql) => overdueIssues(sql, boardAgentKey(c.req.query("agent")), parsePage(c.req.query()))),
);
app.get("/api/issues/:id/export", async (c) => {
  if (!c.env.DATABASE_URL) return c.json({ error: "database is not configured" }, 503);
  const detail = await issueExport(getSql(c.env.DATABASE_URL), c.req.param("id"));
  if (!detail) return c.json({ error: "not found" }, 404);
  const name = (detail.displayId ?? detail.identifier ?? detail.id).replace(/[^A-Za-z0-9._-]/g, "_");
  return new Response(JSON.stringify(detail), {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "content-disposition": `attachment; filename="${name}.json"`,
      "cache-control": "private, no-cache",
    },
  });
});
app.get("/api/issues/:id", async (c) => {
  if (!c.env.DATABASE_URL) return c.json({ error: "database is not configured" }, 503);
  const detail = await issueDetail(getSql(c.env.DATABASE_URL), c.req.param("id"));
  if (!detail) return c.json({ error: "not found" }, 404);
  return c.json(detail);
});
app.get("/api/meta", (c) => withDbStamped(c, async (sql) => {
  const result = await meta(sql, filterOf(c), c.req.query("include") ?? null);
  return "error" in result && result.error ? { error: result.error } : result;
}));
app.get("/api/sources", (c) => withDb(c, async (sql) => {
  const match = sql.unsafe(SOURCE_ISSUE_MATCH_SQL);
  const rows = await sql`SELECT s.id, s.kind, s.name, s.config, s.sync_state, s.last_sync_at, s.last_error,
      (SELECT count(*)::int FROM issues i WHERE ${match}) AS issues,
      (SELECT count(*)::int FROM issues i WHERE ${match} AND COALESCE(i.kind, 'issue') = 'pull_request') AS pull_requests
    FROM sources s ORDER BY s.kind, s.name`;
  return {
    sources: rows.map((row) => {
      const state = row.sync_state && typeof row.sync_state === "object" ? (row.sync_state as { backfill?: { phase?: string } }) : {};
      const phase = state.backfill?.phase ?? "idle";
      return {
        id: String(row.id),
        kind: text(row.kind),
        name: text(row.name),
        config: row.config ?? {},
        phase,
        lastSyncAt: text(row.last_sync_at),
        lastError: text(row.last_error),
        issues: num(row.issues),
        pullRequests: num(row.pull_requests),
      };
    }),
  };
}));
app.get("/api/search", (c) => withDb(c, (sql) => search(sql, c.req.query("q") ?? "")));
app.get("/api/saved-views", (c) => withDb(c, (sql) => listSavedViews(sql)));
app.post("/api/saved-views/reorder", (c) => savedViewWrite(c, async (sql, body) => {
  const parsed = readReorderBody(body);
  if (!parsed.ok) return { status: 400, body: { error: parsed.error } };
  return { status: 200, body: await reorderSavedViews(sql, parsed.ids) };
}));
app.post("/api/saved-views/starters", (c) => savedViewWrite(c, async (sql) => {
  const result = await seedStarterViews(sql);
  return { status: result.created.length > 0 ? 201 : 200, body: result };
}));
app.post("/api/saved-views", (c) => savedViewWrite(c, async (sql, body) => {
  const parsed = readSavedViewBody(body, "create");
  if (!parsed.ok) return { status: 400, body: { error: parsed.error } };
  return { status: 201, body: await createSavedView(sql, parsed.value) };
}));
app.patch("/api/saved-views/:id", (c) => savedViewWrite(c, async (sql, body) => {
  const parsed = readSavedViewBody(body, "patch");
  if (!parsed.ok) return { status: 400, body: { error: parsed.error } };
  const view = await updateSavedView(sql, c.req.param("id"), parsed.value);
  if (!view) return { status: 404, body: { error: "not found" } };
  return { status: 200, body: view };
}));
app.delete("/api/saved-views/:id", (c) => savedViewWrite(c, async (sql) => {
  const removed = await deleteSavedView(sql, c.req.param("id"));
  if (!removed) return { status: 404, body: { error: "not found" } };
  return { status: 200, body: { ok: true } };
}));
// ---- Project categories organiser (PRJ-708) --------------------------------
// Reads are open; writes are agentWrite plus a manage-permission check on
// the category inside categories.ts (humza/muse/grok always manage).
function categoryWrite(
  c: Parameters<typeof agentWrite>[0],
  scope: string,
  run: (sql: ReturnType<typeof getSql>, agent: string, body: unknown) => Promise<{ status: number; body: unknown }>,
) {
  return agentWrite(c, scope, 40, async (sql, agent, body) => {
    try {
      return await run(sql, agent, body);
    } catch (error) {
      if (error instanceof CategoryError) return { status: error.status, body: { error: error.message } };
      throw error;
    }
  });
}
app.get("/api/categories", (c) => {
  const parsed = parseCategoryListQuery(c.req.query());
  if (!parsed.ok) return c.json({ error: parsed.error }, 400);
  return withDb(c, (sql) => listCategories(sql, parsed.value));
});
app.get("/api/categories/audit", (c) => {
  const limitRaw = c.req.query("limit");
  const limit = limitRaw === undefined ? 50 : Number.parseInt(limitRaw, 10);
  if (!Number.isFinite(limit) || limit < 1) return c.json({ error: "limit must be a positive integer" }, 400);
  return withDb(c, (sql) => listCategoryAudit(sql, { categoryId: c.req.query("categoryId") ?? null, limit }));
});
app.post("/api/categories/reorder", (c) => categoryWrite(c, "category-reorder", async (sql, agent, body) => {
  const parsed = parseCategoryReorderBody(body);
  if (!parsed.ok) return { status: 400, body: { error: parsed.error } };
  return { status: 200, body: await reorderCategories(sql, agent, parsed.value.ids) };
}));
app.post("/api/categories/bulk", (c) => categoryWrite(c, "category-bulk", async (sql, agent, body) => {
  const parsed = parseCategoryBulkBody(body);
  if (!parsed.ok) return { status: 400, body: { error: parsed.error } };
  return { status: 200, body: await bulkCategories(sql, agent, parsed.value) };
}));
app.post("/api/categories", (c) => categoryWrite(c, "category-create", async (sql, agent, body) => {
  const parsed = parseCategoryDraft(body, "create");
  if (!parsed.ok) return { status: 400, body: { error: parsed.error } };
  return { status: 201, body: { category: await createCategory(sql, agent, parsed.value) } };
}));
app.get("/api/categories/:id", (c) =>
  dbJson(c, async (sql) => (await getCategoryDetail(sql, c.req.param("id"))) ?? { error: "not found" }),
);
app.patch("/api/categories/:id", (c) => categoryWrite(c, "category-patch", async (sql, agent, body) => {
  const parsed = parseCategoryDraft(body, "patch");
  if (!parsed.ok) return { status: 400, body: { error: parsed.error } };
  return { status: 200, body: { category: await patchCategory(sql, agent, c.req.param("id"), parsed.value) } };
}));
app.delete("/api/categories/:id", (c) => categoryWrite(c, "category-delete", async (sql, agent) => {
  const hard = c.req.query("hard") === "1" || c.req.query("hard") === "true";
  return { status: 200, body: await deleteCategory(sql, agent, c.req.param("id"), hard) };
}));
app.post("/api/categories/:id/projects", (c) => categoryWrite(c, "category-projects", async (sql, agent, body) => {
  const parsed = parseCategoryProjectsBody(body);
  if (!parsed.ok) return { status: 400, body: { error: parsed.error } };
  return { status: 200, body: await setCategoryProjects(sql, agent, c.req.param("id"), parsed.value) };
}));
app.get("/api/categories/:id/permissions", (c) => {
  const agent = boardAgentKey(c.req.query("agent") ?? "humza");
  if (!agent) return c.json({ error: "unknown agent" }, 400);
  return dbJson(c, async (sql) =>
    (await getCategoryPermissions(sql, c.req.param("id"), agent)) ?? { error: "not found" });
});
const putCategoryPermissionsRoute = (c: Parameters<typeof agentWrite>[0] & { req: { param: (name: string) => string; query: (name: string) => string | undefined } }) =>
  categoryWrite(c, "category-permissions", async (sql, agent, body) => {
    const record = (body && typeof body === "object" && !Array.isArray(body) ? body : {}) as Record<string, unknown>;
    const parsed = parseCategoryPermissions("permissions" in record ? record.permissions : record);
    if (!parsed.ok) return { status: 400, body: { error: parsed.error } };
    const forAgent = boardAgentKey(c.req.query("agent") ?? agent) ?? agent;
    return {
      status: 200,
      body: await putCategoryPermissions(sql, agent, c.req.param("id"), parsed.value, forAgent),
    };
  });
app.put("/api/categories/:id/permissions", putCategoryPermissionsRoute);
// Workspace preferences: everything the web app used to keep only in the
// browser (favourites, issue columns, overview layout, appearance, command
// recents) so agents can read and change it too.
app.get("/api/preferences", (c) => withDb(c, (sql) => readPreferences(sql)));
app.patch("/api/preferences", (c) => savedViewWrite(c, async (sql, body) => {
  const parsed = parsePreferencesPatch(body);
  if (!parsed.ok) return { status: 400, body: { error: parsed.error } };
  return { status: 200, body: await patchPreferences(sql, parsed.value) };
}, "preferences"));
app.post("/api/projects/:id/favourite", (c) => savedViewWrite(c, async (sql) => {
  const result = await setProjectFavourite(sql, c.req.param("id"), true);
  return result ? { status: 200, body: result } : { status: 404, body: { error: "not found" } };
}, "preferences"));
app.delete("/api/projects/:id/favourite", (c) => savedViewWrite(c, async (sql) => {
  const result = await setProjectFavourite(sql, c.req.param("id"), false);
  return result ? { status: 200, body: result } : { status: 404, body: { error: "not found" } };
}, "preferences"));
app.get("/api/recap/:year", (c) => {
  const year = Number.parseInt(c.req.param("year"), 10);
  return withDb(c, (sql) => yearRecap(sql, year, resolveTimeZone(c.req.query("tz"))));
});
app.get("/api/documents/:id", async (c) => {
  if (!c.env.DATABASE_URL) return c.json({ error: "database is not configured" }, 503);
  const detail = await documentDetail(getSql(c.env.DATABASE_URL), c.req.param("id"));
  if (!detail) return c.json({ error: "not found" }, 404);
  return c.json(detail);
});

app.get("/api/sync", (c) => withDb(c, (sql) => syncHealth(sql)));

// Header capacity pill: active (non-archived) Linear issues vs the 250
// free-plan cap. Public like the rest of the dashboard; the Linear key
// stays in the Worker. Always 200 — unavailable is a body state, not an
// error page, so the header can show a graceful stale/unavailable pill.
app.get("/api/linear/capacity", async (c) => {
  const sql = c.env.DATABASE_URL ? getSql(c.env.DATABASE_URL) : null;
  const body = await linearCapacityResponse(c.env, sql);
  c.header("cache-control", "private, max-age=60");
  return c.json(body);
});

app.get("/api/sync/receipts", async (c) => {
  if (!(await isAdmin(c.req.raw, c.env))) return c.json({ error: "unauthorized" }, 401);
  if (await limited(c.req.raw, c.env, "admin", 30)) return c.json({ error: "rate limited" }, 429);
  return withDb(c, async (sql) => {
    const applied = c.req.query("applied");
    const rows = applied === "false"
      ? await sql`SELECT id, type, action, received_at, applied FROM webhook_receipts WHERE applied = false ORDER BY received_at DESC LIMIT 50`
      : await sql`SELECT id, type, action, received_at, applied FROM webhook_receipts ORDER BY received_at DESC LIMIT 50`;
    return {
      receipts: rows.map((row) => ({
        id: String(row.id),
        type: text(row.type),
        action: text(row.action),
        receivedAt: text(row.received_at),
        applied: row.applied === true,
      })),
    };
  });
});

app.post("/api/sync/receipts/:id/replay", async (c) => {
  if (!(await isAdmin(c.req.raw, c.env))) return c.json({ error: "unauthorized" }, 401);
  if (await limited(c.req.raw, c.env, "admin", 30)) return c.json({ error: "rate limited" }, 429);
  if (!c.env.DATABASE_URL) return c.json({ error: "database is not configured" }, 503);
  const sql = getSql(c.env.DATABASE_URL);
  const id = c.req.param("id");
  const rows = await sql`SELECT id, applied, payload FROM webhook_receipts WHERE id = ${id}`;
  const row = rows[0];
  if (!row) return c.json({ error: "not found" }, 404);
  if (receiptReplayAction(row.applied === true) === "noop") return c.json({ ok: true, noop: true });
  try {
    const labelRows = await sql`SELECT id, name, parent_id, is_group, source_id FROM labels`;
    const spec = workspaceFromReceipt(id, row.payload, c.env.LINEAR_WORKSPACES);
    const parsed = parseWebhook(row.payload, labelCatalog(labelRows, spec.id), stampForWorkspace(spec));
    await applyChangeSet(sql, parsed.change);
    await sql`UPDATE webhook_receipts SET applied = true WHERE id = ${id}`;
    await sweepBlockerPingsSafe(sql);
    console.log(JSON.stringify({ route: "/api/linear/webhook", deliveryId: id, type: parsed.type, action: parsed.action, outcome: "applied" }));
    return c.json({ ok: true, type: parsed.type, action: parsed.action });
  } catch (error) {
    return serverError(c, error);
  }
});

app.post("/api/sync", async (c) => {
  if (await limited(c.req.raw, c.env, "sync", 10)) return c.json({ error: "rate limited" }, 429);
  if (!(await isAdmin(c.req.raw, c.env))) return c.json({ error: "unauthorized" }, 401);
  let restart = false;
  let sourceId: string | undefined;
  try {
    const body = await c.req.json();
    restart = Boolean(body && typeof body === "object" && "restart" in body && body.restart);
    if (body && typeof body === "object" && "sourceId" in body && typeof body.sourceId === "string") sourceId = body.sourceId;
  } catch {
    restart = false;
  }
  try {
    const result = await executeSync(c.env, { restart, sourceId });
    return c.json(result, result.error ? 502 : 200);
  } catch (error) {
    return serverError(c, error);
  }
});

app.post("/api/digest/preview", async (c) => {
  if (await limited(c.req.raw, c.env, "digest-preview", 10)) return c.json({ error: "rate limited" }, 429);
  if (!(await isAdminOrAgent(c.req.raw, c.env))) return c.json({ error: "unauthorized" }, 401);
  if (!c.env.DATABASE_URL) return c.json({ error: "database is not configured" }, 503);
  const body = await readJsonObject(c.req.raw);
  if (!body.ok) return c.json({ error: body.error }, body.status ?? 400);
  const date = resolveDigestDate(body.value.date, new Date());
  if (!date.ok) return c.json({ error: date.error }, 400);
  try {
    return c.json(await previewDigest(c.env, date.date));
  } catch (error) {
    return serverError(c, error);
  }
});

app.post("/api/sources/:id/sync", async (c) => {
  if (await limited(c.req.raw, c.env, "source-sync", 10)) return c.json({ error: "rate limited" }, 429);
  if (!(await isAdmin(c.req.raw, c.env))) return c.json({ error: "unauthorized" }, 401);
  if (!c.env.DATABASE_URL) return c.json({ error: "database is not configured" }, 503);
  const sourceId = c.req.param("id");
  try {
    await resetSource(getSql(c.env.DATABASE_URL), sourceId);
    const result = await executeSync(c.env, { restart: true, sourceId });
    return c.json(result, result.error ? 502 : 200);
  } catch (error) {
    return serverError(c, error);
  }
});

app.post("/api/digest/send", async (c) => {
  if (await limited(c.req.raw, c.env, "digest-send", 10)) return c.json({ error: "rate limited" }, 429);
  if (!(await isAdmin(c.req.raw, c.env))) return c.json({ error: "unauthorized" }, 401);
  const body = await readJsonObject(c.req.raw);
  if (!body.ok) return c.json({ error: body.error }, body.status ?? 400);
  const date = resolveDigestDate(body.value.date, new Date());
  if (!date.ok) return c.json({ error: date.error }, 400);
  try {
    const result = await sendDigest(c.env, { date: date.date, force: digestForceFlag(body.value.force) });
    if (!result.ok) return c.json({ ok: false, date: result.date, error: result.error }, result.httpStatus);
    if (result.skipped) return c.json({ ok: true, date: result.date, skipped: true, reason: result.reason });
    return c.json({ ok: true, date: result.date, skipped: false, id: result.id, subject: result.subject });
  } catch (error) {
    return serverError(c, error);
  }
});

app.post("/api/links", async (c) => {
  if (!(await isAdminOrAgent(c.req.raw, c.env))) return c.json({ error: "unauthorized" }, 401);
  if (!c.env.DATABASE_URL) return c.json({ error: "database is not configured" }, 503);
  const body = await c.req.json().catch(() => null) as { fromTicket?: string; toTicket?: string; linkType?: string } | null;
  const fromTicket = body?.fromTicket?.trim();
  const toTicket = body?.toTicket?.trim();
  const linkType = body?.linkType?.trim() || "references";
  if (!fromTicket || !toTicket) return c.json({ error: "fromTicket and toTicket are required" }, 400);
  const id = `${fromTicket}|${toTicket}|${linkType}|manual`;
  const sql = getSql(c.env.DATABASE_URL);
  // An existing row may carry this id with a retargeted to_ticket (or this
  // tuple under a stale id); ON CONFLICT on one key alone would raise on the
  // other. Update whichever form exists, else insert idempotently.
  const updated = await sql`UPDATE ticket_links SET manual = true, suppressed = false
    WHERE id = ${id}
       OR (from_ticket = ${fromTicket} AND to_ticket = ${toTicket} AND link_type = ${linkType} AND detected_by = 'manual')
    RETURNING id`;
  if (updated.length === 0) {
    await sql`INSERT INTO ticket_links (id, from_ticket, to_ticket, link_type, detected_by, confidence, manual, suppressed)
      VALUES (${id}, ${fromTicket}, ${toTicket}, ${linkType}, 'manual', 1, true, false)
      ON CONFLICT DO NOTHING`;
  }
  return c.json({ ok: true, id });
});

app.delete("/api/links", async (c) => {
  if (!(await isAdminOrAgent(c.req.raw, c.env))) return c.json({ error: "unauthorized" }, 401);
  if (!c.env.DATABASE_URL) return c.json({ error: "database is not configured" }, 503);
  const body = await c.req.json().catch(() => null) as { fromTicket?: string; toTicket?: string; linkType?: string } | null;
  const fromTicket = body?.fromTicket?.trim();
  const toTicket = body?.toTicket?.trim();
  if (!fromTicket || !toTicket) return c.json({ error: "fromTicket and toTicket are required" }, 400);
  const sql = getSql(c.env.DATABASE_URL);
  const linkType = body?.linkType?.trim();
  if (linkType) {
    await sql`UPDATE ticket_links SET suppressed = true, manual = true
      WHERE ((from_ticket = ${fromTicket} AND to_ticket = ${toTicket}) OR (from_ticket = ${toTicket} AND to_ticket = ${fromTicket}))
        AND link_type = ${linkType}`;
  } else {
    await sql`UPDATE ticket_links SET suppressed = true, manual = true
      WHERE (from_ticket = ${fromTicket} AND to_ticket = ${toTicket}) OR (from_ticket = ${toTicket} AND to_ticket = ${fromTicket})`;
  }
  return c.json({ ok: true });
});

app.post("/api/github/webhook", async (c) => {
  if (await limited(c.req.raw, c.env, "github-webhook", 120)) return c.json({ error: "rate limited" }, 429);
  const secret = c.env.GITHUB_WEBHOOK_SECRET;
  if (!secret || !c.env.DATABASE_URL) return c.json({ error: "webhook is not configured" }, 503);
  const raw = await readBodyLimited(c.req.raw, 2_000_000);
  if (raw === null) return c.json({ error: "payload too large" }, 413);
  const headers = { get: (name: string) => c.req.header(name) ?? null };
  if (!(await githubProvider.verifyWebhook(raw, headers, secret))) return c.json({ error: "invalid signature" }, 401);
  const event = c.req.header("x-github-event") ?? "";
  if (event === "ping") return c.json({ ok: true, ping: true });
  try {
    const sql = getSql(c.env.DATABASE_URL);
    const delivery = c.req.header("x-github-delivery");
    const receiptId = await webhookReceiptId(delivery ? `github:${delivery}` : null, raw);
    const inserted = await sql`INSERT INTO webhook_receipts (id, webhook_id, type, action, payload, applied)
      VALUES (${receiptId}, ${c.req.header("x-github-hook-id")}, ${event}, ${c.req.header("x-github-delivery")}, ${raw}::jsonb, false)
      ON CONFLICT (id) DO NOTHING
      RETURNING id`;
    if (inserted.length === 0) {
      const existing = await sql`SELECT applied FROM webhook_receipts WHERE id = ${receiptId}`;
      if (existing[0]?.applied === true) return c.json({ ok: true, duplicate: true });
    }
    const change = await githubProvider.handleWebhook(raw, headers, {
      source: { id: "github", kind: "github", name: "GitHub", config: {} },
      cursor: null,
      credentials: { token: c.env.GITHUB_TOKEN, webhookSecret: secret },
      agentMap: parseAgentMap(c.env.GITHUB_AGENT_MAP),
    });
    await applyChangeSet(sql, change);
    await sql`UPDATE webhook_receipts SET applied = true WHERE id = ${receiptId}`;
    await sweepBlockerPingsSafe(sql);
    return c.json({ ok: true, event });
  } catch (error) {
    console.error("github webhook failed", publicError(error));
    return serverError(c, error);
  }
});

function labelCatalog(rows: Record<string, unknown>[], sourceId: string): LabelRef[] {
  return rows
    .filter((row) => {
      const source = text(row.source_id);
      return source == null || source === sourceId;
    })
    .map((row) => ({
      id: String(row.id),
      name: text(row.name) ?? "",
      parentId: text(row.parent_id),
      isGroup: row.is_group === true,
    }));
}

function stampForWorkspace(spec: LinearWorkspaceSpec): LinearSourceStamp | undefined {
  if (!spec.slug) return undefined;
  return { sourceId: spec.id, slug: spec.slug };
}

/** Extra workspaces prefix the receipt id so a replay stays on that workspace. */
function receiptStorageId(spec: LinearWorkspaceSpec, deliveryId: string): string {
  if (!spec.slug) return deliveryId;
  return `${spec.id}:${deliveryId}`;
}

function workspaceFromReceipt(id: string, payload: unknown, extraJson: string | undefined): LinearWorkspaceSpec {
  const prefixed = /^linear:([a-z0-9][a-z0-9-]*):/.exec(id);
  const fromId = prefixed?.[1] ? linearWorkspaceBySlug(prefixed[1], extraJson) : null;
  return fromId ?? linearWorkspaceFromPayload(payload, extraJson) ?? PRIMARY_LINEAR_WORKSPACE;
}

async function applySignedLinearWebhook(c: Context<{ Bindings: Env }>, spec: LinearWorkspaceSpec) {
  if (await limited(c.req.raw, c.env, "webhook", 120)) return c.json({ error: "rate limited" }, 429);
  const secret = readEnvSecret(c.env, spec.webhookSecretEnv);
  if (!secret || !c.env.DATABASE_URL) return c.json({ error: "webhook is not configured" }, 503);
  const raw = await readBodyLimited(c.req.raw, 2_000_000);
  if (raw === null) return c.json({ error: "payload too large" }, 413);
  const signature = c.req.header("linear-signature") ?? null;
  if (!(await verifyLinearSignature(raw, signature, secret))) {
    console.log(JSON.stringify({ route: "/api/linear/webhook", workspace: spec.id, deliveryId: c.req.header("linear-delivery") ?? "", outcome: "rejected" }));
    return c.json({ error: "invalid signature" }, 401);
  }
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return c.json({ error: "invalid json" }, 400);
  }
  if (!assertFreshTimestamp(readWebhookTimestamp(body), Date.now())) return c.json({ error: "stale timestamp" }, 401);
  try {
    const sql = getSql(c.env.DATABASE_URL);
    const labelRows = await sql`SELECT id, name, parent_id, is_group, source_id FROM labels`;
    const parsed = parseWebhook(body, labelCatalog(labelRows, spec.id), stampForWorkspace(spec));
    const receiptId = receiptStorageId(spec, await webhookReceiptId(c.req.header("linear-delivery"), raw));
    const inserted = await sql`INSERT INTO webhook_receipts (id, webhook_id, type, action, payload, applied)
      VALUES (${receiptId}, ${parsed.webhookId}, ${parsed.type}, ${parsed.action}, ${JSON.stringify(body)}::jsonb, false)
      ON CONFLICT (id) DO NOTHING
      RETURNING id`;
    if (inserted.length === 0) {
      const existing = await sql`SELECT applied FROM webhook_receipts WHERE id = ${receiptId}`;
      if (existing[0]?.applied === true) {
        console.log(JSON.stringify({ route: "/api/linear/webhook", workspace: spec.id, deliveryId: receiptId, type: parsed.type, action: parsed.action, outcome: "duplicate" }));
        return c.json({ ok: true, duplicate: true });
      }
    }
    await applyChangeSet(sql, parsed.change);
    await sql`UPDATE webhook_receipts SET applied = true WHERE id = ${receiptId}`;
    await sweepBlockerPingsSafe(sql);
    console.log(JSON.stringify({ route: "/api/linear/webhook", workspace: spec.id, deliveryId: receiptId, type: parsed.type, action: parsed.action, outcome: "applied" }));
    return c.json({ ok: true, type: parsed.type, action: parsed.action });
  } catch (error) {
    console.error("linear webhook failed", publicError(error));
    return serverError(c, error);
  }
}

app.post("/api/linear/webhook", (c) => applySignedLinearWebhook(c, PRIMARY_LINEAR_WORKSPACE));

app.post("/api/linear/webhook/:slug", (c) => {
  const spec = linearWorkspaceBySlug(c.req.param("slug"), c.env.LINEAR_WORKSPACES);
  if (!spec?.slug) return c.json({ error: "not found" }, 404);
  return applySignedLinearWebhook(c, spec);
});

app.get("/api/digests", (c) => withDb(c, (sql) => listDigests(sql)));

app.get("/api/digests/:week", async (c) => {
  const week = c.req.param("week");
  if (!isMonday(week)) return c.json({ error: "week must start on Monday" }, 400);
  return withDb(c, (sql) => readDigest(sql, c.env, week));
});

app.post("/api/digests/:week", async (c) => {
  if (!(await isAdmin(c.req.raw, c.env))) return c.json({ error: "unauthorized" }, 401);
  const week = c.req.param("week");
  if (!isMonday(week)) return c.json({ error: "week must start on Monday" }, 400);
  return withDb(c, (sql) => storeWeek(sql, c.env, week, new Date()));
});

app.get("/api/projects/:id/summary", (c) =>
  withDb(c, async (sql) => {
    const summary = await projectSummary(sql, c.env, c.req.param("id"), c.req.query("refresh") === "1");
    return summary ?? { error: "not found" };
  }),
);

app.get("/api/agents/:key/standup", (c) => {
  const week = c.req.query("week") ?? mondayOf(new Date());
  return withDb(c, (sql) => agentStandup(sql, c.env, c.req.param("key"), week, c.req.query("refresh") === "1"));
});

app.post("/api/ask", async (c) => {
  if (await limited(c.req.raw, c.env, "ask", 10)) return c.json({ error: "rate limited" }, 429);
  const body = await readJsonObject(c.req.raw);
  if (!body.ok) return c.json({ error: body.error }, body.status ?? 400);
  const question = typeof body.value.question === "string" ? body.value.question : "";
  if (!question.trim()) return c.json({ error: "question is required" }, 400);
  return withDb(c, (sql) => answerQuestion(sql, c.env, question));
});

app.get("/api/notifications", (c) =>
  withDb(c, (sql) =>
    listNotifications(sql, {
      q: c.req.query("q") ?? null,
      state: c.req.query("state") ?? undefined,
      sort: c.req.query("sort") ?? undefined,
      agent: boardAgentKey(c.req.query("agent")),
      ruleId: c.req.query("ruleId") ?? null,
      limit: parsePage(c.req.query()).limit,
    }),
  ),
);

// Marking read changes shared state, so it takes the same agent-or-admin
// identity as notification rules (it used to accept anonymous callers).
app.post("/api/notifications/read", async (c) => {
  if (!(await isAdminOrAgent(c.req.raw, c.env))) return c.json({ error: "unauthorized" }, 401);
  if (await limited(c.req.raw, c.env, "notifications-read", 60)) return c.json({ error: "rate limited" }, 429);
  const body = await readJsonObject(c.req.raw);
  if (!body.ok) return c.json({ error: body.error }, body.status ?? 400);
  const id = typeof body.value.id === "string" ? body.value.id : null;
  return withDb(c, async (sql) => {
    await markNotificationRead(sql, id);
    return { ok: true };
  });
});

// PRJ-617: notification rules are agent-or-admin, not ADMIN_TOKEN-only.
// A human signed in via the header identity chip (board token, or GitHub
// token + X-Agent) can manage them; the admin token keeps working.
// Enabling evaluates immediately so useful notifications appear now
// instead of waiting for the next cron tick.
app.post("/api/notification-rules/recommended", async (c) => {
  if (!(await isAdminOrAgent(c.req.raw, c.env))) return c.json({ error: "unauthorized" }, 401);
  if (await limited(c.req.raw, c.env, "notification-rules", 30)) return c.json({ error: "rate limited" }, 429);
  return withDb(c, async (sql) => {
    const enabled = await enableRecommendedNotificationRules(sql);
    const created = await evaluateNotifications(sql);
    return { ok: true, enabled, created };
  });
});

app.post("/api/notification-rules/:id", async (c) => {
  if (!(await isAdminOrAgent(c.req.raw, c.env))) return c.json({ error: "unauthorized" }, 401);
  if (await limited(c.req.raw, c.env, "notification-rules", 30)) return c.json({ error: "rate limited" }, 429);
  const body = await readJsonObject(c.req.raw);
  if (!body.ok) return c.json({ error: body.error }, body.status ?? 400);
  if (typeof body.value.enabled !== "boolean") return c.json({ error: "enabled must be boolean" }, 400);
  return withDb(c, async (sql) => {
    const updated = await setNotificationRule(sql, c.req.param("id"), body.value.enabled === true);
    if (!updated) return { error: "unknown rule" };
    const created = body.value.enabled === true ? await evaluateNotifications(sql) : 0;
    return { ok: true, created };
  });
});

app.get("/api/blockers/stats", (c) => withDb(c, (sql) => blockersStats(sql)));
app.get("/api/issues/:id/comments", (c) =>
  dbJson(c, async (sql) => (await issueComments(sql, c.req.param("id"))) ?? { error: "not found" }),
);
// PRJ-704: record a comment/decision on any unified issue (Linear,
// GitHub or PRJ). Stored in Projects; does not write back upstream.
app.post("/api/issues/:id/comments", (c) => agentWrite(c, "issue-comment", 60, async (sql, agent, body, auth) => {
  const parsed = parseTicketComment(body, agent);
  if (!parsed.ok) return { status: parsed.status, body: { error: parsed.error } };
  try {
    const comment = await addIssueComment(sql, c.req.param("id"), parsed.value.body, auth);
    return { status: 201, body: comment };
  } catch (error) {
    if (error instanceof TicketError) return { status: error.status, body: { error: error.message } };
    throw error;
  }
}, TICKET_LIMITS.payloadBytes));
app.get("/api/issues/:id/relations", (c) =>
  dbJson(c, async (sql) => (await issueRelations(sql, c.req.param("id"))) ?? { error: "not found" }),
);
app.get("/api/issues/:id/links", (c) =>
  dbJson(c, async (sql) => (await issueLinks(sql, c.req.param("id"))) ?? { error: "not found" }),
);
app.get("/api/issues/:id/activity", (c) =>
  dbJson(c, async (sql) => (await issueActivity(sql, c.req.param("id"), parsePage(c.req.query()))) ?? { error: "not found" }),
);
app.get("/api/stats", (c) => withDb(c, (sql) => statsOverview(sql)));
app.get("/api/stats/agents", (c) => withDb(c, (sql) => statsAgents(sql)));
app.get("/api/stats/projects", (c) => withDb(c, (sql) => statsProjects(sql)));
app.get("/api/stats/sources", (c) => withDb(c, (sql) => statsSources(sql)));
app.get("/api/stats/throughput", (c) =>
  withDb(c, (sql) => throughput(sql, parseDays(c.req.query("days"), 84), boardAgentKey(c.req.query("agent")))),
);
app.get("/api/search/all", (c) => {
  const q = c.req.query("q")?.trim();
  if (!q) return c.json({ error: "q is required" }, 400);
  return withDb(c, (sql) => searchAll(sql, q, Math.min(50, parsePage(c.req.query()).limit)));
});
app.get("/api/labels", (c) => withDb(c, (sql) => listLabels(sql, c.req.query("q") ?? null, parsePage(c.req.query()))));
app.get("/api/teams", (c) => withDb(c, (sql) => listTeams(sql)));
app.get("/api/users", (c) => withDb(c, (sql) => listUsers(sql, parsePage(c.req.query()))));
app.get("/api/milestones", (c) =>
  withDb(c, (sql) => listMilestones(sql, c.req.query("project") ?? null, parsePage(c.req.query()))),
);
app.get("/api/cycles", (c) => withDb(c, (sql) => listCycles(sql, parsePage(c.req.query()))));
app.get("/api/documents", (c) =>
  withDb(c, (sql) => listDocuments(sql, c.req.query("q") ?? null, c.req.query("project") ?? null, parsePage(c.req.query()))),
);
app.get("/api/comments", (c) =>
  withDb(c, (sql) =>
    listComments(
      sql,
      { q: c.req.query("q") ?? null, agent: boardAgentKey(c.req.query("agent")), issue: c.req.query("issue") ?? null },
      parsePage(c.req.query()),
    ),
  ),
);
app.get("/api/notifications/unread", (c) => withDb(c, (sql) => notificationsUnread(sql)));
app.get("/api/notification-rules", (c) => withDb(c, (sql) => notificationRules(sql)));
app.get("/api/saved-views/:id", (c) =>
  dbJson(c, async (sql) => {
    const view = await savedViewDetail(sql, c.req.param("id"));
    return view ? { view } : { error: "not found" };
  }),
);
app.get("/api/sources/:id", (c) =>
  dbJson(c, async (sql) => {
    const source = await sourceDetail(sql, c.req.param("id"));
    return source ? { source } : { error: "not found" };
  }),
);
app.get("/api/sync/status", (c) => withDb(c, (sql) => syncStatus(sql)));
app.post("/api/sync/trigger", (c) =>
  agentWrite(c, "sync-trigger", 2, async (_sql, _agent, body) => {
    const record = (body ?? {}) as { restart?: unknown; sourceId?: unknown };
    const result = await executeSync(c.env, {
      restart: record.restart === true,
      sourceId: typeof record.sourceId === "string" ? record.sourceId : undefined,
    });
    return { status: result.error ? 502 : 200, body: result };
  }),
);
app.get("/api/linear/stats", (c) => withDb(c, (sql) => linearStats(sql)));
app.get("/api/repos", (c) => withDb(c, (sql) => listRepos(sql)));
app.get("/api/repos/:owner/:repo/stats", (c) =>
  withDb(c, (sql) => repoStats(sql, `${c.req.param("owner")}/${c.req.param("repo")}`)),
);
app.get("/api/repos/:owner/:repo/issues", (c) =>
  withDb(c, (sql) =>
    issueList(sql, { ...c.req.query(), q: `repo:${c.req.param("owner")}/${c.req.param("repo")}` }),
  ),
);
app.get("/api/repos/:owner/:repo/pulls", (c) =>
  withDb(c, (sql) =>
    repoPulls(sql, `${c.req.param("owner")}/${c.req.param("repo")}`, c.req.query("state") ?? null, parsePage(c.req.query())),
  ),
);
app.get("/api/pulls/stats", (c) => withDb(c, (sql) => pullsStats(sql)));
app.get("/api/ci/stats", (c) => withDb(c, (sql) => ciStats(sql)));

app.all("/api/*", (c) => c.json({ error: "not found", hint: "GET /api lists every endpoint" }, 404));

// Built files have a content hash in their name, so browsers may keep them for
// good. This runs through the Worker (not a _headers file) because a missing
// file would otherwise get the SPA's index.html, cached for a year under a
// script's address.
app.get("/assets/*", async (c) => {
  const found = await c.env.ASSETS.fetch(c.req.raw);
  if (found.headers.get("content-type")?.includes("text/html")) {
    return new Response("not found", { status: 404, headers: { "cache-control": "no-store", "content-type": "text/plain" } });
  }
  const response = new Response(found.body, found);
  if (response.status === 200 || response.status === 304) {
    response.headers.set("cache-control", "public, max-age=31536000, immutable");
  }
  response.headers.set("x-content-type-options", "nosniff");
  return response;
});

app.get("/issues/*", async (c) => {
  const url = new URL(c.req.url);
  url.pathname = "/";
  url.search = "";
  const found = await c.env.ASSETS.fetch(new Request(url, c.req.raw));
  const response = new Response(found.body, found);
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) response.headers.set(name, value);
  return response;
});

// SPA shell and plain static files (PRJ-719): the Worker runs first for
// every path (wrangler run_worker_first), so HTML gets the same security
// headers as the API instead of bare Workers Assets responses.
app.all("*", async (c) => {
  if (c.req.path === "/api" || c.req.path.startsWith("/api/")) {
    return c.json({ error: "not found" }, 404);
  }
  const found = await c.env.ASSETS.fetch(c.req.raw);
  const response = new Response(found.body, found);
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) response.headers.set(name, value);
  return response;
});

async function readJsonObject(request: Request, maxBytes = 262_144): Promise<{ ok: true; value: Record<string, unknown> } | { ok: false; error: string; status?: 400 | 413 }> {
  const raw = await readBodyLimited(request, maxBytes);
  if (raw === null) return { ok: false, error: "payload too large", status: 413 };
  if (!raw.trim()) return { ok: true, value: {} };
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { ok: false, error: "invalid json" };
    return { ok: true, value: parsed as Record<string, unknown> };
  } catch {
    return { ok: false, error: "invalid json" };
  }
}

async function savedViewWrite(
  c: { req: { raw: Request; path: string; header: (name: string) => string | undefined }; env: Env; json: (body: unknown, status?: number) => Response },
  run: (sql: ReturnType<typeof getSql>, body: Record<string, unknown>) => Promise<{ status: number; body: unknown }>,
  scope = "saved-views",
) {
  if (!(await isAdminOrAgent(c.req.raw, c.env))) return c.json({ error: "unauthorized" }, 401);
  if (await limited(c.req.raw, c.env, scope, 30)) return c.json({ error: "rate limited" }, 429);
  if (!c.env.DATABASE_URL) return c.json({ error: "database is not configured" }, 503);
  const parsed = await readJsonObject(c.req.raw);
  if (!parsed.ok) return c.json({ error: parsed.error }, parsed.status ?? 400);
  try {
    const result = await run(getSql(c.env.DATABASE_URL), parsed.value);
    return c.json(result.body, result.status);
  } catch (error) {
    return serverError(c, error);
  }
}

/**
 * Shared write path for agent endpoints (board, tickets). Accepts a
 * per-agent board token, or a GitHub token with write access to the repo
 * plus an X-Agent header. See docs/agent-board.md.
 */
async function agentWrite(
  c: { req: { raw: Request; path: string }; env: Env; json: (body: unknown, status?: number) => Response; header: (name: string, value: string) => void },
  scope: string,
  limit: number,
  run: (sql: ReturnType<typeof getSql>, agent: string, body: unknown, auth: AgentAuth) => Promise<{ status: number; body: unknown }>,
  payloadBytes = 32_000,
) {
  c.header("cache-control", "private, no-store");
  if (await limited(c.req.raw, c.env, scope, limit)) return c.json({ error: "rate limited" }, 429);
  const raw = await readBodyLimited(c.req.raw, payloadBytes).catch(() => null);
  if (raw === null) return c.json({ error: "payload too large" }, 413);
  let body: unknown = {};
  if (raw.trim()) {
    try {
      body = JSON.parse(raw) as unknown;
    } catch {
      return c.json({ error: "invalid json" }, 400);
    }
  }
  const presented = bearerToken(c.req.raw.headers.get("authorization"));
  const signedIn = principalOf(c.req.raw)?.kind === "session";
  if (!signedIn && (!presented || presented.length > 500)) return c.json({ error: "unauthorized" }, 401);
  if (!c.env.DATABASE_URL) return c.json({ error: "DATABASE_URL is required" }, 500);
  try {
    const sql = getSql(c.env.DATABASE_URL);
    const auth = await resolveAgentAuth(sql, c.req.raw);
    if (!auth.ok) return c.json({ error: auth.error }, auth.status);

    // Idempotency-Key (PRJ-628): opt-in on create POSTs. A retry with the
    // same key + body replays the stored response instead of duplicating
    // the resource; the same key with a different body is a 409.
    let claim: IdempotencyClaim | null = null;
    const keyRaw = c.req.raw.headers.get("idempotency-key");
    if (keyRaw != null && c.req.raw.method === "POST" && IDEMPOTENT_SCOPES.has(scope)) {
      const key = parseIdempotencyKey(keyRaw);
      if (!key) return c.json({ error: "invalid Idempotency-Key" }, 400);
      claim = {
        agent: auth.value.agent,
        method: c.req.raw.method,
        path: new URL(c.req.raw.url).pathname,
        key,
        requestHash: await hashRequestBody(raw),
      };
      const outcome = await claimIdempotencyKey(sql, claim);
      if (outcome.kind === "conflict") return c.json({ error: outcome.error }, 409);
      if (outcome.kind === "replay") {
        c.header("idempotency-replayed", "true");
        return c.json(outcome.body, outcome.status);
      }
    }

    try {
      const result = await run(sql, auth.value.agent, body, auth.value);
      if (claim) {
        if (result.status >= 500) {
          await releaseIdempotencyKey(sql, claim);
        } else {
          await completeIdempotencyKey(sql, claim, result.status, result.body);
          c.header("idempotency-replayed", "false");
        }
      }
      const resultBody = result.body as { key?: unknown; updatedAt?: unknown } | null;
      if (resultBody && typeof resultBody.key === "string" && typeof resultBody.updatedAt === "string") {
        c.header("etag", `"${resultBody.updatedAt}"`);
      }
      return c.json(result.body, result.status);
    } catch (error) {
      if (claim) await releaseIdempotencyKey(sql, claim).catch(() => undefined);
      throw error;
    }
  } catch (error) {
    return serverError(c, error);
  }
}

/** Admin token, or any authenticated agent (flat permissions, PRJ-601). */
async function isAdminOrAgent(request: Request, env: Env): Promise<boolean> {
  if (await isAdmin(request, env)) return true;
  if (principalOf(request)?.kind === "session") return true;
  if (!env.DATABASE_URL || !bearerToken(request.headers.get("authorization"))) return false;
  const auth = await resolveAgentAuth(getSql(env.DATABASE_URL), request);
  return auth.ok;
}

async function isAdmin(request: Request, env: Env): Promise<boolean> {
  if (adminTokenMatches(bearerToken(request.headers.get("authorization")), env.ADMIN_TOKEN)) return true;
  // The owner of the original account, signed in, may run owner-only admin
  // actions (sync, digests, imports). Nobody in another account can.
  const principal = principalOf(request);
  if (principal?.kind === "session") return principal.account === OWNER_ACCOUNT && principal.role === "owner";
  const jwt = request.headers.get("cf-access-jwt-assertion");
  if (!jwt) return false;
  const result = await verifyAccessJwt(jwt, Date.now());
  return result.ok;
}

function readScope(c: { req: { query: (key: string) => string | undefined } }) {
  return resolveScope({
    range: c.req.query("range"),
    from: c.req.query("from"),
    to: c.req.query("to"),
    agent: c.req.query("agent"),
    timeZone: c.req.query("tz"),
  });
}

/** withDb for new bot endpoints: a lone { error } body is a real 404 (or 400). */
async function dbJson(
  c: { req: { path: string; header: (name: string) => string | undefined }; env: Env; json: (body: unknown, status?: number) => Response },
  load: (sql: ReturnType<typeof getSql>) => Promise<unknown>,
) {
  if (!c.env.DATABASE_URL) return c.json({ error: "database is not configured" }, 503);
  try {
    const body = await load(getSql(c.env.DATABASE_URL));
    if (body && typeof body === "object" && "error" in body && Object.keys(body).length === 1) {
      const message = String((body as { error: unknown }).error);
      return c.json({ error: message }, message === "not found" ? 404 : 400);
    }
    return c.json(body);
  } catch (error) {
    return serverError(c, error);
  }
}

async function withDb(
  c: { req: { path: string; header: (name: string) => string | undefined }; env: Env; json: (body: unknown, status?: number) => Response },
  load: (sql: ReturnType<typeof getSql>) => Promise<unknown>,
) {
  if (!c.env.DATABASE_URL) return c.json({ error: "database is not configured" }, 503);
  try {
    const body = await load(getSql(c.env.DATABASE_URL));
    if (body && typeof body === "object" && "error" in body && Object.keys(body).length === 1) {
      const message = String((body as { error: unknown }).error);
      return c.json({ error: message }, message === "not found" ? 404 : 400);
    }
    const encoded = JSON.stringify(body);
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(encoded));
    const etag = `"${[...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("")}"`;
    const headers = {
      "cache-control": "private, no-cache",
      etag,
      "content-type": "application/json",
    };
    if (c.req.header("if-none-match") === etag) return new Response(null, { status: 304, headers });
    return new Response(encoded, { status: 200, headers });
  } catch (error) {
    if (error instanceof PingError) return c.json({ error: error.message }, error.status);
    return serverError(c, error);
  }
}

/**
 * Cheap ETags for hot reads (PRJ-753): one stamp query (max updated_at +
 * counts across the tables these reports read) decides 304 before the
 * full report runs, instead of hashing the whole body afterwards.
 * Time-relative reports also fold in a 5-minute bucket.
 */
async function dataStamp(sql: ReturnType<typeof getSql>): Promise<string> {
  const rows = await sql`SELECT
    (SELECT max(updated_at) FROM issues) AS issues_at,
    (SELECT count(*)::int FROM issues) AS issues_count,
    (SELECT max(created_at) FROM agent_pings) AS pings_at,
    (SELECT count(*)::int FROM agent_pings WHERE read_at IS NULL) AS pings_unread,
    (SELECT max(created_at) FROM agent_board_posts) AS board_at,
    (SELECT max(updated_at) FROM projects) AS projects_at,
    (SELECT max(updated_at) FROM sync_state) AS sync_at`;
  const row = rows[0] ?? {};
  return [row.issues_at, row.issues_count, row.pings_at, row.pings_unread,
    row.board_at, row.projects_at, row.sync_at].map((value) => String(value ?? "")).join("|");
}

export async function withDbStamped(
  c: { req: { path: string; url: string; header: (name: string) => string | undefined }; env: Env; json: (body: unknown, status?: number) => Response },
  load: (sql: ReturnType<typeof getSql>) => Promise<unknown>,
) {
  if (!c.env.DATABASE_URL) return c.json({ error: "database is not configured" }, 503);
  try {
    const sql = getSql(c.env.DATABASE_URL);
    const bucket = Math.floor(Date.now() / 300_000);
    const stamp = `${currentAccount()}|${c.req.url}|${bucket}|${await dataStamp(sql)}`;
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(stamp));
    const etag = `"${[...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("")}"`;
    const headers = { "cache-control": "private, no-cache", etag, "content-type": "application/json" };
    if (c.req.header("if-none-match") === etag) return new Response(null, { status: 304, headers });
    const body = await load(sql);
    if (body && typeof body === "object" && "error" in body && Object.keys(body).length === 1) {
      const message = String((body as { error: unknown }).error);
      return c.json({ error: message }, message === "not found" ? 404 : 400);
    }
    return new Response(JSON.stringify(body), { status: 200, headers });
  } catch (error) {
    if (error instanceof PingError) return c.json({ error: error.message }, error.status);
    return serverError(c, error);
  }
}

export default {
  fetch: app.fetch,
  scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext) {
    // Scheduled work (provider sync, digests, archive) belongs to the owner account.
    // Skipped while the database role could mix other accounts into the owner's digests.
    ctx.waitUntil(
      ownerModeIsSafe(env).then((safe) => (safe ? withAccount(OWNER_ACCOUNT, () => runScheduled(controller, env)) : undefined)),
    );
  },
};
