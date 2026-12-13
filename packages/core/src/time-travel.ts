import { canonicalAgentKey } from "./agents.ts";

/** Issue row fields used to rebuild a past moment. */
export interface TravelIssue {
  id: string;
  createdAt: string | null;
  startedAt: string | null;
  completedAt: string | null;
  canceledAt: string | null;
  deletedAt: string | null;
  archivedAt: string | null;
  stateType: string | null;
  stateName: string | null;
  agentKey: string | null;
}

/** One append-only issue_events row. */
export interface TravelEvent {
  issueId: string;
  eventType: string;
  occurredAt: string;
  payload: unknown;
}

export interface IssueAtTime {
  id: string;
  /** Created by this moment and not deleted yet. */
  present: boolean;
  /** Created by this moment, including issues deleted again later. */
  existed: boolean;
  stateType: string | null;
  stateName: string | null;
  agentKey: string | null;
  archived: boolean;
  /** True when state or agent was inferred because the log does not cover it. */
  approximate: boolean;
}

export interface WorkspaceAtTime {
  at: string;
  historyStartsAt: string | null;
  beforeHistory: boolean;
  approximate: boolean;
  issues: IssueAtTime[];
}

export interface HistoryTotals {
  created: number;
  completed: number;
  inFlight: number;
  inProgress: number;
  inReview: number;
  canceled: number;
  archived: number;
  deleted: number;
}

export interface AgentAtTime {
  agentKey: string;
  done: number;
  wip: number;
}

export interface CompletionEvent {
  at: string;
  issueId: string;
  agentKey: string | null;
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function str(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function atOrBefore(iso: string | null, at: string): boolean {
  return Boolean(iso && iso <= at);
}

function stateSide(payload: unknown, key: "from" | "to"): { type: string | null; name: string | null } | null {
  const body = record(payload);
  if (!body || !(key in body)) return null;
  const side = body[key];
  if (side == null) return { type: null, name: null };
  const obj = record(side);
  if (!obj) return null;
  return { type: str(obj.type), name: str(obj.name) };
}

function agentSide(payload: unknown, key: "from" | "to"): string | null {
  const body = record(payload);
  if (!body) return null;
  const value = body[key];
  if (value == null) return null;
  return canonicalAgentKey(str(value)) ?? str(value);
}

function hasAgentSide(payload: unknown, key: "from" | "to"): boolean {
  const body = record(payload);
  return Boolean(body && key in body);
}

export function parseTravelAt(raw: string | undefined | null): string | null {
  if (!raw || !raw.trim()) return null;
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString();
}

export function historyStartsAt(events: TravelEvent[]): string | null {
  let earliest: string | null = null;
  for (const event of events) {
    if (!event.occurredAt) continue;
    if (!earliest || event.occurredAt < earliest) earliest = event.occurredAt;
  }
  return earliest;
}

function byTime(events: TravelEvent[]): TravelEvent[] {
  return [...events].sort((a, b) => a.occurredAt.localeCompare(b.occurredAt));
}

function inferState(issue: TravelIssue, at: string): { stateType: string | null; stateName: string | null } {
  if (atOrBefore(issue.completedAt, at)) {
    return {
      stateType: "completed",
      stateName: issue.stateType === "completed" ? issue.stateName : "Done",
    };
  }
  if (atOrBefore(issue.canceledAt, at)) {
    return {
      stateType: "canceled",
      stateName: issue.stateType === "canceled" ? issue.stateName : "Canceled",
    };
  }
  if (atOrBefore(issue.startedAt, at)) {
    const name = issue.stateType === "started" ? issue.stateName : null;
    return { stateType: "started", stateName: name };
  }
  const laterDone = Boolean(issue.completedAt && issue.completedAt > at);
  const laterStart = Boolean(issue.startedAt && issue.startedAt > at);
  const laterCancel = Boolean(issue.canceledAt && issue.canceledAt > at);
  if (!laterDone && !laterStart && !laterCancel && issue.stateType && !["completed", "canceled", "started"].includes(issue.stateType)) {
    return { stateType: issue.stateType, stateName: issue.stateName };
  }
  return { stateType: "unstarted", stateName: null };
}

function resolveState(issue: TravelIssue, events: TravelEvent[], at: string): { stateType: string | null; stateName: string | null; approximate: boolean } {
  const changes = byTime(events.filter((event) => event.eventType === "state_changed"));
  for (let i = changes.length - 1; i >= 0; i -= 1) {
    const event = changes[i]!;
    if (event.occurredAt > at) continue;
    const to = stateSide(event.payload, "to");
    if (to && (to.type || to.name)) return { stateType: to.type, stateName: to.name, approximate: false };
  }
  const next = changes.find((event) => event.occurredAt > at);
  const from = next ? stateSide(next.payload, "from") : null;
  if (from && (from.type || from.name)) return { stateType: from.type, stateName: from.name, approximate: false };
  return { ...inferState(issue, at), approximate: true };
}

function resolveAgent(issue: TravelIssue, events: TravelEvent[], at: string): { agentKey: string | null; approximate: boolean } {
  const changes = byTime(events.filter((event) => event.eventType === "agent_changed"));
  for (let i = changes.length - 1; i >= 0; i -= 1) {
    const event = changes[i]!;
    if (event.occurredAt > at) continue;
    if (!hasAgentSide(event.payload, "to")) continue;
    return { agentKey: agentSide(event.payload, "to"), approximate: false };
  }
  const next = changes.find((event) => event.occurredAt > at && hasAgentSide(event.payload, "from"));
  if (next) return { agentKey: agentSide(next.payload, "from"), approximate: false };
  const current = issue.agentKey ? canonicalAgentKey(issue.agentKey) ?? issue.agentKey : null;
  return { agentKey: current, approximate: true };
}

function flagAt(events: TravelEvent[], at: string, onType: string, offType: string, fallback: string | null): boolean {
  const relevant = byTime(events.filter((event) => event.eventType === onType || event.eventType === offType));
  for (let i = relevant.length - 1; i >= 0; i -= 1) {
    const event = relevant[i]!;
    if (event.occurredAt > at) continue;
    return event.eventType === onType;
  }
  return atOrBefore(fallback, at);
}

function existedAt(issue: TravelIssue, events: TravelEvent[], at: string): boolean {
  if (issue.createdAt) return issue.createdAt <= at;
  const created = events.find((event) => event.eventType === "created");
  if (created) return created.occurredAt <= at;
  return true;
}

export function reconstructAt(issues: TravelIssue[], events: TravelEvent[], at: string): WorkspaceAtTime {
  const starts = historyStartsAt(events);
  const grouped = new Map<string, TravelEvent[]>();
  for (const event of events) {
    const list = grouped.get(event.issueId) ?? [];
    list.push(event);
    grouped.set(event.issueId, list);
  }
  const rows = issues.map((issue) => {
    const mine = grouped.get(issue.id) ?? [];
    const existed = existedAt(issue, mine, at);
    const deleted = flagAt(mine, at, "deleted", "restored", issue.deletedAt);
    const state = resolveState(issue, mine, at);
    const agent = resolveAgent(issue, mine, at);
    return {
      id: issue.id,
      existed,
      present: existed && !deleted,
      stateType: state.stateType,
      stateName: state.stateName,
      agentKey: agent.agentKey,
      archived: flagAt(mine, at, "archived", "unarchived", issue.archivedAt),
      approximate: state.approximate || agent.approximate,
    };
  });
  return {
    at,
    historyStartsAt: starts,
    beforeHistory: starts == null || at < starts,
    approximate: rows.some((row) => row.present && row.approximate),
    issues: rows,
  };
}

function reviewName(name: string | null): boolean {
  return Boolean(name && name.toLowerCase().includes("review"));
}

export function totalsAt(snapshot: WorkspaceAtTime): HistoryTotals {
  const totals: HistoryTotals = {
    created: 0,
    completed: 0,
    inFlight: 0,
    inProgress: 0,
    inReview: 0,
    canceled: 0,
    archived: 0,
    deleted: 0,
  };
  for (const issue of snapshot.issues) {
    if (issue.existed && !issue.present) totals.deleted += 1;
    if (!issue.present) continue;
    totals.created += 1;
    if (issue.archived) totals.archived += 1;
    if (issue.stateType === "completed") totals.completed += 1;
    if (issue.stateType === "canceled") totals.canceled += 1;
    if (issue.stateType === "started") {
      totals.inFlight += 1;
      if (reviewName(issue.stateName)) totals.inReview += 1;
      else totals.inProgress += 1;
    }
  }
  return totals;
}

export function agentsAt(snapshot: WorkspaceAtTime): AgentAtTime[] {
  const byAgent = new Map<string, AgentAtTime>();
  for (const issue of snapshot.issues) {
    if (!issue.present || !issue.agentKey) continue;
    const row = byAgent.get(issue.agentKey) ?? { agentKey: issue.agentKey, done: 0, wip: 0 };
    if (issue.stateType === "completed") row.done += 1;
    if (issue.stateType === "started") row.wip += 1;
    byAgent.set(issue.agentKey, row);
  }
  return [...byAgent.values()].sort((a, b) => b.done - a.done || a.agentKey.localeCompare(b.agentKey));
}

/** Completions are state changes whose new type is completed, credited to the agent at that moment. */
export function completionsOverTime(issues: TravelIssue[], events: TravelEvent[]): CompletionEvent[] {
  const done: CompletionEvent[] = [];
  const byIssue = new Map<string, TravelEvent[]>();
  for (const event of events) {
    const list = byIssue.get(event.issueId) ?? [];
    list.push(event);
    byIssue.set(event.issueId, list);
  }
  const issuesById = new Map(issues.map((issue) => [issue.id, issue]));
  for (const [issueId, mine] of byIssue) {
    const issue = issuesById.get(issueId);
    if (!issue) continue;
    for (const event of mine) {
      if (event.eventType !== "state_changed") continue;
      const to = stateSide(event.payload, "to");
      if (to?.type !== "completed") continue;
      const agent = resolveAgent(issue, mine, event.occurredAt);
      done.push({ at: event.occurredAt, issueId, agentKey: agent.agentKey });
    }
  }
  return done.sort((a, b) => a.at.localeCompare(b.at) || a.issueId.localeCompare(b.issueId));
}

export function historyNote(snapshot: Pick<WorkspaceAtTime, "beforeHistory" | "historyStartsAt" | "approximate">): string | null {
  if (snapshot.historyStartsAt == null) return "History was not recorded for this workspace.";
  if (snapshot.beforeHistory) return `History was not recorded before ${snapshot.historyStartsAt}.`;
  if (snapshot.approximate) return "Some states are inferred because the event log has no earlier change.";
  return null;
}
