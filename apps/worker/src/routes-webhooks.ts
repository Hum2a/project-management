import type { Hono } from "hono";
import {
  parseOutboundWebhookCreate,
  parseOutboundWebhookPatch,
} from "@pm/core";
import { resolveAgentAuth } from "./agent-auth.ts";
import { parsePage } from "./bot-api.ts";
import { getSql } from "./db.ts";
import type { Env } from "./env.ts";
import { isAdminOrAgent, limited, readJsonObject, serverError } from "./http.ts";
import {
  OutboundWebhookError,
  createOutboundWebhook,
  deleteOutboundWebhook,
  listOutboundWebhooks,
  listWebhookDeliveries,
  sendTestWebhook,
  updateOutboundWebhook,
} from "./outbound-webhooks.ts";

/**
 * Outbound webhook management routes (PRJ-602).
 * Every route requires agent or admin auth (`isAdminOrAgent`) and is scoped
 * to the caller's account via Postgres RLS.
 */
export function registerWebhookRoutes(app: Hono<{ Bindings: Env }>): void {
app.get("/api/webhooks/outbound", async (c) => {
  c.header("cache-control", "private, no-store");
  if (!(await isAdminOrAgent(c.req.raw, c.env))) return c.json({ error: "unauthorized" }, 401);
  if (await limited(c.req.raw, c.env, "webhooks-read", 60)) return c.json({ error: "rate limited" }, 429);
  if (!c.env.DATABASE_URL) return c.json({ error: "database is not configured" }, 503);
  try {
    return c.json(await listOutboundWebhooks(getSql(c.env.DATABASE_URL)));
  } catch (error) {
    return serverError(c, error);
  }
});
app.post("/api/webhooks/outbound", async (c) => {
  c.header("cache-control", "private, no-store");
  if (!(await isAdminOrAgent(c.req.raw, c.env))) return c.json({ error: "unauthorized" }, 401);
  if (await limited(c.req.raw, c.env, "webhooks-write", 30)) return c.json({ error: "rate limited" }, 429);
  const body = await readJsonObject(c.req.raw, 32_000);
  if (!body.ok) return c.json({ error: body.error }, body.status ?? 400);
  const parsed = parseOutboundWebhookCreate(body.value);
  if (!parsed.ok) return c.json({ error: parsed.error }, parsed.status);
  if (!c.env.DATABASE_URL) return c.json({ error: "database is not configured" }, 503);
  try {
    const sql = getSql(c.env.DATABASE_URL);
    const auth = await resolveAgentAuth(sql, c.req.raw).catch(() => null);
    const actor = auth?.ok ? auth.value.agent : "admin";
    const created = await createOutboundWebhook(sql, parsed.value, actor);
    return c.json(created, 201);
  } catch (error) {
    if (error instanceof OutboundWebhookError) return c.json({ error: error.message }, error.status);
    return serverError(c, error);
  }
});
app.patch("/api/webhooks/outbound/:id", async (c) => {
  c.header("cache-control", "private, no-store");
  if (!(await isAdminOrAgent(c.req.raw, c.env))) return c.json({ error: "unauthorized" }, 401);
  if (await limited(c.req.raw, c.env, "webhooks-write", 30)) return c.json({ error: "rate limited" }, 429);
  const body = await readJsonObject(c.req.raw, 32_000);
  if (!body.ok) return c.json({ error: body.error }, body.status ?? 400);
  const parsed = parseOutboundWebhookPatch(body.value);
  if (!parsed.ok) return c.json({ error: parsed.error }, parsed.status);
  if (!c.env.DATABASE_URL) return c.json({ error: "database is not configured" }, 503);
  try {
    const updated = await updateOutboundWebhook(getSql(c.env.DATABASE_URL), c.req.param("id"), parsed.value);
    if (!updated) return c.json({ error: "not found" }, 404);
    return c.json(updated);
  } catch (error) {
    if (error instanceof OutboundWebhookError) return c.json({ error: error.message }, error.status);
    return serverError(c, error);
  }
});
app.delete("/api/webhooks/outbound/:id", async (c) => {
  c.header("cache-control", "private, no-store");
  if (!(await isAdminOrAgent(c.req.raw, c.env))) return c.json({ error: "unauthorized" }, 401);
  if (await limited(c.req.raw, c.env, "webhooks-write", 30)) return c.json({ error: "rate limited" }, 429);
  if (!c.env.DATABASE_URL) return c.json({ error: "database is not configured" }, 503);
  try {
    const deleted = await deleteOutboundWebhook(getSql(c.env.DATABASE_URL), c.req.param("id"));
    if (!deleted) return c.json({ error: "not found" }, 404);
    return c.json({ ok: true, id: c.req.param("id") });
  } catch (error) {
    return serverError(c, error);
  }
});
app.get("/api/webhooks/outbound/:id/deliveries", async (c) => {
  c.header("cache-control", "private, no-store");
  if (!(await isAdminOrAgent(c.req.raw, c.env))) return c.json({ error: "unauthorized" }, 401);
  if (await limited(c.req.raw, c.env, "webhooks-read", 60)) return c.json({ error: "rate limited" }, 429);
  if (!c.env.DATABASE_URL) return c.json({ error: "database is not configured" }, 503);
  try {
    const result = await listWebhookDeliveries(
      getSql(c.env.DATABASE_URL),
      c.req.param("id"),
      parsePage(c.req.query()),
    );
    if (!result) return c.json({ error: "not found" }, 404);
    return c.json(result);
  } catch (error) {
    return serverError(c, error);
  }
});
app.post("/api/webhooks/outbound/:id/test", async (c) => {
  c.header("cache-control", "private, no-store");
  if (!(await isAdminOrAgent(c.req.raw, c.env))) return c.json({ error: "unauthorized" }, 401);
  if (await limited(c.req.raw, c.env, "webhooks-test", 10)) return c.json({ error: "rate limited" }, 429);
  if (!c.env.DATABASE_URL) return c.json({ error: "database is not configured" }, 503);
  try {
    const result = await sendTestWebhook(getSql(c.env.DATABASE_URL), c.req.param("id"));
    if (!result) return c.json({ error: "not found" }, 404);
    return c.json(result);
  } catch (error) {
    return serverError(c, error);
  }
});
}
