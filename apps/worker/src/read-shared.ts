import { currentAccount } from "./account-scope.ts";
import { draftColumn } from "./draft.ts";
import {
  AGENT_IDENTITIES,
  agentIdentity,
  agentKeysMatching,
  agentMatchesSearch,
  groupAgentsByProduct,
  applyFieldset,
  briefCiState,
  bucketDurations,
  buildBlockersReport,
  calendarDay,
  canonicalAgentKey,
  canonicalAgentSql,
  classifySearch,
  compareBriefWork,
  headlineOptions,
  likePattern,
  parseMetaInclude,
  parsePendingPage,
  type MetaSection,
  completionStreak,
  DEFAULT_TIME_ZONE,
  fieldsetEcho,
  isPullRequestUrl,
  issueFilterSql,
  issuesToCsv,
  issuePageSize,
  priorityLabel,
  projectAttentionReasons,
  projectEta,
  projectHealth,
  relationFromSide,
  KNOWN_AGENTS,
  median,
  resolveScope,
  resolveTimeZone,
  STALE_AFTER_MS,
  suggestProjectNextActions,
  type BlockerEdgeInput,
  type BlockerIssueInput,
  type BlockersReport,
  type InsightIssue,
  type InsightProject,
  type ParsedFieldset,
  type ResolvedScope,
  REVIEW_BUCKETS,
  bucketCounts,
  bucketPulls,
  reviewBucket,
  reviewChecklist,
  type ReviewBucket,
} from "@pm/core";
import { agentSql, timeSql } from "./analytics.ts";
import { day, nullableNum, num, text, readAll, type Sql } from "./db.ts";
import { attachmentsForIssue } from "./attachments.ts";
import { readFilter, sourceSql, statsSql, type ReadFilter } from "./filter.ts";


/** Shared read helpers (PRJ-755 split). */
export const ALL: ReadFilter = { source: null, scope: null };

export function zoneName(zone?: string): string {
  return resolveTimeZone(zone ?? DEFAULT_TIME_ZONE);
}

export function weekStartSql(zone?: string): string {
  const name = zoneName(zone);
  return `(date_trunc('week', now() AT TIME ZONE '${name}') AT TIME ZONE '${name}')`;
}

export function localTs(column: string, zone?: string): string {
  return `(${column} AT TIME ZONE '${zoneName(zone)}')`;
}

export function dayIsNext(previous: string, next: string): boolean {
  const a = Date.parse(`${previous}T00:00:00Z`);
  const b = Date.parse(`${next}T00:00:00Z`);
  return b - a === 86_400_000;
}

export const REVIEW_AT_WEEK = `(
  CASE
    WHEN EXISTS (
      SELECT 1 FROM issue_events e
      WHERE e.issue_id = issues.id AND e.event_type = 'state_changed' AND e.occurred_at <= week_end
    ) THEN coalesce((
      SELECT e.payload->'to'->>'name'
      FROM issue_events e
      WHERE e.issue_id = issues.id AND e.event_type = 'state_changed' AND e.occurred_at <= week_end
      ORDER BY e.occurred_at DESC, e.id DESC
      LIMIT 1
    ), '') ILIKE '%review%'
    WHEN NOT EXISTS (
      SELECT 1 FROM issue_events e WHERE e.issue_id = issues.id AND e.event_type = 'state_changed'
    ) THEN coalesce(issues.state_name, '') ILIKE '%review%'
    ELSE false
  END
)`;

export const ISSUE_COLUMNS = `i.id, i.identifier, i.display_id, i.source_kind, i.source_id, i.kind, i.scope_key,
  i.title, i.state_name, i.state_type, i.ticket_type, i.priority, i.estimate,
  i.difficulty, i.estimated_hours, i.actual_hours, i.complexity, i.tshirt_size, i.uncertainty, i.effort_notes,
  i.agent_key,
  i.project_id, p.name AS project_name, m.name AS milestone_name, u.name AS assignee_name,
  i.created_at, i.completed_at, i.archived_at, i.deleted_at, i.url, i.blocked, i.started_at, i.updated_at, i.picked_up_at,
  i.merged_at, ${draftColumn("i")} AS draft, i.review_state, i.ci_status`;

export function issueItem(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    identifier: text(row.identifier),
    displayId: text(row.display_id),
    sourceKind: text(row.source_kind) ?? "linear",
    sourceId: text(row.source_id),
    kind: text(row.kind) ?? "issue",
    scopeKey: text(row.scope_key),
    title: text(row.title),
    stateName: text(row.state_name),
    stateType: text(row.state_type),
    type: String(row.ticket_type),
    priority: nullableNum(row.priority),
    estimate: nullableNum(row.estimate),
    difficulty: text(row.difficulty),
    estimatedHours: nullableNum(row.estimated_hours),
    actualHours: nullableNum(row.actual_hours),
    complexity: text(row.complexity),
    tShirtSize: text(row.tshirt_size),
    uncertainty: text(row.uncertainty),
    effortNotes: text(row.effort_notes),
    agentKey: canonicalAgentKey(text(row.agent_key)),
    projectId: text(row.project_id),
    projectName: text(row.project_name),
    milestoneName: text(row.milestone_name),
    assigneeName: text(row.assignee_name),
    createdAt: text(row.created_at),
    completedAt: text(row.completed_at),
    archivedAt: text(row.archived_at),
    deletedAt: text(row.deleted_at),
    url: text(row.url),
    blocked: row.blocked === true,
    startedAt: text(row.started_at),
    updatedAt: text(row.updated_at),
    pickedUpAt: text(row.picked_up_at),
    mergedAt: text(row.merged_at),
    draft: typeof row.draft === "boolean" ? row.draft : null,
    reviewState: text(row.review_state),
    ciStatus: text(row.ci_status),
  };
}

export const ISSUE_FROM = `FROM issues i
  LEFT JOIN projects p ON p.id = i.project_id
  LEFT JOIN milestones m ON m.id = i.milestone_id
  LEFT JOIN users u ON u.id = i.assignee_id`;

