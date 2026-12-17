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

import { agentWrite, dbJson, isAdmin, limited, readBodyLimited, readJsonObject, readScope, serverError, withDb, withDbStamped, isAdminOrAgent, savedViewWrite } from "./http.ts";

/** Route module (PRJ-754). */
export function registerMetaRoutes(app: Hono<{ Bindings: Env }>): void {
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
  return c.json({ authenticated: true, agent: auth.value.agent, identity: agentIdentity(auth.value.agent), login: auth.value.login, via: auth.value.via, person: auth.value.person ?? null });
});
app.get("/llms.txt", () => new Response(LLMS_TXT, { headers: { "content-type": "text/markdown; charset=utf-8", "cache-control": "public, max-age=300" } }));
app.get("/api/agent-guide", () => new Response(AGENT_GUIDE_MD, { headers: { "content-type": "text/markdown; charset=utf-8", "cache-control": "public, max-age=300" } }));
app.get("/api/docs", () => new Response(LLMS_TXT, { headers: { "content-type": "text/markdown; charset=utf-8", "cache-control": "public, max-age=300", deprecation: "true", link: '</llms.txt>; rel="successor-version"' } })); // PRJ-760 deprecated alias of /llms.txt
app.get("/api/openapi.json", (c) => {
  c.header("cache-control", "public, max-age=300");
  return c.json(OPENAPI_SPEC);
});

}
