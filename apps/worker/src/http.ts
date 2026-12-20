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


const buckets = new Map<string, RateBucket>();

/** Shared HTTP helpers: rate limits, agent writes, DB response shaping (PRJ-754). */

export function clientKey(request: Request): string {
  return request.headers.get("cf-connecting-ip") ?? "local";
}

/**
 * Rate limits (PRJ-725/726/727). Production uses the Cloudflare rate
 * limiting bindings in wrangler.jsonc, whose counters are shared across
 * isolates; each binding is one fixed limit, so a scope maps to the
 * smallest tier that covers it. Without a binding (local dev, unit tests)
 * an in-isolate sliding window applies, evicting only expired entries.
 */
export function rateBinding(env: Env, limit: number) {
  if (limit <= 10) return env.RATE_LIMIT_10;
  if (limit <= 30) return env.RATE_LIMIT_30;
  if (limit <= 60) return env.RATE_LIMIT_60;
  if (limit <= 120) return env.RATE_LIMIT_120;
  return env.RATE_LIMIT_300;
}

export async function limited(request: Request, env: Env, scope: string, limit: number): Promise<boolean> {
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
export const authFailures = new Map<string, number[]>();
export const AUTH_FAILURE_LIMIT = 20;

export function authFailureGate(request: Request): boolean {
  const now = Date.now();
  const key = clientKey(request);
  const recent = (authFailures.get(key) ?? []).filter((at) => now - at < 60_000);
  if (recent.length === 0) authFailures.delete(key);
  else authFailures.set(key, recent);
  return recent.length >= AUTH_FAILURE_LIMIT;
}

export function recordAuthFailure(request: Request): void {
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
export function serverError(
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
export async function readBodyLimited(request: Request, maxBytes: number): Promise<string | null> {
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

export async function readJsonObject(request: Request, maxBytes = 262_144): Promise<{ ok: true; value: Record<string, unknown> } | { ok: false; error: string; status?: 400 | 413 }> {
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

export async function savedViewWrite(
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
export async function agentWrite(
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
  const principal = principalOf(c.req.raw);
  // MCP dispatch carries a server-verified principal, never a forwarded raw
  // bearer. Require the write capability here as well as at the MCP gateway.
  const trustedWriter = principal?.kind === "session" ||
    (principal?.kind === "mcp" && principal.capabilities.includes("write"));
  if (!trustedWriter && (!presented || presented.length > 500)) return c.json({ error: "unauthorized" }, 401);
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
export async function isAdminOrAgent(request: Request, env: Env): Promise<boolean> {
  if (await isAdmin(request, env)) return true;
  if (principalOf(request)?.kind === "session") return true;
  if (principalOf(request)?.kind === "mcp") return true;
  if (!env.DATABASE_URL || !bearerToken(request.headers.get("authorization"))) return false;
  const auth = await resolveAgentAuth(getSql(env.DATABASE_URL), request);
  return auth.ok;
}

export async function isAdmin(request: Request, env: Env): Promise<boolean> {
  if (adminTokenMatches(bearerToken(request.headers.get("authorization")), env.ADMIN_TOKEN)) return true;
  // The owner of the original account, signed in, may run owner-only admin
  // actions (sync, digests, imports). Nobody in another account can.
  const principal = principalOf(request);
  if (principal?.kind === "session") return principal.account === OWNER_ACCOUNT && principal.role === "owner";
  // MCP credential with admin/super-admin capability, granted by the owner
  // of the original account (PRJ-1829). Other accounts cannot mint site admin.
  if (principal?.kind === "mcp") {
    return principal.account === OWNER_ACCOUNT &&
      (principal.capabilities.includes("admin") || principal.capabilities.includes("super_admin"));
  }
  const jwt = request.headers.get("cf-access-jwt-assertion");
  if (!jwt) return false;
  const result = await verifyAccessJwt(jwt, Date.now());
  return result.ok;
}

export function readScope(c: { req: { query: (key: string) => string | undefined } }) {
  return resolveScope({
    range: c.req.query("range"),
    from: c.req.query("from"),
    to: c.req.query("to"),
    agent: c.req.query("agent"),
    timeZone: c.req.query("tz"),
  });
}

/** withDb for new bot endpoints: a lone { error } body is a real 404 (or 400). */
export async function dbJson(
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

export async function withDb(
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
export async function dataStamp(sql: ReturnType<typeof getSql>): Promise<string> {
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


export const agentKeyOf = (c: { req: { param: (name: string) => string } }) => boardAgentKey(c.req.param("key"));
export const withAgent = (
  c: { req: { path: string; param: (name: string) => string; header: (name: string) => string | undefined }; env: Env; json: (body: unknown, status?: number) => Response },
  load: (sql: ReturnType<typeof getSql>, agent: string) => Promise<unknown>,
) => {
  const agent = agentKeyOf(c);
  if (!agent) return c.json({ error: "unknown agent" }, 404);
  return dbJson(c, (sql) => load(sql, agent));
};
