import { attributeAgent, isAgentLabelName, type IssueLabelInput } from "./agents.ts";
import { asArray, asRecord, bool, str, timestamp } from "./json.ts";
import type { EventWrite, LabelRef } from "./types.ts";

export interface Actor {
  id: string | null;
  name: string | null;
}

function event(
  issueId: string,
  eventType: string,
  occurredAt: string,
  actor: Actor,
  source: string,
  externalId: string,
  payload: unknown,
): EventWrite {
  return {
    issueId,
    eventType,
    occurredAt,
    actorId: actor.id,
    actorName: actor.name,
    source,
    externalId,
    payload,
  };
}

export function labelsFromUnknown(value: unknown, catalog: readonly LabelRef[]): IssueLabelInput[] {
  const list = asArray(value);
  if (!list) return [];
  const inputs: IssueLabelInput[] = [];
  for (const item of list) {
    if (typeof item === "string") {
      const known = catalog.find((label) => label.id === item);
      inputs.push({ id: item, name: known?.name ?? "", parentId: known?.parentId ?? null });
      continue;
    }
    const record = asRecord(item);
    const id = str(record?.id);
    if (!record || !id) continue;
    const parent = asRecord(record.parent);
    const known = catalog.find((label) => label.id === id);
    inputs.push({
      id,
      name: str(record.name) ?? known?.name ?? "",
      parentId: str(parent?.id) ?? known?.parentId ?? null,
    });
  }
  return inputs;
}

export function sameIdSet(left: readonly { id: string }[], right: readonly { id: string }[]): boolean {
  if (left.length !== right.length) return false;
  const ids = new Set(left.map((item) => item.id));
  return right.every((item) => ids.has(item.id));
}

export function diffIssueEvents(input: {
  issueId: string;
  occurredAt: string;
  actor: Actor;
  source: string;
  externalPrefix: string;
  nextLabels: readonly IssueLabelInput[];
  previousLabels: readonly IssueLabelInput[] | null;
  previousStateId: string | null;
  nextStateId: string | null;
  previousStateName: string | null;
  nextStateName: string | null;
  previousStateType: string | null;
  nextStateType: string | null;
  previousTitle: string | null;
  nextTitle: string | null;
  titleChanged: boolean;
  previousPriority: number | null;
  nextPriority: number | null;
  priorityChanged: boolean;
  catalog: readonly LabelRef[];
}): EventWrite[] {
  const events: EventWrite[] = [];
  const { actor, occurredAt, issueId, source } = input;
  if (input.previousStateId !== input.nextStateId && (input.previousStateId || input.nextStateId)) {
    events.push(
      event(issueId, "state_changed", occurredAt, actor, source, `${input.externalPrefix}:state`, {
        from: { id: input.previousStateId, name: input.previousStateName, type: input.previousStateType },
        to: { id: input.nextStateId, name: input.nextStateName, type: input.nextStateType },
      }),
    );
  }
  if (input.titleChanged) {
    events.push(
      event(issueId, "title_changed", occurredAt, actor, source, `${input.externalPrefix}:title`, {
        from: input.previousTitle,
        to: input.nextTitle,
      }),
    );
  }
  if (input.priorityChanged) {
    events.push(
      event(issueId, "priority_changed", occurredAt, actor, source, `${input.externalPrefix}:priority`, {
        from: input.previousPriority,
        to: input.nextPriority,
      }),
    );
  }
  if (input.previousLabels && !sameIdSet(input.previousLabels, input.nextLabels)) {
    const previousIds = new Set(input.previousLabels.map((label) => label.id));
    const nextIds = new Set(input.nextLabels.map((label) => label.id));
    const added = input.nextLabels.filter((label) => !previousIds.has(label.id));
    const removed = input.previousLabels.filter((label) => !nextIds.has(label.id));
    events.push(
      event(issueId, "labels_changed", occurredAt, actor, source, `${input.externalPrefix}:labels`, {
        added: added.map((label) => ({ id: label.id, name: label.name })),
        removed: removed.map((label) => ({ id: label.id, name: label.name })),
      }),
    );
    const before = attributeAgent(input.previousLabels, input.catalog);
    const after = attributeAgent(input.nextLabels, input.catalog);
    if (before.agentKey !== after.agentKey) {
      events.push(
        event(issueId, "agent_changed", occurredAt, actor, source, `${input.externalPrefix}:agent`, {
          from: before.agentKey,
          to: after.agentKey,
          fromLabelId: before.agentLabelId,
          toLabelId: after.agentLabelId,
        }),
      );
    }
  }
  return events;
}

export function historyNodeToEvents(
  issueId: string,
  node: unknown,
  catalog: readonly LabelRef[],
): EventWrite[] {
  const record = asRecord(node);
  const id = str(record?.id);
  const occurredAt = timestamp(record?.createdAt);
  if (!record || !id || !occurredAt) return [];
  const actorRecord = asRecord(record.actor);
  const actor: Actor = { id: str(actorRecord?.id), name: str(actorRecord?.name) };
  const fromState = asRecord(record.fromState);
  const toState = asRecord(record.toState);
  const added = labelsFromUnknown(record.addedLabels, catalog);
  const removed = labelsFromUnknown(record.removedLabels, catalog);
  const events: EventWrite[] = [];

  if (toState || fromState) {
    events.push(
      event(issueId, "state_changed", occurredAt, actor, "history", `history:${id}:state`, {
        from: fromState
          ? { id: str(fromState.id), name: str(fromState.name), type: str(fromState.type) }
          : null,
        to: toState ? { id: str(toState.id), name: str(toState.name), type: str(toState.type) } : null,
      }),
    );
  }
  if (str(record.fromTitle) || str(record.toTitle)) {
    events.push(
      event(issueId, "title_changed", occurredAt, actor, "history", `history:${id}:title`, {
        from: str(record.fromTitle),
        to: str(record.toTitle),
      }),
    );
  }
  if (added.length > 0 || removed.length > 0) {
    events.push(
      event(issueId, "labels_changed", occurredAt, actor, "history", `history:${id}:labels`, {
        added: added.map((label) => ({ id: label.id, name: label.name })),
        removed: removed.map((label) => ({ id: label.id, name: label.name })),
      }),
    );
    const agentAdded = added.filter((label) => isAgentLabelName(label.name));
    const agentRemoved = removed.filter((label) => isAgentLabelName(label.name));
    if (agentAdded.length > 0 || agentRemoved.length > 0) {
      const next = agentAdded[agentAdded.length - 1];
      const previous = agentRemoved[agentRemoved.length - 1];
      events.push(
        event(issueId, "agent_changed", occurredAt, actor, "history", `history:${id}:agent`, {
          from: previous ? attributeAgent([previous], catalog).agentKey : null,
          to: next ? attributeAgent([next], catalog).agentKey : null,
          fromLabelId: previous?.id ?? null,
          toLabelId: next?.id ?? null,
        }),
      );
    }
  }
  if (record.updatedDescription === true) {
    events.push(
      event(issueId, "description_changed", occurredAt, actor, "history", `history:${id}:description`, {
        updatedDescription: true,
      }),
    );
  }
  const archived = bool(record.archived);
  if (archived != null) {
    events.push(
      event(issueId, archived ? "archived" : "unarchived", occurredAt, actor, "history", `history:${id}:archived`, {
        archived,
      }),
    );
  }
  const trashed = bool(record.trashed);
  if (trashed != null) {
    events.push(
      event(issueId, trashed ? "deleted" : "restored", occurredAt, actor, "history", `history:${id}:trashed`, {
        trashed,
      }),
    );
  }
  return events;
}

/** Earliest history row that assigned an agent label, used as a pickup time. */
export function historyPickupAt(nodes: readonly unknown[], catalog: readonly LabelRef[]): string | null {
  const times: string[] = [];
  for (const node of nodes) {
    const record = asRecord(node);
    const occurredAt = timestamp(record?.createdAt);
    if (!record || !occurredAt) continue;
    const added = labelsFromUnknown(record.addedLabels, catalog);
    if (added.some((label) => isAgentLabelName(label.name))) times.push(occurredAt);
  }
  times.sort();
  return times[0] ?? null;
}
