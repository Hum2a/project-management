import { handleProjectsMcp } from "./mcp-http.ts";
import { createMcpTools } from "./mcp-tools.ts";
import { OWNER_ACCOUNT, currentAccount, withAccount } from "./account-scope.ts";
import { registerAccountRoutes } from "./accounts/routes.ts";
import { registerOfficialSpaceKeyLifecycleRoutes } from "./routes-official-space-key-lifecycle.ts";
import { registerSpaceRoutes } from "./routes-spaces.ts";
import { privateSpaceFenceAllows, privateSpaceFenceEnabled } from "./private-space-fence.ts";
import { registerSpaceServiceRoutes, SPACE_SERVICE_TOKEN_PREFIX } from "./routes-space-service.ts";
import { registerSpaceServiceManagementRoutes } from "./routes-space-service-management.ts";
import { registerMetaRoutes } from "./routes-meta.ts";
import { registerHealthRoutes } from "./health-checks.ts";
import { registerContentRoutes } from "./content.ts";
import { registerContentLibraryRoutes } from "./content-library.ts";
import { registerContentCharacterRoutes } from "./content-characters.ts";
import { registerContentTakeRoutes } from "./content-takes.ts";
import { registerContentApprovalRoutes } from "./content-approvals.ts";
import { registerContentPublishingRoutes } from "./content-publishing.ts";
import { registerContentPlanningRoutes } from "./content-planning.ts";
import { registerContentCostRoutes } from "./content-costs.ts";
import { registerContentAnalyticsRoutes } from "./content-analytics.ts";
import { UPLOAD_PART_PATHS, registerContentUploadRoutes } from "./content-uploads.ts";
import { registerContentPublicRoutes } from "./content-public.ts";
import { registerCommsRoutes, ticketListQueryOf } from "./routes-comms.ts";
import { labelCatalog, receiptStorageId, registerCategoryRoutes, stampForWorkspace } from "./routes-categories.ts";
import {
  parseProjectRestrictionBody,
} from "@pm/core";
import {
  canManageProjectRestrictionsRequest,
  deleteProjectRestriction,
  getProjectRestriction,
  resolveCanonicalProjectSlug,
  setProjectRestriction,
} from "./project-restrictions.ts";
import { registerWebhookRoutes } from "./routes-webhooks.ts";
import { registerSecretRoutes } from "./routes-secrets.ts";
import { scheduleOutboundEvent } from "./outbound-webhooks.ts";
import {
  accountsConfigured,
  accountsEnabled,
  adminRequest,
  databaseIsolationState,
  ISOLATION_UNAVAILABLE_ERROR,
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
  isWebhookOriginated,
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
import { filterInbox, filterProjects, parseDeskAction, parseDeskApproveAll, parseDeskUndo, parseDeskUpdatesQuery, parseInboxQuery, parseProjectListQuery, parseQuickSubmit, parseSwarmAssignRequest, parseSwarmOverviewQuery, parseSwarmProjectsQuery, parseSwarmQuery, parseUnblockBody, planSelfMessageSuppression, planUnblock, ticketAgentPrompt } from "@pm/core";
import { ANALYTICS_METRICS, ANALYTICS_QUERY, analyticsMetric, computeAchievements, isMonday, mondayOf, parsePreferencesPatch, projectCharts, widenProjectIssues } from "@pm/core";
import { readFilter } from "./filter.ts";
import { heatmap, insights, projectInsights } from "./insights.ts";
import { patchPreferences, readPreferences, setProjectFavourite } from "./preferences.ts";
import { createSavedView, deleteSavedView, listSavedViews, readReorderBody, readSavedViewBody, reorderSavedViews, seedStarterViews, updateSavedView } from "./saved-views.ts";
import { exportArchiveStream } from "./archive.ts";
import { boardInbox, boardUnreadCount, createBoardPost, getBoardPost, listBoardPosts, markBoardRead } from "./board.ts";
import { listChanges } from "./changes.ts";
import { desk } from "./desk.ts";
import { DeskActionError, deskUpdates, quickSubmit, runDeskAction, runDeskApproveAll, runDeskUndo } from "./desk-actions.ts";
import { swarm, swarmAssign, swarmOverview, swarmProjects } from "./swarm.ts";
import { sweepBlockerPingsSafe } from "./blocker-pings.ts";
import { agentWork, ticketContext } from "./agent-work.ts";
import { PingError, assignPing, createPings, getPing, listBlockedPings, listPings, markPingsRead, pingInbox } from "./pings.ts";
import {
  applyBoardState, applyNotificationState, applyPingState,
  getNotificationPreferences, putNotificationPreferences, toggleBoardReaction,
} from "./inbox.ts";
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
  setManualBlocked,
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
import { executeSync, resetSource, runConnectionSyncs, runScheduled } from "./sync.ts";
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

import { clientKey, rateBinding, limited, authFailures, AUTH_FAILURE_LIMIT, authFailureGate, recordAuthFailure, serverError, readBodyLimited, readJsonObject, savedViewWrite, agentWrite, isAdminOrAgent, isAdmin, readScope, dbJson, withDb, dataStamp, withDbStamped, withAgent, agentKeyOf } from "./http.ts";

export { withDbStamped, withAgent, agentKeyOf } from "./http.ts";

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

// Before the traffic logger, logs route, MCP transport, upload-token and
// provider/public handlers. Fenced requests never reach any of those paths,
// regardless of principal or caller-supplied account. No query or secret
// lookup is needed to deny requests.
app.use("*", async (c, next) => {
  if (privateSpaceFenceEnabled(c.env)) {
    const rawPath = new URL(c.req.url).pathname;
    // Require route parser and URL parser to agree (no alternate encoding).
    if (rawPath !== c.req.path || !privateSpaceFenceAllows(c.req.method, rawPath)) {
      return Response.json({ error: "route unavailable during private-space rehearsal" }, {
        status: 503, headers: { ...SECURITY_HEADERS, "cache-control": "private, no-store" },
      });
    }
  }
  return next();
});

app.use("*", async (c, next) => {
  // Rehearsed private paths can contain resource IDs. Do not copy them into
  // legacy/global request logs (including the external logging database).
  if (privateSpaceFenceEnabled(c.env)) return next();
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
    c.header("access-control-allow-headers", "Authorization, Content-Type, X-Agent, X-Projects-Origin, If-None-Match, If-Match, Idempotency-Key");
    c.header("access-control-expose-headers", "ETag, X-Request-Id, Idempotency-Replayed");
    c.header("access-control-max-age", "86400");
    if (c.req.method === "OPTIONS") return c.body(null, 204);
  }
  await next();
  // A route that serves user files sets a stricter, sandboxed CSP itself
  // (attachments, library files); keep it instead of the page policy.
  const ownCsp = c.res.headers.get("content-security-policy");
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    if (name === "content-security-policy" && ownCsp?.includes("sandbox")) continue;
    c.header(name, value);
  }
});

app.get("/api/logs", async (c) => {
  c.header("cache-control", "private, no-store");
  if (await limited(c.req.raw, c.env, "logs", 30)) return c.json({ error: "rate limited" }, 429);
  const mcpPrincipal = principalOf(c.req.raw);
  const mcpAdmin = mcpPrincipal?.kind === "mcp" &&
    (mcpPrincipal.capabilities.includes("admin") || mcpPrincipal.capabilities.includes("super_admin"));
  if (!mcpAdmin && !adminTokenMatches(bearerToken(c.req.header("authorization") ?? null), c.env.LOG_READ_TOKEN)) {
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
  // Reserved scoped service key namespace must never fall back to owner,
  // board-token or upstream GitHub auth, even with accounts disabled.
  if (bearerToken(request.headers.get("authorization"))?.startsWith(SPACE_SERVICE_TOKEN_PREFIX)) {
    return denied(401, "unauthorized");
  }
  // Internal MCP dispatch (PRJ-1829) carries an already-verified principal.
  const remembered = principalOf(request);
  if (remembered) return remembered;
  if (!accountsEnabled(env)) {
    if (!PUBLIC_PATHS.has(path) && !(await ownerModeIsSafe(env))) {
      return denied(503, (await databaseIsolationState(env)) === "unavailable" ? ISOLATION_UNAVAILABLE_ERROR : "the database role would expose other accounts");
    }
    return { kind: "owner", via: "disabled" };
  }
  if (!accountsConfigured(env)) return denied(503, "sign-in is not configured");
  const isolation = await databaseIsolationState(env);
  if (isolation === "unavailable") return denied(503, ISOLATION_UNAVAILABLE_ERROR);
  if (isolation !== "enforced") return denied(503, "the database role can bypass account isolation");
  if (WEBHOOK_PATHS.test(path)) return { kind: "owner", via: "webhook" };
  // Upload part links (PRJ-1848) carry a single-use token; the route finds the account from it.
  if (UPLOAD_PART_PATHS.test(path)) return null;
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

// The MCP endpoint authenticates with dedicated scoped credentials. Do not let
// it fall through to owner-mode, a browser cookie, or the legacy GitHub gate.
app.all("/api/mcp", async (c) => {
  if (c.env.MCP_ENABLED === "true" && await limited(c.req.raw, c.env, "mcp", 60)) {
    return Response.json({ error: "rate limited" }, { status: 429, headers: { "cache-control": "no-store", "retry-after": "60" } });
  }
  return handleProjectsMcp(c.req.raw, {
    enabled: c.env.MCP_ENABLED === "true",
    siteOrigin: c.env.SITE_ORIGIN,
    authorize: (request) => createMcpTools(request, c.env, async (internal) => app.fetch(internal, c.env)),
  });
});
// New service-only routes have their own narrow credential resolution and
// restricted database client. Never turn this into a generic account or MCP
// principal by running it through the ordinary authentication middleware.
registerSpaceServiceRoutes(app);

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
  // Cookie-authenticated requests can be forged by hostile web pages. Require
  // an explicit same-origin browser write before any account or data mutation.
  // Bearer principals, provider webhooks and internal MCP dispatch are unaffected.
  if ((principal?.kind === "session" || principal?.kind === "session-without-account")
    && c.req.method !== "GET" && c.req.method !== "HEAD"
    && (!c.env.SITE_ORIGIN || c.req.header("origin") !== c.env.SITE_ORIGIN)) {
    return Response.json({ error: "cross-origin write denied" }, {
      status: 403, headers: { "cache-control": "no-store" },
    });
  }
  if (principal) rememberPrincipal(c.req.raw, principal);
  const account =
    principal?.kind === "session" || principal?.kind === "token" || principal?.kind === "mcp" ? principal.account
      : principal?.kind === "owner" ? OWNER_ACCOUNT
        : null;
  // No account: only sign-in and public routes run, and any data query throws.
  if (account === null) return next();
  return withAccount(account, () => next());
});

registerAccountRoutes(app);
registerSpaceRoutes(app);
registerSpaceServiceManagementRoutes(app);
registerOfficialSpaceKeyLifecycleRoutes(app);
registerMetaRoutes(app);
registerHealthRoutes(app);
// Library first: its static paths (/api/content/library, /collections) must win over /api/content/:id.
registerContentLibraryRoutes(app);
registerContentCharacterRoutes(app);
registerContentTakeRoutes(app);
registerContentApprovalRoutes(app);
registerContentPublishingRoutes(app);
registerContentPlanningRoutes(app);
registerContentCostRoutes(app);
registerContentAnalyticsRoutes(app);
registerContentUploadRoutes(app);
registerContentPublicRoutes(app);
registerContentRoutes(app);
registerCommsRoutes(app);
registerCategoryRoutes(app);
registerWebhookRoutes(app);
registerSecretRoutes(app);

const filterOf = (c: { req: { query: (name: string) => string | undefined } }) =>
  readFilter({ source: c.req.query("source"), scope: c.req.query("scope") });

app.get("/api/overview", (c) => withDbStamped(c, (sql) => overview(sql, readScope(c), filterOf(c))));
app.get("/api/desk", async (c) => {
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
// My Desk one-tap actions (PRJ-983): one call per tap, undo descriptor back.
app.post("/api/desk/actions", (c) => agentWrite(c, "desk-action", 60, async (sql, _agent, body, auth) => {
  const parsed = parseDeskAction(body);
  if (!parsed.ok) return { status: parsed.status, body: { error: parsed.error } };
  try {
    const result = await runDeskAction(sql, parsed.value, auth);
    await sweepBlockerPingsSafe(sql);
    return { status: 200, body: result };
  } catch (error) {
    if (error instanceof DeskActionError) {
      return { status: error.status, body: { error: error.message, undo: error.undo } };
    }
    throw error;
  }
}));
app.post("/api/desk/actions/approve-all", (c) => agentWrite(c, "desk-approve-all", 20, async (sql, _agent, body, auth) => {
  const parsed = parseDeskApproveAll(body);
  if (!parsed.ok) return { status: parsed.status, body: { error: parsed.error } };
  try {
    const result = await runDeskApproveAll(sql, parsed.value, auth, desk);
    await sweepBlockerPingsSafe(sql);
    return { status: 200, body: result };
  } catch (error) {
    if (error instanceof DeskActionError) {
      return { status: error.status, body: { error: error.message, undo: error.undo } };
    }
    throw error;
  }
}));
app.post("/api/desk/actions/undo", (c) => agentWrite(c, "desk-action-undo", 60, async (sql, _agent, body, auth) => {
  const parsed = parseDeskUndo(body);
  if (!parsed.ok) return { status: parsed.status, body: { error: parsed.error } };
  try {
    const result = await runDeskUndo(sql, parsed.value, auth);
    await sweepBlockerPingsSafe(sql);
    return { status: 200, body: result };
  } catch (error) {
    if (error instanceof DeskActionError) {
      return { status: error.status, body: { error: error.message, undo: error.undo } };
    }
    throw error;
  }
}));
app.post("/api/desk/quick-submit", (c) => agentWrite(c, "desk-quick-submit", 30, async (sql, _agent, body, auth) => {
  const parsed = parseQuickSubmit(body, auth.agent);
  if (!parsed.ok) return { status: parsed.status, body: { error: parsed.error } };
  try {
    const result = await quickSubmit(sql, parsed.value, auth);
    await sweepBlockerPingsSafe(sql);
    return { status: 201, body: result };
  } catch (error) {
    if (error instanceof DeskActionError) {
      return { status: error.status, body: { error: error.message, undo: error.undo } };
    }
    throw error;
  }
}));
app.get("/api/desk/updates", async (c) => {
  const parsed = parseDeskUpdatesQuery(c.req.query());
  if (!parsed.ok) return c.json({ error: parsed.error }, 400);
  return withDb(c, (sql) => deskUpdates(sql, parsed.value));
});
// Swarm Launcher (PRJ-988): pick a project, pick any agent, copy the start
// prompt. Reads only — copying claims nothing, agents claim per ticket.
app.get("/api/swarm/overview", async (c) => {
  const parsed = parseSwarmOverviewQuery({
    q: c.req.query("q"),
    category: c.req.query("category"),
    agent: c.req.query("agent"),
    product: c.req.query("product"),
  });
  if (!parsed.ok) return c.json({ error: parsed.error }, 400);
  return withDb(c, (sql) => swarmOverview(sql, parsed.value));
});
app.get("/api/swarm/projects", async (c) => {
  const parsed = parseSwarmProjectsQuery({ q: c.req.query("q"), limit: c.req.query("limit") });
  if (!parsed.ok) return c.json({ error: parsed.error }, 400);
  return withDb(c, (sql) => swarmProjects(sql, parsed.value));
});
app.get("/api/swarm", async (c) => {
  const parsed = parseSwarmQuery({
    project: c.req.query("project"),
    agent: c.req.query("agent"),
    limit: c.req.query("limit"),
  });
  if (!parsed.ok) return c.json({ error: parsed.error }, 400);
  if (parsed.value.agent && !AGENT_IDENTITIES.some((identity) => identity.key === parsed.value.agent)) {
    return c.json({ error: "unknown agent" }, 404);
  }
  return withDb(c, (sql) => swarm(sql, parsed.value));
});
// Swarm assignment (PRJ-991): bulk assign/unassign ready tickets to an
// agent, persisted with audit events; undo descriptor in the response.
app.post("/api/swarm/assign", (c) => agentWrite(c, "swarm-assign", 30, async (sql, agent, body) => {
  const parsed = parseSwarmAssignRequest(body);
  if (!parsed.ok) return { status: parsed.status, body: { error: parsed.error } };
  return swarmAssign(sql, parsed.value, agent);
}));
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
app.get("/api/agents", async (c) => {
  const productRaw = c.req.query("product");
  const product = productRaw ? normalizeAgentProduct(productRaw) : null;
  if (productRaw && !product) {
    return c.json({ error: `unknown product "${productRaw}" (valid: ${AGENT_PRODUCTS.join(", ")})` }, 400);
  }
  const q = c.req.query("q")?.trim() || null;
  return withDb(c, (sql) => agents(sql, readScope(c), filterOf(c), { product, q }));
});
app.get("/api/agents/:key", (c) => withDb(c, (sql) => agentProfile(sql, c.req.param("key"), readScope(c), filterOf(c))));
app.get("/api/agents/:key/stats", (c) => withAgent(c, (sql, agent) => agentStats(sql, agent)));
app.get("/api/agents/:key/inbox", async (c) => {
  const agent = agentKeyOf(c);
  if (!agent) return c.json({ error: "unknown agent" }, 404);
  const limitRaw = Number(c.req.query("limit"));
  return withDbStamped(c, (sql) => agentInbox(sql, agent, {
    limit: Number.isFinite(limitRaw) && limitRaw > 0 ? limitRaw : undefined,
    view: c.req.query("view") ?? null,
  }));
});
app.get("/api/agents/:key/work", async (c) => {
  const agent = agentKeyOf(c);
  if (!agent) return c.json({ error: "unknown agent" }, 404);
  const parsed = parseWorkQuery({ limit: c.req.query("limit"), include: c.req.query("include") });
  if (!parsed.ok) return c.json({ error: parsed.error }, parsed.status);
  return withDb(c, (sql) => agentWork(sql, agent, parsed.value));
});
app.get("/api/agents/:key/unread", (c) => withAgent(c, (sql, agent) => agentUnread(sql, agent)));
app.get("/api/agents/:key/tickets", async (c) => {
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
app.get("/api/agents/:key/changes", async (c) => {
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
app.get("/api/projects/:slug/restrictions", (c) =>
  withDb(c, async (sql) => {
    const slug = await resolveCanonicalProjectSlug(sql, c.req.param("slug"));
    if (!slug) return { error: "invalid project slug" };
    return getProjectRestriction(sql, slug);
  }),
);
app.put("/api/projects/:slug/restrictions", (c) =>
  agentWrite(c, "project-restrictions", 30, async (sql, _agent, body, auth) => {
    if (!canManageProjectRestrictionsRequest(c.req.raw, auth)) {
      return {
        status: 403,
        body: { error: "only humza, a Projects maintainer (muse, grok), or the account owner can manage project restrictions" },
      };
    }
    const slug = await resolveCanonicalProjectSlug(sql, c.req.param("slug"));
    if (!slug) return { status: 400, body: { error: "invalid project slug" } };
    const parsed = parseProjectRestrictionBody(body);
    if (!parsed.ok) return { status: parsed.status, body: { error: parsed.error } };
    const result = await setProjectRestriction(sql, slug, parsed.value.allowedAgents, auth.agent);
    return { status: 200, body: result };
  }),
);
app.delete("/api/projects/:slug/restrictions", (c) =>
  agentWrite(c, "project-restrictions", 30, async (sql, _agent, _body, auth) => {
    if (!canManageProjectRestrictionsRequest(c.req.raw, auth)) {
      return {
        status: 403,
        body: { error: "only humza, a Projects maintainer (muse, grok), or the account owner can manage project restrictions" },
      };
    }
    const slug = await resolveCanonicalProjectSlug(sql, c.req.param("slug"));
    if (!slug) return { status: 400, body: { error: "invalid project slug" } };
    const result = await deleteProjectRestriction(sql, slug);
    return { status: 200, body: result };
  }),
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
app.get("/api/blockers", async (c) => {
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
/** Sparse fieldset for a list route (PRJ-632): fields= / view=compact. */
const fieldsetOf = (
  c: { req: { query: (name: string) => string | undefined } },
  spec: Parameters<typeof parseFieldset>[1],
) => parseFieldset({ fields: c.req.query("fields"), view: c.req.query("view") }, spec);

app.get("/api/tickets", async (c) => {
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
app.get("/api/tickets/:key/prompt", async (c) => {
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
app.get("/api/tickets/:key/context", async (c) => {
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
    if (!isWebhookOriginated(c.req.raw.headers)) {
      await sweepBlockerPingsSafe(sql);
      scheduleOutboundEvent(c, { eventType: "ticket.created", eventId: ticket.key, data: ticket });
    }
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
    if (!isWebhookOriginated(c.req.raw.headers)) {
      await sweepBlockerPingsSafe(sql);
      scheduleOutboundEvent(c, { eventType: "ticket.updated", eventId: ticket.key, data: ticket });
    }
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
  if (plan.removed.length === 0) {
    // Blocked flag with no relations (manual/imported blocked label):
    // clearing all blockers must clear the flag too, or it bounces back.
    if (!input.blocker && current.blocked) {
      await setManualBlocked(sql, current.id, false);
      const ticket = (await getTicket(sql, number)) ?? current;
      return { status: 200, body: { ticket, removed: [], blockedBy: [] } };
    }
    return { status: 200, body: { ticket: current, removed: [], blockedBy: [] } };
  }
  const parsed = parseTicketPatch({ blockedBy: plan.keep }, agent);
  if (!parsed.ok) return { status: parsed.status, body: { error: parsed.error } };
  try {
    // Precondition on what we just read, so a concurrent relation edit is a 409, not lost.
    let ticket = await patchTicket(sql, number, parsed.value, auth, current.updatedAt);
    if (!input.blocker && ticket.blocked) {
      await setManualBlocked(sql, ticket.id, false);
      ticket = (await getTicket(sql, number)) ?? ticket;
    }
    if (!isWebhookOriginated(c.req.raw.headers)) {
      await sweepBlockerPingsSafe(sql);
      scheduleOutboundEvent(c, { eventType: "ticket.updated", eventId: ticket.key, data: ticket });
    }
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
    const comment = await addTicketComment(sql, number, parsed.value.body, auth);
    scheduleOutboundEvent(c, {
      eventType: "ticket.commented",
      eventId: comment.id,
      data: { key: `PRJ-${number}`, comment },
    });
    return { status: 201, body: comment };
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
  // Internal MCP dispatch carries a verified principal, no bearer token.
  const uploadPrincipal = principalOf(c.req.raw)?.kind;
  if (uploadPrincipal !== "session" && uploadPrincipal !== "mcp" &&
      !bearerToken(c.req.header("authorization") ?? null)) return c.json({ error: "unauthorized" }, 401);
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
  audit: { action: string; route: string },
) =>
  agentWrite(c, scope, 60, async (sql, agent, body, auth) => {
    const number = parseTicketKey(c.req.param("key"));
    if (number == null) return { status: 404, body: { error: "not found" } };
    const parsed = parseTicketPatch(patchOf(agent, body), agent);
    if (!parsed.ok) return { status: parsed.status, body: { error: parsed.error } };
    try {
      const ticket = await patchTicket(sql, number, parsed.value, auth, null, audit);
      if (!isWebhookOriginated(c.req.raw.headers)) {
        await sweepBlockerPingsSafe(sql);
        scheduleOutboundEvent(c, { eventType: "ticket.updated", eventId: ticket.key, data: ticket });
      }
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
  }), { action: "ticket.claim", route: "POST /api/tickets/:key/claim" }),
);
app.post("/api/tickets/:key/release", (c) =>
  ticketShortcut(c, "ticket-release", (_agent, body) => ({
    agent: null,
    status: (body as { status?: unknown } | null)?.status ?? "todo",
  }), { action: "ticket.release", route: "POST /api/tickets/:key/release" }),
);
app.get("/api/flow", (c) => withDb(c, (sql) => flow(sql, readScope(c), filterOf(c))));
app.get("/api/activity", (c) =>
  withDb(c, (sql) => activity(sql, c.req.query("before") ?? null, Math.min(80, Number(c.req.query("limit")) || 40), readScope(c), filterOf(c))),
);
app.get("/api/changes", async (c) => {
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
app.get("/api/issues", async (c) => {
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
app.get("/api/pulls", async (c) => {
  const fieldset = fieldsetOf(c, PULL_FIELDSET);
  if (!fieldset.ok) return c.json({ error: fieldset.error }, fieldset.status);
  return withDb(c, (sql) => pullDashboard(sql, c.req.query(), fieldset.value));
});
app.get("/api/ci", async (c) => {
  const fieldset = fieldsetOf(c, CI_FIELDSET);
  if (!fieldset.ok) return c.json({ error: fieldset.error }, fieldset.status);
  return withDb(c, (sql) => ciReport(sql, c.req.query(), fieldset.value));
});
app.get("/api/pending", async (c) => {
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

app.post("/api/linear/webhook/:slug", async (c) => {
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
    scheduleOutboundEvent(c, {
      eventType: "ticket.commented",
      eventId: comment.id,
      data: { key: comment.key, comment },
    });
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
app.get("/api/search/all", async (c) => {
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

export default {
  fetch: app.fetch,
  scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext) {
    // Legacy sync/digest/archive jobs use owner/account-wide data and must
    // not run in a closed rehearsal. No waitUntil or database work.
    if (privateSpaceFenceEnabled(env)) return;
    // Scheduled work (provider sync, digests, archive) belongs to the owner account.
    // Skipped while the database role could mix other accounts into the owner's digests.
    ctx.waitUntil(
      ownerModeIsSafe(env).then(async (safe) => { if (!safe) return; await withAccount(OWNER_ACCOUNT, () => runScheduled(controller, env)); await runConnectionSyncs(env); }),
    );
  },
};
