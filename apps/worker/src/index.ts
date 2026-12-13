import { Hono } from "hono";
import {
  adminTokenMatches,
  allowRequest,
  assertFreshTimestamp,
  bearerToken,
  digestForceFlag,
  parseWebhook,
  receiptReplayAction,
  readWebhookTimestamp,
  resolveDigestDate,
  resolveTimeZone,
  verifyAccessJwt,
  verifyLinearSignature,
  webhookReceiptId,
  type LabelRef,
  type RateBucket,
} from "@pm/core";
import { applyChangeSet, getSql, text } from "./db.ts";
import type { Env } from "./env.ts";
import { publicError } from "./env.ts";
import {
  activity,
  agentProfile,
  agents,
  dataQuality,
  documentDetail,
  flow,
  issueDetail,
  issueList,
  meta,
  overview,
  patterns,
  projectDetail,
  projects,
  search,
  syncHealth,
  yearRecap,
} from "./read.ts";
import { previewDigest, sendDigest } from "./digest.ts";
import { executeSync, runScheduled } from "./sync.ts";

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

app.get("/api/health", (c) => c.json({ ok: true }));

app.get("/api/overview", (c) => withDb(c, (sql) => overview(sql, resolveTimeZone(c.req.query("tz")))));
app.get("/api/agents", (c) => withDb(c, (sql) => agents(sql, resolveTimeZone(c.req.query("tz")))));
app.get("/api/agents/:key", (c) => withDb(c, (sql) => agentProfile(sql, c.req.param("key"), resolveTimeZone(c.req.query("tz")))));
app.get("/api/projects", (c) => withDb(c, (sql) => projects(sql)));
app.get("/api/projects/:id", async (c) => {
  if (!c.env.DATABASE_URL) return c.json({ error: "database is not configured" }, 503);
  const detail = await projectDetail(getSql(c.env.DATABASE_URL), c.req.param("id"));
  if (!detail) return c.json({ error: "not found" }, 404);
  return c.json(detail);
});
app.get("/api/flow", (c) => withDb(c, (sql) => flow(sql, resolveTimeZone(c.req.query("tz")))));
app.get("/api/activity", (c) =>
  withDb(c, (sql) => activity(sql, c.req.query("before") ?? null, Math.min(80, Number(c.req.query("limit")) || 40))),
);
app.get("/api/patterns", (c) => withDb(c, (sql) => patterns(sql, resolveTimeZone(c.req.query("tz")))));
app.get("/api/quality", (c) => withDb(c, (sql) => dataQuality(sql)));
app.get("/api/issues", (c) => withDb(c, (sql) => issueList(sql, c.req.query())));
app.get("/api/issues/:id", async (c) => {
  if (!c.env.DATABASE_URL) return c.json({ error: "database is not configured" }, 503);
  const detail = await issueDetail(getSql(c.env.DATABASE_URL), c.req.param("id"));
  if (!detail) return c.json({ error: "not found" }, 404);
  return c.json(detail);
});
app.get("/api/meta", (c) => withDb(c, (sql) => meta(sql)));
app.get("/api/search", (c) => withDb(c, (sql) => search(sql, c.req.query("q") ?? "")));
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
    const labelRows = await sql`SELECT id, name, parent_id, is_group FROM labels`;
    const catalog: LabelRef[] = labelRows.map((label) => ({
      id: String(label.id),
      name: text(label.name) ?? "",
      parentId: text(label.parent_id),
      isGroup: label.is_group === true,
    }));
    const parsed = parseWebhook(row.payload, catalog);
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
  try {
    const body = await c.req.json();
    restart = Boolean(body && typeof body === "object" && "restart" in body && body.restart);
  } catch {
    restart = false;
  }
  try {
    const result = await executeSync(c.env, { restart });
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

app.post("/api/linear/webhook", async (c) => {
  if (limited(c.req.raw, "webhook", 120)) return c.json({ error: "rate limited" }, 429);
  const secret = c.env.LINEAR_WEBHOOK_SECRET;
  if (!secret || !c.env.DATABASE_URL) return c.json({ error: "webhook is not configured" }, 503);
  const raw = await c.req.text();
  const signature = c.req.header("linear-signature") ?? null;
  if (!(await verifyLinearSignature(raw, signature, secret))) {
    console.log(JSON.stringify({ route: "/api/linear/webhook", deliveryId: c.req.header("linear-delivery") ?? "", outcome: "rejected" }));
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
    const labelRows = await sql`SELECT id, name, parent_id, is_group FROM labels`;
    const catalog: LabelRef[] = labelRows.map((row) => ({
      id: String(row.id),
      name: text(row.name) ?? "",
      parentId: text(row.parent_id),
      isGroup: row.is_group === true,
    }));
    const parsed = parseWebhook(body, catalog);
    const receiptId = await webhookReceiptId(c.req.header("linear-delivery"), raw);
    const inserted = await sql`INSERT INTO webhook_receipts (id, webhook_id, type, action, payload, applied)
      VALUES (${receiptId}, ${parsed.webhookId}, ${parsed.type}, ${parsed.action}, ${JSON.stringify(body)}::jsonb, false)
      ON CONFLICT (id) DO NOTHING
      RETURNING id`;
    if (inserted.length === 0) {
      const existing = await sql`SELECT applied FROM webhook_receipts WHERE id = ${receiptId}`;
      if (existing[0]?.applied === true) {
        console.log(JSON.stringify({ route: "/api/linear/webhook", deliveryId: receiptId, type: parsed.type, action: parsed.action, outcome: "duplicate" }));
        return c.json({ ok: true, duplicate: true });
      }
    }
    await applyChangeSet(sql, parsed.change);
    await sql`UPDATE webhook_receipts SET applied = true WHERE id = ${receiptId}`;
    console.log(JSON.stringify({ route: "/api/linear/webhook", deliveryId: receiptId, type: parsed.type, action: parsed.action, outcome: "applied" }));
    return c.json({ ok: true, type: parsed.type, action: parsed.action });
  } catch (error) {
    return c.json({ error: publicError(error) }, 500);
  }
});

app.all("/api/*", (c) => c.json({ error: "not found" }, 404));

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

async function isAdmin(request: Request, env: Env): Promise<boolean> {
  if (adminTokenMatches(bearerToken(request.headers.get("authorization")), env.ADMIN_TOKEN)) return true;
  const jwt = request.headers.get("cf-access-jwt-assertion");
  if (!jwt) return false;
  const result = await verifyAccessJwt(jwt, Date.now());
  return result.ok;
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
    return c.json({ error: publicError(error) }, 500);
  }
}

export default {
  fetch: app.fetch,
  scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(runScheduled(controller, env));
  },
};
