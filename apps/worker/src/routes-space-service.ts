import type { Context, Hono } from "hono";
import { bearerToken, hashBoardToken } from "@pm/core";
import { withAccount } from "./account-scope.ts";
import { accountsConfigured, accountsEnabled, databaseEnforcesIsolation } from "./accounts/session.ts";
import { getSql, getSystemSql, text, type Sql } from "./db.ts";
import type { Env } from "./env.ts";
import { limited } from "./http.ts";
import { privateSpaceFenceEnabled } from "./private-space-fence.ts";

export const SPACE_SERVICE_TOKEN_PREFIX = "pm_space_service_";
const KEY = /^pm_space_service_[a-f0-9]{64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
type AppContext = Context<{ Bindings: Env }>;
type VerifiedService = { account: string; spaceId: string; credentialId: string; principalId: string };

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { "cache-control": "private, no-store" } });
}

export function spaceServiceReadsEnabled(env: Env): boolean {
  return env.PRIVATE_SPACE_SERVICE_READS_ENABLED === "true" && privateSpaceFenceEnabled(env) &&
    env.PRIVATE_SPACE_METADATA_ENABLED === "true" && env.PRIVATE_SPACE_PROJECTS_ENABLED === "true" &&
    env.PRIVATE_SPACE_NATIVE_TICKETS_ENABLED === "true" && accountsEnabled(env) && accountsConfigured(env);
}

function page(c: AppContext): { limit: number; offset: number } | null {
  const limit = c.req.query("limit") ?? "50", offset = c.req.query("offset") ?? "0";
  if (!/^\d+$/.test(limit) || !/^\d+$/.test(offset) || Number(limit) < 1 || Number(limit) > 100 || Number(offset) > 10000) return null;
  return { limit: Number(limit), offset: Number(offset) };
}

async function verified(c: AppContext): Promise<VerifiedService | Response> {
  if (!spaceServiceReadsEnabled(c.env)) return json({ error: "space service reads are not enabled" }, 503);
  const present = bearerToken(c.req.header("authorization") ?? null);
  // No cookies, owner/admin token, board token, upstream token, or agent label.
  if (!present || !KEY.test(present)) return json({ error: "unauthorized" }, 401);
  if (await limited(c.req.raw, c.env, "space-service-read", 60)) return json({ error: "rate limited" }, 429);
  if (!(await databaseEnforcesIsolation(c.env))) return json({ error: "space service database is unavailable" }, 503);
  const hash = await hashBoardToken(present);
  const rows = await getSystemSql(c.env.DATABASE_URL!)`SELECT account_id,space_id,credential_id,principal_id
    FROM public.account_for_space_service_token(${hash})`;
  const row = rows.length === 1 ? rows[0] : null;
  if (!row) return json({ error: "unauthorized" }, 401);
  const account = String(row.account_id), spaceId = String(row.space_id), credentialId = String(row.credential_id), principalId = String(row.principal_id);
  if (![account, spaceId, credentialId, principalId].every(id => UUID.test(id))) return json({ error: "unauthorized" }, 401);
  if (c.req.param("accountId") !== account || c.req.param("spaceId") !== spaceId) return json({ error: "not found" }, 404);
  return { account, spaceId, credentialId, principalId };
}

function nextOffset(rows: unknown[], limit: number, offset: number) {
  return rows.length > limit && offset + limit <= 10000 ? offset + limit : null;
}

/** Two explicit read-only summaries in closed rehearsal only. The service's
 * authenticated credential is not remembered as a generic Principal and no
 * route may use it to impersonate a human, administer or forward to providers. */
export function registerSpaceServiceRoutes(app: Hono<{ Bindings: Env }>): void {
  const run = async (c: AppContext, read: (sql: Sql, grant: VerifiedService, pagination: { limit: number; offset: number }) => Promise<Response>) => {
    try {
      const grant = await verified(c);
      if (grant instanceof Response) return grant;
      const pagination = page(c);
      if (!pagination) return json({ error: "limit must be 1-100 and offset 0-10000" }, 400);
      return await withAccount(grant.account, () => read(getSql(c.env.DATABASE_URL!, {
        kind: "service", spaceId: grant.spaceId, credentialId: grant.credentialId,
      }), grant, pagination));
    } catch (error) {
      // Log only the error's class, never token/hash, credential ID or path.
      console.error(JSON.stringify({ route: "space-service-read", error: error instanceof Error ? error.name : "unknown" }));
      return json({ error: "space service is unavailable" }, 503);
    }
  };
  app.get("/api/v2/accounts/:accountId/spaces/:spaceId/service/projects", (c) => run(c, async (sql, grant, { limit, offset }) => {
    const rows = await sql`SELECT visible_space,id,name,state,progress,updated_at
      FROM public.pm_space_service_project_rows(${grant.account}::uuid,${grant.spaceId}::uuid,${grant.credentialId}::uuid,${limit + 1},${offset})`;
    // A revoked/disabled/expired grant is checked again inside the same
    // database statement as the read, not cached from the resolver.
    if (!rows.length) return json({ error: "not found" }, 404);
    const visible = rows.filter(r => r.id !== null);
    return json({ projects: visible.slice(0, limit).map(r => ({ id: String(r.id), name: text(r.name), state: text(r.state),
      progress: typeof r.progress === "number" && Number.isFinite(r.progress) ? r.progress : null, updatedAt: text(r.updated_at) })),
      nextOffset: nextOffset(visible, limit, offset) });
  }));
  app.get("/api/v2/accounts/:accountId/spaces/:spaceId/service/projects/:projectId/tickets", (c) => run(c, async (sql, grant, { limit, offset }) => {
    const projectId = c.req.param("projectId") ?? "";
    if (!projectId || projectId.length > 200) return json({ error: "not found" }, 404);
    const rows = await sql`SELECT visible_project,identifier,title,status,updated_at
      FROM public.pm_space_service_ticket_rows(${grant.account}::uuid,${grant.spaceId}::uuid,${grant.credentialId}::uuid,${projectId},${limit + 1},${offset})`;
    if (!rows.length) return json({ error: "not found" }, 404);
    const visible = rows.filter(r => r.identifier !== null);
    return json({ tickets: visible.slice(0, limit).map(r => ({ key: String(r.identifier), title: text(r.title), status: String(r.status), updatedAt: text(r.updated_at) })),
      nextOffset: nextOffset(visible, limit, offset) });
  }));
}
