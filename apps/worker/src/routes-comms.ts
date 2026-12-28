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
  pingAwaitingReceipt,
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

import { agentWrite, withAgent, dbJson, isAdmin, limited, readBodyLimited, readJsonObject, readScope, serverError, withDb, withDbStamped, isAdminOrAgent, savedViewWrite } from "./http.ts";
import { scheduleOutboundEvent } from "./outbound-webhooks.ts";

/** Route module (PRJ-754). */
export function registerCommsRoutes(app: Hono<{ Bindings: Env }>): void {
app.get("/api/board/inbox", async (c) => {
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
app.get("/api/board", async (c) => {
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
  if (post) {
    scheduleOutboundEvent(c, { eventType: "board.posted", eventId: post.id, data: post });
  }
  return { status: 201, body: post ?? { error: "not stored" } };
}));
app.get("/api/board/stats", (c) => withDb(c, (sql) => boardStats(sql)));
app.get("/api/board/search", async (c) => {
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

app.get("/api/pings/stats", async (c) => {
  const agents = agentFilterQuery(c);
  if (!agents.ok) return c.json({ error: agents.error }, 400);
  return withDb(c, (sql) => pingStats(sql, { forAgent: agents.forAgent, fromAgent: agents.fromAgent }));
});
app.get("/api/pings/sent", async (c) => {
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
app.get("/api/pings/awaiting-receipt", async (c) => {
  // Read-only ageing view (PRJ-987): never creates a ping or confirmation.
  const limit = Math.min(PING_LIMITS.listMax, parsePage(c.req.query()).limit);
  return withDb(c, (sql) => pingAwaitingReceipt(sql, limit));
});
app.get("/api/pings/receipts", async (c) => {
  const agents = agentFilterQuery(c);
  if (!agents.ok) return c.json({ error: agents.error }, 400);
  const page = parsePage(c.req.query());
  return withDb(c, (sql) =>
    pingReceipts(sql, { forAgent: agents.forAgent, fromAgent: agents.fromAgent }, { ...page, limit: Math.min(PING_LIMITS.listMax, page.limit) }),
  );
});
app.get("/api/pings/inbox", async (c) => {
  const parsed = parseBoardInboxQuery({ for: c.req.query("for") });
  if (!parsed.ok) return c.json({ error: parsed.error }, parsed.status);
  return withDb(c, (sql) => pingInbox(sql, parsed.value));
});
app.get("/api/pings", async (c) => {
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
  if (isWebhookOriginated(c.req.raw.headers)) {
    return { status: 409, body: { error: "webhook-originated requests cannot create cascading pings" } };
  }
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
    const createdPings = result.pings.filter((ping) => !ping.deduped);
    const created = createdPings.length > 0;
    for (const ping of createdPings) {
      scheduleOutboundEvent(c, { eventType: "ping.created", eventId: ping.id, data: ping });
    }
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
  if (post) {
    scheduleOutboundEvent(c, { eventType: "board.posted", eventId: post.id, data: post });
  }
  return { status: 201, body: post ?? { error: "not stored" } };
}));
app.get("/api/inbox", async (c) => {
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

app.get("/api/dialog", async (c) => {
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

}

export const ticketListQueryOf = (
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
      difficulty: c.req.query("difficulty"),
      tShirtSize: c.req.query("tShirtSize"),
      complexity: c.req.query("complexity"),
      uncertainty: c.req.query("uncertainty"),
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
