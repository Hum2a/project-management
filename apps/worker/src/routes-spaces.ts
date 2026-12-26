import type { Context, Hono } from "hono";
import { routePath } from "hono/route";
import { withAccount } from "./account-scope.ts";
import { principalOf, type Principal } from "./accounts/session.ts";
import { getSql, text, type Sql } from "./db.ts";
import type { Env } from "./env.ts";
import { getPrivateNativeTicket, getPrivateNativeTicketBody, getPrivateNativeTicketDetail, listPrivateNativeTickets, listPrivateNativeTicketComments, listPrivateNativeTicketRelations, renamePrivateNativeTicket, type PrivateTicketScope } from "./private-space-tickets.ts";

type AppContext = Context<{ Bindings: Env }>;
type Session = Extract<Principal, { kind: "session" }>;
type SpaceRole = "reader" | "editor" | "admin";
type Status = 200 | 201 | 400 | 401 | 403 | 404 | 409 | 413 | 500 | 503;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ROLE = new Set<SpaceRole>(["reader", "editor", "admin"]);

/** Explicit policy inventory: a new scoped route must be registered here
 * before it can execute. This is not a policy for legacy account-wide paths. */
const S = "/api/v2/accounts/:accountId/spaces";
const policy = new Map<string, "metadata" | "projects" | "tickets" | "service" | "management">([
  [`GET ${S}`, "metadata"], [`GET ${S}/manage`, "metadata"], [`POST ${S}`, "metadata"],
  [`GET ${S}/:spaceId`, "metadata"], [`GET ${S}/:spaceId/members`, "metadata"],
  [`PUT ${S}/:spaceId/members/:userId`, "metadata"], [`DELETE ${S}/:spaceId/members/:userId`, "metadata"],
  [`GET ${S}/:spaceId/projects`, "projects"], [`GET ${S}/:spaceId/projects/:projectId`, "projects"],
  [`PUT ${S}/:spaceId/projects/:projectId`, "projects"], [`DELETE ${S}/:spaceId/projects/:projectId`, "projects"],
  [`GET ${S}/:spaceId/projects/:projectId/tickets`, "tickets"],
  [`GET ${S}/:spaceId/projects/:projectId/tickets/:ticketKey`, "tickets"],
  [`GET ${S}/:spaceId/projects/:projectId/tickets/:ticketKey/comments`, "tickets"],
  [`GET ${S}/:spaceId/projects/:projectId/tickets/:ticketKey/relations`, "tickets"],
  [`PATCH ${S}/:spaceId/projects/:projectId/tickets/:ticketKey`, "tickets"],
  [`GET ${S}/:spaceId/service/projects`, "service"],
  [`GET ${S}/:spaceId/service/projects/:projectId/tickets`, "service"],
  [`POST ${S}/:spaceId/service/mcp`, "service"],
  ["GET /api/v2/accounts/:accountId/service-management/status", "management"],
  [`GET ${S}/:spaceId/service/manage`, "management"],
  [`POST ${S}/:spaceId/service/principals`, "management"],
  [`PUT ${S}/:spaceId/service/grants/:principalId`, "management"],
  [`DELETE ${S}/:spaceId/service/grants/:principalId`, "management"],
  [`GET ${S}/:spaceId/service/official-keys`, "management"],
  [`POST ${S}/:spaceId/service/official-keys`, "management"],
  [`POST ${S}/:spaceId/service/credentials`, "management"],
  [`POST ${S}/:spaceId/service/credentials/:credentialId/rotate`, "management"],
  [`POST ${S}/:spaceId/service/credentials/:credentialId/revoke`, "management"],
  ["POST /api/v2/accounts/:accountId/service-principals/:principalId/disable", "management"],
]);
export function privateSpaceRoutePolicy(method: string, path: string) { return policy.get(`${method} ${path}`) ?? null; }

/** Match concrete HTTP paths only against this reviewed route inventory.
 * A dynamic segment may not span a separator, and all other segments must
 * match literally. The receiving handler still validates its IDs and real
 * session/membership, and separately enforces the stage flags. */
export function matchesPrivateSpaceRoute(method: string, path: string): boolean {
  const actual = path.split("/");
  if (actual.some((part, index) => index !== 0 && (!part || /[%\\\u0000-\u0020\u007f]/u.test(part)))) return false;
  for (const key of policy.keys()) {
    const separator = key.indexOf(" ");
    if (key.slice(0, separator) !== method) continue;
    const expected = key.slice(separator + 1).split("/");
    if (expected.length !== actual.length) continue;
    if (expected.every((segment, index) => segment.startsWith(":") ? actual[index]!.length <= 200 : segment === actual[index])) return true;
  }
  return false;
}


class SpaceError extends Error {
  readonly status: Status;
  constructor(status: Status, message: string) { super(message); this.status = status; }
}

function json(body: unknown, status: Status = 200): Response {
  return Response.json(body, { status, headers: { "cache-control": "private, no-store" } });
}

function session(c: AppContext): Session {
  if (c.env.PRIVATE_SPACE_METADATA_ENABLED !== "true") throw new SpaceError(503, "private spaces are not enabled");
  const caller = principalOf(c.req.raw);
  // Do not reuse the legacy MCP synthetic human session or any owner-token
  // fallback. Only a real verified browser session may manage this foundation.
  if (caller?.kind !== "session" || !caller.sessionId || caller.sessionId === "mcp") {
    throw new SpaceError(401, "sign in required");
  }
  const account = c.req.param("accountId");
  if (!account || !UUID.test(account) || account !== caller.account) throw new SpaceError(404, "not found");
  return caller;
}

function spaceId(c: AppContext): string {
  const id = c.req.param("spaceId");
  if (!id || !UUID.test(id)) throw new SpaceError(404, "not found");
  return id;
}

function memberId(c: AppContext): string {
  const id = c.req.param("userId");
  if (!id || id.length > 200) throw new SpaceError(404, "not found");
  return id;
}

function projectId(c: AppContext): string {
  const id = c.req.param("projectId");
  if (!id || id.length > 200 || /[\u0000-\u001f\u007f]/.test(id)) throw new SpaceError(404, "not found");
  return id;
}

function requireProjectsEnabled(c: AppContext): void {
  if (c.env.PRIVATE_SPACE_PROJECTS_ENABLED !== "true") throw new SpaceError(503, "space project metadata is not enabled");
}

/** The new human views can opt into the existing scoped reads only in a
 * closed local rehearsal. Unmarked GETs retain their previous contract. The
 * marker tightens access; it never replaces session, account, membership,
 * project assignment, or resource checks below. */
function humanTicketRehearsal(c: AppContext, marker: "human-summary" | "human-detail" | "human-body" | "human-comments" | "human-relations"): boolean {
  const rehearsal = c.req.query("rehearsal");
  if (rehearsal === undefined) return false;
  if (rehearsal !== marker) throw new SpaceError(404, "not found");
  let local = false;
  try {
    const url = new URL(c.env.DATABASE_URL!);
    local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) && !url.search;
  } catch { /* fail closed */ }
  if (!local || c.env.PRIVATE_SPACE_REHEARSAL_FENCE_ENABLED !== "true") {
    const message = marker === "human-summary" ? "human ticket summaries are not enabled"
      : marker === "human-body" ? "human ticket descriptions are not enabled"
      : marker === "human-comments" ? "human ticket comments are not enabled"
      : marker === "human-relations" ? "human ticket relations are not enabled" : "human ticket details are not enabled";
    throw new SpaceError(503, message);
  }
  return true;
}

function projectPage(c: AppContext, defaultLimit = 50, maxLimit = 200) {
  const integer = (key: string, fallback: number, min: number, max: number): number => {
    const raw = c.req.query(key);
    if (raw === undefined) return fallback;
    if (!/^\d+$/.test(raw) || Number(raw) < min || Number(raw) > max) {
      throw new SpaceError(400, `${key} must be an integer from ${min} to ${max}`);
    }
    return Number(raw);
  };
  return { limit: integer("limit", defaultLimit, 1, maxLimit), offset: integer("offset", 0, 0, 10_000) };
}

/** Keep this projection narrow: no URLs, raw provider payload, teams,
 * issue counts, activity, attachment references or cross-space aggregates. */
function project(row: Record<string, unknown>) {
  return { id: String(row.id), name: text(row.name), state: text(row.state),
    progress: typeof row.progress === "number" && Number.isFinite(row.progress) ? row.progress : null,
    updatedAt: text(row.updated_at) };
}

function requireManager(actor: Session, ownerOnly = false): void {
  if (actor.role !== "owner" && (ownerOnly || actor.role !== "admin")) {
    throw new SpaceError(403, "not allowed in this account");
  }
}

async function body(c: AppContext, key: string): Promise<unknown> {
  const max = 4000;
  if (Number(c.req.header("content-length") ?? 0) > max) throw new SpaceError(413, "payload too large");
  const reader = c.req.raw.body?.getReader();
  if (!reader) throw new SpaceError(400, `provide only ${key}`);
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let count = 0;
  let raw = "";
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) {
        raw += decoder.decode();
        break;
      }
      count += chunk.value.byteLength;
      if (count > max) {
        void reader.cancel().catch(() => undefined);
        throw new SpaceError(413, "payload too large");
      }
      raw += decoder.decode(chunk.value, { stream: true });
    }
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed) && Object.keys(parsed).length === 1 &&
        Object.hasOwn(parsed, key)) return (parsed as Record<string, unknown>)[key];
  } catch (error) {
    if (error instanceof SpaceError) throw error;
  } finally {
    reader.releaseLock();
  }
  throw new SpaceError(400, `provide only ${key}`);
}

function space(row: Record<string, unknown>) {
  return { id: String(row.id), name: String(row.name), createdAt: text(row.created_at), role: row.role ?? null };
}

/** Staged metadata only: every scoped read resolves explicit membership in
 * the active account, joined to project assignment when reading projects.
 * Owner/admin control-plane visibility is not content membership. Legacy
 * account-wide routes remain unchanged and are not a private-space boundary. */
export function registerSpaceRoutes(app: Hono<{ Bindings: Env }>): void {
  const run = async (c: AppContext, action: (actor: Session, sql: Sql) => Promise<Response>) => {
    try {
      const actor = session(c);
      const access = privateSpaceRoutePolicy(c.req.method, routePath(c));
      if (!access || access === "service" || access === "management") throw new SpaceError(404, "not found");
      if (access !== "metadata") requireProjectsEnabled(c);
      if (access === "tickets" && c.env.PRIVATE_SPACE_NATIVE_TICKETS_ENABLED !== "true") {
        throw new SpaceError(503, "space native tickets are not enabled");
      }
      if (!c.env.DATABASE_URL) throw new SpaceError(503, "database is not configured");
      const restricted = (access === "projects" && c.req.method === "GET") || access === "tickets";
      return await withAccount(actor.account, () => action(actor, getSql(c.env.DATABASE_URL!,
        restricted ? { spaceId: spaceId(c), userId: actor.userId } : undefined)));
    } catch (error) {
      if (error instanceof SpaceError) return json({ error: error.message }, error.status);
      console.error(JSON.stringify({ route: "private-space-metadata", error: error instanceof Error ? error.name : "unknown" }));
      return json({ error: "internal error" }, 500);
    }
  };

  // A person can see only spaces they explicitly joined, regardless of their
  // account role. No account-wide fallback, categories or provider records.
  app.get("/api/v2/accounts/:accountId/spaces", (c) => run(c, async (actor, sql) => {
    const rows = await sql`SELECT s.id, s.name, s.created_at, m.role
      FROM account_spaces s
      JOIN space_memberships m ON m.account_id = s.account_id AND m.space_id = s.id
      WHERE s.account_id = ${actor.account}::uuid AND m.user_id = ${actor.userId}
        AND s.archived_at IS NULL ORDER BY s.name, s.id`;
    return json({ spaces: rows.map(space) });
  }));

  // Separate management metadata from content visibility. Neither creating a
  // space nor listing its metadata confers a membership.
  app.get("/api/v2/accounts/:accountId/spaces/manage", (c) => run(c, async (actor, sql) => {
    requireManager(actor);
    const rows = await sql`SELECT s.id, s.name, s.created_at
      FROM account_spaces s JOIN account_members a ON a.account_id = s.account_id
      WHERE s.account_id = ${actor.account}::uuid AND a.user_id = ${actor.userId}
        AND a.role IN ('owner', 'admin') AND s.archived_at IS NULL ORDER BY s.name, s.id`;
    return json({ spaces: rows.map(space) });
  }));

  app.post("/api/v2/accounts/:accountId/spaces", (c) => run(c, async (actor, sql) => {
    requireManager(actor);
    const value = await body(c, "name");
    const name = typeof value === "string" ? value.trim() : "";
    if (!name || name.length > 100) throw new SpaceError(400, "name must be 1-100 characters");
    const rows = await sql`WITH created AS (
      INSERT INTO account_spaces (account_id, name)
      SELECT a.account_id, ${name} FROM account_members a
      WHERE a.account_id = ${actor.account}::uuid AND a.user_id = ${actor.userId} AND a.role IN ('owner', 'admin')
      RETURNING id, name, created_at, account_id
    ), audited AS (
      INSERT INTO account_audit (account_id, actor_user, actor_email, action, target, detail)
      SELECT account_id, ${actor.userId}, ${actor.email}, 'space.create', id::text, '{}'::jsonb FROM created
    ) SELECT id, name, created_at FROM created`;
    if (!rows[0]) throw new SpaceError(403, "not allowed in this account");
    return json({ space: space(rows[0]) }, 201);
  }));

  app.get("/api/v2/accounts/:accountId/spaces/:spaceId", (c) => run(c, async (actor, sql) => {
    const rows = await sql`SELECT s.id, s.name, s.created_at, m.role
      FROM account_spaces s
      JOIN space_memberships m ON m.account_id = s.account_id AND m.space_id = s.id
      WHERE s.account_id = ${actor.account}::uuid AND s.id = ${spaceId(c)}::uuid
        AND m.user_id = ${actor.userId} AND s.archived_at IS NULL`;
    if (!rows[0]) throw new SpaceError(404, "not found");
    return json({ space: space(rows[0]) });
  }));

  // Only an account owner may assign members in this staged foundation.
  // Space-admin delegation is separate future work; no automatic or implicit
  // account-admin membership or agent key provisioning.
  app.get("/api/v2/accounts/:accountId/spaces/:spaceId/members", (c) => run(c, async (actor, sql) => {
    requireManager(actor, true);
    const rows = await sql`SELECT s.id, m.user_id, m.role
      FROM account_spaces s
      JOIN account_members a ON a.account_id = s.account_id AND a.user_id = ${actor.userId} AND a.role = 'owner'
      LEFT JOIN space_memberships m ON m.account_id = s.account_id AND m.space_id = s.id
      WHERE s.account_id = ${actor.account}::uuid AND s.id = ${spaceId(c)}::uuid AND s.archived_at IS NULL
      ORDER BY m.user_id`;
    if (!rows.length) throw new SpaceError(404, "not found");
    return json({ members: rows.filter((row) => row.user_id !== null).map((row) => ({ userId: row.user_id, role: row.role })) });
  }));

  app.put("/api/v2/accounts/:accountId/spaces/:spaceId/members/:userId", (c) => run(c, async (actor, sql) => {
    requireManager(actor, true);
    const role = await body(c, "role");
    if (typeof role !== "string" || !ROLE.has(role as SpaceRole)) throw new SpaceError(400, "role must be reader, editor or admin");
    const rows = await sql`WITH granted AS (
      INSERT INTO space_memberships (account_id, space_id, user_id, role)
      SELECT s.account_id, s.id, target.user_id, ${role}
      FROM account_spaces s
      JOIN account_members owner ON owner.account_id = s.account_id AND owner.user_id = ${actor.userId} AND owner.role = 'owner'
      JOIN account_members target ON target.account_id = s.account_id AND target.user_id = ${memberId(c)}
      WHERE s.account_id = ${actor.account}::uuid AND s.id = ${spaceId(c)}::uuid AND s.archived_at IS NULL
      ON CONFLICT (account_id, space_id, user_id) DO UPDATE SET role = excluded.role
      RETURNING account_id, space_id, user_id, role
    ), audited AS (
      INSERT INTO account_audit (account_id, actor_user, actor_email, action, target, detail)
      SELECT account_id, ${actor.userId}, ${actor.email}, 'space.member.grant', space_id::text,
        jsonb_build_object('userId', user_id, 'role', role) FROM granted
    ) SELECT user_id, role FROM granted`;
    if (!rows[0]) throw new SpaceError(404, "not found");
    return json({ member: { userId: rows[0].user_id, role: rows[0].role } });
  }));

  app.delete("/api/v2/accounts/:accountId/spaces/:spaceId/members/:userId", (c) => run(c, async (actor, sql) => {
    requireManager(actor, true);
    const rows = await sql`WITH revoked AS (
      DELETE FROM space_memberships m USING account_spaces s, account_members a
      WHERE s.account_id = ${actor.account}::uuid AND s.id = ${spaceId(c)}::uuid AND s.archived_at IS NULL
        AND m.account_id = s.account_id AND m.space_id = s.id AND m.user_id = ${memberId(c)}
        AND a.account_id = s.account_id AND a.user_id = ${actor.userId} AND a.role = 'owner'
      RETURNING m.account_id, m.space_id, m.user_id
    ), audited AS (
      INSERT INTO account_audit (account_id, actor_user, actor_email, action, target, detail)
      SELECT account_id, ${actor.userId}, ${actor.email}, 'space.member.revoke', space_id::text,
        jsonb_build_object('userId', user_id) FROM revoked
    ) SELECT user_id FROM revoked`;
    if (!rows[0]) throw new SpaceError(404, "not found");
    return json({ ok: true });
  }));

  // Project metadata is a separately disabled rehearsal route. Membership
  // and the mapping are checked together with the project in the same query;
  // a project id, category, or account owner role is never a read grant.
  app.get("/api/v2/accounts/:accountId/spaces/:spaceId/projects", (c) => run(c, async (actor, sql) => {
    requireProjectsEnabled(c);
    const { limit, offset } = projectPage(c);
    const rows = await sql`SELECT s.id AS visible_space, p.id, p.name, p.state, p.progress, p.updated_at
      FROM account_spaces s
      JOIN space_memberships m ON m.account_id = s.account_id AND m.space_id = s.id
        AND m.user_id = ${actor.userId}
      LEFT JOIN LATERAL (
        SELECT p.id, p.name, p.state, p.progress, p.updated_at FROM space_project_assignments a
        JOIN projects p ON p.account_id = a.account_id AND p.id = a.project_id AND p.archived_at IS NULL
        WHERE a.account_id = s.account_id AND a.space_id = s.id
        ORDER BY p.name NULLS LAST, p.id LIMIT ${limit + 1} OFFSET ${offset}
      ) p ON true
      WHERE s.account_id = ${actor.account}::uuid AND s.id = ${spaceId(c)}::uuid AND s.archived_at IS NULL
      ORDER BY p.name NULLS LAST, p.id`;
    if (!rows.length) throw new SpaceError(404, "not found");
    const visible = rows.filter((row) => row.id !== null);
    const nextOffset = visible.length > limit && offset + limit <= 10_000 ? offset + limit : null;
    return json({ projects: visible.slice(0, limit).map(project), nextOffset });
  }));

  app.get("/api/v2/accounts/:accountId/spaces/:spaceId/projects/:projectId", (c) => run(c, async (actor, sql) => {
    requireProjectsEnabled(c);
    const rows = await sql`SELECT p.id, p.name, p.state, p.progress, p.updated_at
      FROM account_spaces s
      JOIN space_memberships m ON m.account_id = s.account_id AND m.space_id = s.id AND m.user_id = ${actor.userId}
      JOIN space_project_assignments a ON a.account_id = s.account_id AND a.space_id = s.id
      JOIN projects p ON p.account_id = a.account_id AND p.id = a.project_id AND p.archived_at IS NULL
      WHERE s.account_id = ${actor.account}::uuid AND s.id = ${spaceId(c)}::uuid
        AND s.archived_at IS NULL AND p.id = ${projectId(c)}`;
    if (!rows[0]) throw new SpaceError(404, "not found");
    return json({ project: project(rows[0]) });
  }));

  // Owner-only mapping, not a move or a data migration. The existing
  // uniqueness constraint makes concurrent assignment to two spaces safe.
  // An idempotent assignment to the same space stays in place.
  app.put("/api/v2/accounts/:accountId/spaces/:spaceId/projects/:projectId", (c) => run(c, async (actor, sql) => {
    requireProjectsEnabled(c);
    requireManager(actor, true);
    const targetSpace = spaceId(c);
    const targetProject = projectId(c);
    const rows = await sql`WITH assigned AS (
      INSERT INTO space_project_assignments (account_id, space_id, project_id)
      SELECT s.account_id, s.id, p.id FROM account_spaces s
      JOIN account_members owner ON owner.account_id = s.account_id AND owner.user_id = ${actor.userId} AND owner.role = 'owner'
      JOIN projects p ON p.account_id = s.account_id AND p.id = ${targetProject} AND p.archived_at IS NULL
      WHERE s.account_id = ${actor.account}::uuid AND s.id = ${targetSpace}::uuid AND s.archived_at IS NULL
      ON CONFLICT (account_id, project_id) DO UPDATE SET space_id = excluded.space_id
        WHERE space_project_assignments.space_id = excluded.space_id
      RETURNING account_id, space_id, project_id
    ), audited AS (
      INSERT INTO account_audit (account_id, actor_user, actor_email, action, target, detail)
      SELECT account_id, ${actor.userId}, ${actor.email}, 'space.project.assign', space_id::text,
        jsonb_build_object('projectId', project_id) FROM assigned
    ) SELECT project_id FROM assigned`;
    if (!rows[0]) {
      // Only reveal a conflict to a current owner after validating both
      // target objects within their active account. Never reveal the other
      // space's ID or name.
      const targets = await sql`SELECT EXISTS (
        SELECT 1 FROM account_spaces s
        JOIN account_members owner ON owner.account_id = s.account_id AND owner.user_id = ${actor.userId} AND owner.role = 'owner'
        JOIN projects p ON p.account_id = s.account_id AND p.id = ${targetProject} AND p.archived_at IS NULL
        WHERE s.account_id = ${actor.account}::uuid AND s.id = ${targetSpace}::uuid AND s.archived_at IS NULL
      ) AS known`;
      if (targets[0]?.known === true) throw new SpaceError(409, "project assignment conflicts; retry or explicitly unassign first");
      throw new SpaceError(404, "not found");
    }
    return json({ projectId: rows[0].project_id });
  }));

  // Unassign only; never delete, move or publish the source project.
  app.delete("/api/v2/accounts/:accountId/spaces/:spaceId/projects/:projectId", (c) => run(c, async (actor, sql) => {
    requireProjectsEnabled(c);
    requireManager(actor, true);
    const rows = await sql`WITH unassigned AS (
      DELETE FROM space_project_assignments a USING account_spaces s, account_members owner
      WHERE s.account_id = ${actor.account}::uuid AND s.id = ${spaceId(c)}::uuid AND s.archived_at IS NULL
        AND a.account_id = s.account_id AND a.space_id = s.id AND a.project_id = ${projectId(c)}
        AND owner.account_id = s.account_id AND owner.user_id = ${actor.userId} AND owner.role = 'owner'
      RETURNING a.account_id, a.space_id, a.project_id
    ), audited AS (
      INSERT INTO account_audit (account_id, actor_user, actor_email, action, target, detail)
      SELECT account_id, ${actor.userId}, ${actor.email}, 'space.project.unassign', space_id::text,
        jsonb_build_object('projectId', project_id) FROM unassigned
    ) SELECT project_id FROM unassigned`;
    if (!rows[0]) throw new SpaceError(404, "not found");
    return json({ ok: true });
  }));

  const scoped = (c: AppContext, actor: Session): PrivateTicketScope => ({
    account: actor.account, userId: actor.userId, spaceId: spaceId(c), projectId: projectId(c),
  });
  const number = (c: AppContext): number => {
    const key = c.req.param("ticketKey") ?? "";
    if (!/^PRJ-[1-9]\d{0,9}$/.test(key) || Number(key.slice(4)) > 2147483647) throw new SpaceError(404, "not found");
    return Number(key.slice(4));
  };
  app.get("/api/v2/accounts/:accountId/spaces/:spaceId/projects/:projectId/tickets", (c) => run(c, async (actor, sql) => {
    humanTicketRehearsal(c, "human-summary");
    const { limit, offset } = projectPage(c);
    const result = await listPrivateNativeTickets(sql, scoped(c, actor), limit, offset);
    if (!result) throw new SpaceError(404, "not found");
    return json(result);
  }));
  app.get("/api/v2/accounts/:accountId/spaces/:spaceId/projects/:projectId/tickets/:ticketKey/comments", (c) => run(c, async (actor, sql) => {
    if (!humanTicketRehearsal(c, "human-comments")) throw new SpaceError(404, "not found");
    const { limit, offset } = projectPage(c, 20, 50);
    const result = await listPrivateNativeTicketComments(sql, scoped(c, actor), number(c), limit, offset);
    if (!result) throw new SpaceError(404, "not found");
    return json(result);
  }));
  app.get("/api/v2/accounts/:accountId/spaces/:spaceId/projects/:projectId/tickets/:ticketKey/relations", (c) => run(c, async (actor, sql) => {
    if (!humanTicketRehearsal(c, "human-relations")) throw new SpaceError(404, "not found");
    const { limit, offset } = projectPage(c, 20, 50);
    const result = await listPrivateNativeTicketRelations(sql, scoped(c, actor), number(c), limit, offset);
    if (!result) throw new SpaceError(404, "not found");
    return json(result);
  }));
  app.get("/api/v2/accounts/:accountId/spaces/:spaceId/projects/:projectId/tickets/:ticketKey", (c) => run(c, async (actor, sql) => {
    if (c.req.query("rehearsal") === "human-body") {
      humanTicketRehearsal(c, "human-body");
      const result = await getPrivateNativeTicketBody(sql, scoped(c, actor), number(c));
      if (!result) throw new SpaceError(404, "not found");
      return json({ ticket: result });
    }
    const detail = humanTicketRehearsal(c, "human-detail");
    const result = await (detail ? getPrivateNativeTicketDetail : getPrivateNativeTicket)(sql, scoped(c, actor), number(c));
    if (!result) throw new SpaceError(404, "not found");
    return json({ ticket: result });
  }));
  app.patch("/api/v2/accounts/:accountId/spaces/:spaceId/projects/:projectId/tickets/:ticketKey", (c) => run(c, async (actor, sql) => {
    const value = await body(c, "title");
    const title = typeof value === "string" ? value.trim() : "";
    if (!title || title.length > 200) throw new SpaceError(400, "title must be 1-200 characters");
    const result = await renamePrivateNativeTicket(sql, scoped(c, actor), number(c), title, actor.email, actor.name ?? actor.email);
    if (!result) throw new SpaceError(404, "not found");
    return json({ ticket: result });
  }));
}
