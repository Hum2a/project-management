/**
 * Swarm Launcher reads (PRJ-988).
 *
 * `GET /api/swarm?project=<id-or-slug>&agent=<key>&limit=` — one project's
 * deduped ready queue (root-blockers first), claimed work, counts, the
 * picked agent's identity, any project write restriction, and the copyable
 * start prompt from the shared core function. Copying the prompt claims
 * nothing; the agent claims each ticket itself before working it.
 *
 * `GET /api/swarm/projects?q=&limit=` — every project with ready/blocked/
 * claimed counts (origin copies deduped in SQL) so the picker can show
 * where the work is.
 *
 * `POST /api/swarm/assign` — bulk assign/unassign (PRJ-991, see swarmAssign).
 *
 * The reads are ordinary account-scoped reads: the global auth middleware
 * requires a token/session and `getSql` scopes every query to the caller's
 * account (RLS). Project write restrictions never gate reads — they are
 * surfaced in the response/prompt so a restricted agent is warned before
 * it starts writing, and the existing write paths still enforce them.
 */
import {
  AGENT_IDENTITIES,
  buildSwarmQueue,
  canonicalAgentKey,
  isAgentAllowedForProject,
  compareSwarmProjects,
  swarmAgentIdentity,
  swarmRestriction,
  swarmStartPrompt,
  type SwarmProjectRef,
  type SwarmProjectSummary,
  type SwarmAssignRequest,
  type SwarmQuery,
  type SwarmTicketInput,
} from "@pm/core";
import { nullableNum, num, runStatements, text, type Sql } from "./db.ts";
import { assertProjectWriteAllowed, projectSlugOfTicket } from "./project-restrictions.ts";
import { eventStatement, stringArray, TicketError } from "./tickets-shared.ts";

type Row = Record<string, unknown>;

/** Open ticket rows, mirroring `statsSql` + the blockers report's open test. */
const OPEN_TICKET = `i.deleted_at IS NULL AND i.archived_at IS NULL
  AND coalesce(i.state_type, '') NOT IN ('completed', 'canceled')
  AND coalesce(i.kind, 'issue') <> 'pull_request'
  AND coalesce(i.counts_in_stats, true)`;
const BLOCKER_ID = `CASE WHEN r.direction = 'incoming' THEN r.related_issue_id ELSE r.issue_id END`;
const BLOCKED_ID = `CASE WHEN r.direction = 'incoming' THEN r.issue_id ELSE r.related_issue_id END`;
/** Fetch caps: counts stay honest via `fetchTruncated` instead of silently lying. */
const TICKET_FETCH_CAP = 2000;
const EDGE_FETCH_CAP = 5000;

function projectRef(row: Row): SwarmProjectRef {
  return {
    id: String(row.id),
    name: text(row.name),
    slug: text(row.slug),
    state: text(row.state),
    url: text(row.url),
    archivedAt: text(row.archived_at),
    repo: text(row.repo),
  };
}

const PROJECT_COLUMNS = `p.id, p.name, p.slug, p.state, p.url, p.archived_at,
  (SELECT m.repo FROM repo_project_map m WHERE m.project_id = p.id ORDER BY m.repo LIMIT 1) AS repo`;

async function lastSyncAt(sql: Sql): Promise<string | null> {
  const rows = await sql.query(`SELECT updated_at FROM sync_state WHERE id = 1`);
  return text(rows[0]?.updated_at);
}

export async function swarm(sql: Sql, query: SwarmQuery) {
  const projectRows = await sql.query(
    `SELECT ${PROJECT_COLUMNS} FROM projects p
     WHERE p.id = $1 OR p.slug = $1 OR lower(coalesce(p.name, '')) = lower($1)
     ORDER BY CASE WHEN p.id = $1 THEN 0 WHEN p.slug = $1 THEN 1 ELSE 2 END
     LIMIT 1`,
    [query.project],
  );
  const projectRow = projectRows[0];
  if (!projectRow) return { error: "not found" };
  const project = projectRef(projectRow);
  const restrictionSlug = projectSlugOfTicket(project);

  const [ticketRows, edgeRows, restrictionRows, sync] = await Promise.all([
    sql.query(
      `SELECT i.id,
          coalesce(nullif(btrim(i.display_id), ''), i.identifier, i.id) AS key,
          i.identifier, i.title, coalesce(i.source_kind, 'linear') AS source_kind, i.kind,
          i.state_name, i.state_type, n.status, i.priority, i.agent_key, i.blocked,
          coalesce(i.counts_in_stats, true) AS counts_in_stats,
          i.created_at, i.updated_at, i.started_at, i.picked_up_at, i.url,
          n.origin_id, n.origin_identifier, n.origin_repo, n.origin_number, n.origin_url
       FROM issues i
       LEFT JOIN native_tickets n ON n.issue_id = i.id
       WHERE i.project_id = $1 AND ${OPEN_TICKET}
       ORDER BY i.created_at ASC NULLS LAST, i.id ASC
       LIMIT $2`,
      [project.id, TICKET_FETCH_CAP + 1],
    ),
    // Same open-blocked edge set the blockers report walks, so transitive
    // unblocks can cross project boundaries downstream of a root here.
    sql.query(
      `SELECT DISTINCT ${BLOCKER_ID} AS blocker_id, ${BLOCKED_ID} AS blocked_id
       FROM issue_relations r
       JOIN issues blocked ON blocked.id = ${BLOCKED_ID}
       JOIN issues blocker ON blocker.id = ${BLOCKER_ID}
       WHERE lower(r.type) = 'blocks'
         AND r.related_issue_id IS NOT NULL
         AND blocked.blocked
         AND blocked.deleted_at IS NULL AND blocked.archived_at IS NULL
         AND coalesce(blocked.state_type, '') NOT IN ('completed', 'canceled')
         AND coalesce(blocked.kind, 'issue') <> 'pull_request'
         AND blocker.deleted_at IS NULL AND blocker.archived_at IS NULL
         AND coalesce(blocker.state_type, '') NOT IN ('completed', 'canceled')
         AND coalesce(blocker.kind, 'issue') <> 'pull_request'
       LIMIT $1`,
      [EDGE_FETCH_CAP],
    ),
    restrictionSlug
      ? sql.query(
          `SELECT allowed_agents FROM project_agent_restrictions WHERE project_slug = $1 LIMIT 1`,
          [restrictionSlug],
        )
      : Promise.resolve([] as Row[]),
    lastSyncAt(sql),
  ]);

  const fetchTruncated = ticketRows.length > TICKET_FETCH_CAP;
  const tickets: SwarmTicketInput[] = ticketRows.slice(0, TICKET_FETCH_CAP).map((row) => ({
    id: String(row.id),
    key: text(row.key) ?? String(row.id),
    identifier: text(row.identifier),
    title: text(row.title),
    sourceKind: text(row.source_kind),
    kind: text(row.kind),
    stateName: text(row.state_name),
    stateType: text(row.state_type),
    status: text(row.status),
    priority: nullableNum(row.priority),
    agentKey: text(row.agent_key),
    blocked: row.blocked === true,
    countsInStats: row.counts_in_stats !== false,
    createdAt: text(row.created_at),
    updatedAt: text(row.updated_at),
    startedAt: text(row.started_at),
    pickedUpAt: text(row.picked_up_at),
    url: text(row.url),
    originId: text(row.origin_id),
    originIdentifier: text(row.origin_identifier),
    originRepo: text(row.origin_repo),
    originNumber: nullableNum(row.origin_number),
    originUrl: text(row.origin_url),
  }));
  const edges = edgeRows.map((row) => ({
    blockerId: text(row.blocker_id) ?? "",
    blockedId: text(row.blocked_id) ?? "",
  }));
  const { queue, claimed, counts, truncated } = buildSwarmQueue({
    tickets,
    edges,
    limit: query.limit,
  });
  const agent = swarmAgentIdentity(query.agent);
  const restriction = swarmRestriction(
    restrictionRows[0] ? stringArray(restrictionRows[0].allowed_agents) : [],
    query.agent,
  );
  const latestUpdate = tickets
    .map((ticket) => ticket.updatedAt)
    .filter((value): value is string => Boolean(value))
    .sort()
    .at(-1);
  return {
    // Stable stamp (sync / newest ticket), not wall clock, so the withDb
    // ETag answers 304 while nothing changed.
    generatedAt: sync ?? latestUpdate ?? new Date(0).toISOString(),
    lastSyncAt: sync,
    project,
    agent,
    restriction,
    counts,
    queue,
    claimed,
    truncated,
    fetchTruncated,
    limit: query.limit,
    prompt: agent
      ? swarmStartPrompt({ project, agent, queue, counts, restriction, truncated })
      : null,
  };
}

export async function swarmProjects(sql: Sql, query: { q: string | null; limit: number }) {
  const [rows, sync] = await Promise.all([
    sql.query(
      `SELECT ${PROJECT_COLUMNS},
          count(i.id)::int AS open_count,
          count(i.id) FILTER (
            WHERE NOT i.blocked
              AND coalesce(i.state_type, '') NOT IN ('started', 'backlog', 'triage')
              AND coalesce(i.state_name, '') NOT ILIKE '%review%'
          )::int AS ready_count,
          count(i.id) FILTER (WHERE i.blocked)::int AS blocked_count,
          count(i.id) FILTER (
            WHERE i.state_type = 'started' AND coalesce(i.state_name, '') NOT ILIKE '%review%'
          )::int AS in_progress_count,
          count(i.id) FILTER (WHERE coalesce(i.state_name, '') ILIKE '%review%')::int AS in_review_count,
          count(i.id) FILTER (WHERE coalesce(i.state_type, '') IN ('backlog', 'triage'))::int AS backlog_count,
          count(i.id) FILTER (
            WHERE NOT i.blocked
              AND coalesce(i.state_type, '') NOT IN ('started', 'backlog', 'triage')
              AND coalesce(i.state_name, '') NOT ILIKE '%review%'
              AND nullif(btrim(coalesce(i.agent_key, '')), '') IS NULL
          )::int AS unassigned_ready_count
       FROM projects p
       LEFT JOIN issues i ON i.project_id = p.id AND ${OPEN_TICKET}
         -- Dedupe origin copies in SQL, mirroring dedupeSwarmTickets: drop
         -- the Linear/GitHub origin when a native PRJ copy exists.
         AND NOT EXISTS (SELECT 1 FROM native_tickets n WHERE n.origin_id = i.id)
         AND NOT EXISTS (
           SELECT 1 FROM native_tickets n
           WHERE n.origin_repo IS NOT NULL AND n.origin_number IS NOT NULL
             AND lower('github:' || n.origin_repo || '#' || n.origin_number) = lower(coalesce(i.display_id, ''))
         )
       WHERE ($1::text IS NULL OR p.name ILIKE '%' || $1 || '%' OR p.slug ILIKE '%' || $1 || '%')
       GROUP BY p.id, p.name, p.slug, p.state, p.url, p.archived_at
       ORDER BY ready_count DESC, open_count DESC, p.name ASC NULLS LAST
       LIMIT $2`,
      [query.q, query.limit],
    ),
    lastSyncAt(sql),
  ]);
  const projects: SwarmProjectSummary[] = rows.map((row) => ({
    ...projectRef(row),
    counts: {
      open: num(row.open_count),
      ready: num(row.ready_count),
      blocked: num(row.blocked_count),
      inProgress: num(row.in_progress_count),
      inReview: num(row.in_review_count),
      backlog: num(row.backlog_count),
      unassignedReady: num(row.unassigned_ready_count),
    },
  }));
  projects.sort(compareSwarmProjects);
  return {
    generatedAt: sync ?? new Date(0).toISOString(),
    lastSyncAt: sync,
    projects,
    total: projects.length,
  };
}

/**
 * Swarm overview matrix (PRJ-989): agent × project/category counts so
 * Humza can see who holds tickets where before clicking into a queue.
 * One aggregate query over deduped open tickets grouped by
 * (project, assignee), plus projects with their categories; the shared
 * core builder shapes/filters the matrix. Read-only, account-scoped.
 */
import {
  buildSwarmOverview,
  type SwarmCategoryRef,
  type SwarmOverviewAggregate,
  type SwarmOverviewQuery,
} from "@pm/core";

const REVIEW = `(n.status = 'in_review' OR coalesce(i.state_name, '') ILIKE '%review%')`;
const STARTED = `(n.status IN ('in_progress', 'in_review') OR coalesce(i.state_type, '') = 'started' OR ${REVIEW})`;
const PARKED = `(n.status = 'backlog' OR coalesce(i.state_type, '') IN ('backlog', 'triage'))`;

export async function swarmOverview(sql: Sql, query: SwarmOverviewQuery) {
  const [projectRows, aggregateRows, sync] = await Promise.all([
    sql.query(
      `SELECT ${PROJECT_COLUMNS},
          c.id AS category_id, c.name AS category_name, c.slug AS category_slug,
          c.colour AS category_colour, c.icon AS category_icon,
          c.sort_order AS category_sort_order
       FROM projects p
       LEFT JOIN category_projects cp ON cp.project_id = p.id
       LEFT JOIN project_categories c ON c.id = cp.category_id AND c.archived_at IS NULL
       ORDER BY p.name ASC NULLS LAST, c.sort_order ASC NULLS LAST, c.name ASC NULLS LAST`,
    ),
    sql.query(
      `SELECT i.project_id, i.agent_key,
          count(i.id)::int AS open_count,
          count(i.id) FILTER (WHERE NOT i.blocked AND NOT ${STARTED} AND NOT ${PARKED})::int AS ready_count,
          count(i.id) FILTER (WHERE i.blocked)::int AS blocked_count,
          count(i.id) FILTER (WHERE ${STARTED} AND NOT ${REVIEW})::int AS in_progress_count,
          count(i.id) FILTER (WHERE ${REVIEW})::int AS in_review_count,
          count(i.id) FILTER (WHERE ${PARKED})::int AS backlog_count
       FROM issues i
       LEFT JOIN native_tickets n ON n.issue_id = i.id
       WHERE i.project_id IS NOT NULL AND ${OPEN_TICKET}
         AND NOT EXISTS (SELECT 1 FROM native_tickets o WHERE o.origin_id = i.id)
         AND NOT EXISTS (
           SELECT 1 FROM native_tickets o
           WHERE o.origin_repo IS NOT NULL AND o.origin_number IS NOT NULL
             AND lower('github:' || o.origin_repo || '#' || o.origin_number) = lower(coalesce(i.display_id, ''))
         )
       GROUP BY i.project_id, i.agent_key`,
    ),
    lastSyncAt(sql),
  ]);

  const projectMap = new Map<
    string,
    SwarmProjectRef & { categories: SwarmCategoryRef[] }
  >();
  for (const row of projectRows) {
    const ref = projectRef(row);
    const project = projectMap.get(ref.id) ?? { ...ref, categories: [] };
    const categoryId = text(row.category_id);
    if (categoryId && !project.categories.some((category) => category.id === categoryId)) {
      project.categories.push({
        id: categoryId,
        name: text(row.category_name) ?? categoryId,
        slug: text(row.category_slug) ?? categoryId,
        colour: text(row.category_colour),
        icon: text(row.category_icon),
        sortOrder: num(row.category_sort_order),
      });
    }
    projectMap.set(ref.id, project);
  }
  const aggregates: SwarmOverviewAggregate[] = aggregateRows.map((row) => ({
    projectId: String(row.project_id),
    agentKey: text(row.agent_key),
    open: num(row.open_count),
    ready: num(row.ready_count),
    blocked: num(row.blocked_count),
    inProgress: num(row.in_progress_count),
    inReview: num(row.in_review_count),
    backlog: num(row.backlog_count),
  }));
  const overview = buildSwarmOverview({
    projects: [...projectMap.values()],
    aggregates,
    query,
  });
  return {
    generatedAt: sync ?? new Date(0).toISOString(),
    lastSyncAt: sync,
    ...overview,
  };
}

/**
 * Swarm assignment write (PRJ-991): bulk assign/unassign ready tickets to
 * an agent, persisted on `issues.agent_key` (sync preserves it unless a
 * known agent label says otherwise — `packages/core/src/sql.ts`), so the
 * start prompt lists explicitly assigned tickets first. All-or-nothing:
 * every ticket is validated (exists, belongs to the project, open, not a
 * pull request) before any write, then updates + `agent_changed` audit
 * events land in one transaction. The actor must pass the project write
 * restriction, and assigning TO an agent the restriction excludes is a
 * 403 — they could not write there anyway. Returns an undo descriptor
 * whose `assignments` re-POST to this endpoint to restore prior assignees.
 */
export async function swarmAssign(
  sql: Sql,
  request: SwarmAssignRequest,
  actor: string,
): Promise<{ status: number; body: unknown }> {
  const projectRows = await sql.query(
    `SELECT ${PROJECT_COLUMNS} FROM projects p
     WHERE p.id = $1 OR p.slug = $1 OR lower(coalesce(p.name, '')) = lower($1)
     ORDER BY CASE WHEN p.id = $1 THEN 0 WHEN p.slug = $1 THEN 1 ELSE 2 END
     LIMIT 1`,
    [request.project],
  );
  const projectRow = projectRows[0];
  if (!projectRow) return { status: 404, body: { error: "project not found" } };
  const project = projectRef(projectRow);

  const knownAgents = new Set(
    AGENT_IDENTITIES.filter((identity) => identity.key !== "codex").map((identity) => identity.key),
  );
  for (const assignment of request.assignments) {
    if (assignment.agent && !knownAgents.has(assignment.agent)) {
      return { status: 404, body: { error: `unknown agent "${assignment.agent}"` } };
    }
  }

  const restrictionSlug = projectSlugOfTicket(project);
  try {
    await assertProjectWriteAllowed(sql, {
      projectSlug: restrictionSlug,
      agent: actor,
      action: "swarm-assign",
      route: "POST /api/swarm/assign",
    });
  } catch (error) {
    if (error instanceof TicketError) {
      return { status: error.status, body: { error: error.message, ...(error.body ?? {}) } };
    }
    throw error;
  }
  if (restrictionSlug) {
    const restrictionRows = await sql.query(
      `SELECT allowed_agents FROM project_agent_restrictions WHERE project_slug = $1 LIMIT 1`,
      [restrictionSlug],
    );
    const allowedAgents = restrictionRows[0] ? stringArray(restrictionRows[0].allowed_agents) : [];
    for (const assignment of request.assignments) {
      if (
        assignment.agent &&
        assignment.agent !== "humza" &&
        !isAgentAllowedForProject(allowedAgents, assignment.agent)
      ) {
        return {
          status: 403,
          body: {
            error: `agent "${assignment.agent}" is not allowed to write to project "${restrictionSlug}" (allowed: ${allowedAgents.join(", ")}) — lift the restriction or pick another agent`,
          },
        };
      }
    }
  }

  const ids = request.assignments.map((assignment) => assignment.id);
  const ticketRows = await sql.query(
    `SELECT id,
        coalesce(nullif(btrim(display_id), ''), identifier, id) AS key,
        project_id, agent_key, kind, state_type, deleted_at, archived_at
     FROM issues WHERE id = ANY($1::text[])`,
    [ids],
  );
  const byId = new Map(ticketRows.map((row) => [String(row.id), row]));
  const problems: string[] = [];
  for (const assignment of request.assignments) {
    const row = byId.get(assignment.id);
    if (!row) {
      problems.push(`${assignment.id} (not found)`);
      continue;
    }
    const key = text(row.key) ?? assignment.id;
    if (String(row.project_id ?? "") !== project.id) problems.push(`${key} (not in this project)`);
    else if (text(row.kind) === "pull_request") problems.push(`${key} (pull request)`);
    else if (
      row.deleted_at != null ||
      row.archived_at != null ||
      text(row.state_type) === "completed" ||
      text(row.state_type) === "canceled"
    ) {
      problems.push(`${key} (not open)`);
    }
  }
  if (problems.length > 0) {
    return {
      status: 400,
      body: { error: `tickets not assignable: ${problems.join(", ")} — nothing was changed` },
    };
  }

  const now = new Date().toISOString();
  const updated: { id: string; key: string; from: string | null; to: string | null }[] = [];
  const unchanged: { id: string; key: string; agent: string | null }[] = [];
  const statements: { text: string; params: unknown[] }[] = [];
  for (const assignment of request.assignments) {
    const row = byId.get(assignment.id) as Row;
    const key = text(row.key) ?? assignment.id;
    const from = canonicalAgentKey(text(row.agent_key));
    const to = assignment.agent;
    if (from === to) {
      unchanged.push({ id: assignment.id, key, agent: to });
      continue;
    }
    updated.push({ id: assignment.id, key, from, to });
    statements.push({
      text: `UPDATE issues SET agent_key = $1, updated_at = $2::timestamptz WHERE id = $3`,
      params: [to, now, assignment.id],
    });
    statements.push(
      eventStatement(assignment.id, "agent_changed", now, actor, {
        from,
        to,
        actorAgent: actor,
        via: "swarm-assign",
        project: project.slug ?? project.id,
      }),
    );
  }
  await runStatements(sql, statements);
  return {
    status: 200,
    body: {
      project,
      agent: request.agent,
      updated,
      unchanged,
      undo: {
        project: project.slug ?? project.id,
        assignments: updated.map((row) => ({ id: row.id, agent: row.from })),
      },
    },
  };
}
