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
  parseCategoryAssignBody,
  parseCategoryBulkBody,
  parseCategoryMigrateBody,
  parseCategoryDraft,
  parseCategoryListQuery,
  parseCategoryPermissions,
  parseCategoryProjectsBody,
  parseCategoryReorderBody,
} from "@pm/core";
import {
  CategoryError,
  assignCategoryProjects,
  bulkCategories,
  categoryAssignments,
  migrateCategories,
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
export function registerCategoryRoutes(app: Hono<{ Bindings: Env }>): void {
// ---- Project categories organiser (PRJ-708) --------------------------------
// Reads are open; writes are agentWrite plus a manage-permission check on
// the category inside categories.ts (humza/muse/grok always manage).
function categoryWrite(
  c: Parameters<typeof agentWrite>[0],
  scope: string,
  run: (sql: ReturnType<typeof getSql>, agent: string, body: unknown) => Promise<{ status: number; body: unknown }>,
  payloadBytes = 32_000,
) {
  return agentWrite(c, scope, 40, async (sql, agent, body) => {
    try {
      return await run(sql, agent, body);
    } catch (error) {
      if (error instanceof CategoryError) return { status: error.status, body: { error: error.message } };
      throw error;
    }
  }, payloadBytes);
}
app.get("/api/categories", async (c) => {
  const parsed = parseCategoryListQuery(c.req.query());
  if (!parsed.ok) return c.json({ error: parsed.error }, 400);
  return withDb(c, (sql) => listCategories(sql, parsed.value));
});
app.get("/api/categories/audit", async (c) => {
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
app.get("/api/categories/assignments", (c) =>
  withDb(c, (sql) => categoryAssignments(sql)));
app.post("/api/categories/assign", (c) => categoryWrite(c, "category-assign", async (sql, agent, body) => {
  const parsed = parseCategoryAssignBody(body);
  if (!parsed.ok) return { status: 400, body: { error: parsed.error } };
  return { status: 200, body: await assignCategoryProjects(sql, agent, parsed.value) };
}, 256_000));
app.post("/api/categories/migrate", (c) => categoryWrite(c, "category-migrate", async (sql, agent, body) => {
  const parsed = parseCategoryMigrateBody(body);
  if (!parsed.ok) return { status: 400, body: { error: parsed.error } };
  return { status: 200, body: await migrateCategories(sql, agent, parsed.value) };
}, 256_000));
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
app.get("/api/categories/:id/permissions", async (c) => {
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

}

export function labelCatalog(rows: Record<string, unknown>[], sourceId: string): LabelRef[] {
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

export function stampForWorkspace(spec: LinearWorkspaceSpec): LinearSourceStamp | undefined {
  if (!spec.slug) return undefined;
  return { sourceId: spec.id, slug: spec.slug };
}

/** Extra workspaces prefix the receipt id so a replay stays on that workspace. */
export function receiptStorageId(spec: LinearWorkspaceSpec, deliveryId: string): string {
  if (!spec.slug) return deliveryId;
  return `${spec.id}:${deliveryId}`;
}

export function workspaceFromReceipt(id: string, payload: unknown, extraJson: string | undefined): LinearWorkspaceSpec {
  const prefixed = /^linear:([a-z0-9][a-z0-9-]*):/.exec(id);
  const fromId = prefixed?.[1] ? linearWorkspaceBySlug(prefixed[1], extraJson) : null;
  return fromId ?? linearWorkspaceFromPayload(payload, extraJson) ?? PRIMARY_LINEAR_WORKSPACE;
}

