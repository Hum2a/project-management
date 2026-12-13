import {
  agentsAt,
  completionsOverTime,
  historyNote,
  historyStartsAt,
  parseTravelAt,
  reconstructAt,
  totalsAt,
  type TravelEvent,
  type TravelIssue,
} from "@pm/core";
import { text, type Sql } from "./db.ts";
import { statsSql, type ReadFilter } from "./filter.ts";

function iso(value: unknown): string | null {
  const raw = text(value);
  if (!raw) return null;
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : raw;
}

async function loadTravel(sql: Sql, filter: ReadFilter) {
  const issueRows = await sql`SELECT i.id, i.identifier, i.display_id, i.title, i.state_type, i.state_name,
      i.agent_key, i.created_at, i.started_at, i.completed_at, i.canceled_at, i.deleted_at, i.archived_at,
      p.name AS project_name
    FROM issues i
    LEFT JOIN projects p ON p.id = i.project_id
    WHERE ${sql.unsafe(statsSql(filter, "i"))}`;
  const eventRows = await sql`SELECT e.issue_id, e.event_type, e.occurred_at, e.payload
    FROM issue_events e
    JOIN issues i ON i.id = e.issue_id
    WHERE e.event_type IN ('state_changed', 'agent_changed', 'created', 'deleted', 'restored', 'archived', 'unarchived')
      AND ${sql.unsafe(statsSql(filter, "i"))}`;
  const issues: TravelIssue[] = issueRows.map((row) => ({
    id: String(row.id),
    createdAt: iso(row.created_at),
    startedAt: iso(row.started_at),
    completedAt: iso(row.completed_at),
    canceledAt: iso(row.canceled_at),
    deletedAt: iso(row.deleted_at),
    archivedAt: iso(row.archived_at),
    stateType: text(row.state_type),
    stateName: text(row.state_name),
    agentKey: text(row.agent_key),
  }));
  const events: TravelEvent[] = eventRows.map((row) => ({
    issueId: String(row.issue_id),
    eventType: text(row.event_type) ?? "",
    occurredAt: iso(row.occurred_at) ?? "",
    payload: row.payload ?? {},
  }));
  const display = new Map(issueRows.map((row) => [String(row.id), row]));
  return { issues, events, display };
}

export async function historyMeta(sql: Sql) {
  const rows = await sql`SELECT min(occurred_at) AS earliest, max(occurred_at) AS latest FROM issue_events`;
  const row = rows[0] ?? {};
  return { historyStartsAt: iso(row.earliest), latest: iso(row.latest) };
}

export async function historyView(sql: Sql, rawAt: string | undefined, filter: ReadFilter) {
  const at = parseTravelAt(rawAt);
  if (!at) return null;
  const { issues, events, display } = await loadTravel(sql, filter);
  const snapshot = reconstructAt(issues, events, at);
  const present = snapshot.issues
    .filter((issue) => issue.present)
    .sort((a, b) => (text(display.get(a.id)?.display_id) ?? text(display.get(a.id)?.identifier) ?? a.id)
      .localeCompare(text(display.get(b.id)?.display_id) ?? text(display.get(b.id)?.identifier) ?? b.id));
  return {
    at: snapshot.at,
    historyStartsAt: snapshot.historyStartsAt,
    beforeHistory: snapshot.beforeHistory,
    approximate: snapshot.approximate,
    note: historyNote(snapshot),
    totals: totalsAt(snapshot),
    agents: agentsAt(snapshot),
    total: present.length,
    issues: present.slice(0, 200).map((issue) => {
      const row = display.get(issue.id);
      return {
        id: issue.id,
        identifier: text(row?.display_id) ?? text(row?.identifier),
        title: text(row?.title),
        stateName: issue.stateName,
        stateType: issue.stateType,
        agentKey: issue.agentKey,
        projectName: text(row?.project_name),
        approximate: issue.approximate,
      };
    }),
  };
}

export async function historyCompletions(sql: Sql, filter: ReadFilter) {
  const { issues, events, display } = await loadTravel(sql, filter);
  const completions = completionsOverTime(issues, events).slice(0, 2000).map((event) => {
    const row = display.get(event.issueId);
    return {
      at: event.at,
      issueId: event.issueId,
      identifier: text(row?.display_id) ?? text(row?.identifier),
      title: text(row?.title),
      agentKey: event.agentKey,
    };
  });
  return {
    historyStartsAt: historyStartsAt(events),
    latest: completions.at(-1)?.at ?? null,
    completions,
  };
}
