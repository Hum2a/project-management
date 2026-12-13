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
    touch_deleted boolean, blocked_known boolean
  )
)
INSERT INTO issues (
  id, identifier, title, description, state_id, state_name, state_type,
  priority, estimate, project_id, milestone_id, team_id, cycle_id,
  assignee_id, creator_id, agent_label_id, agent_key, url,
  created_at, updated_at, started_at, completed_at, canceled_at, archived_at,
  deleted_at, picked_up_at, blocked, labels, raw
)
SELECT
  id, identifier, title, description, state_id, state_name, state_type,
  priority, estimate, project_id, milestone_id, team_id, cycle_id,
  assignee_id, creator_id, agent_label_id, agent_key, url,
  created_at, updated_at, started_at, completed_at, canceled_at, archived_at,
  deleted_at, picked_up_at, COALESCE(blocked, false),
  COALESCE(labels, '[]'::jsonb), COALESCE(raw, '{}'::jsonb)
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
  raw = CASE WHEN EXCLUDED.raw = '{}'::jsonb THEN issues.raw ELSE EXCLUDED.raw END,
  synced_at = now()`;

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
  };
}

function teamRow(team: TeamWrite) {
  return { id: team.id, key: team.key, name: team.name, raw: team.raw ?? {} };
}

function userRow(user: UserWrite) {
  return {
    id: user.id,
    name: user.name,
    display_name: user.displayName,
    email: user.email,
    active: user.active,
    raw: user.raw ?? {},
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

function githubRow(item: GithubPendingWrite) {
  return {
    repo: item.repo,
    number: item.number,
    title: item.title,
    url: item.url,
    state: item.state,
    updated_at: item.updatedAt,
    synced_at: item.syncedAt,
  };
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
      `INSERT INTO teams (id, key, name, raw)
       SELECT id, key, name, COALESCE(raw, '{}'::jsonb)
       FROM jsonb_to_recordset($1::jsonb) AS x(id text, key text, name text, raw jsonb)
       ON CONFLICT (id) DO UPDATE SET key = EXCLUDED.key, name = EXCLUDED.name, raw = EXCLUDED.raw, synced_at = now()`,
      change.teams.map(teamRow),
      ["id"],
    ),
    jsonStatement(
      `INSERT INTO users (id, name, display_name, email, active, raw)
       SELECT id, name, display_name, email, active, COALESCE(raw, '{}'::jsonb)
       FROM jsonb_to_recordset($1::jsonb) AS x(id text, name text, display_name text, email text, active boolean, raw jsonb)
       ON CONFLICT (id) DO UPDATE SET
         name = COALESCE(EXCLUDED.name, users.name),
         display_name = COALESCE(EXCLUDED.display_name, users.display_name),
         email = COALESCE(EXCLUDED.email, users.email),
         active = COALESCE(EXCLUDED.active, users.active),
         raw = EXCLUDED.raw,
         synced_at = now()`,
      change.users.map(userRow),
      ["id"],
    ),
    jsonStatement(
      `INSERT INTO projects (id, name, slug, description, state, progress, start_date, target_date, url, team_id, updated_at, archived_at, raw)
       SELECT id, name, slug, description, state, progress, start_date, target_date, url, team_id, updated_at, archived_at, COALESCE(raw, '{}'::jsonb)
       FROM jsonb_to_recordset($1::jsonb) AS x(id text, name text, slug text, description text, state text, progress double precision, start_date text, target_date text, url text, team_id text, updated_at timestamptz, archived_at timestamptz, raw jsonb)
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
      `INSERT INTO labels (id, name, color, parent_id, is_group, team_id, deleted_at, raw)
       SELECT id, name, color, parent_id, COALESCE(is_group, false), team_id, deleted_at, COALESCE(raw, '{}'::jsonb)
       FROM jsonb_to_recordset($1::jsonb) AS x(id text, name text, color text, parent_id text, is_group boolean, team_id text, deleted_at timestamptz, raw jsonb)
       ON CONFLICT (id) DO UPDATE SET
         name = COALESCE(EXCLUDED.name, labels.name),
         color = COALESCE(EXCLUDED.color, labels.color),
         parent_id = COALESCE(EXCLUDED.parent_id, labels.parent_id),
         is_group = EXCLUDED.is_group,
         team_id = COALESCE(EXCLUDED.team_id, labels.team_id),
         deleted_at = EXCLUDED.deleted_at,
         raw = EXCLUDED.raw,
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
      `INSERT INTO comments (id, issue_id, body, user_id, user_name, url, created_at, updated_at, deleted_at, raw)
       SELECT id, issue_id, body, user_id, user_name, url, created_at, updated_at, deleted_at, COALESCE(raw, '{}'::jsonb)
       FROM jsonb_to_recordset($1::jsonb) AS x(id text, issue_id text, body text, user_id text, user_name text, url text, created_at timestamptz, updated_at timestamptz, deleted_at timestamptz, raw jsonb)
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
      `INSERT INTO issue_events (issue_id, event_type, occurred_at, actor_id, actor_name, source, external_id, payload)
       SELECT issue_id, event_type, occurred_at, actor_id, actor_name, source, external_id, COALESCE(payload, '{}'::jsonb)
       FROM jsonb_to_recordset($1::jsonb) AS x(issue_id text, event_type text, occurred_at timestamptz, actor_id text, actor_name text, source text, external_id text, payload jsonb)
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
      `INSERT INTO github_pending_issues (repo, number, title, url, state, updated_at, synced_at)
       SELECT repo, number, title, url, state, updated_at, synced_at
       FROM jsonb_to_recordset($1::jsonb) AS x(repo text, number int, title text, url text, state text, updated_at timestamptz, synced_at timestamptz)
       ON CONFLICT (repo, number) DO UPDATE SET
         title = EXCLUDED.title,
         url = EXCLUDED.url,
         state = EXCLUDED.state,
         updated_at = EXCLUDED.updated_at,
         synced_at = EXCLUDED.synced_at`,
      change.githubPending.map(githubRow),
      ["repo", "number"],
    ),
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
