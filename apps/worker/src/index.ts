import { Hono } from "hono";
import {
  adminTokenMatches,
  assertFreshTimestamp,
  bearerToken,
  digestForceFlag,
  parseWebhook,
  readWebhookTimestamp,
  resolveDigestDate,
  verifyAccessJwt,
  verifyLinearSignature,
  webhookReceiptId,
  type LabelRef,
} from "@pm/core";
import { applyChangeSet, getSql, text } from "./db.ts";
import type { Env } from "./env.ts";
import { publicError } from "./env.ts";
import {
  activity,
  agentProfile,
  agents,
  flow,
  issueDetail,
  issueList,
  meta,
  overview,
  patterns,
  projectDetail,
  projects,
  search,
} from "./read.ts";
import { previewDigest, sendDigest } from "./digest.ts";
import { executeSync, runScheduled } from "./sync.ts";

const app = new Hono<{ Bindings: Env }>();

app.get("/api/health", (c) => c.json({ ok: true }));

app.get("/api/overview", (c) => withDb(c, (sql) => overview(sql)));
app.get("/api/agents", (c) => withDb(c, (sql) => agents(sql)));
app.get("/api/agents/:key", (c) => withDb(c, (sql) => agentProfile(sql, c.req.param("key"))));
app.get("/api/projects", (c) => withDb(c, (sql) => projects(sql)));
app.get("/api/projects/:id", async (c) => {
  if (!c.env.DATABASE_URL) return c.json({ error: "database is not configured" }, 503);
  const detail = await projectDetail(getSql(c.env.DATABASE_URL), c.req.param("id"));
  if (!detail) return c.json({ error: "not found" }, 404);
  return c.json(detail);
});
app.get("/api/flow", (c) => withDb(c, (sql) => flow(sql)));
app.get("/api/activity", (c) =>
  withDb(c, (sql) => activity(sql, c.req.query("before") ?? null, Math.min(80, Number(c.req.query("limit")) || 40))),
);
app.get("/api/patterns", (c) => withDb(c, (sql) => patterns(sql)));
app.get("/api/issues", (c) => withDb(c, (sql) => issueList(sql, c.req.query())));
app.get("/api/issues/:id", async (c) => {
  if (!c.env.DATABASE_URL) return c.json({ error: "database is not configured" }, 503);
  const detail = await issueDetail(getSql(c.env.DATABASE_URL), c.req.param("id"));
  if (!detail) return c.json({ error: "not found" }, 404);
  return c.json(detail);
});
app.get("/api/meta", (c) => withDb(c, (sql) => meta(sql)));
app.get("/api/search", (c) => withDb(c, (sql) => search(sql, c.req.query("q") ?? "")));

app.get("/api/sync", (c) => withDb(c, async (sql) => {
  const rows = await sql`SELECT cursor, github_status, last_error, updated_at FROM sync_state WHERE id = 1`;
  const row = rows[0];
  const cursor = row?.cursor && typeof row.cursor === "object" ? (row.cursor as { phase?: string }) : {};
  return {
    phase: cursor.phase ?? "teams",
    githubStatus: text(row?.github_status) ?? "unknown",
    lastError: text(row?.last_error),
    updatedAt: text(row?.updated_at),
  };
}));

app.post("/api/sync", async (c) => {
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
  const secret = c.env.LINEAR_WEBHOOK_SECRET;
  if (!secret || !c.env.DATABASE_URL) return c.json({ error: "webhook is not configured" }, 503);
  const raw = await c.req.text();
  const signature = c.req.header("linear-signature") ?? null;
  if (!(await verifyLinearSignature(raw, signature, secret))) return c.json({ error: "invalid signature" }, 401);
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
      if (existing[0]?.applied === true) return c.json({ ok: true, duplicate: true });
    }
    await applyChangeSet(sql, parsed.change);
    await sql`UPDATE webhook_receipts SET applied = true WHERE id = ${receiptId}`;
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

async function withDb(c: { env: Env; json: (body: unknown, status?: number) => Response }, load: (sql: ReturnType<typeof getSql>) => Promise<unknown>) {
  if (!c.env.DATABASE_URL) return c.json({ error: "database is not configured" }, 503);
  try {
    return c.json(await load(getSql(c.env.DATABASE_URL)));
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
