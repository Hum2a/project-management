import { earliestPickup, resolveIssueAgent, type IssueLabelInput } from "./agents.ts";
import { stampLinearSource, type LinearSourceStamp } from "./source-stamp.ts";
import { diffIssueEvents, labelsFromUnknown } from "./events.ts";
import { asArray, asRecord, bool, num, str, timestamp } from "./json.ts";
import {
  emptyChangeSet,
  type ChangeSet,
  type CommentWrite,
  type IssueWrite,
  type LabelRef,
  type UserWrite,
} from "./types.ts";

export interface Actor {
  id: string | null;
  name: string | null;
  email: string | null;
}

export class WebhookParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WebhookParseError";
  }
}

export interface ParsedWebhook {
  webhookId: string;
  type: string;
  action: string;
  occurredAt: string;
  actor: Actor;
  change: ChangeSet;
}

/** One stored webhook_receipts row. `id` is the delivery, not the webhook. */
export interface WebhookReceipt {
  id: string;
  webhookId: string | null;
  applied: boolean;
}

async function sha256Hex(message: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(message));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * Idempotency key for one Linear delivery. Prefer the Linear-Delivery header.
 * When it is missing, hash the raw body so two different payloads still apply
 * and an exact replay still collides.
 */
/** Replaying a receipt that already applied is a no-op. */
export function receiptReplayAction(applied: boolean): "noop" | "apply" {
  return applied ? "noop" : "apply";
}

export async function webhookReceiptId(
  deliveryHeader: string | null | undefined,
  rawBody: string,
): Promise<string> {
  const header = deliveryHeader?.trim() ?? "";
  if (header.length > 0) return header;
  return sha256Hex(rawBody);
}

/**
 * Mirrors INSERT ... ON CONFLICT (id) DO NOTHING, then skip only when that row
 * is already applied. A crash before `applied` flips leaves the row retriable.
 */
export function claimWebhookReceipt(
  receipts: Map<string, WebhookReceipt>,
  id: string,
  webhookId: string | null,
): { apply: boolean; duplicate: boolean } {
  const existing = receipts.get(id);
  if (!existing) {
    receipts.set(id, { id, webhookId, applied: false });
    return { apply: true, duplicate: false };
  }
  if (existing.applied) return { apply: false, duplicate: true };
  return { apply: true, duplicate: false };
}

export function markWebhookReceiptApplied(receipts: Map<string, WebhookReceipt>, id: string): void {
  const existing = receipts.get(id);
  if (existing) existing.applied = true;
}

const HANDLED = new Set([
  "Issue",
  "Comment",
  "IssueLabel",
  "Project",
  "ProjectUpdate",
  "Cycle",
  "Attachment",
  "IssueAttachment",
  "Document",
]);

function actorFrom(body: Record<string, unknown>): Actor {
  const actor = asRecord(body.actor);
  return {
    id: str(actor?.id),
    name: str(actor?.name),
    email: str(actor?.email),
  };
}

function userFrom(record: Record<string, unknown> | null, fallbackId: string | null): UserWrite | null {
  const id = str(record?.id) ?? fallbackId;
  if (!id) return null;
  return {
    id,
    name: str(record?.name),
    displayName: str(record?.displayName) ?? str(record?.name),
    email: str(record?.email),
    active: bool(record?.active),
    raw: record ?? { id },
  };
}

function nestedId(data: Record<string, unknown>, key: string): string | null {
  return str(asRecord(data[key])?.id) ?? str(data[`${key}Id`]);
}

function issueLabels(data: Record<string, unknown>, catalog: readonly LabelRef[]): IssueLabelInput[] {
  if ("labels" in data) return labelsFromUnknown(data.labels, catalog);
  if ("labelIds" in data) return labelsFromUnknown(data.labelIds, catalog);
  return [];
}

function blankIssue(id: string): IssueWrite {
  return {
    id,
    identifier: null,
    title: null,
    description: null,
    stateId: null,
    stateName: null,
    stateType: null,
    priority: null,
    estimate: null,
    projectId: null,
    milestoneId: null,
    teamId: null,
    cycleId: null,
    assigneeId: null,
    creatorId: null,
    agentLabelId: null,
    agentKey: null,
    agentKnown: false,
    fullSnapshot: false,
    url: null,
    createdAt: null,
    updatedAt: null,
    startedAt: null,
    completedAt: null,
    canceledAt: null,
    archivedAt: null,
    deletedAt: null,
    touchDeleted: false,
    pickedUpAt: null,
    blocked: false,
    blockedKnown: false,
    labels: [],
    raw: {},
  };
}

function applyIssue(
  change: ChangeSet,
  data: Record<string, unknown>,
  action: string,
  occurredAt: string,
  actor: Actor,
  webhookId: string,
  catalog: readonly LabelRef[],
  updatedFrom: Record<string, unknown> | null,
): void {
  const id = str(data.id);
  if (!id) return;
  const state = asRecord(data.state);
  const team = asRecord(data.team);
  const labels = issueLabels(data, catalog);
  const agentKnown = "labels" in data || "labelIds" in data;
  const fullSnapshot = "title" in data || "identifier" in data || action !== "remove";
  const agent = agentKnown
    ? resolveIssueAgent({ labels, catalog })
    : { agentKey: null, agentLabelId: null, source: null, pickedUpAt: null };
  const removed = action === "remove";
  const trashed = bool(data.trashed);
  const issue = blankIssue(id);
  issue.identifier =
    str(data.identifier) ??
    (str(team?.key) && num(data.number) != null ? `${str(team?.key)}-${num(data.number)}` : null);
  issue.title = str(data.title);
  issue.description = typeof data.description === "string" ? data.description : null;
  issue.stateId = str(state?.id) ?? str(data.stateId);
  issue.stateName = str(state?.name);
  issue.stateType = str(state?.type);
  issue.priority = num(data.priority);
  issue.estimate = num(data.estimate);
  issue.projectId = nestedId(data, "project");
  issue.milestoneId = nestedId(data, "projectMilestone") ?? str(data.projectMilestoneId);
  issue.teamId = str(team?.id) ?? str(data.teamId);
  issue.cycleId = nestedId(data, "cycle");
  issue.assigneeId = nestedId(data, "assignee");
  issue.creatorId = nestedId(data, "creator");
  issue.agentKnown = agentKnown;
  issue.agentKey = agent.agentKey;
  issue.agentLabelId = agent.agentLabelId;
  issue.fullSnapshot = fullSnapshot;
  issue.url = str(data.url);
  issue.createdAt = timestamp(data.createdAt);
  issue.updatedAt = timestamp(data.updatedAt) ?? occurredAt;
  issue.startedAt = timestamp(data.startedAt);
  issue.completedAt = timestamp(data.completedAt);
  issue.canceledAt = timestamp(data.canceledAt);
  issue.archivedAt = timestamp(data.archivedAt);
  issue.touchDeleted = removed || trashed != null;
  issue.deletedAt = removed || trashed === true ? (timestamp(data.updatedAt) ?? occurredAt) : null;
  const labelBlocked = labels.some((label) => {
    const name = label.name.toLowerCase();
    return name === "blocked" || name.startsWith("blocked:");
  });
  issue.blocked = labelBlocked;
  issue.blockedKnown = labelBlocked;
  issue.labels = labels
    .filter((label) => label.name.length > 0)
    .map((label) => ({ id: label.id, name: label.name }));
  issue.raw = data;
  change.issues.push(issue);

  const teamId = str(team?.id);
  if (teamId) {
    change.teams.push({ id: teamId, key: str(team?.key), name: str(team?.name), raw: team });
  }
  const assignee = userFrom(asRecord(data.assignee), issue.assigneeId);
  const creator = userFrom(asRecord(data.creator), issue.creatorId);
  if (assignee) change.users.push(assignee);
  if (creator && creator.id !== assignee?.id) change.users.push(creator);

  const actorRef = { id: actor.id, name: actor.name };
  if (action === "create") {
    change.events.push({
      issueId: id,
      eventType: "created",
      occurredAt: issue.createdAt ?? occurredAt,
      actorId: actor.id,
      actorName: actor.name,
      source: "webhook",
      externalId: `${webhookId}:created`,
      payload: { identifier: issue.identifier, title: issue.title },
    });
  } else if (removed) {
    change.events.push({
      issueId: id,
      eventType: "deleted",
      occurredAt,
      actorId: actor.id,
      actorName: actor.name,
      source: "webhook",
      externalId: `${webhookId}:deleted`,
      payload: { deleted: true },
    });
  } else {
    const previousLabels = updatedFrom && ("labelIds" in updatedFrom || "labels" in updatedFrom)
      ? labelsFromUnknown(updatedFrom.labels ?? updatedFrom.labelIds, catalog)
      : null;
    const stateChanged = updatedFrom != null && "stateId" in updatedFrom;
    change.events.push(
      ...diffIssueEvents({
        issueId: id,
        occurredAt,
        actor: actorRef,
        source: "webhook",
        externalPrefix: webhookId,
        nextLabels: labels,
        previousLabels,
        previousStateId: stateChanged ? str(updatedFrom?.stateId) : issue.stateId,
        nextStateId: issue.stateId,
        previousStateName: null,
        nextStateName: issue.stateName,
        previousStateType: null,
        nextStateType: issue.stateType,
        previousTitle: str(updatedFrom?.title),
        nextTitle: issue.title,
        titleChanged: updatedFrom != null && "title" in updatedFrom,
        previousPriority: num(updatedFrom?.priority),
        nextPriority: issue.priority,
        priorityChanged: updatedFrom != null && "priority" in updatedFrom,
        catalog,
      }),
    );
    if (updatedFrom && typeof updatedFrom.description === "string") {
      change.events.push({
        issueId: id,
        eventType: "description_changed",
        occurredAt,
        actorId: actor.id,
        actorName: actor.name,
        source: "webhook",
        externalId: `${webhookId}:description`,
        payload: { from: updatedFrom.description, to: issue.description },
      });
    }
    if (change.events.every((item) => !item.externalId.startsWith(webhookId))) {
      change.events.push({
        issueId: id,
        eventType: "updated",
        occurredAt,
        actorId: actor.id,
        actorName: actor.name,
        source: "webhook",
        externalId: `${webhookId}:updated`,
        payload: { title: issue.title },
      });
    }
  }
}

function applyComment(
  change: ChangeSet,
  data: Record<string, unknown>,
  action: string,
  occurredAt: string,
  actor: Actor,
  webhookId: string,
): void {
  const id = str(data.id);
  if (!id) return;
  const user = asRecord(data.user);
  const removed = action === "remove";
  const comment: CommentWrite = {
    id,
    issueId: str(data.issueId) ?? str(asRecord(data.issue)?.id),
    body: typeof data.body === "string" ? data.body : null,
    userId: str(user?.id) ?? str(data.userId),
    userName: str(user?.name) ?? str(user?.displayName) ?? actor.name,
    url: str(data.url),
    createdAt: timestamp(data.createdAt),
    updatedAt: timestamp(data.updatedAt) ?? occurredAt,
    deletedAt: removed ? occurredAt : null,
    raw: data,
  };
  change.comments.push(comment);
  const written = userFrom(user, comment.userId);
  if (written) change.users.push(written);
  if (comment.issueId) {
    const pickup = comment.body && comment.createdAt && !removed
      ? earliestPickup([{ body: comment.body, createdAt: comment.createdAt }])
      : null;
    if (pickup) {
      const existing = change.issues.find((issue) => issue.id === comment.issueId);
      if (existing) {
        existing.pickedUpAt = existing.pickedUpAt ?? pickup.pickedUpAt;
        if (!existing.agentKey) {
          existing.agentKey = pickup.agentKey;
          existing.agentKnown = true;
        }
      }
    }
    change.events.push({
      issueId: comment.issueId,
      eventType: removed ? "comment_removed" : action === "create" ? "comment" : "comment_updated",
      occurredAt: comment.createdAt ?? occurredAt,
      actorId: comment.userId ?? actor.id,
      actorName: comment.userName ?? actor.name,
      source: "webhook",
      externalId: `${webhookId}:comment`,
      payload: { commentId: id, body: comment.body, pickedUp: pickup?.agentKey ?? null },
    });
  }
}

export function parseWebhook(
  body: unknown,
  catalog: readonly LabelRef[] = [],
  workspace?: LinearSourceStamp | null,
): ParsedWebhook {
  const record = asRecord(body);
  if (!record) throw new WebhookParseError("Webhook body must be a JSON object");
  const data = asRecord(record.data);
  if (!data) throw new WebhookParseError("Webhook data is missing");
  const type = str(record.type) ?? "Unknown";
  const action = str(record.action) ?? "update";
  const webhookId = str(record.webhookId) ?? str(record.deliveryId);
  if (!webhookId) throw new WebhookParseError("Webhook id is missing");
  const actor = actorFrom(record);
  const occurredAt =
    timestamp(data.updatedAt) ?? timestamp(data.createdAt) ?? timestamp(record.createdAt) ?? new Date(0).toISOString();
  const change = emptyChangeSet();

  if (type === "Issue") {
    applyIssue(
      change,
      data,
      action,
      occurredAt,
      actor,
      webhookId,
      catalog,
      asRecord(record.updatedFrom) ?? asRecord(data.updatedFrom),
    );
  }
  else if (type === "Comment") applyComment(change, data, action, occurredAt, actor, webhookId);
  else if (type === "IssueLabel") {
    const id = str(data.id);
    if (id) {
      change.labels.push({
        id,
        name: str(data.name),
        color: str(data.color),
        parentId: str(data.parentId) ?? str(asRecord(data.parent)?.id),
        isGroup: bool(data.isGroup) === true,
        teamId: str(data.teamId) ?? str(asRecord(data.team)?.id),
        deletedAt: action === "remove" ? occurredAt : null,
        raw: data,
      });
    }
  } else if (type === "Project") {
    const id = str(data.id);
    if (id) {
      change.projects.push({
        id,
        name: str(data.name),
        slug: str(data.slugId) ?? str(data.slug),
        description: typeof data.description === "string" ? data.description : null,
        state: str(data.state),
        progress: num(data.progress),
        startDate: str(data.startDate),
        targetDate: str(data.targetDate),
        url: str(data.url),
        teamId: str(data.teamId) ?? str(asRecord(asArray(asRecord(data.teams)?.nodes)?.[0])?.id),
        updatedAt: timestamp(data.updatedAt),
        archivedAt: timestamp(data.archivedAt),
        raw: data,
      });
    }
  } else if (type === "ProjectUpdate") {
    const id = str(data.id);
    if (id) {
      change.projectUpdates.push({
        id,
        projectId: str(data.projectId) ?? str(asRecord(data.project)?.id),
        body: typeof data.body === "string" ? data.body : null,
        health: str(data.health),
        userId: str(data.userId) ?? str(asRecord(data.user)?.id),
        url: str(data.url),
        createdAt: timestamp(data.createdAt),
        updatedAt: timestamp(data.updatedAt),
        deletedAt: action === "remove" ? occurredAt : null,
        raw: data,
      });
    }
  } else if (type === "Cycle") {
    const id = str(data.id);
    if (id) {
      change.cycles.push({
        id,
        teamId: str(data.teamId) ?? str(asRecord(data.team)?.id),
        name: str(data.name),
        number: num(data.number),
        startsAt: timestamp(data.startsAt),
        endsAt: timestamp(data.endsAt),
        completedAt: timestamp(data.completedAt),
        raw: data,
      });
    }
  } else if (type === "Attachment" || type === "IssueAttachment") {
    const id = str(data.id);
    if (id) {
      const issueId = str(data.issueId) ?? str(asRecord(data.issue)?.id);
      change.attachments.push({
        id,
        issueId,
        title: str(data.title),
        subtitle: str(data.subtitle),
        url: str(data.url),
        sourceType: str(data.sourceType) ?? str(data.source),
        metadata: data.metadata ?? {},
        createdAt: timestamp(data.createdAt),
        updatedAt: timestamp(data.updatedAt),
        deletedAt: action === "remove" ? occurredAt : null,
        raw: data,
      });
      if (issueId) {
        change.events.push({
          issueId,
          eventType: action === "remove" ? "attachment_removed" : "attachment",
          occurredAt,
          actorId: actor.id,
          actorName: actor.name,
          source: "webhook",
          externalId: `${webhookId}:attachment`,
          payload: { attachmentId: id, title: str(data.title), url: str(data.url) },
        });
      }
    }
  } else if (type === "Document") {
    const id = str(data.id);
    if (id) {
      change.documents.push({
        id,
        title: str(data.title),
        content: typeof data.content === "string" ? data.content : null,
        projectId: str(data.projectId) ?? str(asRecord(data.project)?.id),
        creatorId: str(data.creatorId) ?? str(asRecord(data.creator)?.id),
        url: str(data.url),
        updatedAt: timestamp(data.updatedAt),
        archivedAt: timestamp(data.archivedAt),
        deletedAt: action === "remove" ? occurredAt : null,
        raw: data,
      });
    }
  } else if (!HANDLED.has(type)) {
    // Signed and fresh, but not one of the entities we archive. The receipt
    // is still stored by the worker so Linear stops retrying.
  }

  return { webhookId, type, action, occurredAt, actor, change: stampLinearSource(change, workspace) };
}
