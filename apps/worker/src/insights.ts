import { agentStreaks, canonicalAgentKey, completionHeatmap } from "@pm/core";
import { nullableNum, num, text, type Sql } from "./db.ts";
import { sourceSql, statsSql, type ReadFilter } from "./filter.ts";

/**
 * Lightweight summaries for client-side analytics (#27 onwards).
 * One read feeds the leaderboard, comparison, health, forecast and
 * notification views; maths lives in @pm/core so it is unit-tested.
 */
export async function insights(sql: Sql, filter: ReadFilter) {
  // PRJ-612: independent queries concurrently (Neon HTTP = round trip each).
  const [issueRows, projectRows, milestoneRows, cycleRows, updateRows, documentRows, relationRows, eventRows, syncRows] = await Promise.all([
    sql.query(
      `SELECT i.id, i.identifier, i.display_id, i.title, i.state_name, i.state_type,
              i.priority, i.estimate, i.agent_key, i.project_id, p.name AS project_name,
              i.milestone_id, m.name AS milestone_name, i.cycle_id, i.labels, i.blocked,
              i.created_at, i.started_at, i.picked_up_at, i.completed_at, i.canceled_at,
              i.archived_at, i.deleted_at, i.updated_at, i.url, i.parent_id
       FROM issues i
       LEFT JOIN projects p ON p.id = i.project_id
       LEFT JOIN milestones m ON m.id = i.milestone_id
       WHERE ${statsSql(filter, "i")}
       ORDER BY i.created_at ASC NULLS LAST`,
    ),
    sql.query(
      `SELECT id, name, state, start_date, target_date, archived_at, updated_at, url
       FROM projects p WHERE ${sourceSql(filter, "p")} ORDER BY name`,
    ),
    sql`SELECT m.id, m.project_id, p.name AS project_name, m.name, m.target_date
      FROM milestones m LEFT JOIN projects p ON p.id = m.project_id
      ORDER BY m.target_date ASC NULLS LAST, m.name`,
    sql`SELECT id, name, number, starts_at, ends_at, completed_at
      FROM cycles ORDER BY starts_at ASC NULLS LAST`,
    sql`SELECT id, project_id, body, health, url, created_at
      FROM project_updates WHERE deleted_at IS NULL ORDER BY created_at DESC LIMIT 500`,
    sql`SELECT id, title, project_id, url, updated_at
      FROM documents WHERE deleted_at IS NULL ORDER BY updated_at DESC NULLS LAST LIMIT 500`,
    sql`SELECT id, issue_id, related_issue_id, type, direction
      FROM issue_relations LIMIT 5000`,
    // The limit takes the newest events; they are still returned oldest first.
    sql`SELECT issue_id, event_type, occurred_at, payload
      FROM (
        SELECT issue_id, event_type, occurred_at, payload
        FROM issue_events
        WHERE event_type IN ('state_changed', 'labels_changed', 'agent_changed', 'archived', 'deleted', 'created')
        ORDER BY occurred_at DESC LIMIT 30000
      ) newest
      ORDER BY occurred_at ASC`,
    sql`SELECT last_error, updated_at FROM sync_state WHERE id = 1`,
  ]);

  return {
    issues: issueRows.map((row) => ({
      id: String(row.id),
      identifier: text(row.identifier),
      displayId: text(row.display_id),
      title: text(row.title),
      stateName: text(row.state_name),
      stateType: text(row.state_type),
      priority: nullableNum(row.priority),
      estimate: nullableNum(row.estimate),
      agentKey: canonicalAgentKey(text(row.agent_key)),
      projectId: text(row.project_id),
      projectName: text(row.project_name),
      milestoneId: text(row.milestone_id),
      milestoneName: text(row.milestone_name),
      cycleId: text(row.cycle_id),
      labels: Array.isArray(row.labels)
        ? row.labels
            .map((label) =>
              label && typeof label === "object" ? text((label as { name?: unknown }).name) : text(label),
            )
            .filter((name): name is string => Boolean(name))
        : [],
      blocked: row.blocked === true,
      createdAt: text(row.created_at),
      startedAt: text(row.started_at),
      pickedUpAt: text(row.picked_up_at),
      completedAt: text(row.completed_at),
      canceledAt: text(row.canceled_at),
      archivedAt: text(row.archived_at),
      deletedAt: text(row.deleted_at),
      updatedAt: text(row.updated_at),
      url: text(row.url),
      parentId: text(row.parent_id),
    })),
    projects: projectRows.map((row) => ({
      id: String(row.id),
      name: text(row.name),
      state: text(row.state),
      startDate: text(row.start_date),
      targetDate: text(row.target_date),
      archivedAt: text(row.archived_at),
      updatedAt: text(row.updated_at),
      url: text(row.url),
    })),
    milestones: milestoneRows.map((row) => ({
      id: String(row.id),
      projectId: text(row.project_id),
      projectName: text(row.project_name),
      name: text(row.name),
      targetDate: text(row.target_date),
    })),
    cycles: cycleRows.map((row) => ({
      id: String(row.id),
      name: text(row.name),
      number: nullableNum(row.number),
      startsAt: text(row.starts_at),
      endsAt: text(row.ends_at),
      completedAt: text(row.completed_at),
    })),
    projectUpdates: updateRows.map((row) => ({
      id: String(row.id),
      projectId: text(row.project_id),
      body: text(row.body),
      health: text(row.health),
      url: text(row.url),
      createdAt: text(row.created_at),
    })),
    documents: documentRows.map((row) => ({
      id: String(row.id),
      title: text(row.title),
      projectId: text(row.project_id),
      url: text(row.url),
      updatedAt: text(row.updated_at),
    })),
    relations: relationRows.map((row) => ({
      id: String(row.id),
      issueId: text(row.issue_id),
      relatedIssueId: text(row.related_issue_id),
      type: text(row.type),
      direction: text(row.direction),
    })),
    events: eventRows.map((row) => ({
      issueId: text(row.issue_id),
      eventType: text(row.event_type) ?? "",
      occurredAt: text(row.occurred_at) ?? "",
      payload: row.payload ?? {},
    })),
    sync: {
      lastError: text(syncRows[0]?.last_error),
      updatedAt: text(syncRows[0]?.updated_at),
      issueCount: num(issueRows.length),
    },
  };
}

/** Small payload for the Overview heatmap and streaks (no events/relations). */
export async function heatmap(sql: Sql, filter: ReadFilter) {
  const rows = await sql`SELECT i.agent_key, i.state_type, i.completed_at, i.deleted_at
    FROM issues i
    WHERE i.completed_at IS NOT NULL
      AND i.state_type = 'completed'
      AND i.deleted_at IS NULL
      AND ${sql.unsafe(statsSql(filter, "i"))}`;
  const issues = rows.map((row) => ({
    stateType: text(row.state_type),
    deletedAt: text(row.deleted_at),
    agentKey: canonicalAgentKey(text(row.agent_key)),
    completedAt: text(row.completed_at),
  }));
  return {
    cells: completionHeatmap(issues),
    streaks: agentStreaks(issues, new Date()),
  };
}

/** Project-scoped slice for health, burndown, forecast and scope charts. */
export async function projectInsights(sql: Sql, id: string, filter: ReadFilter) {
  const projects = await sql`SELECT id, name, state, start_date, target_date, archived_at, updated_at, url
    FROM projects
    WHERE id = ${id} OR slug = ${id} OR lower(name) = lower(${id})
    LIMIT 1`;
  const project = projects[0];
  if (!project) return null;
  const projectId = String(project.id);
  const [issueRows, milestoneRows, updateRows] = await Promise.all([
    sql`SELECT i.id, i.identifier, i.display_id, i.title, i.state_name, i.state_type, i.estimate,
          i.project_id, i.blocked, i.created_at, i.started_at, i.completed_at, i.updated_at, i.deleted_at
       FROM issues i
       WHERE i.project_id = ${projectId} AND i.deleted_at IS NULL
         AND ${sql.unsafe(statsSql(filter, "i"))}
       ORDER BY i.created_at ASC NULLS LAST`,
    sql`SELECT m.id, m.project_id, p.name AS project_name, m.name, m.target_date
       FROM milestones m
       LEFT JOIN projects p ON p.id = m.project_id
       WHERE m.project_id = ${projectId}
       ORDER BY m.target_date ASC NULLS LAST, m.name`,
    sql`SELECT id, project_id, body, health, url, created_at
       FROM project_updates
       WHERE project_id = ${projectId} AND deleted_at IS NULL
       ORDER BY created_at DESC NULLS LAST LIMIT 500`,
  ]);
  return {
    project: {
      id: projectId,
      name: text(project.name),
      state: text(project.state),
      startDate: text(project.start_date),
      targetDate: text(project.target_date),
      archivedAt: text(project.archived_at),
      updatedAt: text(project.updated_at),
      url: text(project.url),
    },
    milestones: milestoneRows.map((row) => ({
      id: String(row.id),
      projectId: text(row.project_id),
      projectName: text(row.project_name),
      name: text(row.name),
      targetDate: text(row.target_date),
    })),
    issues: issueRows.map((row) => ({
      id: String(row.id),
      identifier: text(row.identifier),
      displayId: text(row.display_id),
      title: text(row.title),
      stateName: text(row.state_name),
      stateType: text(row.state_type),
      estimate: nullableNum(row.estimate),
      projectId: text(row.project_id),
      blocked: row.blocked === true,
      createdAt: text(row.created_at),
      startedAt: text(row.started_at),
      completedAt: text(row.completed_at),
      updatedAt: text(row.updated_at),
      deletedAt: text(row.deleted_at),
    })),
    projectUpdates: updateRows.map((row) => ({
      id: String(row.id),
      projectId: text(row.project_id),
      body: text(row.body),
      health: text(row.health),
      url: text(row.url),
      createdAt: text(row.created_at),
    })),
  };
}
