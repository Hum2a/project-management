import { linearDisplayId } from "./ids.ts";
import type {
  AttachmentWrite,
  ChangeSet,
  CommentWrite,
  CycleWrite,
  DocumentWrite,
  EventWrite,
  GithubPendingWrite,
  IssueWrite,
  LabelWrite,
  MilestoneWrite,
  ProjectUpdateWrite,
  ProjectWrite,
  RelationWrite,
  TeamWrite,
  TicketLinkWrite,
  UserWrite,
} from "./types.ts";

export interface Statement {
  text: string;
  params: unknown[];
}

/** Last row for a conflict key wins. Postgres rejects a multi-row upsert that touches the same row twice. */
export function dedupeByKey(rows: unknown[], keys: readonly string[]): unknown[] {
  const indexByKey = new Map<string, number>();
  const unique: unknown[] = [];
  for (const row of rows) {
    if (!row || typeof row !== "object") {
      unique.push(row);
      continue;
    }
    const record = row as Record<string, unknown>;
    const parts = keys.map((key) => record[key]);
    if (parts.some((part) => part == null || part === "")) {
      unique.push(row);
      continue;
    }
    const key = parts.map((part) => String(part)).join("\0");
    const existing = indexByKey.get(key);
    if (existing == null) {
      indexByKey.set(key, unique.length);
      unique.push(row);
    } else {
      unique[existing] = row;
    }
  }
  return unique;
}

function jsonStatement(text: string, rows: unknown[], conflictKeys: readonly string[]): Statement | null {
  const unique = dedupeByKey(rows, conflictKeys);
  if (unique.length === 0) return null;
  return { text, params: [JSON.stringify(unique)] };
}

function keep(statements: Array<Statement | null>): Statement[] {
  return statements.filter((statement): statement is Statement => statement != null);
}

const ISSUE_UPSERT = `WITH incoming AS (
  SELECT * FROM jsonb_to_recordset($1::jsonb) AS x(
    id text, identifier text, title text, description text,
    state_id text, state_name text, state_type text,
    priority int, estimate int, project_id text, milestone_id text,
    team_id text, cycle_id text, assignee_id text, creator_id text,
    agent_label_id text, agent_key text, url text,
    created_at timestamptz, updated_at timestamptz, started_at timestamptz,
    completed_at timestamptz, canceled_at timestamptz, archived_at timestamptz,
    deleted_at timestamptz, picked_up_at timestamptz, blocked boolean,
    labels jsonb, raw jsonb, full_snapshot boolean, agent_known boolean,
    touch_deleted boolean, blocked_known boolean,
    source_id text, source_kind text, external_id text, display_id text,
    kind text, scope_key text, counts_in_stats boolean,
    draft boolean, state_reason text, review_state text, ci_status text,
    additions int, deletions int, merged_by text, merged_at timestamptz,
    locked boolean, due_date text, parent_id text, sla jsonb, issue_type text,
    raw_merge boolean, lifecycle_known boolean
  )
)
INSERT INTO issues (
  id, identifier, title, description, state_id, state_name, state_type,
  priority, estimate, project_id, milestone_id, team_id, cycle_id,
  assignee_id, creator_id, agent_label_id, agent_key, url,
  created_at, updated_at, started_at, completed_at, canceled_at, archived_at,
  deleted_at, picked_up_at, blocked, labels, raw,
  source_id, source_kind, external_id, display_id, kind, scope_key, counts_in_stats,
  draft, state_reason, review_state, ci_status, additions, deletions, merged_by, merged_at,
  locked, due_date, parent_id, sla, issue_type
)
SELECT
  id, identifier, title, description, state_id, state_name, state_type,
  priority, estimate, project_id, milestone_id, team_id, cycle_id,
  assignee_id, creator_id, agent_label_id, agent_key, url,
  created_at, updated_at, started_at, completed_at, canceled_at, archived_at,
  deleted_at, picked_up_at, COALESCE(blocked, false),
  COALESCE(labels, '[]'::jsonb), COALESCE(raw, '{}'::jsonb),
  COALESCE(
    CASE
      WHEN source_kind = 'github' AND (source_id IS NULL OR source_id = 'linear') AND display_id ~ '^github:[^#]+#[0-9]+$'
        THEN 'github:' || substring(display_id from '^github:([^#]+)#[0-9]+$')
      WHEN source_kind = 'github' AND source_id = 'linear' THEN NULL
      ELSE source_id
    END,
    CASE WHEN COALESCE(source_kind, 'linear') = 'github' THEN NULL ELSE 'linear' END
  ),
  COALESCE(source_kind, 'linear'), COALESCE(external_id, id),
  COALESCE(display_id, 'linear:' || COALESCE(identifier, id)),
  CASE WHEN COALESCE(raw, '{}'::jsonb) ? 'pull_request' THEN 'pull_request' ELSE COALESCE(kind, 'issue') END,
  scope_key,
  COALESCE(counts_in_stats, true),
  draft, state_reason, review_state, ci_status, additions, deletions, merged_by, merged_at,
  locked, due_date, parent_id, sla, issue_type
FROM incoming
ON CONFLICT (id) DO UPDATE SET
  identifier = CASE WHEN COALESCE((SELECT full_snapshot FROM incoming s WHERE s.id = issues.id), false) OR EXCLUDED.identifier IS NOT NULL THEN EXCLUDED.identifier ELSE issues.identifier END,
  title = CASE WHEN COALESCE((SELECT full_snapshot FROM incoming s WHERE s.id = issues.id), false) OR EXCLUDED.title IS NOT NULL THEN EXCLUDED.title ELSE issues.title END,
  description = CASE WHEN COALESCE((SELECT full_snapshot FROM incoming s WHERE s.id = issues.id), false) OR EXCLUDED.description IS NOT NULL THEN EXCLUDED.description ELSE issues.description END,
  state_id = CASE WHEN COALESCE((SELECT full_snapshot FROM incoming s WHERE s.id = issues.id), false) OR EXCLUDED.state_id IS NOT NULL THEN EXCLUDED.state_id ELSE issues.state_id END,
  state_name = CASE WHEN COALESCE((SELECT full_snapshot FROM incoming s WHERE s.id = issues.id), false) OR EXCLUDED.state_name IS NOT NULL THEN EXCLUDED.state_name ELSE issues.state_name END,
  state_type = CASE WHEN COALESCE((SELECT full_snapshot FROM incoming s WHERE s.id = issues.id), false) OR EXCLUDED.state_type IS NOT NULL THEN EXCLUDED.state_type ELSE issues.state_type END,
  priority = CASE WHEN COALESCE((SELECT full_snapshot FROM incoming s WHERE s.id = issues.id), false) OR EXCLUDED.priority IS NOT NULL THEN EXCLUDED.priority ELSE issues.priority END,
  estimate = CASE WHEN COALESCE((SELECT full_snapshot FROM incoming s WHERE s.id = issues.id), false) OR EXCLUDED.estimate IS NOT NULL THEN EXCLUDED.estimate ELSE issues.estimate END,
  project_id = CASE WHEN COALESCE((SELECT full_snapshot FROM incoming s WHERE s.id = issues.id), false) OR EXCLUDED.project_id IS NOT NULL THEN EXCLUDED.project_id ELSE issues.project_id END,
  milestone_id = CASE WHEN COALESCE((SELECT full_snapshot FROM incoming s WHERE s.id = issues.id), false) OR EXCLUDED.milestone_id IS NOT NULL THEN EXCLUDED.milestone_id ELSE issues.milestone_id END,
  team_id = CASE WHEN COALESCE((SELECT full_snapshot FROM incoming s WHERE s.id = issues.id), false) OR EXCLUDED.team_id IS NOT NULL THEN EXCLUDED.team_id ELSE issues.team_id END,
  cycle_id = CASE WHEN COALESCE((SELECT full_snapshot FROM incoming s WHERE s.id = issues.id), false) OR EXCLUDED.cycle_id IS NOT NULL THEN EXCLUDED.cycle_id ELSE issues.cycle_id END,
  assignee_id = CASE WHEN COALESCE((SELECT full_snapshot FROM incoming s WHERE s.id = issues.id), false) OR EXCLUDED.assignee_id IS NOT NULL THEN EXCLUDED.assignee_id ELSE issues.assignee_id END,
  creator_id = CASE WHEN COALESCE((SELECT full_snapshot FROM incoming s WHERE s.id = issues.id), false) OR EXCLUDED.creator_id IS NOT NULL THEN EXCLUDED.creator_id ELSE issues.creator_id END,
  agent_label_id = CASE WHEN COALESCE((SELECT agent_known FROM incoming s WHERE s.id = issues.id), false) THEN EXCLUDED.agent_label_id ELSE issues.agent_label_id END,
  agent_key = CASE WHEN COALESCE((SELECT agent_known FROM incoming s WHERE s.id = issues.id), false) THEN EXCLUDED.agent_key ELSE issues.agent_key END,
  url = CASE WHEN COALESCE((SELECT full_snapshot FROM incoming s WHERE s.id = issues.id), false) OR EXCLUDED.url IS NOT NULL THEN EXCLUDED.url ELSE issues.url END,
  created_at = COALESCE(EXCLUDED.created_at, issues.created_at),
  updated_at = COALESCE(EXCLUDED.updated_at, issues.updated_at),
  started_at = CASE WHEN COALESCE((SELECT full_snapshot FROM incoming s WHERE s.id = issues.id), false) THEN EXCLUDED.started_at ELSE COALESCE(EXCLUDED.started_at, issues.started_at) END,
  completed_at = CASE WHEN COALESCE((SELECT full_snapshot FROM incoming s WHERE s.id = issues.id), false) THEN EXCLUDED.completed_at ELSE COALESCE(EXCLUDED.completed_at, issues.completed_at) END,
  canceled_at = CASE WHEN COALESCE((SELECT full_snapshot FROM incoming s WHERE s.id = issues.id), false) THEN EXCLUDED.canceled_at ELSE COALESCE(EXCLUDED.canceled_at, issues.canceled_at) END,
  archived_at = CASE WHEN COALESCE((SELECT full_snapshot FROM incoming s WHERE s.id = issues.id), false) THEN EXCLUDED.archived_at ELSE COALESCE(EXCLUDED.archived_at, issues.archived_at) END,
  deleted_at = CASE WHEN COALESCE((SELECT touch_deleted FROM incoming s WHERE s.id = issues.id), false) THEN EXCLUDED.deleted_at ELSE issues.deleted_at END,
  picked_up_at = CASE
    WHEN issues.picked_up_at IS NULL THEN EXCLUDED.picked_up_at
    WHEN EXCLUDED.picked_up_at IS NULL THEN issues.picked_up_at
    ELSE LEAST(issues.picked_up_at, EXCLUDED.picked_up_at)
  END,
  blocked = CASE WHEN COALESCE((SELECT blocked_known FROM incoming s WHERE s.id = issues.id), false) THEN EXCLUDED.blocked ELSE issues.blocked END,
  labels = CASE WHEN COALESCE((SELECT full_snapshot FROM incoming s WHERE s.id = issues.id), false) OR COALESCE((SELECT agent_known FROM incoming s WHERE s.id = issues.id), false) THEN EXCLUDED.labels ELSE issues.labels END,
  raw = CASE
    WHEN EXCLUDED.raw = '{}'::jsonb THEN issues.raw
    WHEN COALESCE((SELECT raw_merge FROM incoming s WHERE s.id = issues.id), false) THEN COALESCE(issues.raw, '{}'::jsonb) || EXCLUDED.raw
    ELSE EXCLUDED.raw
  END,
  source_id = COALESCE(
    CASE
      WHEN EXCLUDED.source_kind = 'github' AND (EXCLUDED.source_id IS NULL OR EXCLUDED.source_id = 'linear')
        AND EXCLUDED.display_id ~ '^github:[^#]+#[0-9]+$'
        THEN 'github:' || substring(EXCLUDED.display_id from '^github:([^#]+)#[0-9]+$')
      WHEN EXCLUDED.source_kind = 'github' AND EXCLUDED.source_id = 'linear' THEN NULL
      ELSE EXCLUDED.source_id
    END,
    issues.source_id
  ),
  source_kind = COALESCE(EXCLUDED.source_kind, issues.source_kind),
  external_id = COALESCE(EXCLUDED.external_id, issues.external_id),
  display_id = COALESCE(EXCLUDED.display_id, issues.display_id),
  kind = CASE
    WHEN COALESCE(EXCLUDED.raw, '{}'::jsonb) ? 'pull_request' OR COALESCE(issues.raw, '{}'::jsonb) ? 'pull_request' THEN 'pull_request'
    WHEN EXCLUDED.kind IS NULL THEN issues.kind
    ELSE EXCLUDED.kind
  END,
  scope_key = COALESCE(EXCLUDED.scope_key, issues.scope_key),
  counts_in_stats = CASE WHEN EXCLUDED.counts_in_stats IS NULL THEN issues.counts_in_stats ELSE EXCLUDED.counts_in_stats END,
  draft = COALESCE(EXCLUDED.draft, issues.draft),
  state_reason = COALESCE(EXCLUDED.state_reason, issues.state_reason),
  review_state = CASE WHEN COALESCE((SELECT lifecycle_known FROM incoming s WHERE s.id = issues.id), false) THEN EXCLUDED.review_state ELSE COALESCE(EXCLUDED.review_state, issues.review_state) END,
  ci_status = CASE WHEN COALESCE((SELECT lifecycle_known FROM incoming s WHERE s.id = issues.id), false) THEN EXCLUDED.ci_status ELSE COALESCE(EXCLUDED.ci_status, issues.ci_status) END,
  additions = COALESCE(EXCLUDED.additions, issues.additions),
  deletions = COALESCE(EXCLUDED.deletions, issues.deletions),
  merged_by = COALESCE(EXCLUDED.merged_by, issues.merged_by),
  merged_at = COALESCE(EXCLUDED.merged_at, issues.merged_at),
  locked = COALESCE(EXCLUDED.locked, issues.locked),
  due_date = COALESCE(EXCLUDED.due_date, issues.due_date),
  parent_id = COALESCE(EXCLUDED.parent_id, issues.parent_id),
  sla = COALESCE(EXCLUDED.sla, issues.sla),
  issue_type = COALESCE(EXCLUDED.issue_type, issues.issue_type),
  synced_at = now()
WHERE EXCLUDED.source_kind IS DISTINCT FROM 'github' OR EXCLUDED.kind <> 'pull_request'
  OR issues.updated_at IS NULL OR EXCLUDED.updated_at IS NULL OR EXCLUDED.updated_at >= issues.updated_at`;

function issueRow(issue: IssueWrite) {
  return {
    id: issue.id,
    identifier: issue.identifier,
    title: issue.title,
    description: issue.description,
    state_id: issue.stateId,
    state_name: issue.stateName,
    state_type: issue.stateType,
    priority: issue.priority,
    estimate: issue.estimate,
    project_id: issue.projectId,
    milestone_id: issue.milestoneId,
    team_id: issue.teamId,
    cycle_id: issue.cycleId,
    assignee_id: issue.assigneeId,
    creator_id: issue.creatorId,
    agent_label_id: issue.agentLabelId,
    agent_key: issue.agentKey,
    url: issue.url,
    created_at: issue.createdAt,
    updated_at: issue.updatedAt,
    started_at: issue.startedAt,
    completed_at: issue.completedAt,
    canceled_at: issue.canceledAt,
    archived_at: issue.archivedAt,
    deleted_at: issue.deletedAt,
    picked_up_at: issue.pickedUpAt,
    blocked: issue.blocked,
    labels: issue.labels,
    raw: issue.raw ?? {},
    full_snapshot: issue.fullSnapshot,
    agent_known: issue.agentKnown,
    touch_deleted: issue.touchDeleted,
    blocked_known: issue.blockedKnown,
    source_id: issue.sourceId ?? (issue.sourceKind === "github" ? null : "linear"),
    source_kind: issue.sourceKind ?? "linear",
    external_id: issue.externalId ?? issue.id,
    display_id: issue.displayId ?? linearDisplayId(issue.identifier ?? issue.id),
    kind: issue.kind ?? (issue.sourceKind === "github" ? null : "issue"),
    scope_key: issue.scopeKey ?? null,
    counts_in_stats: issue.countsInStats ?? null,
    draft: issue.draft ?? null,
    state_reason: issue.stateReason ?? null,
    review_state: issue.reviewState ?? null,
    ci_status: issue.ciStatus ?? null,
    additions: issue.additions ?? null,
    deletions: issue.deletions ?? null,
    merged_by: issue.mergedBy ?? null,
    merged_at: issue.mergedAt ?? null,
    locked: issue.locked ?? null,
    due_date: issue.dueDate ?? null,
    parent_id: issue.parentId ?? null,
    sla: issue.sla ?? null,
    issue_type: issue.issueType ?? null,
    raw_merge: issue.rawMerge === true,
    lifecycle_known: issue.lifecycleKnown === true,
  };
}

function teamRow(team: TeamWrite) {
  return {
    id: team.id,
    key: team.key,
    name: team.name,
    raw: team.raw ?? {},
    source_id: team.sourceId ?? "linear",
    source_kind: team.sourceKind ?? "linear",
    external_id: team.externalId ?? team.id,
  };
}

function userRow(user: UserWrite) {
  return {
    id: user.id,
    name: user.name,
    display_name: user.displayName,
    email: user.email,
    active: user.active,
    raw: user.raw ?? {},
    source_id: user.sourceId ?? "linear",
    source_kind: user.sourceKind ?? "linear",
    external_id: user.externalId ?? user.id,
  };
}

function projectRow(project: ProjectWrite) {
  return {
    id: project.id,
    name: project.name,
    slug: project.slug,
    description: project.description,
    state: project.state,
    progress: project.progress,
    start_date: project.startDate,
    target_date: project.targetDate,
    url: project.url,
    team_id: project.teamId,
    updated_at: project.updatedAt,
    archived_at: project.archivedAt,
    raw: project.raw ?? {},
    source_id: project.sourceId ?? "linear",
    source_kind: project.sourceKind ?? "linear",
    external_id: project.externalId ?? project.id,
  };
}

function milestoneRow(milestone: MilestoneWrite) {
  return {
    id: milestone.id,
    project_id: milestone.projectId,
    name: milestone.name,
    description: milestone.description,
    target_date: milestone.targetDate,
    sort_order: milestone.sortOrder,
    raw: milestone.raw ?? {},
  };
}

function labelRow(label: LabelWrite) {
  return {
    id: label.id,
    name: label.name,
    color: label.color,
    parent_id: label.parentId,
    is_group: label.isGroup,
    team_id: label.teamId,
    deleted_at: label.deletedAt,
    raw: label.raw ?? {},
    source_id: label.sourceId ?? "linear",
    source_kind: label.sourceKind ?? "linear",
    external_id: label.externalId ?? label.id,
  };
}

function cycleRow(cycle: CycleWrite) {
  return {
    id: cycle.id,
    team_id: cycle.teamId,
    name: cycle.name,
    number: cycle.number,
    starts_at: cycle.startsAt,
    ends_at: cycle.endsAt,
    completed_at: cycle.completedAt,
    raw: cycle.raw ?? {},
  };
}

function commentRow(comment: CommentWrite) {
  return {
    id: comment.id,
    issue_id: comment.issueId,
    body: comment.body,
    user_id: comment.userId,
    user_name: comment.userName,
    url: comment.url,
    created_at: comment.createdAt,
    updated_at: comment.updatedAt,
    deleted_at: comment.deletedAt,
    raw: comment.raw ?? {},
    source_id: comment.sourceId ?? "linear",
    source_kind: comment.sourceKind ?? "linear",
    external_id: comment.externalId ?? comment.id,
  };
}

function attachmentRow(attachment: AttachmentWrite) {
  return {
    id: attachment.id,
    issue_id: attachment.issueId,
    title: attachment.title,
    subtitle: attachment.subtitle,
    url: attachment.url,
    source_type: attachment.sourceType,
    metadata: attachment.metadata ?? {},
    created_at: attachment.createdAt,
    updated_at: attachment.updatedAt,
    deleted_at: attachment.deletedAt,
    raw: attachment.raw ?? {},
  };
}

function eventRow(event: EventWrite) {
  return {
    issue_id: event.issueId,
    event_type: event.eventType,
    occurred_at: event.occurredAt,
    actor_id: event.actorId,
    actor_name: event.actorName,
    source: event.source,
    external_id: event.externalId,
    payload: event.payload ?? {},
    source_id: event.sourceId ?? "linear",
    source_kind: event.sourceKind ?? "linear",
    raw: event.raw ?? event.payload ?? {},
  };
}

function relationRow(relation: RelationWrite) {
  return {
    id: relation.id,
    issue_id: relation.issueId,
    related_issue_id: relation.relatedIssueId,
    type: relation.type,
    direction: relation.direction,
    raw: relation.raw ?? {},
  };
}

function updateRow(update: ProjectUpdateWrite) {
  return {
    id: update.id,
    project_id: update.projectId,
    body: update.body,
    health: update.health,
    user_id: update.userId,
    url: update.url,
    created_at: update.createdAt,
    updated_at: update.updatedAt,
    deleted_at: update.deletedAt,
    raw: update.raw ?? {},
  };
}

function documentRow(document: DocumentWrite) {
  return {
    id: document.id,
    title: document.title,
    content: document.content,
    project_id: document.projectId,
    creator_id: document.creatorId,
    url: document.url,
    updated_at: document.updatedAt,
    archived_at: document.archivedAt,
    deleted_at: document.deletedAt,
    raw: document.raw ?? {},
  };
}

function linkRow(link: TicketLinkWrite) {
  return {
    id: link.id,
    from_ticket: link.fromTicket,
    to_ticket: link.toTicket,
    link_type: link.linkType,
    detected_by: link.detectedBy,
    confidence: link.confidence,
    manual: link.manual === true,
    suppressed: link.suppressed === true,
  };
}

function githubRow(item: GithubPendingWrite) {
  return {
    repo: item.repo,
    number: item.number,
    title: item.title,
    url: item.url,
    state: item.state,
    updated_at: item.updatedAt,
    synced_at: item.syncedAt,
    body: item.body ?? null,
    labels: item.labels ?? [],
    agent_key: item.agentKey ?? null,
  };
}

function pullRequestRows(change: ChangeSet) {
  return change.issues
    .filter((issue) => issue.kind === "pull_request" && issue.scopeKey)
    .map((issue) => {
      const match = /#(\d+)$/.exec(issue.identifier ?? "");
      const author = issue.creatorId?.startsWith("github:user:") ? issue.creatorId.slice("github:user:".length) : null;
      return {
        id: issue.id,
        repo: issue.scopeKey,
        number: match ? Number(match[1]) : null,
        title: issue.title,
        state: issue.stateName,
        draft: issue.draft ?? null,
        source_updated_at: issue.updatedAt,
        author,
        created_at: issue.createdAt,
        merged_at: issue.mergedAt ?? null,
        closed_at: issue.canceledAt ?? issue.mergedAt ?? null,
        additions: issue.additions ?? null,
        deletions: issue.deletions ?? null,
        changed_files: issue.changedFiles ?? null,
        head_branch: issue.headBranch ?? null,
        issue_id: issue.id,
      };
    })
    .filter((row) => row.number != null);
}

/**
 * Resolve display-id links (`linear:MUD-134`) onto the stored issue id.
 * A row that would collide with a link already pointing at that id is removed
 * instead of updated, so the unique key does not abort the webhook transaction.
 */
export function ticketLinkRetarget(linkIds: readonly string[]): Statement[] {
  if (linkIds.length === 0) return [];
  const ids = JSON.stringify([...linkIds]);
  const scope = `l.id IN (SELECT value FROM jsonb_array_elements_text($1::jsonb))`;
  return [
    {
      text: `DELETE FROM ticket_links AS l
        USING issues AS i
        WHERE ${scope}
          AND i.display_id = l.to_ticket
          AND i.id IS DISTINCT FROM l.to_ticket
          AND EXISTS (
            SELECT 1 FROM ticket_links AS other
            WHERE other.id <> l.id
              AND other.from_ticket = l.from_ticket
              AND other.to_ticket = i.id
              AND other.link_type = l.link_type
              AND other.detected_by = l.detected_by
          )`,
      params: [ids],
    },
    {
      // Canonicalise id along with to_ticket: id encodes the tuple
      // (`from|to|type|detected_by`), so leaving the display-id form behind
      // makes the next sync's regenerated link collide on ticket_links_pkey
      // (same id, different tuple -> the tuple ON CONFLICT never fires).
      text: `UPDATE ticket_links AS l
        SET to_ticket = i.id,
            id = l.from_ticket || '|' || i.id || '|' || l.link_type || '|' || l.detected_by
        FROM issues AS i
        WHERE ${scope}
          AND i.display_id = l.to_ticket
          AND i.id IS DISTINCT FROM l.to_ticket
          AND NOT EXISTS (
            SELECT 1 FROM ticket_links AS other
            WHERE other.id <> l.id
              AND (other.id = l.from_ticket || '|' || i.id || '|' || l.link_type || '|' || l.detected_by
                OR (other.from_ticket = l.from_ticket
                  AND other.to_ticket = i.id
                  AND other.link_type = l.link_type
                  AND other.detected_by = l.detected_by))
          )`,
      params: [ids],
    },
  ];
}

/**
 * Heal rows retargeted before ids were canonicalised: their id still encodes
 * the old display-id target while to_ticket holds the real issue id. Scoped to
 * incoming link ids (the only rows an insert can collide with on the pkey).
 * A stale row whose canonical id is already taken is a duplicate: remove it.
 * Otherwise rename it to the canonical id so the insert + retarget cycle is
 * idempotent instead of aborting every sync on ticket_links_pkey.
 */
export function ticketLinkIdRepair(linkIds: readonly string[]): Statement[] {
  if (linkIds.length === 0) return [];
  const ids = JSON.stringify([...new Set(linkIds)]);
  const scope = `l.id IN (SELECT value FROM jsonb_array_elements_text($1::jsonb))`;
  const canonical = `l.from_ticket || '|' || l.to_ticket || '|' || l.link_type || '|' || l.detected_by`;
  return [
    {
      text: `DELETE FROM ticket_links AS l
        WHERE ${scope}
          AND l.id <> ${canonical}
          AND EXISTS (SELECT 1 FROM ticket_links AS other WHERE other.id = ${canonical})`,
      params: [ids],
    },
    {
      text: `UPDATE ticket_links AS l
        SET id = ${canonical}
        WHERE ${scope}
          AND l.id <> ${canonical}
          AND NOT EXISTS (SELECT 1 FROM ticket_links AS other WHERE other.id = ${canonical})`,
      params: [ids],
    },
  ];
}

/** Statements that archive a changeset. Issue rows are upserted, never deleted. */
export function statementsFor(change: ChangeSet): Statement[] {
  const issueIds = [
    ...change.issues.map((issue) => issue.id),
    ...change.comments.map((comment) => comment.issueId),
    ...change.events.map((event) => event.issueId),
  ].filter((id): id is string => id != null);

  return keep([
    jsonStatement(
      `INSERT INTO teams (id, key, name, raw, source_id, source_kind, external_id)
       SELECT id, key, name, COALESCE(raw, '{}'::jsonb), COALESCE(source_id, 'linear'), COALESCE(source_kind, 'linear'), COALESCE(external_id, id)
       FROM jsonb_to_recordset($1::jsonb) AS x(id text, key text, name text, raw jsonb, source_id text, source_kind text, external_id text)
       ON CONFLICT (id) DO UPDATE SET key = EXCLUDED.key, name = EXCLUDED.name, raw = EXCLUDED.raw, source_id = COALESCE(EXCLUDED.source_id, teams.source_id), source_kind = COALESCE(EXCLUDED.source_kind, teams.source_kind), external_id = COALESCE(EXCLUDED.external_id, teams.external_id), synced_at = now()`,
      change.teams.map(teamRow),
      ["id"],
    ),
    jsonStatement(
      `INSERT INTO users (id, name, display_name, email, active, raw, source_id, source_kind, external_id)
       SELECT id, name, display_name, email, active, COALESCE(raw, '{}'::jsonb), COALESCE(source_id, 'linear'), COALESCE(source_kind, 'linear'), COALESCE(external_id, id)
       FROM jsonb_to_recordset($1::jsonb) AS x(id text, name text, display_name text, email text, active boolean, raw jsonb, source_id text, source_kind text, external_id text)
       ON CONFLICT (id) DO UPDATE SET
         name = COALESCE(EXCLUDED.name, users.name),
         display_name = COALESCE(EXCLUDED.display_name, users.display_name),
         email = COALESCE(EXCLUDED.email, users.email),
         active = COALESCE(EXCLUDED.active, users.active),
         raw = EXCLUDED.raw,
         source_id = COALESCE(EXCLUDED.source_id, users.source_id),
         source_kind = COALESCE(EXCLUDED.source_kind, users.source_kind),
         external_id = COALESCE(EXCLUDED.external_id, users.external_id),
         synced_at = now()`,
      change.users.map(userRow),
      ["id"],
    ),
    jsonStatement(
      `INSERT INTO projects (id, name, slug, description, state, progress, start_date, target_date, url, team_id, updated_at, archived_at, raw, source_id, source_kind, external_id)
       SELECT id, name, slug, description, state, progress, start_date, target_date, url, team_id, updated_at, archived_at, COALESCE(raw, '{}'::jsonb), COALESCE(source_id, 'linear'), COALESCE(source_kind, 'linear'), COALESCE(external_id, id)
       FROM jsonb_to_recordset($1::jsonb) AS x(id text, name text, slug text, description text, state text, progress double precision, start_date text, target_date text, url text, team_id text, updated_at timestamptz, archived_at timestamptz, raw jsonb, source_id text, source_kind text, external_id text)
       ON CONFLICT (id) DO UPDATE SET
         name = COALESCE(EXCLUDED.name, projects.name),
         slug = COALESCE(EXCLUDED.slug, projects.slug),
         description = COALESCE(EXCLUDED.description, projects.description),
         state = COALESCE(EXCLUDED.state, projects.state),
         progress = COALESCE(EXCLUDED.progress, projects.progress),
         start_date = COALESCE(EXCLUDED.start_date, projects.start_date),
         target_date = COALESCE(EXCLUDED.target_date, projects.target_date),
         url = COALESCE(EXCLUDED.url, projects.url),
         team_id = COALESCE(EXCLUDED.team_id, projects.team_id),
         updated_at = COALESCE(EXCLUDED.updated_at, projects.updated_at),
         archived_at = EXCLUDED.archived_at,
         raw = EXCLUDED.raw,
         source_id = COALESCE(EXCLUDED.source_id, projects.source_id),
         source_kind = COALESCE(EXCLUDED.source_kind, projects.source_kind),
         external_id = COALESCE(EXCLUDED.external_id, projects.external_id),
         synced_at = now()`,
      change.projects.map(projectRow),
      ["id"],
    ),
    jsonStatement(
      `INSERT INTO milestones (id, project_id, name, description, target_date, sort_order, raw)
       SELECT id, project_id, name, description, target_date, sort_order, COALESCE(raw, '{}'::jsonb)
       FROM jsonb_to_recordset($1::jsonb) AS x(id text, project_id text, name text, description text, target_date text, sort_order int, raw jsonb)
       ON CONFLICT (id) DO UPDATE SET
         project_id = COALESCE(EXCLUDED.project_id, milestones.project_id),
         name = COALESCE(EXCLUDED.name, milestones.name),
         description = COALESCE(EXCLUDED.description, milestones.description),
         target_date = COALESCE(EXCLUDED.target_date, milestones.target_date),
         sort_order = COALESCE(EXCLUDED.sort_order, milestones.sort_order),
         raw = EXCLUDED.raw,
         synced_at = now()`,
      change.milestones.map(milestoneRow),
      ["id"],
    ),
    jsonStatement(
      `INSERT INTO labels (id, name, color, parent_id, is_group, team_id, deleted_at, raw, source_id, source_kind, external_id)
       SELECT id, name, color, parent_id, COALESCE(is_group, false), team_id, deleted_at, COALESCE(raw, '{}'::jsonb), COALESCE(source_id, 'linear'), COALESCE(source_kind, 'linear'), COALESCE(external_id, id)
       FROM jsonb_to_recordset($1::jsonb) AS x(id text, name text, color text, parent_id text, is_group boolean, team_id text, deleted_at timestamptz, raw jsonb, source_id text, source_kind text, external_id text)
       ON CONFLICT (id) DO UPDATE SET
         name = COALESCE(EXCLUDED.name, labels.name),
         color = COALESCE(EXCLUDED.color, labels.color),
         parent_id = COALESCE(EXCLUDED.parent_id, labels.parent_id),
         is_group = EXCLUDED.is_group,
         team_id = COALESCE(EXCLUDED.team_id, labels.team_id),
         deleted_at = EXCLUDED.deleted_at,
         raw = EXCLUDED.raw,
         source_id = COALESCE(EXCLUDED.source_id, labels.source_id),
         source_kind = COALESCE(EXCLUDED.source_kind, labels.source_kind),
         external_id = COALESCE(EXCLUDED.external_id, labels.external_id),
         synced_at = now()`,
      change.labels.map(labelRow),
      ["id"],
    ),
    jsonStatement(
      `INSERT INTO cycles (id, team_id, name, number, starts_at, ends_at, completed_at, raw)
       SELECT id, team_id, name, number, starts_at, ends_at, completed_at, COALESCE(raw, '{}'::jsonb)
       FROM jsonb_to_recordset($1::jsonb) AS x(id text, team_id text, name text, number int, starts_at timestamptz, ends_at timestamptz, completed_at timestamptz, raw jsonb)
       ON CONFLICT (id) DO UPDATE SET
         team_id = COALESCE(EXCLUDED.team_id, cycles.team_id),
         name = COALESCE(EXCLUDED.name, cycles.name),
         number = COALESCE(EXCLUDED.number, cycles.number),
         starts_at = COALESCE(EXCLUDED.starts_at, cycles.starts_at),
         ends_at = COALESCE(EXCLUDED.ends_at, cycles.ends_at),
         completed_at = COALESCE(EXCLUDED.completed_at, cycles.completed_at),
         raw = EXCLUDED.raw,
         synced_at = now()`,
      change.cycles.map(cycleRow),
      ["id"],
    ),
    jsonStatement(ISSUE_UPSERT, change.issues.map(issueRow), ["id"]),
    jsonStatement(
      `INSERT INTO comments (id, issue_id, body, user_id, user_name, url, created_at, updated_at, deleted_at, raw, source_id, source_kind, external_id)
       SELECT id, issue_id, body, user_id, user_name, url, created_at, updated_at, deleted_at, COALESCE(raw, '{}'::jsonb), COALESCE(source_id, 'linear'), COALESCE(source_kind, 'linear'), COALESCE(external_id, id)
       FROM jsonb_to_recordset($1::jsonb) AS x(id text, issue_id text, body text, user_id text, user_name text, url text, created_at timestamptz, updated_at timestamptz, deleted_at timestamptz, raw jsonb, source_id text, source_kind text, external_id text)
       ON CONFLICT (id) DO UPDATE SET
         issue_id = COALESCE(EXCLUDED.issue_id, comments.issue_id),
         body = COALESCE(EXCLUDED.body, comments.body),
         user_id = COALESCE(EXCLUDED.user_id, comments.user_id),
         user_name = COALESCE(EXCLUDED.user_name, comments.user_name),
         url = COALESCE(EXCLUDED.url, comments.url),
         created_at = COALESCE(EXCLUDED.created_at, comments.created_at),
         updated_at = COALESCE(EXCLUDED.updated_at, comments.updated_at),
         deleted_at = COALESCE(comments.deleted_at, EXCLUDED.deleted_at),
         raw = EXCLUDED.raw,
         source_id = COALESCE(EXCLUDED.source_id, comments.source_id),
         source_kind = COALESCE(EXCLUDED.source_kind, comments.source_kind),
         external_id = COALESCE(EXCLUDED.external_id, comments.external_id),
         synced_at = now()`,
      change.comments.map(commentRow),
      ["id"],
    ),
    jsonStatement(
      `INSERT INTO attachments (id, issue_id, title, subtitle, url, source_type, metadata, created_at, updated_at, deleted_at, raw)
       SELECT id, issue_id, title, subtitle, url, source_type, COALESCE(metadata, '{}'::jsonb), created_at, updated_at, deleted_at, COALESCE(raw, '{}'::jsonb)
       FROM jsonb_to_recordset($1::jsonb) AS x(id text, issue_id text, title text, subtitle text, url text, source_type text, metadata jsonb, created_at timestamptz, updated_at timestamptz, deleted_at timestamptz, raw jsonb)
       ON CONFLICT (id) DO UPDATE SET
         issue_id = COALESCE(EXCLUDED.issue_id, attachments.issue_id),
         title = COALESCE(EXCLUDED.title, attachments.title),
         subtitle = COALESCE(EXCLUDED.subtitle, attachments.subtitle),
         url = COALESCE(EXCLUDED.url, attachments.url),
         source_type = COALESCE(EXCLUDED.source_type, attachments.source_type),
         metadata = EXCLUDED.metadata,
         created_at = COALESCE(EXCLUDED.created_at, attachments.created_at),
         updated_at = COALESCE(EXCLUDED.updated_at, attachments.updated_at),
         deleted_at = COALESCE(attachments.deleted_at, EXCLUDED.deleted_at),
         raw = EXCLUDED.raw,
         synced_at = now()`,
      change.attachments.map(attachmentRow),
      ["id"],
    ),
    jsonStatement(
      `INSERT INTO issue_events (issue_id, event_type, occurred_at, actor_id, actor_name, source, external_id, payload, source_id, source_kind, raw)
       SELECT issue_id, event_type, occurred_at, actor_id, actor_name, source, external_id, COALESCE(payload, '{}'::jsonb), COALESCE(source_id, 'linear'), COALESCE(source_kind, 'linear'), COALESCE(raw, payload, '{}'::jsonb)
       FROM jsonb_to_recordset($1::jsonb) AS x(issue_id text, event_type text, occurred_at timestamptz, actor_id text, actor_name text, source text, external_id text, payload jsonb, source_id text, source_kind text, raw jsonb)
       ON CONFLICT (source, external_id) DO NOTHING`,
      change.events.map(eventRow),
      ["source", "external_id"],
    ),
    jsonStatement(
      `INSERT INTO issue_relations (id, issue_id, related_issue_id, type, direction, raw)
       SELECT id, issue_id, related_issue_id, type, direction, COALESCE(raw, '{}'::jsonb)
       FROM jsonb_to_recordset($1::jsonb) AS x(id text, issue_id text, related_issue_id text, type text, direction text, raw jsonb)
       ON CONFLICT (id) DO UPDATE SET
         issue_id = EXCLUDED.issue_id,
         related_issue_id = EXCLUDED.related_issue_id,
         type = EXCLUDED.type,
         direction = EXCLUDED.direction,
         raw = EXCLUDED.raw`,
      change.relations.map(relationRow),
      ["id"],
    ),
    jsonStatement(
      `INSERT INTO project_updates (id, project_id, body, health, user_id, url, created_at, updated_at, deleted_at, raw)
       SELECT id, project_id, body, health, user_id, url, created_at, updated_at, deleted_at, COALESCE(raw, '{}'::jsonb)
       FROM jsonb_to_recordset($1::jsonb) AS x(id text, project_id text, body text, health text, user_id text, url text, created_at timestamptz, updated_at timestamptz, deleted_at timestamptz, raw jsonb)
       ON CONFLICT (id) DO UPDATE SET
         project_id = COALESCE(EXCLUDED.project_id, project_updates.project_id),
         body = COALESCE(EXCLUDED.body, project_updates.body),
         health = COALESCE(EXCLUDED.health, project_updates.health),
         user_id = COALESCE(EXCLUDED.user_id, project_updates.user_id),
         url = COALESCE(EXCLUDED.url, project_updates.url),
         deleted_at = COALESCE(project_updates.deleted_at, EXCLUDED.deleted_at),
         raw = EXCLUDED.raw,
         synced_at = now()`,
      change.projectUpdates.map(updateRow),
      ["id"],
    ),
    jsonStatement(
      `INSERT INTO documents (id, title, content, project_id, creator_id, url, updated_at, archived_at, deleted_at, raw)
       SELECT id, title, content, project_id, creator_id, url, updated_at, archived_at, deleted_at, COALESCE(raw, '{}'::jsonb)
       FROM jsonb_to_recordset($1::jsonb) AS x(id text, title text, content text, project_id text, creator_id text, url text, updated_at timestamptz, archived_at timestamptz, deleted_at timestamptz, raw jsonb)
       ON CONFLICT (id) DO UPDATE SET
         title = COALESCE(EXCLUDED.title, documents.title),
         content = COALESCE(EXCLUDED.content, documents.content),
         project_id = COALESCE(EXCLUDED.project_id, documents.project_id),
         creator_id = COALESCE(EXCLUDED.creator_id, documents.creator_id),
         url = COALESCE(EXCLUDED.url, documents.url),
         updated_at = COALESCE(EXCLUDED.updated_at, documents.updated_at),
         archived_at = EXCLUDED.archived_at,
         deleted_at = COALESCE(documents.deleted_at, EXCLUDED.deleted_at),
         raw = EXCLUDED.raw,
         synced_at = now()`,
      change.documents.map(documentRow),
      ["id"],
    ),
    jsonStatement(
      `INSERT INTO github_pending_issues (repo, number, title, url, state, updated_at, synced_at, body, labels, agent_key)
       SELECT repo, number, title, url, state, updated_at, synced_at, body, COALESCE(labels, '[]'::jsonb), agent_key
       FROM jsonb_to_recordset($1::jsonb) AS x(repo text, number int, title text, url text, state text, updated_at timestamptz, synced_at timestamptz, body text, labels jsonb, agent_key text)
       ON CONFLICT (repo, number) DO UPDATE SET
         title = EXCLUDED.title,
         url = EXCLUDED.url,
         state = EXCLUDED.state,
         updated_at = EXCLUDED.updated_at,
         synced_at = EXCLUDED.synced_at,
         body = COALESCE(EXCLUDED.body, github_pending_issues.body),
         labels = COALESCE(EXCLUDED.labels, github_pending_issues.labels),
         agent_key = COALESCE(EXCLUDED.agent_key, github_pending_issues.agent_key)`,
      change.githubPending.map(githubRow),
      ["repo", "number"],
    ),
    ...ticketLinkIdRepair(change.ticketLinks.map((link) => link.id)),
    jsonStatement(
      `INSERT INTO ticket_links (id, from_ticket, to_ticket, link_type, detected_by, confidence, manual, suppressed)
       SELECT id, from_ticket, to_ticket, link_type, detected_by, COALESCE(confidence, 1), COALESCE(manual, false), COALESCE(suppressed, false)
       FROM jsonb_to_recordset($1::jsonb) AS x(id text, from_ticket text, to_ticket text, link_type text, detected_by text, confidence double precision, manual boolean, suppressed boolean)
       WHERE NOT EXISTS (
         SELECT 1 FROM ticket_links AS existing
         WHERE existing.id = x.id
           AND (existing.from_ticket, existing.to_ticket, existing.link_type, existing.detected_by)
             IS DISTINCT FROM (x.from_ticket, x.to_ticket, x.link_type, x.detected_by)
       )
       ON CONFLICT (from_ticket, to_ticket, link_type, detected_by) DO UPDATE SET
         confidence = EXCLUDED.confidence
       WHERE ticket_links.manual = false AND ticket_links.suppressed = false`,
      change.ticketLinks.map(linkRow),
      ["from_ticket", "to_ticket", "link_type", "detected_by"],
    ),
    jsonStatement(
      `INSERT INTO github_pull_requests (id, repo, number, title, state, draft, author, created_at, merged_at, closed_at, additions, deletions, changed_files, head_branch, issue_id)
       SELECT id, repo, number, title, state, draft, author, created_at, merged_at, closed_at, additions, deletions, changed_files, head_branch, issue_id
       FROM jsonb_to_recordset($1::jsonb) AS x(id text, repo text, number int, title text, state text, draft boolean, author text, created_at timestamptz, merged_at timestamptz, closed_at timestamptz, additions int, deletions int, changed_files int, head_branch text, issue_id text, source_updated_at timestamptz)
       WHERE NOT EXISTS (SELECT 1 FROM issues i WHERE i.id = x.issue_id AND i.updated_at > x.source_updated_at)
       ON CONFLICT (id) DO UPDATE SET
         title = COALESCE(EXCLUDED.title, github_pull_requests.title),
         state = COALESCE(EXCLUDED.state, github_pull_requests.state),
         draft = COALESCE(EXCLUDED.draft, github_pull_requests.draft),
         author = COALESCE(EXCLUDED.author, github_pull_requests.author),
         merged_at = COALESCE(EXCLUDED.merged_at, github_pull_requests.merged_at),
         closed_at = COALESCE(EXCLUDED.closed_at, github_pull_requests.closed_at),
         additions = COALESCE(EXCLUDED.additions, github_pull_requests.additions),
         deletions = COALESCE(EXCLUDED.deletions, github_pull_requests.deletions),
         changed_files = COALESCE(EXCLUDED.changed_files, github_pull_requests.changed_files),
         head_branch = COALESCE(EXCLUDED.head_branch, github_pull_requests.head_branch),
         updated_at = now()`,
      pullRequestRows(change),
      ["id"],
    ),
    jsonStatement(
      `INSERT INTO repo_commit_days (repo, day, commits)
       SELECT repo, day::date, commits
       FROM jsonb_to_recordset($1::jsonb) AS x(repo text, day text, commits int)
       ON CONFLICT (repo, day) DO UPDATE SET commits = EXCLUDED.commits`,
      change.commitDays,
      ["repo", "day"],
    ),
    jsonStatement(
      `INSERT INTO repo_ci_checks (repo, sha, ref, conclusion, recorded_at)
       SELECT repo, sha, ref, conclusion, COALESCE(recorded_at, "recordedAt", now())
       FROM jsonb_to_recordset($1::jsonb) AS x(repo text, sha text, ref text, conclusion text, recorded_at timestamptz, "recordedAt" timestamptz)
       ON CONFLICT (repo, sha) DO UPDATE SET
         conclusion = EXCLUDED.conclusion,
         ref = COALESCE(EXCLUDED.ref, repo_ci_checks.ref),
         recorded_at = EXCLUDED.recorded_at`,
      change.repoCi.filter((row) => row.sha),
      ["repo", "sha"],
    ),
    {
      text: `UPDATE issues AS i SET project_id = m.project_id
        FROM repo_project_map AS m
        WHERE i.source_kind = 'github' AND i.scope_key = m.repo AND i.project_id IS NULL`,
      params: [],
    },
    // A webhook stores `linear:MUD-134` before this resolves it to the issue id.
    // If that id is already linked, retargeting the new row hits the unique key
    // and rolls the whole receipt back, so the receipt stays unapplied.
    ...ticketLinkRetarget(change.ticketLinks.map((link) => link.id)),
    issueIds.length === 0
      ? null
      : {
          text: `WITH touched AS (
              SELECT value AS id FROM jsonb_array_elements_text($1::jsonb)
            ),
            earliest AS (
              SELECT DISTINCT ON (c.issue_id)
                c.issue_id,
                c.created_at AS picked,
                lower(regexp_replace(
                  substring(c.body from 'picked up by[[:space:]]+["'']?([A-Za-z0-9:_-]+)'),
                  '^agent:', '', 'i'
                )) AS agent_key
              FROM comments c
              JOIN touched t ON t.id = c.issue_id
              WHERE c.deleted_at IS NULL AND c.body ~* 'picked up by[[:space:]]'
              ORDER BY c.issue_id, c.created_at ASC
            )
            UPDATE issues i SET
              picked_up_at = CASE
                WHEN i.picked_up_at IS NULL THEN earliest.picked
                ELSE LEAST(i.picked_up_at, earliest.picked)
              END,
              agent_key = COALESCE(i.agent_key, NULLIF(earliest.agent_key, ''))
            FROM earliest
            WHERE i.id = earliest.issue_id`,
          params: [JSON.stringify([...new Set(issueIds)])],
        },
  ]);
}

/** Drops GitHub cache rows from a previous pass. Does not touch Linear issues. */
export function pruneGithubPending(syncedAt: string): Statement {
  return {
    text: `DELETE FROM github_pending_issues WHERE synced_at IS DISTINCT FROM $1::timestamptz`,
    params: [syncedAt],
  };
}
