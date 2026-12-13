import { canonicalAgentKey } from "@pm/core";
import { nullableNum, num, text, type Sql } from "./db.ts";
import { sourceSql, statsSql, type ReadFilter } from "./filter.ts";

/**
 * Lightweight summaries for client-side analytics (#27 onwards).
 * One read feeds the leaderboard, comparison, health, forecast and
 * notification views; maths lives in @pm/core so it is unit-tested.
 */
export async function insights(sql: Sql, filter: ReadFilter) {
  const issueRows = await sql.query(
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
  );
  const projectRows = await sql.query(
    `SELECT id, name, state, start_date, target_date, archived_at, updated_at, url
     FROM projects p WHERE ${sourceSql(filter, "p")} ORDER BY name`,
  );
  const milestoneRows = await sql`SELECT m.id, m.project_id, p.name AS project_name, m.name, m.target_date
    FROM milestones m LEFT JOIN projects p ON p.id = m.project_id
    ORDER BY m.target_date ASC NULLS LAST, m.name`;
  const cycleRows = await sql`SELECT id, name, number, starts_at, ends_at, completed_at
    FROM cycles ORDER BY starts_at ASC NULLS LAST`;
  const updateRows = await sql`SELECT id, project_id, body, health, url, created_at
    FROM project_updates WHERE deleted_at IS NULL ORDER BY created_at DESC LIMIT 500`;
  const documentRows = await sql`SELECT id, title, project_id, url, updated_at
    FROM documents WHERE deleted_at IS NULL ORDER BY updated_at DESC NULLS LAST LIMIT 500`;
  const relationRows = await sql`SELECT id, issue_id, related_issue_id, type, direction
    FROM issue_relations LIMIT 5000`;
  const eventRows = await sql`SELECT issue_id, event_type, occurred_at, payload
    FROM issue_events
    WHERE event_type IN ('state_changed', 'labels_changed', 'agent_changed', 'archived', 'deleted', 'created')
    ORDER BY occurred_at ASC LIMIT 30000`;
  const syncRows = await sql`SELECT last_error, updated_at FROM sync_state WHERE id = 1`;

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
