import {
  PROJECT_RESTRICTION_LIMITS,
  boardAgentKey,
  canManageProjectRestrictions,
  isAgentAllowedForProject,
  normalizeProjectRestrictionSlug,
} from "@pm/core";
import { principalOf } from "./accounts/session.ts";
import type { AgentAuth } from "./agent-auth.ts";
import { text, type Sql } from "./db.ts";
import { TicketError, slugify, stringArray } from "./tickets-shared.ts";

/**
 * Per-project agent write restrictions & denial audit log (PRJ-598).
 *
 * Opt-in per project: projects without a restriction row (or with an empty
 * `allowed_agents` array) stay open to all authenticated agents. Reads are
 * never gated.
 */

export interface ProjectRestrictionDenialJson {
  id: string;
  projectSlug: string;
  agent: string;
  action: string;
  route: string;
  ticketKey: string | null;
  createdAt: string;
}

export interface ProjectRestrictionJson {
  projectSlug: string;
  restricted: boolean;
  allowedAgents: string[];
  updatedBy: string | null;
  updatedAt: string | null;
  recentDenials: ProjectRestrictionDenialJson[];
}

export interface ProjectWriteCheckInput {
  projectSlug: string | null | undefined;
  agent: string;
  action: string;
  route: string;
  ticketKey?: string | null;
}

function mapDenial(row: Record<string, unknown>): ProjectRestrictionDenialJson {
  return {
    id: String(row.id),
    projectSlug: String(row.project_slug),
    agent: String(row.agent),
    action: String(row.action),
    route: String(row.route),
    ticketKey: text(row.ticket_key),
    createdAt: text(row.created_at) ?? new Date().toISOString(),
  };
}

/** Extract the canonical restriction slug from a ticket's project object. */
export function projectSlugOfTicket(
  project: { id: string; name: string | null; slug: string | null } | null | undefined,
): string | null {
  if (!project) return null;
  const candidate = project.slug || (project.name ? slugify(project.name) : null) || project.id;
  return normalizeProjectRestrictionSlug(candidate);
}

/**
 * Resolve a `:slug` path parameter (slug, project id, or name) to its
 * canonical lowercase project slug. Falls back to the normalized parameter
 * when no `projects` row exists yet, so restrictions can be pre-configured.
 */
export async function resolveCanonicalProjectSlug(sql: Sql, idOrSlug: string): Promise<string | null> {
  const trimmed = idOrSlug.trim();
  if (!trimmed) return null;
  const rows = await sql.query(
    `SELECT id, slug, name FROM projects
     WHERE id = $1 OR lower(coalesce(slug, '')) = lower($1) OR lower(coalesce(name, '')) = lower($1)
     ORDER BY CASE WHEN id = $1 THEN 0 WHEN lower(coalesce(slug, '')) = lower($1) THEN 1 ELSE 2 END
     LIMIT 1`,
    [trimmed],
  );
  if (rows[0]) {
    const rowSlug = text(rows[0].slug);
    const rowName = text(rows[0].name);
    const candidate = rowSlug || (rowName ? slugify(rowName) : null) || String(rows[0].id);
    return normalizeProjectRestrictionSlug(candidate);
  }
  return normalizeProjectRestrictionSlug(trimmed);
}

/** Resolve the target project slug for a ticket create/patch before mutating. */
export async function resolveProjectSlugForDraft(
  sql: Sql,
  project: string | null | undefined,
  repo: string | null | undefined,
): Promise<string | null> {
  if (project) {
    const resolved = await resolveCanonicalProjectSlug(sql, project);
    return resolved ?? normalizeProjectRestrictionSlug(slugify(project));
  }
  if (repo) {
    const mapped = await sql.query(
      `SELECT p.id, p.slug, p.name
       FROM repo_project_map m
       JOIN projects p ON p.id = m.project_id
       WHERE lower(m.repo) = lower($1)
       LIMIT 1`,
      [repo],
    );
    if (mapped[0]) {
      const rowSlug = text(mapped[0].slug);
      const rowName = text(mapped[0].name);
      const candidate = rowSlug || (rowName ? slugify(rowName) : null) || String(mapped[0].id);
      return normalizeProjectRestrictionSlug(candidate);
    }
    const repoName = repo.split("/")[1] ?? repo;
    const resolved = await resolveCanonicalProjectSlug(sql, repoName);
    return resolved ?? normalizeProjectRestrictionSlug(slugify(repoName));
  }
  return null;
}

/**
 * Only humza, Projects co-maintainers (muse, grok), or a signed-in account
 * owner may create/update/delete project restrictions.
 */
export function canManageProjectRestrictionsRequest(request: Request, auth: AgentAuth): boolean {
  if (auth.via === "session") {
    const principal = principalOf(request);
    if (principal?.kind === "session") return principal.role === "owner";
    return true;
  }
  return canManageProjectRestrictions(auth.agent);
}

async function listRecentDenials(sql: Sql, projectSlug: string): Promise<ProjectRestrictionDenialJson[]> {
  const rows = await sql.query(
    `SELECT id, project_slug, agent, action, route, ticket_key, created_at
     FROM project_restriction_denials
     WHERE project_slug = $1
     ORDER BY created_at DESC, id DESC
     LIMIT $2`,
    [projectSlug, PROJECT_RESTRICTION_LIMITS.recentDenialsLimit],
  );
  return rows.map(mapDenial);
}

export async function getProjectRestriction(sql: Sql, projectSlug: string): Promise<ProjectRestrictionJson> {
  const [rows, recentDenials] = await Promise.all([
    sql.query(
      `SELECT project_slug, allowed_agents, updated_by, updated_at
       FROM project_agent_restrictions
       WHERE project_slug = $1
       LIMIT 1`,
      [projectSlug],
    ),
    listRecentDenials(sql, projectSlug),
  ]);
  const row = rows[0];
  const allowedAgents = row ? stringArray(row.allowed_agents) : [];
  return {
    projectSlug,
    restricted: allowedAgents.length > 0,
    allowedAgents,
    updatedBy: row ? text(row.updated_by) : null,
    updatedAt: row ? text(row.updated_at) : null,
    recentDenials,
  };
}

export async function setProjectRestriction(
  sql: Sql,
  projectSlug: string,
  allowedAgents: readonly string[],
  updatedBy: string,
): Promise<ProjectRestrictionJson> {
  if (allowedAgents.length === 0) {
    return deleteProjectRestriction(sql, projectSlug);
  }
  const rows = await sql.query(
    `INSERT INTO project_agent_restrictions (project_slug, allowed_agents, updated_by, updated_at)
     VALUES ($1, $2::text[], $3, now())
     ON CONFLICT (account_id, project_slug) DO UPDATE
       SET allowed_agents = EXCLUDED.allowed_agents,
           updated_by = EXCLUDED.updated_by,
           updated_at = now()
     RETURNING project_slug, allowed_agents, updated_by, updated_at`,
    [projectSlug, [...allowedAgents], updatedBy],
  );
  const row = rows[0];
  const recentDenials = await listRecentDenials(sql, projectSlug);
  const stored = row ? stringArray(row.allowed_agents) : [...allowedAgents];
  return {
    projectSlug,
    restricted: stored.length > 0,
    allowedAgents: stored,
    updatedBy: row ? text(row.updated_by) : updatedBy,
    updatedAt: row ? text(row.updated_at) : new Date().toISOString(),
    recentDenials,
  };
}

export async function deleteProjectRestriction(sql: Sql, projectSlug: string): Promise<ProjectRestrictionJson> {
  await sql.query(`DELETE FROM project_agent_restrictions WHERE project_slug = $1`, [projectSlug]);
  const recentDenials = await listRecentDenials(sql, projectSlug);
  return {
    projectSlug,
    restricted: false,
    allowedAgents: [],
    updatedBy: null,
    updatedAt: null,
    recentDenials,
  };
}

/**
 * Enforce per-project agent write restrictions.
 * - No-op when `projectSlug` is absent or the caller is `humza`.
 * - No-op when the project has no restriction or an empty `allowed_agents` list.
 * - On denial: inserts an audit row in `project_restriction_denials` and throws `TicketError(403, ...)`.
 */
export async function assertProjectWriteAllowed(
  sql: Sql,
  input: ProjectWriteCheckInput,
): Promise<void> {
  const projectSlug = normalizeProjectRestrictionSlug(input.projectSlug);
  if (!projectSlug) return;
  const agent = boardAgentKey(input.agent) ?? input.agent.trim().toLowerCase();
  if (agent === "humza") return;

  const rows = await sql.query(
    `SELECT allowed_agents FROM project_agent_restrictions WHERE project_slug = $1 LIMIT 1`,
    [projectSlug],
  );
  if (rows.length === 0) return;
  const allowedAgents = stringArray(rows[0]!.allowed_agents);
  if (isAgentAllowedForProject(allowedAgents, agent)) return;

  await sql.query(
    `INSERT INTO project_restriction_denials (id, project_slug, agent, action, route, ticket_key)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [crypto.randomUUID(), projectSlug, agent, input.action, input.route, input.ticketKey ?? null],
  );
  throw new TicketError(
    403,
    `agent "${agent}" is not allowed to write to project "${projectSlug}" (allowed: ${allowedAgents.join(", ")})`,
  );
}
