import { earliestPickup, resolveIssueAgent } from "./agents.ts";
import { historyNodeToEvents, historyPickupAt, labelsFromUnknown } from "./events.ts";
import { githubSearchUrl, parseGithubPending } from "./github.ts";
import { asArray, asRecord, bool, num, str, timestamp } from "./json.ts";
import { linksFromLinearIssue } from "./links.ts";
import { stampLinearSource, type LinearSourceStamp } from "./source-stamp.ts";
import {
  emptyChangeSet,
  type ChangeSet,
  type CommentWrite,
  type IssueWrite,
  type LabelRef,
  type LabelWrite,
  type PageInfo,
  type SyncCursor,
  type SyncExtra,
  type SyncPhase,
  type UserWrite,
} from "./types.ts";

export const LINEAR_GRAPHQL_URL = "https://api.linear.app/graphql";

/**
 * Linear personal API keys are the header value themselves.
 * Do not add `Bearer`. If a secret was stored with that prefix, strip it.
 */
export function linearApiKey(value: string | null | undefined): string {
  return (value ?? "").trim().replace(/^Bearer\s+/i, "");
}

export const INITIAL_CURSOR: SyncCursor = {
  phase: "teams",
  after: null,
  extras: [],
  githubPage: 1,
  githubStartedAt: null,
};

const NEXT_PHASE: Record<SyncPhase, SyncPhase> = {
  teams: "users",
  users: "projects",
  projects: "labels",
  labels: "cycles",
  cycles: "trashed",
  trashed: "issues",
  issues: "issue_extras",
  issue_extras: "github",
  github: "done",
  done: "done",
};

export const TEAMS_QUERY = `query SyncTeams($after: String) {
  teams(first: 50, after: $after) {
    nodes { id name key }
    pageInfo { hasNextPage endCursor }
  }
}`;

export const USERS_QUERY = `query SyncUsers($after: String) {
  users(first: 50, after: $after, includeDisabled: true) {
    nodes { id name displayName email active }
    pageInfo { hasNextPage endCursor }
  }
}`;

export const PROJECTS_QUERY = `query SyncProjects($after: String) {
  projects(first: 40, after: $after, includeArchived: true) {
    nodes {
      id name slugId description content state progress priority health startDate targetDate url updatedAt archivedAt trashed
      lead { id name }
      teams { nodes { id } }
      projectMilestones { nodes { id name description targetDate sortOrder } }
    }
    pageInfo { hasNextPage endCursor }
  }
}`;

export const LABELS_QUERY = `query SyncLabels($after: String) {
  issueLabels(first: 100, after: $after) {
    nodes { id name color isGroup parent { id } team { id } }
    pageInfo { hasNextPage endCursor }
  }
}`;

export const CYCLES_QUERY = `query SyncCycles($after: String) {
  cycles(first: 50, after: $after, includeArchived: true) {
    nodes { id name number startsAt endsAt completedAt team { id } }
    pageInfo { hasNextPage endCursor }
  }
}`;

const ISSUE_NODES = `
      id identifier title description url priority priorityLabel estimate sortOrder
      dueDate branchName trashed previousIdentifiers customerTicketCount integrationSourceType
      slaStartedAt slaMediumRiskAt slaHighRiskAt slaBreachesAt slaType reactionData
      createdAt updatedAt startedAt completedAt canceledAt archivedAt autoArchivedAt autoClosedAt addedToCycleAt
      state { id name type position color }
      team { id key name }
      project { id name }
      projectMilestone { id name }
      cycle { id name number startsAt endsAt completedAt }
      assignee { id name displayName email }
      creator { id name displayName email }
      delegate { id name displayName }
      parent { id identifier title }
      labels(first: 25) { nodes { id name parent { id name } } }
      subscribers(first: 20) { nodes { id name displayName } }
      reactions { id emoji user { id name } }
      children(first: 15) { nodes { id identifier title } }
      comments(first: 15, includeArchived: true) {
        nodes {
          id body url createdAt updatedAt
          user { id name displayName }
          reactions { id emoji user { id name } }
        }
        pageInfo { hasNextPage endCursor }
      }
      history(first: 20) {
        nodes {
          id createdAt updatedAt
          actor { id name }
          fromState { id name type }
          toState { id name type }
          fromTitle toTitle
          fromPriority toPriority
          fromEstimate toEstimate
          fromDueDate toDueDate
          fromAssignee { id name }
          toAssignee { id name }
          addedLabels { id name parent { id name } }
          removedLabels { id name parent { id name } }
          archived trashed updatedDescription
        }
        pageInfo { hasNextPage endCursor }
      }
      attachments(first: 20) {
        nodes { id title subtitle url sourceType metadata createdAt updatedAt }
      }
      relations(first: 15) { nodes { id type relatedIssue { id identifier } } }
      inverseRelations(first: 15) { nodes { id type issue { id identifier } } }
`;

export const ISSUES_QUERY = `query SyncIssues($after: String) {
  issues(first: 15, after: $after, includeArchived: true) {
    nodes { ${ISSUE_NODES} }
    pageInfo { hasNextPage endCursor }
  }
}`;

/**
 * Linear removed `IssueFilter.trashed`. Sending it returns HTTP 400.
 * Trash still arrives on webhooks (`data.trashed`) and issue history, so the
 * sync cursor skips this document instead of querying a filter that no longer exists.
 */
export const TRASHED_QUERY = `query SyncTrashed($after: String) {
  issues(first: 15, after: $after, includeArchived: true) {
    nodes { ${ISSUE_NODES} }
    pageInfo { hasNextPage endCursor }
  }
}`;

// DateComparator.gt takes DateTimeOrDuration, not DateTime. A DateTime variable is a GraphQL 400.
export const ISSUES_SINCE_QUERY = `query SyncIssuesSince($after: String, $since: DateTimeOrDuration!) {
  issues(first: 15, after: $after, includeArchived: true, filter: { updatedAt: { gt: $since } }) {
    nodes { ${ISSUE_NODES} }
    pageInfo { hasNextPage endCursor }
  }
}`;

export const ISSUE_COMMENTS_QUERY = `query SyncIssueComments($id: String!, $after: String) {
  issue(id: $id) {
    id
    comments(first: 50, after: $after, includeArchived: true) {
        nodes {
          id body url createdAt updatedAt
          user { id name displayName }
          reactions { id emoji user { id name } }
        }
      pageInfo { hasNextPage endCursor }
    }
  }
}`;

export const ISSUE_HISTORY_QUERY = `query SyncIssueHistory($id: String!, $after: String) {
  issue(id: $id) {
    id
    history(first: 50, after: $after) {
        nodes {
          id createdAt updatedAt
          actor { id name }
          fromState { id name type }
          toState { id name type }
          fromTitle toTitle
          fromPriority toPriority
          fromEstimate toEstimate
          fromDueDate toDueDate
          fromAssignee { id name }
          toAssignee { id name }
          addedLabels { id name parent { id name } }
          removedLabels { id name parent { id name } }
          archived trashed updatedDescription
        }
      pageInfo { hasNextPage endCursor }
    }
  }
}`;

export interface RateLimitSnapshot {
  requestRemaining: number | null;
  complexityRemaining: number | null;
  resetAtMs: number | null;
}

/** GraphQL failures are an `errors` array. A missing message falls back to the HTTP status. */
export function linearErrorMessage(body: unknown, status: number): string {
  const record = asRecord(body);
  const listed = str(asRecord(asArray(record?.errors)?.[0])?.message);
  const nested = str(asRecord(record?.errors)?.message);
  return listed ?? nested ?? `Linear HTTP ${status}`;
}

export function readRateLimit(headers: { get(name: string): string | null }): RateLimitSnapshot {
  const read = (name: string) => {
    const raw = headers.get(name);
    if (raw == null || raw.trim() === "") return null;
    const value = Number(raw);
    return Number.isFinite(value) ? value : null;
  };
  const reset = read("X-RateLimit-Requests-Reset") ?? read("X-RateLimit-Complexity-Reset") ?? read("X-RateLimit-Reset");
  return {
    requestRemaining: read("X-RateLimit-Requests-Remaining"),
    complexityRemaining: read("X-RateLimit-Complexity-Remaining"),
    resetAtMs: reset == null ? null : reset < 1e12 ? reset * 1000 : reset,
  };
}

/** Milliseconds to wait before another Linear call, or null when the budget is fine. */
export function pauseForLimit(limit: RateLimitSnapshot, now: number): number | null {
  const lowRequests = limit.requestRemaining != null && limit.requestRemaining <= 1;
  const lowComplexity = limit.complexityRemaining != null && limit.complexityRemaining < 400;
  if (!lowRequests && !lowComplexity) return null;
  if (limit.resetAtMs == null) return 60_000;
  return Math.max(0, limit.resetAtMs - now);
}

export interface HeaderBag {
  get(name: string): string | null;
}

export interface SyncSliceResult {
  cursor: SyncCursor;
  batches: ChangeSet[];
  requests: number;
  paused: boolean;
  pauseMs: number;
  done: boolean;
  githubStatus: "ok" | "skipped" | "not-run";
  error?: string;
}

interface StepRequest {
  kind: "linear" | "github";
  query?: string;
  variables?: Record<string, unknown>;
  url?: string;
}

function pageOf(connection: unknown): { nodes: unknown[]; page: PageInfo } {
  const record = asRecord(connection);
  const info = asRecord(record?.pageInfo);
  return {
    nodes: asArray(record?.nodes) ?? [],
    page: {
      hasNextPage: info?.hasNextPage === true,
      endCursor: typeof info?.endCursor === "string" ? info.endCursor : null,
    },
  };
}

function userWrite(record: Record<string, unknown> | null): UserWrite | null {
  const id = str(record?.id);
  if (!record || !id) return null;
  return {
    id,
    name: str(record.name),
    displayName: str(record.displayName) ?? str(record.name),
    email: str(record.email),
    active: bool(record.active),
    raw: record,
  };
}

function commentWrite(node: unknown, issueId: string | null): CommentWrite | null {
  const record = asRecord(node);
  const id = str(record?.id);
  if (!record || !id) return null;
  const user = asRecord(record.user);
  return {
    id,
    issueId: issueId ?? str(asRecord(record.issue)?.id) ?? str(record.issueId),
    body: typeof record.body === "string" ? record.body : null,
    userId: str(user?.id),
    userName: str(user?.displayName) ?? str(user?.name),
    url: str(record.url),
    createdAt: timestamp(record.createdAt),
    updatedAt: timestamp(record.updatedAt),
    deletedAt: null,
    raw: record,
  };
}

export function parseIssueNode(node: unknown, catalog: readonly LabelRef[]): {
  change: ChangeSet;
  extras: SyncExtra[];
} {
  const change = emptyChangeSet();
  const extras: SyncExtra[] = [];
  const record = asRecord(node);
  const id = str(record?.id);
  if (!record || !id) return { change, extras };

  const state = asRecord(record.state);
  const team = asRecord(record.team);
  const labels = labelsFromUnknown(asRecord(record.labels)?.nodes, catalog);
  const commentsConn = pageOf(record.comments);
  const historyConn = pageOf(record.history);
  const comments = commentsConn.nodes
    .map((item) => commentWrite(item, id))
    .filter((item): item is CommentWrite => item != null);
  const pickup = earliestPickup(comments.map((comment) => ({ body: comment.body ?? "", createdAt: comment.createdAt })));
  const historyPickup = historyPickupAt(historyConn.nodes, catalog);
  const pickedUpAt = [pickup?.pickedUpAt, historyPickup].filter((value): value is string => value != null).sort()[0] ?? null;
  const agent = resolveIssueAgent({
    labels,
    catalog,
    comments: comments.map((comment) => ({ body: comment.body ?? "", createdAt: comment.createdAt })),
  });
  const labelBlocked = labels.some((label) => {
    const name = label.name.toLowerCase();
    return name === "blocked" || name.startsWith("blocked:");
  });
  const inverse = asArray(asRecord(record.inverseRelations)?.nodes) ?? [];
  const relationBlocked = inverse.some((item) => str(asRecord(item)?.type) === "blocks");

  const issue: IssueWrite = {
    id,
    identifier: str(record.identifier),
    title: str(record.title),
    description: typeof record.description === "string" ? record.description : null,
    stateId: str(state?.id),
    stateName: str(state?.name),
    stateType: str(state?.type),
    priority: num(record.priority),
    estimate: num(record.estimate),
    projectId: str(asRecord(record.project)?.id),
    milestoneId: str(asRecord(record.projectMilestone)?.id),
    teamId: str(team?.id),
    cycleId: str(asRecord(record.cycle)?.id),
    assigneeId: str(asRecord(record.assignee)?.id),
    creatorId: str(asRecord(record.creator)?.id),
    agentLabelId: agent.agentLabelId,
    agentKey: agent.agentKey,
    agentKnown: true,
    fullSnapshot: true,
    url: str(record.url),
    createdAt: timestamp(record.createdAt),
    updatedAt: timestamp(record.updatedAt),
    startedAt: timestamp(record.startedAt),
    completedAt: timestamp(record.completedAt),
    canceledAt: timestamp(record.canceledAt),
    archivedAt: timestamp(record.archivedAt),
    pickedUpAt: pickedUpAt ?? agent.pickedUpAt,
    blocked: labelBlocked || relationBlocked,
    blockedKnown: true,
    labels: labels.filter((label) => label.name).map((label) => ({ id: label.id, name: label.name })),
    raw: record,
    dueDate: str(record.dueDate),
    parentId: str(asRecord(record.parent)?.id),
    scopeKey: str(team?.key),
    sla: {
      startedAt: record.slaStartedAt ?? null,
      mediumRiskAt: record.slaMediumRiskAt ?? null,
      highRiskAt: record.slaHighRiskAt ?? null,
      breachesAt: record.slaBreachesAt ?? null,
      type: record.slaType ?? null,
    },
    deletedAt: record.trashed === true ? (timestamp(record.updatedAt) ?? timestamp(record.archivedAt)) : null,
    touchDeleted: record.trashed === true,
  };
  change.issues.push(issue);
  const teamId = str(team?.id);
  if (teamId) change.teams.push({ id: teamId, key: str(team?.key), name: str(team?.name), raw: team });
  const assignee = userWrite(asRecord(record.assignee));
  const creator = userWrite(asRecord(record.creator));
  if (assignee) change.users.push(assignee);
  if (creator) change.users.push(creator);
  change.comments.push(...comments);
  for (const comment of comments) {
    if (!comment.createdAt) continue;
    change.events.push({
      issueId: id,
      eventType: "comment",
      occurredAt: comment.createdAt,
      actorId: comment.userId,
      actorName: comment.userName,
      source: "sync",
      externalId: `comment:${comment.id}`,
      payload: { commentId: comment.id, body: comment.body },
    });
  }
  for (const historyNode of historyConn.nodes) {
    change.events.push(...historyNodeToEvents(id, historyNode, catalog));
  }
  for (const attachmentNode of asArray(asRecord(record.attachments)?.nodes) ?? []) {
    const attachment = asRecord(attachmentNode);
    const attachmentId = str(attachment?.id);
    if (!attachment || !attachmentId) continue;
    change.attachments.push({
      id: attachmentId,
      issueId: id,
      title: str(attachment.title),
      subtitle: str(attachment.subtitle),
      url: str(attachment.url),
      sourceType: str(attachment.sourceType),
      metadata: attachment.metadata ?? {},
      createdAt: timestamp(attachment.createdAt),
      updatedAt: timestamp(attachment.updatedAt),
      deletedAt: null,
      raw: attachment,
    });
    change.events.push({
      issueId: id,
      eventType: "attachment",
      occurredAt: timestamp(attachment.createdAt) ?? issue.updatedAt ?? new Date(0).toISOString(),
      actorId: null,
      actorName: null,
      source: "sync",
      externalId: `attachment:${attachmentId}`,
      payload: { attachmentId, title: str(attachment.title), url: str(attachment.url) },
    });
  }
  pushRelations(change, id, record);
  const parentId = str(asRecord(record.parent)?.id);
  if (parentId) {
    change.relations.push({
      id: `${id}:parent:${parentId}`,
      issueId: id,
      relatedIssueId: parentId,
      type: "parent",
      direction: "outgoing",
      raw: record.parent,
    });
  }
  for (const child of asArray(asRecord(record.children)?.nodes) ?? []) {
    const childId = str(asRecord(child)?.id);
    if (!childId) continue;
    change.relations.push({
      id: `${id}:child:${childId}`,
      issueId: id,
      relatedIssueId: childId,
      type: "sub-issue",
      direction: "outgoing",
      raw: child,
    });
  }
  change.ticketLinks.push(
    ...linksFromLinearIssue({
      fromId: id,
      branchName: str(record.branchName),
      attachmentUrls: change.attachments.map((attachment) => attachment.url).filter((url): url is string => url != null),
    }),
  );
  if (commentsConn.page.hasNextPage && commentsConn.page.endCursor) {
    extras.push({ issueId: id, kind: "comments", after: commentsConn.page.endCursor });
  }
  if (historyConn.page.hasNextPage && historyConn.page.endCursor) {
    extras.push({ issueId: id, kind: "history", after: historyConn.page.endCursor });
  }
  return { change, extras };
}

function pushRelations(change: ChangeSet, issueId: string, record: Record<string, unknown>): void {
  for (const node of asArray(asRecord(record.relations)?.nodes) ?? []) {
    const relation = asRecord(node);
    const id = str(relation?.id);
    if (!relation || !id) continue;
    change.relations.push({
      id,
      issueId,
      relatedIssueId: str(asRecord(relation.relatedIssue)?.id),
      type: str(relation.type) ?? "related",
      direction: "outgoing",
      raw: relation,
    });
  }
  for (const node of asArray(asRecord(record.inverseRelations)?.nodes) ?? []) {
    const relation = asRecord(node);
    const id = str(relation?.id);
    if (!relation || !id) continue;
    change.relations.push({
      id: `${id}:inverse`,
      issueId,
      relatedIssueId: str(asRecord(relation.issue)?.id),
      type: str(relation.type) ?? "related",
      direction: "incoming",
      raw: relation,
    });
  }
}

function mergeBy<T>(into: T[], extra: T[], keyOf: (row: T) => string): void {
  const index = new Map<string, number>();
  into.forEach((row, position) => index.set(keyOf(row), position));
  for (const row of extra) {
    const key = keyOf(row);
    const existing = index.get(key);
    if (existing == null) {
      index.set(key, into.length);
      into.push(row);
    } else {
      into[existing] = row;
    }
  }
}

function mergeChange(into: ChangeSet, extra: ChangeSet): void {
  mergeBy(into.teams, extra.teams, (row) => row.id);
  mergeBy(into.users, extra.users, (row) => row.id);
  mergeBy(into.projects, extra.projects, (row) => row.id);
  mergeBy(into.milestones, extra.milestones, (row) => row.id);
  mergeBy(into.labels, extra.labels, (row) => row.id);
  mergeBy(into.cycles, extra.cycles, (row) => row.id);
  mergeBy(into.issues, extra.issues, (row) => row.id);
  mergeBy(into.comments, extra.comments, (row) => row.id);
  mergeBy(into.attachments, extra.attachments, (row) => row.id);
  mergeBy(into.projectUpdates, extra.projectUpdates, (row) => row.id);
  mergeBy(into.documents, extra.documents, (row) => row.id);
  mergeBy(into.events, extra.events, (row) => `${row.source}\0${row.externalId}`);
  mergeBy(into.relations, extra.relations, (row) => row.id);
  mergeBy(into.githubPending, extra.githubPending, (row) => `${row.repo}\0${row.number}`);
  mergeBy(into.ticketLinks, extra.ticketLinks, (row) => row.id);
}

function labelFromNode(node: unknown): LabelWrite | null {
  const record = asRecord(node);
  const id = str(record?.id);
  if (!record || !id) return null;
  return {
    id,
    name: str(record.name),
    color: str(record.color),
    parentId: str(asRecord(record.parent)?.id),
    isGroup: bool(record.isGroup) === true,
    teamId: str(asRecord(record.team)?.id),
    deletedAt: null,
    raw: record,
  };
}

export function parseLinearData(phase: SyncPhase, data: unknown, catalog: readonly LabelRef[]): {
  change: ChangeSet;
  page: PageInfo;
  extras: SyncExtra[];
} {
  const root = asRecord(data);
  const change = emptyChangeSet();
  const extras: SyncExtra[] = [];
  if (!root) return { change, page: { hasNextPage: false, endCursor: null }, extras };

  if (phase === "teams") {
    const conn = pageOf(root.teams);
    for (const node of conn.nodes) {
      const record = asRecord(node);
      const id = str(record?.id);
      if (!record || !id) continue;
      change.teams.push({ id, key: str(record.key), name: str(record.name), raw: record });
    }
    return { change, page: conn.page, extras };
  }
  if (phase === "users") {
    const conn = pageOf(root.users);
    for (const node of conn.nodes) {
      const user = userWrite(asRecord(node));
      if (user) change.users.push(user);
    }
    return { change, page: conn.page, extras };
  }
  if (phase === "projects") {
    const conn = pageOf(root.projects);
    for (const node of conn.nodes) {
      const record = asRecord(node);
      const id = str(record?.id);
      if (!record || !id) continue;
      const teamId = str(asRecord(asArray(asRecord(record.teams)?.nodes)?.[0])?.id);
      change.projects.push({
        id,
        name: str(record.name),
        slug: str(record.slugId),
        description: typeof record.description === "string" ? record.description : null,
        state: str(record.state),
        progress: num(record.progress),
        startDate: str(record.startDate),
        targetDate: str(record.targetDate),
        url: str(record.url),
        teamId,
        updatedAt: timestamp(record.updatedAt),
        archivedAt: timestamp(record.archivedAt),
        raw: record,
      });
      for (const milestoneNode of asArray(asRecord(record.projectMilestones)?.nodes) ?? []) {
        const milestone = asRecord(milestoneNode);
        const milestoneId = str(milestone?.id);
        if (!milestone || !milestoneId) continue;
        change.milestones.push({
          id: milestoneId,
          projectId: id,
          name: str(milestone.name),
          description: typeof milestone.description === "string" ? milestone.description : null,
          targetDate: str(milestone.targetDate),
          sortOrder: num(milestone.sortOrder),
          raw: milestone,
        });
      }
    }
    return { change, page: conn.page, extras };
  }
  if (phase === "labels") {
    const conn = pageOf(root.issueLabels);
    for (const node of conn.nodes) {
      const label = labelFromNode(node);
      if (label) change.labels.push(label);
    }
    return { change, page: conn.page, extras };
  }
  if (phase === "cycles") {
    const conn = pageOf(root.cycles);
    for (const node of conn.nodes) {
      const record = asRecord(node);
      const id = str(record?.id);
      if (!record || !id) continue;
      change.cycles.push({
        id,
        teamId: str(asRecord(record.team)?.id),
        name: str(record.name),
        number: num(record.number),
        startsAt: timestamp(record.startsAt),
        endsAt: timestamp(record.endsAt),
        completedAt: timestamp(record.completedAt),
        raw: record,
      });
    }
    return { change, page: conn.page, extras };
  }
  if (phase === "issues" || phase === "trashed") {
    const conn = pageOf(root.issues);
    for (const node of conn.nodes) {
      const parsed = parseIssueNode(node, catalog);
      mergeChange(change, parsed.change);
      extras.push(...parsed.extras);
    }
    return { change, page: conn.page, extras };
  }
  return { change, page: { hasNextPage: false, endCursor: null }, extras };
}

export function parseIssueExtra(
  kind: SyncExtra["kind"],
  data: unknown,
  issueId: string,
  catalog: readonly LabelRef[],
): { change: ChangeSet; page: PageInfo } {
  const issue = asRecord(asRecord(data)?.issue);
  const change = emptyChangeSet();
  if (!issue) return { change, page: { hasNextPage: false, endCursor: null } };
  if (kind === "comments") {
    const conn = pageOf(issue.comments);
    for (const node of conn.nodes) {
      const comment = commentWrite(node, issueId);
      if (!comment) continue;
      change.comments.push(comment);
      if (comment.createdAt) {
        change.events.push({
          issueId,
          eventType: "comment",
          occurredAt: comment.createdAt,
          actorId: comment.userId,
          actorName: comment.userName,
          source: "sync",
          externalId: `comment:${comment.id}`,
          payload: { commentId: comment.id, body: comment.body },
        });
      }
    }
    return { change, page: conn.page };
  }
  const conn = pageOf(issue.history);
  for (const node of conn.nodes) change.events.push(...historyNodeToEvents(issueId, node, catalog));
  return { change, page: conn.page };
}

function requestFor(cursor: SyncCursor, githubToken: string | null): StepRequest | null {
  if (cursor.phase === "done") return null;
  if (cursor.phase === "github") {
    if (!githubToken) return null;
    return { kind: "github", url: githubSearchUrl(cursor.githubPage) };
  }
  if (cursor.phase === "issue_extras") {
    const extra = cursor.extras[0];
    if (!extra) return null;
    return {
      kind: "linear",
      query: extra.kind === "comments" ? ISSUE_COMMENTS_QUERY : ISSUE_HISTORY_QUERY,
      variables: { id: extra.issueId, after: extra.after },
    };
  }
  const query = {
    teams: TEAMS_QUERY,
    users: USERS_QUERY,
    projects: PROJECTS_QUERY,
    labels: LABELS_QUERY,
    cycles: CYCLES_QUERY,
    issues: ISSUES_QUERY,
    trashed: TRASHED_QUERY,
  }[cursor.phase];
  return { kind: "linear", query, variables: { after: cursor.after } };
}

function advancePaged(cursor: SyncCursor, page: PageInfo, discovered: SyncExtra[]): SyncCursor {
  const extras = [...cursor.extras, ...discovered];
  if (page.hasNextPage && page.endCursor) {
    return { ...cursor, after: page.endCursor, extras };
  }
  const phase = NEXT_PHASE[cursor.phase];
  return {
    ...cursor,
    phase,
    after: null,
    extras,
    githubStartedAt: phase === "github" ? (cursor.githubStartedAt ?? new Date().toISOString()) : cursor.githubStartedAt,
  };
}

export async function runSyncSlice(options: {
  fetchImpl?: typeof fetch;
  apiKey: string;
  githubToken?: string | null;
  cursor: SyncCursor;
  catalog?: readonly LabelRef[];
  maxRequests?: number;
  now?: () => number;
  /** Set for a workspace other than the original. Omit it to keep `linear:IDENT` ids. */
  workspace?: LinearSourceStamp | null;
}): Promise<SyncSliceResult> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? Date.now;
  const maxRequests = options.maxRequests ?? 8;
  let cursor: SyncCursor = {
    ...options.cursor,
    extras: [...options.cursor.extras],
  };
  const catalog: LabelRef[] = [...(options.catalog ?? [])];
  const batches: ChangeSet[] = [];
  let requests = 0;
  let limit: RateLimitSnapshot | null = null;
  let githubStatus: SyncSliceResult["githubStatus"] = "not-run";

  const finish = (partial: Partial<SyncSliceResult> = {}): SyncSliceResult => {
    for (const batch of batches) stampLinearSource(batch, options.workspace);
    return {
      cursor,
      batches,
      requests,
      paused: false,
      pauseMs: 0,
      done: cursor.phase === "done",
      githubStatus,
      ...partial,
    };
  };

  while (cursor.phase !== "done" && requests < maxRequests) {
    if (cursor.phase === "trashed") {
      cursor = advancePaged(cursor, { hasNextPage: false, endCursor: null }, []);
      continue;
    }
    if (cursor.phase === "issue_extras" && cursor.extras.length === 0) {
      cursor = { ...cursor, phase: "github", githubStartedAt: cursor.githubStartedAt ?? new Date(now()).toISOString() };
      continue;
    }
    if (cursor.phase === "github" && !options.githubToken) {
      githubStatus = "skipped";
      cursor = { ...cursor, phase: "done" };
      break;
    }
    if (limit) {
      const waitMs = pauseForLimit(limit, now());
      if (waitMs != null) return finish({ paused: true, pauseMs: waitMs });
    }

    const step = requestFor(cursor, options.githubToken ?? null);
    if (!step) {
      cursor = { ...cursor, phase: "done" };
      break;
    }
    const cursorBefore = cursor;
    requests += 1;

    if (step.kind === "github") {
      const response = await fetchImpl(step.url ?? "", {
        signal: AbortSignal.timeout(15_000),
        headers: {
          accept: "application/vnd.github+json",
          authorization: `Bearer ${options.githubToken}`,
          "user-agent": "project-management",
          "x-github-api-version": "2022-11-28",
        },
      });
      if (response.status === 429 || response.status === 403) {
        const retry = Number(response.headers.get("Retry-After"));
        return finish({
          cursor: cursorBefore,
          paused: true,
          pauseMs: Number.isFinite(retry) && retry > 0 ? retry * 1000 : 60_000,
          requests,
        });
      }
      if (!response.ok) return finish({ cursor: cursorBefore, error: `GitHub HTTP ${response.status}` });
      const body: unknown = await response.json();
      const syncedAt = cursor.githubStartedAt ?? new Date(now()).toISOString();
      const parsed = parseGithubPending(body, syncedAt);
      const change = emptyChangeSet();
      change.githubPending = parsed.items;
      batches.push(change);
      const seen = cursor.githubPage * 100;
      if (seen < parsed.total && parsed.items.length > 0) {
        cursor = { ...cursor, githubPage: cursor.githubPage + 1, githubStartedAt: syncedAt };
      } else {
        githubStatus = "ok";
        cursor = { ...cursor, phase: "done", githubStartedAt: syncedAt };
      }
      continue;
    }

    const response = await fetchImpl(LINEAR_GRAPHQL_URL, {
      method: "POST", signal: AbortSignal.timeout(15_000),
      headers: {
        authorization: linearApiKey(options.apiKey),
        "content-type": "application/json",
      },
      body: JSON.stringify({ query: step.query, variables: step.variables }),
    });
    limit = readRateLimit(response.headers);
    if (response.status === 429) {
      const retry = Number(response.headers.get("Retry-After"));
      return finish({
        cursor: cursorBefore,
        paused: true,
        pauseMs: Number.isFinite(retry) && retry > 0 ? retry * 1000 : 60_000,
      });
    }
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      return finish({ cursor: cursorBefore, error: `Linear HTTP ${response.status}` });
    }
    const data = asRecord(body)?.data;
    if (!response.ok || data == null) {
      return finish({ cursor: cursorBefore, error: linearErrorMessage(body, response.status) });
    }

    if (cursor.phase === "issue_extras") {
      const extra = cursor.extras[0];
      if (!extra) continue;
      const parsed = parseIssueExtra(extra.kind, data, extra.issueId, catalog);
      batches.push(parsed.change);
      const rest = cursor.extras.slice(1);
      const extras = parsed.page.hasNextPage && parsed.page.endCursor
        ? [{ ...extra, after: parsed.page.endCursor }, ...rest]
        : rest;
      cursor = {
        ...cursor,
        phase: extras.length === 0 ? "github" : "issue_extras",
        extras,
        githubStartedAt:
          extras.length === 0 ? (cursor.githubStartedAt ?? new Date(now()).toISOString()) : cursor.githubStartedAt,
      };
      continue;
    }

    const parsed = parseLinearData(cursor.phase, data, catalog);
    batches.push(parsed.change);
    if (cursor.phase === "labels") {
      for (const label of parsed.change.labels) {
        catalog.push({
          id: label.id,
          name: label.name ?? "",
          parentId: label.parentId,
          isGroup: label.isGroup,
        });
      }
    }
    cursor = advancePaged(cursor, parsed.page, parsed.extras);
  }

  return finish();
}
