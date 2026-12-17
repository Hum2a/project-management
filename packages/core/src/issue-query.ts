import { KNOWN_AGENTS, agentKeysMatching, canonicalAgentSql } from "./agents.ts";
import { resolveScope } from "./scope.ts";

/** Issue list filters, search operators, and a whitelist sort clause. */

export const SEARCH_HINTS = [
  "agent:muse",
  "-agent:muse",
  "project:herald",
  "milestone:beta",
  "state:review",
  "label:bug",
  "is:blocked",
  "is:archived",
  "is:stale",
  "is:deleted",
  "has:pr",
  "priority:high",
  "estimate:2",
  "estimate:none",
  "team:MUD",
  "assignee:name",
  "cycle:12",
] as const;

const KNOWN_OPERATORS = new Set([
  "agent",
  "project",
  "milestone",
  "state",
  "label",
  "priority",
  "estimate",
  "team",
  "assignee",
  "cycle",
  "is",
  "has",
]);

const PRIORITY_NAMES: Record<string, number> = {
  none: 0,
  "no priority": 0,
  nopriority: 0,
  urgent: 1,
  high: 2,
  medium: 3,
  low: 4,
};

const SORT_COLUMNS: Record<string, string> = {
  updated: "i.updated_at",
  created: "i.created_at",
  completed: "i.completed_at",
  priority: "i.priority",
  estimate: "i.estimate",
  identifier: "i.identifier",
  title: "i.title",
  state: "i.state_name",
  agent: "i.agent_key",
  project: "p.name",
  cycle: "(i.completed_at - i.picked_up_at)",
};

export interface SearchToken {
  key: string;
  value: string;
  exclude: boolean;
}

export interface IssueListQuery {
  q?: string;
  agent?: string;
  notAgent?: string;
  project?: string;
  notProject?: string;
  milestone?: string;
  notMilestone?: string;
  state?: string;
  notState?: string;
  label?: string;
  notLabel?: string;
  type?: string;
  priority?: string;
  notPriority?: string;
  estimate?: string;
  notEstimate?: string;
  team?: string;
  notTeam?: string;
  assignee?: string;
  notAssignee?: string;
  cycle?: string;
  notCycle?: string;
  hasPr?: string;
  archived?: string;
  deleted?: string;
  blocked?: string;
  stale?: string;
  from?: string;
  to?: string;
  range?: string;
  tz?: string;
  completedFrom?: string;
  completedTo?: string;
  completedRange?: string;
  /** ISO instant (normalised by parseUpdatedRange at the route); inclusive. */
  updatedSince?: string;
  /** ISO instant; exclusive. */
  updatedBefore?: string;
  sort?: string;
  dir?: string;
  page?: string;
  noagent?: string;
  nopickup?: string;
  unknownagent?: string;
  noproject?: string;
  source?: string;
  scope?: string;
  kind?: string;
}

export interface IssueFilterSql {
  whereSql: string;
  orderSql: string;
  params: unknown[];
  page: number;
  text: string;
  tokens: SearchToken[];
}

export function splitSearch(input: string): { text: string; tokens: SearchToken[] } {
  const tokens: SearchToken[] = [];
  let text = "";
  const pattern = /(-?)([A-Za-z][A-Za-z0-9_-]*):(?:"([^"]*)"|(\S+))/g;
  let cursor = 0;
  for (const match of input.matchAll(pattern)) {
    const index = match.index ?? 0;
    const key = (match[2] ?? "").toLowerCase();
    const value = (match[3] ?? match[4] ?? "").trim();
    const known = KNOWN_OPERATORS.has(key) && value.length > 0 && knownOperatorValue(key, value);
    if (!known) continue;
    text += input.slice(cursor, index);
    tokens.push({ key, value, exclude: match[1] === "-" });
    cursor = index + match[0].length;
  }
  text += input.slice(cursor);
  return { text: text.replace(/\s+/g, " ").trim(), tokens };
}

function knownOperatorValue(key: string, value: string): boolean {
  const lower = value.toLowerCase();
  if (key === "is") return lower === "blocked" || lower === "archived" || lower === "stale" || lower === "deleted";
  if (key === "has") return lower === "pr";
  if (key === "priority") return priorityNumber(value) != null;
  if (key === "estimate") return lower === "none" || /^-?\d+$/.test(value);
  return true;
}

export function priorityNumber(value: string): number | null {
  const named = PRIORITY_NAMES[value.trim().toLowerCase()];
  if (named != null) return named;
  if (!/^\d+$/.test(value.trim())) return null;
  const parsed = Number(value);
  return parsed >= 0 && parsed <= 4 ? parsed : null;
}

export function priorityLabel(priority: number | null | undefined): string {
  if (priority === 0) return "None";
  if (priority === 1) return "Urgent";
  if (priority === 2) return "High";
  if (priority === 3) return "Medium";
  if (priority === 4) return "Low";
  return "—";
}

/** Fold operators into URL params so the address bar shows every active filter. */
export function applySearchToParams(current: URLSearchParams, raw: string): URLSearchParams {
  const next = new URLSearchParams(current);
  const { text, tokens } = splitSearch(raw);
  next.delete("page");
  if (text) next.set("q", text);
  else next.delete("q");
  for (const token of tokens) applyToken(next, token);
  return next;
}

function applyToken(params: URLSearchParams, token: SearchToken): void {
  const lower = token.value.toLowerCase();
  if (token.key === "is") {
    if (lower === "blocked") setOrDelete(params, "blocked", token.exclude ? null : "1");
    if (lower === "archived") params.set("archived", token.exclude ? "hide" : "only");
    if (lower === "stale") setOrDelete(params, "stale", token.exclude ? null : "1");
    if (lower === "deleted") setOrDelete(params, "deleted", token.exclude ? null : "show");
    return;
  }
  if (token.key === "has" && lower === "pr") {
    params.set("hasPr", token.exclude ? "0" : "1");
    return;
  }
  const field = token.exclude ? `not${capitalize(token.key)}` : token.key;
  appendParam(params, field, token.value);
}

function setOrDelete(params: URLSearchParams, key: string, value: string | null): void {
  if (value) params.set(key, value);
  else params.delete(key);
}

function appendParam(params: URLSearchParams, key: string, value: string): void {
  const existing = splitList(params.get(key) ?? "");
  if (!existing.some((item) => item.toLowerCase() === value.toLowerCase())) existing.push(value);
  params.set(key, existing.join(","));
}

function capitalize(value: string): string {
  return value.slice(0, 1).toUpperCase() + value.slice(1);
}

export function issueFilterSql(query: IssueListQuery): IssueFilterSql {
  const { text, tokens } = splitSearch(query.q ?? "");
  const where: string[] = [];
  const params: unknown[] = [];
  const bind = (value: unknown) => {
    params.push(value);
    return `$${params.length}`;
  };

  if (text) {
    const term = `%${escapeLike(text)}%`;
    const slot = bind(term);
    where.push(
      `(i.identifier ILIKE ${slot} ESCAPE '\\' OR coalesce(i.display_id, '') ILIKE ${slot} ESCAPE '\\' OR i.title ILIKE ${slot} ESCAPE '\\' OR coalesce(i.agent_key, '') ILIKE ${slot} ESCAPE '\\')`,
    );
  }

  const lists = collectLists(query, tokens);
  addAgents(where, bind, lists.agent, false);
  addAgents(where, bind, lists.notAgent, true);
  include(where, lists.project, (value) => projectMatch(bind(value)));
  exclude(where, lists.notProject, (value) => projectMatch(bind(value)));
  include(where, lists.milestone, (value) => milestoneMatch(bind(value)));
  exclude(where, lists.notMilestone, (value) => milestoneMatch(bind(value)));
  include(where, lists.state, (value) => stateMatch(bind(value)));
  exclude(where, lists.notState, (value) => stateMatch(bind(value)));
  include(where, lists.label, (value) => labelMatch(bind(value)));
  exclude(where, lists.notLabel, (value) => labelMatch(bind(value)));
  include(where, lists.team, (value) => teamMatch(bind(value)));
  exclude(where, lists.notTeam, (value) => teamMatch(bind(value)));
  include(where, lists.assignee, (value) => assigneeMatch(bind(value)));
  exclude(where, lists.notAssignee, (value) => assigneeMatch(bind(value)));
  include(where, lists.cycle, (value) => cycleMatch(bind(value)));
  exclude(where, lists.notCycle, (value) => cycleMatch(bind(value)));
  if (query.type) where.push(`i.ticket_type = ${bind(query.type)}`);
  addPriority(where, bind, lists.priority, false);
  addPriority(where, bind, lists.notPriority, true);
  addEstimate(where, bind, lists.estimate, false);
  addEstimate(where, bind, lists.notEstimate, true);

  const hasPr = query.hasPr === "1" || query.hasPr === "0" ? query.hasPr : flagHasPr(tokens);
  if (hasPr === "1") where.push(pullRequestExists(true));
  if (hasPr === "0") where.push(pullRequestExists(false));

  const archived = query.archived === "only" || query.archived === "hide" ? query.archived : flagArchived(tokens);
  if (archived === "only") where.push("i.archived_at IS NOT NULL");
  if (archived === "hide") where.push("i.archived_at IS NULL");

  const showDeleted = query.deleted === "show" || tokens.some((token) => token.key === "is" && token.value.toLowerCase() === "deleted" && !token.exclude);
  if (!showDeleted) where.push("i.deleted_at IS NULL");

  if (query.blocked === "1" || tokens.some((token) => token.key === "is" && token.value.toLowerCase() === "blocked" && !token.exclude)) {
    where.push("i.blocked");
  }
  if (query.noagent === "1") where.push("i.state_type = 'completed' AND (i.agent_key IS NULL OR i.agent_key = '')");
  if (query.nopickup === "1") {
    where.push("i.state_type = 'completed' AND i.agent_key IS NOT NULL AND i.agent_key <> '' AND i.picked_up_at IS NULL");
  }
  if (query.unknownagent === "1") {
    const known = KNOWN_AGENTS.map((key) => bind(key)).join(", ");
    where.push(`i.agent_key IS NOT NULL AND i.agent_key <> '' AND ${canonicalAgentSql("i.agent_key")} NOT IN (${known})`);
  }
  if (query.noproject === "1") where.push("i.project_id IS NULL");
  if (query.stale === "1" || tokens.some((token) => token.key === "is" && token.value.toLowerCase() === "stale" && !token.exclude)) {
    where.push(
      "i.state_type = 'started' AND coalesce(i.state_name, '') NOT ILIKE '%review%' AND coalesce(i.updated_at, i.started_at) < now() - interval '7 days'",
    );
  }
  if (query.source && /^[a-z][a-z0-9_-]{0,32}$/i.test(query.source)) {
    where.push(`COALESCE(i.source_kind, 'linear') = ${bind(query.source)}`);
  }
  if (query.scope && /^[A-Za-z0-9._:/#@+-]{1,200}$/.test(query.scope)) {
    where.push(`(i.scope_key = ${bind(query.scope)} OR i.team_id = ${bind(query.scope)})`);
  }
  if (query.kind === "pull_request") where.push(`COALESCE(i.kind, 'issue') = 'pull_request'`);
  else if (query.kind !== "all") {
    where.push(`COALESCE(i.kind, 'issue') <> 'pull_request'`);
    where.push(`NOT EXISTS (SELECT 1 FROM ticket_links filter_mirror WHERE filter_mirror.suppressed = false AND filter_mirror.link_type = 'mirror' AND filter_mirror.from_ticket = i.id)`);
  }

  const bounds = resolveScope({ range: query.range, from: query.from, to: query.to, timeZone: query.tz });
  if (bounds.from) where.push(`i.created_at >= ${bind(bounds.from)}::timestamptz`);
  if (bounds.to) where.push(`i.created_at < ${bind(bounds.to)}::timestamptz`);
  if (query.completedFrom && /^\d{4}-\d{2}-\d{2}/.test(query.completedFrom)) where.push(`i.completed_at >= ${bind(query.completedFrom)}::timestamptz`);
  if (query.completedTo && /^\d{4}-\d{2}-\d{2}/.test(query.completedTo)) where.push(`i.completed_at < ${bind(query.completedTo)}::timestamptz`);
  // PRJ-632 updated window: since inclusive, before exclusive. The route
  // validates/normalises and 400s on garbage; the shape guard here keeps
  // direct callers (CSV export, agent/project shortcuts) safe. Deleted rows
  // stay hidden unless deleted=show, exactly as without the window.
  if (query.updatedSince && /^\d{4}-\d{2}-\d{2}/.test(query.updatedSince)) where.push(`i.updated_at >= ${bind(query.updatedSince)}::timestamptz`);
  if (query.updatedBefore && /^\d{4}-\d{2}-\d{2}/.test(query.updatedBefore)) where.push(`i.updated_at < ${bind(query.updatedBefore)}::timestamptz`);
  if (query.completedRange && ["7d", "30d", "90d", "year"].includes(query.completedRange)) {
    const completedBounds = resolveScope({ range: query.completedRange, timeZone: query.tz });
    if (completedBounds.from) where.push(`i.completed_at >= ${bind(completedBounds.from)}::timestamptz`);
    if (completedBounds.to) where.push(`i.completed_at < ${bind(completedBounds.to)}::timestamptz`);
  }

  const sortKey = query.sort && SORT_COLUMNS[query.sort] ? query.sort : "updated";
  const direction = query.dir === "asc" ? "ASC" : "DESC";
  const page = Math.max(1, Number(query.page) || 1);
  return {
    whereSql: where.length ? `WHERE ${where.join(" AND ")}` : "",
    orderSql: `ORDER BY ${SORT_COLUMNS[sortKey]} ${direction} NULLS LAST, i.id ASC`,
    params,
    page,
    text,
    tokens,
  };
}

function collectLists(query: IssueListQuery, tokens: SearchToken[]) {
  const lists = {
    agent: splitList(query.agent),
    notAgent: splitList(query.notAgent),
    project: splitList(query.project),
    notProject: splitList(query.notProject),
    milestone: splitList(query.milestone),
    notMilestone: splitList(query.notMilestone),
    state: splitList(query.state),
    notState: splitList(query.notState),
    label: splitList(query.label),
    notLabel: splitList(query.notLabel),
    priority: splitList(query.priority),
    notPriority: splitList(query.notPriority),
    estimate: splitList(query.estimate),
    notEstimate: splitList(query.notEstimate),
    team: splitList(query.team),
    notTeam: splitList(query.notTeam),
    assignee: splitList(query.assignee),
    notAssignee: splitList(query.notAssignee),
    cycle: splitList(query.cycle),
    notCycle: splitList(query.notCycle),
  };
  for (const token of tokens) {
    if (token.key === "is" || token.key === "has") continue;
    const field = token.exclude ? (`not${capitalize(token.key)}` as keyof typeof lists) : (token.key as keyof typeof lists);
    const bucket = lists[field];
    if (!bucket) continue;
    if (!bucket.some((item) => item.toLowerCase() === token.value.toLowerCase())) bucket.push(token.value);
  }
  return lists;
}

function include(where: string[], values: string[], match: (value: string) => string): void {
  if (values.length === 0) return;
  where.push(`(${values.map((value) => match(value)).join(" OR ")})`);
}

function exclude(where: string[], values: string[], match: (value: string) => string): void {
  if (values.length === 0) return;
  where.push(`NOT (${values.map((value) => match(value)).join(" OR ")})`);
}

function addAgents(
  where: string[],
  bind: (value: unknown) => string,
  values: string[],
  negated: boolean,
): void {
  if (values.length === 0) return;
  const keys = [...new Set(values.flatMap((value) => agentKeysMatching(value)))];
  if (keys.length === 0) {
    if (!negated) where.push("FALSE");
    return;
  }
  const slots = keys.map((key) => bind(key)).join(", ");
  const match = `lower(coalesce(i.agent_key, '')) IN (${slots})`;
  where.push(negated ? `NOT (${match})` : match);
}

function projectMatch(slot: string): string {
  return `(coalesce(i.project_id, '') = ${slot} OR EXISTS (
    SELECT 1 FROM projects filter_project
    WHERE filter_project.id = i.project_id
      AND (lower(coalesce(filter_project.slug, '')) = lower(${slot}) OR lower(coalesce(filter_project.name, '')) = lower(${slot}))
  ))`;
}

function milestoneMatch(slot: string): string {
  return `(coalesce(i.milestone_id, '') = ${slot} OR EXISTS (
    SELECT 1 FROM milestones filter_milestone
    WHERE filter_milestone.id = i.milestone_id AND lower(coalesce(filter_milestone.name, '')) = lower(${slot})
  ))`;
}

function stateMatch(slot: string): string {
  const like = `'%' || replace(replace(replace(lower(${slot}), '\\', '\\\\'), '%', '\\%'), '_', '\\_') || '%'`;
  return `(lower(coalesce(i.state_type, '')) = lower(${slot}) OR lower(coalesce(i.state_name, '')) = lower(${slot}) OR lower(coalesce(i.state_name, '')) LIKE (${like}) ESCAPE '\\')`;
}

function labelMatch(slot: string): string {
  return `EXISTS (
    SELECT 1 FROM jsonb_array_elements(coalesce(i.labels, '[]'::jsonb)) filter_label
    WHERE filter_label->>'id' = ${slot} OR lower(coalesce(filter_label->>'name', '')) = lower(${slot})
  )`;
}

function teamMatch(slot: string): string {
  return `EXISTS (
    SELECT 1 FROM teams filter_team
    WHERE filter_team.id = i.team_id
      AND (filter_team.id = ${slot} OR lower(coalesce(filter_team.key, '')) = lower(${slot}) OR lower(coalesce(filter_team.name, '')) = lower(${slot}))
  )`;
}

function assigneeMatch(slot: string): string {
  return `(coalesce(i.assignee_id, '') = ${slot} OR EXISTS (
    SELECT 1 FROM users filter_user
    WHERE filter_user.id = i.assignee_id
      AND (lower(coalesce(filter_user.name, '')) = lower(${slot}) OR lower(coalesce(filter_user.display_name, '')) = lower(${slot}))
  ))`;
}

function cycleMatch(slot: string): string {
  return `(coalesce(i.cycle_id, '') = ${slot} OR EXISTS (
    SELECT 1 FROM cycles filter_cycle
    WHERE filter_cycle.id = i.cycle_id
      AND (lower(coalesce(filter_cycle.name, '')) = lower(${slot}) OR filter_cycle.number::text = ${slot})
  ))`;
}

function addPriority(
  where: string[],
  bind: (value: unknown) => string,
  values: string[],
  negated: boolean,
): void {
  const numbers = values.map((value) => priorityNumber(value));
  if (numbers.some((value) => value == null)) {
    if (!negated) where.push("FALSE");
    return;
  }
  const known = numbers.filter((value): value is number => value != null);
  if (known.length === 0) return;
  const parts = known.map((value) => `i.priority IS NOT DISTINCT FROM ${bind(value)}`);
  where.push(negated ? `NOT (${parts.join(" OR ")})` : `(${parts.join(" OR ")})`);
}

function addEstimate(
  where: string[],
  bind: (value: unknown) => string,
  values: string[],
  negated: boolean,
): void {
  if (values.length === 0) return;
  const parts = values.map((value) => {
    if (value.toLowerCase() === "none") return "i.estimate IS NULL";
    if (!/^-?\d+$/.test(value)) return "FALSE";
    return `i.estimate IS NOT DISTINCT FROM ${bind(Number(value))}`;
  });
  where.push(negated ? `NOT (${parts.join(" OR ")})` : `(${parts.join(" OR ")})`);
}

function pullRequestExists(present: boolean): string {
  const exists = `(EXISTS (
    SELECT 1 FROM attachments filter_attachment
    WHERE filter_attachment.issue_id = i.id
      AND filter_attachment.deleted_at IS NULL
      AND filter_attachment.url ~* 'github\\.com/.+/pull/[0-9]+'
  ) OR EXISTS (
    SELECT 1 FROM ticket_links filter_link
    JOIN issues filter_pr ON filter_pr.id = filter_link.from_ticket
    WHERE filter_link.to_ticket = i.id
      AND filter_link.suppressed = false
      AND COALESCE(filter_pr.kind, 'issue') = 'pull_request'
  ))`;
  return present ? exists : `NOT ${exists}`;
}

function flagHasPr(tokens: SearchToken[]): "1" | "0" | undefined {
  const token = tokens.find((item) => item.key === "has" && item.value.toLowerCase() === "pr");
  if (!token) return undefined;
  return token.exclude ? "0" : "1";
}

function flagArchived(tokens: SearchToken[]): "only" | "hide" | undefined {
  const token = tokens.find((item) => item.key === "is" && item.value.toLowerCase() === "archived");
  if (!token) return undefined;
  return token.exclude ? "hide" : "only";
}

function splitList(value: string | undefined): string[] {
  if (!value) return [];
  return value
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}
