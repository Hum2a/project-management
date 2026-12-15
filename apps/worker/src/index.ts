import { Hono, type Context } from "hono";
import {
  APP_VERSION,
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
  parsePingMarkRead,
  PING_LIMITS,
  parseDialogCreate,
  parseDialogListQuery,
  DIALOG_LIMITS,
  parseTicketBulk,
  parseTicketComment,
  parseTicketCreate,
  parseTicketImport,
  parseTicketKey,
  parseTicketListQuery,
  parseTicketPatch,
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
import { applyChangeSet, getSql, num, text } from "./db.ts";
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
  listNotifications,
  markNotificationRead,
  projectSummary,
  readDigest,
  setNotificationRule,
  storeWeek,
} from "./narratives.ts";
import { isMonday, mondayOf } from "@pm/core";
import { readFilter } from "./filter.ts";
import { insights } from "./insights.ts";
import { createSavedView, deleteSavedView, listSavedViews, readReorderBody, readSavedViewBody, reorderSavedViews, updateSavedView } from "./saved-views.ts";
import { exportArchive } from "./archive.ts";
import { boardInbox, createBoardPost, listBoardPosts, markBoardRead } from "./board.ts";
import { PingError, createPings, listBlockedPings, listPings, markPingsRead, pingInbox } from "./pings.ts";
import { createDialog, listDialog } from "./dialog.ts";
import { resolveAgentAuth, type AgentAuth } from "./agent-auth.ts";
import {
  TicketError,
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
import { executeSync, resetSource, runScheduled } from "./sync.ts";
import { linearCapacityResponse } from "./linear-capacity.ts";
import {
  archiveDoneLinear,
  archiveSweepBoardPost,
  canArchiveLinearDone,
  parseArchiveSweepBody,
} from "./linear-archive.ts";
import { LLMS_TXT, OPENAPI_SPEC } from "./api-docs.ts";

const app = new Hono<{ Bindings: Env }>();

const SECURITY_HEADERS: Record<string, string> = {
  "content-security-policy":
    "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action 'self'",
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "permissions-policy": "camera=(), microphone=(), geolocation=(), payment=()",
  "x-frame-options": "DENY",
};

const buckets = new Map<string, RateBucket>();

function clientKey(request: Request): string {
  return request.headers.get("cf-connecting-ip") ?? "local";
}

function limited(request: Request, scope: string, limit: number): boolean {
  const key = `${scope}:${clientKey(request)}`;
  const bucket = buckets.get(key) ?? { timestamps: [] };
  const allowed = allowRequest(bucket, Date.now(), limit, 60_000);
  buckets.set(key, bucket);
  if (buckets.size > 5000) buckets.clear();
  return !allowed;
}

app.use("*", async (c, next) => {
  const requestId = crypto.randomUUID();
  const started = Date.now();
  c.header("x-request-id", requestId);
  await next();
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) c.header(name, value);
  if (c.req.path.startsWith("/api")) {
    const log: Record<string, string | number> = {
      requestId,
      method: c.req.method,
      route: c.req.path,
      status: c.res.status,
      durationMs: Date.now() - started,
    };
    if (c.req.path === "/api/linear/webhook") {
      log.deliveryId = c.req.header("linear-delivery") ?? "";
    }
    console.log(JSON.stringify(log));
  }
});

app.get("/api/health", (c) => c.json({ ok: true, version: APP_VERSION }));
app.get("/llms.txt", () => new Response(LLMS_TXT, { headers: { "content-type": "text/markdown; charset=utf-8", "cache-control": "public, max-age=300" } }));
app.get("/api/docs", () => new Response(LLMS_TXT, { headers: { "content-type": "text/markdown; charset=utf-8", "cache-control": "public, max-age=300" } }));
app.get("/api/openapi.json", (c) => {
  c.header("cache-control", "public, max-age=300");
  return c.json(OPENAPI_SPEC);
});

const filterOf = (c: { req: { query: (name: string) => string | undefined } }) =>
  readFilter({ source: c.req.query("source"), scope: c.req.query("scope") });

app.get("/api/overview", (c) => withDb(c, (sql) => overview(sql, readScope(c), filterOf(c))));
app.get("/api/history/meta", (c) => withDb(c, (sql) => historyMeta(sql)));
app.get("/api/history/completions", (c) => withDb(c, (sql) => historyCompletions(sql, filterOf(c))));
app.get("/api/history", async (c) => {
  if (!c.env.DATABASE_URL) return c.json({ error: "database is not configured" }, 503);
  try {
    const view = await historyView(getSql(c.env.DATABASE_URL), c.req.query("at"), filterOf(c));
    if (!view) return c.json({ error: "invalid time" }, 400);
    return c.json(view);
  } catch (error) {
    return c.json({ error: publicError(error) }, 500);
  }
});
app.get("/api/agents", (c) => withDb(c, (sql) => agents(sql, readScope(c), filterOf(c))));
app.get("/api/agents/:key", (c) => withDb(c, (sql) => agentProfile(sql, c.req.param("key"), readScope(c), filterOf(c))));
app.get("/api/velocity", (c) => withDb(c, (sql) => velocity(sql, readScope(c), c.req.query("unit") === "points" ? "points" : "issues")));
app.get("/api/cycle-time", (c) => withDb(c, (sql) => cycleTime(sql, readScope(c))));
app.get("/api/projects", (c) => withDb(c, (sql) => projects(sql, filterOf(c))));
app.get("/api/projects/:id", async (c) => {
  if (!c.env.DATABASE_URL) return c.json({ error: "database is not configured" }, 503);
  const detail = await projectDetail(getSql(c.env.DATABASE_URL), c.req.param("id"), filterOf(c));
  if (!detail) return c.json({ error: "not found" }, 404);
  return c.json(detail);
});
app.get("/api/insights", (c) => withDb(c, (sql) => insights(sql, filterOf(c))));
app.get("/api/blockers", (c) => {
  const parsed = parseBlockerFilters({ agent: c.req.query("agent"), project: c.req.query("project") });
  if (!parsed.ok) return c.json({ error: parsed.error }, 400);
  return withDb(c, async (sql) => {
    const report = await blockersReport(sql, parsed);
    const pings = parsed.agent === "unassigned"
      ? []
      : (await listBlockedPings(sql, parsed.agent)).map((ping) => ({ ...ping, type: "ping" as const }));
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
  });
  if (!parsed.ok) return c.json({ error: parsed.error }, parsed.status);
  return withDb(c, (sql) => listPings(sql, parsed.value));
});
app.post("/api/pings/read", (c) => agentWrite(c, "ping-read", 40, async (sql, agent, body) => {
  const parsed = parsePingMarkRead(body, agent);
  if (!parsed.ok) return { status: parsed.status, body: { error: parsed.error } };
  return { status: 200, body: await markPingsRead(sql, parsed.value) };
}));
app.post("/api/pings", (c) => agentWrite(c, "ping-post", 20, async (sql, agent, body, auth) => {
  const parsed = parsePingCreate(body, agent);
  if (!parsed.ok) return { status: parsed.status, body: { error: parsed.error } };
  try {
    const result = await createPings(sql, parsed.value, auth);
    const created = result.pings.some((ping) => !ping.deduped);
    return { status: created ? 201 : 200, body: result };
  } catch (error) {
    if (error instanceof PingError) return { status: error.status, body: { error: error.message } };
    throw error;
  }
}, PING_LIMITS.payloadBytes));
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
  if (!parsed.ok) return { status: parsed.status, body: { error: parsed.error } };
  try {
    const result = await createDialog(sql, parsed.value, auth);
    const created = result.messages.some((message) => !message.deduped);
    return { status: created ? 201 : 200, body: result };
  } catch (error) {
    if (error instanceof PingError) return { status: error.status, body: { error: error.message } };
    throw error;
  }
}, DIALOG_LIMITS.payloadBytes));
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
      priority: c.req.query("priority"),
      overdue: c.req.query("overdue"),
      archived: c.req.query("archived"),
      deleted: c.req.query("deleted"),
      sort: c.req.query("sort"),
      order: c.req.query("order"),
      limit: c.req.query("limit"),
      offset: c.req.query("offset"),
    },
    maxLimit,
  );

app.get("/api/tickets", (c) => {
  const parsed = ticketListQueryOf(c);
  if (!parsed.ok) return c.json({ error: parsed.error }, parsed.status);
  return withDb(c, (sql) => listTickets(sql, parsed.value));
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
    return c.json({ error: publicError(error) }, 500);
  }
});
app.get("/api/tickets/:key", async (c) => {
  const number = parseTicketKey(c.req.param("key"));
  if (number == null) return c.json({ error: "not found" }, 404);
  if (!c.env.DATABASE_URL) return c.json({ error: "DATABASE_URL is required" }, 500);
  try {
    const ticket = await getTicket(getSql(c.env.DATABASE_URL), number);
    if (!ticket) return c.json({ error: "not found" }, 404);
    return c.json(ticket);
  } catch (error) {
    return c.json({ error: publicError(error) }, 500);
  }
});
app.post("/api/tickets/import-pending", async (c) => {
  if (!(await isAdmin(c.req.raw, c.env))) return c.json({ error: "unauthorized" }, 401);
  if (limited(c.req.raw, "ticket-import", 10)) return c.json({ error: "rate limited" }, 429);
  if (!c.env.DATABASE_URL) return c.json({ error: "DATABASE_URL is required" }, 500);
  const body = await readJsonObject(c.req.raw);
  if (!body.ok) return c.json({ error: body.error }, 400);
  const limit = typeof body.value.limit === "number" ? body.value.limit : 100;
  try {
    return c.json(await importPending(getSql(c.env.DATABASE_URL), limit));
  } catch (error) {
    return c.json({ error: publicError(error) }, 500);
  }
});
app.post("/api/tickets/import-linear", async (c) => {
  if (!(await isAdmin(c.req.raw, c.env))) return c.json({ error: "unauthorized" }, 401);
  if (limited(c.req.raw, "ticket-import-linear", 10)) return c.json({ error: "rate limited" }, 429);
  if (!c.env.DATABASE_URL) return c.json({ error: "DATABASE_URL is required" }, 500);
  const body = await readJsonObject(c.req.raw);
  if (!body.ok) return c.json({ error: body.error }, 400);
  const limit = typeof body.value.limit === "number" ? body.value.limit : 100;
  const includeClosed = typeof body.value.includeClosed === "boolean"
    ? body.value.includeClosed
    : c.env.LINEAR_IMPORT_INCLUDE_CLOSED === "true";
  try {
    return c.json(await importLinear(getSql(c.env.DATABASE_URL), { limit, includeClosed }));
  } catch (error) {
    return c.json({ error: publicError(error) }, 500);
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
    return { status: 201, body: await createTicket(sql, parsed.value, auth) };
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
  try {
    return { status: 200, body: await patchTicket(sql, number, parsed.value, auth) };
  } catch (error) {
    if (error instanceof TicketError) return { status: error.status, body: { error: error.message } };
    throw error;
  }
}, TICKET_LIMITS.payloadBytes));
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
  return { status: 200, body: await bulkPatchTickets(sql, parsed.value.keys, parsed.value.patch, auth) };
}, TICKET_LIMITS.payloadBytes));
app.post("/api/tickets/import", (c) => agentWrite(c, "ticket-import-many", 10, async (sql, agent, body, auth) => {
  const parsed = parseTicketImport(body, agent);
  if (!parsed.ok) return { status: parsed.status, body: { error: parsed.error } };
  return { status: 201, body: await importTickets(sql, parsed.value.drafts, auth) };
}, TICKET_LIMITS.importPayloadBytes));
app.delete("/api/tickets/:key", (c) => ticketWrite(c, "ticket-delete", 30, async (sql, number, _body, auth) => ({
  status: 200,
  body: await deleteTicket(sql, number, auth),
})));
app.post("/api/tickets/:key/restore", (c) => ticketWrite(c, "ticket-restore", 30, async (sql, number, _body, auth) => ({
  status: 200,
  body: await restoreTicket(sql, number, auth),
})));
app.post("/api/tickets/:key/purge", (c) => ticketWrite(c, "ticket-purge", 10, async (sql, number, body, auth) => ({
  status: 200,
  body: await purgeTicket(sql, number, (body as { confirm?: unknown } | null)?.confirm, auth),
})));
app.get("/api/tickets/:key/comments", async (c) => {
  const number = parseTicketKey(c.req.param("key"));
  if (number == null) return c.json({ error: "not found" }, 404);
  if (!c.env.DATABASE_URL) return c.json({ error: "DATABASE_URL is required" }, 500);
  try {
    const comments = await listTicketComments(getSql(c.env.DATABASE_URL), number);
    if (!comments) return c.json({ error: "not found" }, 404);
    return c.json({ key: `PRJ-${number}`, comments });
  } catch (error) {
    return c.json({ error: publicError(error) }, 500);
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
app.get("/api/tickets/:key/activity", async (c) => {
  const number = parseTicketKey(c.req.param("key"));
  if (number == null) return c.json({ error: "not found" }, 404);
  if (!c.env.DATABASE_URL) return c.json({ error: "DATABASE_URL is required" }, 500);
  try {
    const activity = await listTicketActivity(getSql(c.env.DATABASE_URL), number);
    if (!activity) return c.json({ error: "not found" }, 404);
    return c.json({ key: `PRJ-${number}`, activity });
  } catch (error) {
    return c.json({ error: publicError(error) }, 500);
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
app.get("/api/flow", (c) => withDb(c, (sql) => flow(sql, readScope(c), filterOf(c))));
app.get("/api/activity", (c) =>
  withDb(c, (sql) => activity(sql, c.req.query("before") ?? null, Math.min(80, Number(c.req.query("limit")) || 40), readScope(c), filterOf(c))),
);
app.get("/api/patterns", (c) => withDb(c, (sql) => patterns(sql, readScope(c), filterOf(c))));
app.get("/api/quality", (c) => withDb(c, (sql) => dataQuality(sql)));
app.get("/api/issues", (c) => withDb(c, (sql) => issueList(sql, c.req.query())));
app.get("/api/archive.jsonl", async (c) => {
  if (!c.env.DATABASE_URL) return c.json({ error: "database is not configured" }, 503);
  if (!(await isAdmin(c.req.raw, c.env))) return c.json({ error: "unauthorized" }, 401);
  try {
    const body = await exportArchive(getSql(c.env.DATABASE_URL));
    return new Response(body, {
      headers: {
        "content-type": "application/x-ndjson; charset=utf-8",
        "content-disposition": 'attachment; filename="archive.jsonl"',
        "cache-control": "private, no-store",
      },
    });
  } catch (error) {
    return c.json({ error: publicError(error) }, 500);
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
    return c.json({ error: publicError(error) }, 500);
  }
});
app.get("/api/pulls", (c) => withDb(c, (sql) => pullDashboard(sql, c.req.query())));
app.get("/api/ci", (c) => withDb(c, (sql) => ciReport(sql, c.req.query())));
app.get("/api/pending", (c) => withDb(c, (sql) => pendingIssues(sql, c.req.query())));
app.get("/api/repo-maps", (c) => withDb(c, (sql) => repoMaps(sql)));
app.post("/api/repo-maps", async (c) => {
  if (!(await isAdmin(c.req.raw, c.env))) return c.json({ error: "unauthorized" }, 401);
  if (!c.env.DATABASE_URL) return c.json({ error: "database is not configured" }, 503);
  const body = await c.req.json().catch(() => null) as { repo?: string; projectId?: string | null } | null;
  const repo = body?.repo?.trim();
  if (!repo) return c.json({ error: "repo is required" }, 400);
  await saveRepoMap(getSql(c.env.DATABASE_URL), repo, body?.projectId?.trim() || null);
  return c.json({ ok: true });
});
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
app.get("/api/meta", (c) => withDb(c, (sql) => meta(sql, filterOf(c))));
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
  if (limited(c.req.raw, "admin", 30)) return c.json({ error: "rate limited" }, 429);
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
  if (limited(c.req.raw, "admin", 30)) return c.json({ error: "rate limited" }, 429);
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
    console.log(JSON.stringify({ route: "/api/linear/webhook", deliveryId: id, type: parsed.type, action: parsed.action, outcome: "applied" }));
    return c.json({ ok: true, type: parsed.type, action: parsed.action });
  } catch (error) {
    return c.json({ error: publicError(error) }, 500);
  }
});

app.post("/api/sync", async (c) => {
  if (limited(c.req.raw, "sync", 10)) return c.json({ error: "rate limited" }, 429);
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
    return c.json({ error: publicError(error) }, 500);
  }
});

app.post("/api/digest/preview", async (c) => {
  if (!(await isAdmin(c.req.raw, c.env))) return c.json({ error: "unauthorized" }, 401);
  if (!c.env.DATABASE_URL) return c.json({ error: "database is not configured" }, 503);
  const body = await readJsonObject(c.req.raw);
  if (!body.ok) return c.json({ error: body.error }, 400);
  const date = resolveDigestDate(body.value.date, new Date());
  if (!date.ok) return c.json({ error: date.error }, 400);
  try {
    return c.json(await previewDigest(c.env, date.date));
  } catch (error) {
    return c.json({ error: publicError(error) }, 500);
  }
});

app.post("/api/sources/:id/sync", async (c) => {
  if (!(await isAdmin(c.req.raw, c.env))) return c.json({ error: "unauthorized" }, 401);
  if (!c.env.DATABASE_URL) return c.json({ error: "database is not configured" }, 503);
  const sourceId = c.req.param("id");
  await resetSource(getSql(c.env.DATABASE_URL), sourceId);
  try {
    const result = await executeSync(c.env, { restart: true, sourceId });
    return c.json(result, result.error ? 502 : 200);
  } catch (error) {
    return c.json({ error: publicError(error) }, 500);
  }
});

app.post("/api/digest/send", async (c) => {
  if (!(await isAdmin(c.req.raw, c.env))) return c.json({ error: "unauthorized" }, 401);
  const body = await readJsonObject(c.req.raw);
  if (!body.ok) return c.json({ error: body.error }, 400);
  const date = resolveDigestDate(body.value.date, new Date());
  if (!date.ok) return c.json({ error: date.error }, 400);
  try {
    const result = await sendDigest(c.env, { date: date.date, force: digestForceFlag(body.value.force) });
    if (!result.ok) return c.json({ ok: false, date: result.date, error: result.error }, result.httpStatus);
    if (result.skipped) return c.json({ ok: true, date: result.date, skipped: true, reason: result.reason });
    return c.json({ ok: true, date: result.date, skipped: false, id: result.id, subject: result.subject });
  } catch (error) {
    return c.json({ error: publicError(error) }, 500);
  }
});

app.post("/api/links", async (c) => {
  if (!(await isAdmin(c.req.raw, c.env))) return c.json({ error: "unauthorized" }, 401);
  if (!c.env.DATABASE_URL) return c.json({ error: "database is not configured" }, 503);
  const body = await c.req.json().catch(() => null) as { fromTicket?: string; toTicket?: string; linkType?: string } | null;
  const fromTicket = body?.fromTicket?.trim();
  const toTicket = body?.toTicket?.trim();
  const linkType = body?.linkType?.trim() || "references";
  if (!fromTicket || !toTicket) return c.json({ error: "fromTicket and toTicket are required" }, 400);
  const id = `${fromTicket}|${toTicket}|${linkType}|manual`;
  const sql = getSql(c.env.DATABASE_URL);
  await sql`INSERT INTO ticket_links (id, from_ticket, to_ticket, link_type, detected_by, confidence, manual, suppressed)
    VALUES (${id}, ${fromTicket}, ${toTicket}, ${linkType}, 'manual', 1, true, false)
    ON CONFLICT (from_ticket, to_ticket, link_type, detected_by) DO UPDATE SET manual = true, suppressed = false`;
  return c.json({ ok: true, id });
});

app.delete("/api/links", async (c) => {
  if (!(await isAdmin(c.req.raw, c.env))) return c.json({ error: "unauthorized" }, 401);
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
  const secret = c.env.GITHUB_WEBHOOK_SECRET;
  if (!secret || !c.env.DATABASE_URL) return c.json({ error: "webhook is not configured" }, 503);
  const raw = await c.req.text();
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
    return c.json({ ok: true, event });
  } catch (error) {
    console.error("github webhook failed", publicError(error));
    return c.json({ error: publicError(error) }, 500);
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
  if (limited(c.req.raw, "webhook", 120)) return c.json({ error: "rate limited" }, 429);
  const secret = readEnvSecret(c.env, spec.webhookSecretEnv);
  if (!secret || !c.env.DATABASE_URL) return c.json({ error: "webhook is not configured" }, 503);
  const raw = await c.req.text();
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
    console.log(JSON.stringify({ route: "/api/linear/webhook", workspace: spec.id, deliveryId: receiptId, type: parsed.type, action: parsed.action, outcome: "applied" }));
    return c.json({ ok: true, type: parsed.type, action: parsed.action });
  } catch (error) {
    console.error("linear webhook failed", publicError(error));
    return c.json({ error: publicError(error) }, 500);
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
  const body = await readJsonObject(c.req.raw);
  if (!body.ok) return c.json({ error: body.error }, 400);
  const question = typeof body.value.question === "string" ? body.value.question : "";
  if (!question.trim()) return c.json({ error: "question is required" }, 400);
  return withDb(c, (sql) => answerQuestion(sql, c.env, question));
});

app.get("/api/notifications", (c) => withDb(c, (sql) => listNotifications(sql)));

app.post("/api/notifications/read", async (c) => {
  const body = await readJsonObject(c.req.raw);
  if (!body.ok) return c.json({ error: body.error }, 400);
  const id = typeof body.value.id === "string" ? body.value.id : null;
  return withDb(c, async (sql) => {
    await markNotificationRead(sql, id);
    return { ok: true };
  });
});

app.post("/api/notification-rules/:id", async (c) => {
  if (!(await isAdmin(c.req.raw, c.env))) return c.json({ error: "unauthorized" }, 401);
  const body = await readJsonObject(c.req.raw);
  if (!body.ok) return c.json({ error: body.error }, 400);
  if (typeof body.value.enabled !== "boolean") return c.json({ error: "enabled must be boolean" }, 400);
  return withDb(c, async (sql) => {
    const updated = await setNotificationRule(sql, c.req.param("id"), body.value.enabled === true);
    return updated ? { ok: true } : { error: "unknown rule" };
  });
});

app.all("/api/*", (c) => c.json({ error: "not found" }, 404));

app.get("/issues/*", (c) => {
  const url = new URL(c.req.url);
  url.pathname = "/";
  url.search = "";
  return c.env.ASSETS.fetch(new Request(url, c.req.raw));
});

async function readJsonObject(request: Request): Promise<{ ok: true; value: Record<string, unknown> } | { ok: false; error: string }> {
  const raw = await request.text();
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
  c: { req: { raw: Request; header: (name: string) => string | undefined }; env: Env; json: (body: unknown, status?: number) => Response },
  run: (sql: ReturnType<typeof getSql>, body: Record<string, unknown>) => Promise<{ status: number; body: unknown }>,
) {
  if (!(await isAdmin(c.req.raw, c.env))) return c.json({ error: "unauthorized" }, 401);
  if (limited(c.req.raw, "saved-views", 30)) return c.json({ error: "rate limited" }, 429);
  if (!c.env.DATABASE_URL) return c.json({ error: "database is not configured" }, 503);
  const parsed = await readJsonObject(c.req.raw);
  if (!parsed.ok) return c.json({ error: parsed.error }, 400);
  try {
    const result = await run(getSql(c.env.DATABASE_URL), parsed.value);
    return c.json(result.body, result.status);
  } catch (error) {
    return c.json({ error: publicError(error) }, 500);
  }
}

/**
 * Shared write path for agent endpoints (board, tickets). Accepts a
 * per-agent board token, or a GitHub token with write access to the repo
 * plus an X-Agent header. See docs/agent-board.md.
 */
async function agentWrite(
  c: { req: { raw: Request }; env: Env; json: (body: unknown, status?: number) => Response; header: (name: string, value: string) => void },
  scope: string,
  limit: number,
  run: (sql: ReturnType<typeof getSql>, agent: string, body: unknown, auth: AgentAuth) => Promise<{ status: number; body: unknown }>,
  payloadBytes = 32_000,
) {
  c.header("cache-control", "private, no-store");
  if (limited(c.req.raw, scope, limit)) return c.json({ error: "rate limited" }, 429);
  let raw: string;
  try {
    raw = await c.req.raw.text();
  } catch {
    return c.json({ error: "invalid json" }, 400);
  }
  if (raw.length > payloadBytes) return c.json({ error: "payload too large" }, 413);
  let body: unknown = {};
  if (raw.trim()) {
    try {
      body = JSON.parse(raw) as unknown;
    } catch {
      return c.json({ error: "invalid json" }, 400);
    }
  }
  const presented = bearerToken(c.req.raw.headers.get("authorization"));
  if (!presented || presented.length > 500) return c.json({ error: "unauthorized" }, 401);
  if (!c.env.DATABASE_URL) return c.json({ error: "DATABASE_URL is required" }, 500);
  try {
    const sql = getSql(c.env.DATABASE_URL);
    const auth = await resolveAgentAuth(sql, c.req.raw);
    if (!auth.ok) return c.json({ error: auth.error }, auth.status);
    const result = await run(sql, auth.value.agent, body, auth.value);
    return c.json(result.body, result.status);
  } catch (error) {
    return c.json({ error: publicError(error) }, 500);
  }
}

async function isAdmin(request: Request, env: Env): Promise<boolean> {
  if (adminTokenMatches(bearerToken(request.headers.get("authorization")), env.ADMIN_TOKEN)) return true;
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

async function withDb(
  c: { req: { header: (name: string) => string | undefined }; env: Env; json: (body: unknown, status?: number) => Response },
  load: (sql: ReturnType<typeof getSql>) => Promise<unknown>,
) {
  if (!c.env.DATABASE_URL) return c.json({ error: "database is not configured" }, 503);
  try {
    const body = await load(getSql(c.env.DATABASE_URL));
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
    return c.json({ error: publicError(error) }, 500);
  }
}

export default {
  fetch: app.fetch,
  scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(runScheduled(controller, env));
  },
};
