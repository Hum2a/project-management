import {
  AGENT_IDENTITIES,
  agentIdentity,
  canonicalAgentKey,
  normalizeAgentProduct,
  type AgentIdentity,
} from "./agents.ts";
import { isAgentAllowedForProject } from "./project-restrictions.ts";

/**
 * Swarm Launcher (PRJ-988): fly-by-seat agent starts.
 *
 * Humza's model: turn an agent on, pick a project, and ANY agent can take
 * ANY ready ticket on it. Specialists are malleable — there are no rigid
 * lanes, resets, schedules or polling here. This module is the shared pure
 * core: query parsing, origin-copy dedupe, ready-queue ordering/counts and
 * the copyable start prompt. The Worker supplies rows; the web page renders
 * exactly what `GET /api/swarm` returns, so UI and API cannot drift.
 *
 * Ready means: open (not completed/canceled/deleted/archived), not a pull
 * request, not a mirror duplicate (`counts_in_stats = false`), not blocked,
 * not already started/in review (claimed), and not parked in backlog/triage.
 * Blocked, claimed and backlog work is counted separately, never queued.
 */

export const SWARM_LIMITS = {
  defaultLimit: 20,
  maxLimit: 50,
  maxProjectLength: 200,
  maxAgentLength: 80,
  maxQueryLength: 120,
  /** Bulk assign cap: one POST may move at most this many tickets. */
  maxAssignTickets: 50,
  maxTicketIdLength: 200,
} as const;

export interface SwarmQuery {
  project: string;
  /** Canonical agent key, or null when no agent is picked yet. */
  agent: string | null;
  limit: number;
}

export type SwarmQueryResult =
  | { ok: true; value: SwarmQuery }
  | { ok: false; status: 400; error: string };

export function parseSwarmQuery(input: {
  project?: string | null;
  agent?: string | null;
  limit?: string | null;
}): SwarmQueryResult {
  const project = input.project?.trim() ?? "";
  if (!project) return { ok: false, status: 400, error: "project is required (id, slug or name)" };
  if (project.length > SWARM_LIMITS.maxProjectLength) {
    return { ok: false, status: 400, error: "invalid project" };
  }
  const agentRaw = input.agent?.trim() ?? "";
  let agent: string | null = null;
  if (agentRaw) {
    if (agentRaw.length > SWARM_LIMITS.maxAgentLength) {
      return { ok: false, status: 400, error: "invalid agent" };
    }
    agent = canonicalAgentKey(agentRaw);
    if (!agent || !/^[a-z0-9][a-z0-9_-]*$/.test(agent)) {
      return { ok: false, status: 400, error: "invalid agent" };
    }
  }
  let limit: number = SWARM_LIMITS.defaultLimit;
  if (input.limit != null && input.limit.trim() !== "") {
    const value = Number(input.limit);
    if (!Number.isFinite(value) || value < 1) {
      return { ok: false, status: 400, error: "limit must be a positive number" };
    }
    limit = Math.min(SWARM_LIMITS.maxLimit, Math.floor(value));
  }
  return { ok: true, value: { project, agent, limit } };
}

export interface SwarmProjectsQuery {
  q: string | null;
  limit: number;
}

export function parseSwarmProjectsQuery(input: {
  q?: string | null;
  limit?: string | null;
}): { ok: true; value: SwarmProjectsQuery } | { ok: false; status: 400; error: string } {
  const q = input.q?.trim() ?? "";
  if (q.length > SWARM_LIMITS.maxQueryLength) return { ok: false, status: 400, error: "invalid q" };
  let limit = 200;
  if (input.limit != null && input.limit.trim() !== "") {
    const value = Number(input.limit);
    if (!Number.isFinite(value) || value < 1) {
      return { ok: false, status: 400, error: "limit must be a positive number" };
    }
    limit = Math.min(500, Math.floor(value));
  }
  return { ok: true, value: { q: q || null, limit } };
}

/**
 * Swarm assignment (PRJ-991): Humza selects ready tickets on /swarm and
 * assigns them to the picked agent (or unassigns), persisted on
 * `issues.agent_key` so the start prompt can list "assigned to you" first.
 *
 * Two request shapes, one normalised form:
 * - bulk: `{ project, agent: <key|null>, ticketIds: [...] }` — every ticket
 *   moves to `agent` (null unassigns);
 * - per-ticket: `{ project, assignments: [{ id, agent }] }` — the undo
 *   form, restoring each ticket's previous assignee in one POST.
 * Pure validation only; the Worker checks the project/agent/tickets exist.
 */
export interface SwarmAssignment {
  id: string;
  /** Canonical target agent key, or null to unassign. */
  agent: string | null;
}

export interface SwarmAssignRequest {
  project: string;
  /** Uniform target for the bulk shape; null for unassign or mixed undo. */
  agent: string | null;
  assignments: SwarmAssignment[];
}

export type SwarmAssignParseResult =
  | { ok: true; value: SwarmAssignRequest }
  | { ok: false; status: 400; error: string };

function parseAssignAgent(raw: unknown): { ok: true; agent: string | null } | { ok: false; error: string } {
  if (raw === null) return { ok: true, agent: null };
  if (typeof raw !== "string" || !raw.trim()) {
    return { ok: false, error: "agent must be an agent key or null (unassign)" };
  }
  if (raw.trim().length > SWARM_LIMITS.maxAgentLength) return { ok: false, error: "invalid agent" };
  const agent = canonicalAgentKey(raw);
  if (!agent || !/^[a-z0-9][a-z0-9_-]*$/.test(agent)) return { ok: false, error: "invalid agent" };
  return { ok: true, agent };
}

function parseAssignId(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const id = raw.trim();
  if (!id || id.length > SWARM_LIMITS.maxTicketIdLength) return null;
  return id;
}

export function parseSwarmAssignRequest(body: unknown): SwarmAssignParseResult {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, status: 400, error: "body must be a JSON object" };
  }
  const record = body as Record<string, unknown>;
  const project = typeof record.project === "string" ? record.project.trim() : "";
  if (!project) return { ok: false, status: 400, error: "project is required (id, slug or name)" };
  if (project.length > SWARM_LIMITS.maxProjectLength) {
    return { ok: false, status: 400, error: "invalid project" };
  }

  if (record.assignments !== undefined) {
    if (!Array.isArray(record.assignments) || record.assignments.length === 0) {
      return { ok: false, status: 400, error: "assignments must be a non-empty array of { id, agent }" };
    }
    const byId = new Map<string, string | null>();
    for (const entry of record.assignments) {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
        return { ok: false, status: 400, error: "every assignment must be { id, agent }" };
      }
      const row = entry as Record<string, unknown>;
      const id = parseAssignId(row.id);
      if (!id) return { ok: false, status: 400, error: "every assignment needs a ticket id" };
      if (!("agent" in row)) {
        return { ok: false, status: 400, error: "every assignment needs agent (key or null)" };
      }
      const parsedAgent = parseAssignAgent(row.agent);
      if (!parsedAgent.ok) return { ok: false, status: 400, error: parsedAgent.error };
      byId.set(id, parsedAgent.agent);
    }
    if (byId.size > SWARM_LIMITS.maxAssignTickets) {
      return {
        ok: false, status: 400,
        error: `at most ${SWARM_LIMITS.maxAssignTickets} tickets per assign request`,
      };
    }
    const assignments = [...byId.entries()].map(([id, agent]) => ({ id, agent }));
    const uniform = assignments.every((row) => row.agent === assignments[0]?.agent)
      ? (assignments[0]?.agent ?? null)
      : null;
    return { ok: true, value: { project, agent: uniform, assignments } };
  }

  if (!("agent" in record)) {
    return { ok: false, status: 400, error: "agent is required (agent key, or null to unassign)" };
  }
  const parsedAgent = parseAssignAgent(record.agent);
  if (!parsedAgent.ok) return { ok: false, status: 400, error: parsedAgent.error };
  if (!Array.isArray(record.ticketIds) || record.ticketIds.length === 0) {
    return { ok: false, status: 400, error: "ticketIds must be a non-empty array of ticket ids" };
  }
  const ids: string[] = [];
  for (const raw of record.ticketIds) {
    const id = parseAssignId(raw);
    if (!id) return { ok: false, status: 400, error: "every ticketIds entry must be a ticket id string" };
    if (!ids.includes(id)) ids.push(id);
  }
  if (ids.length > SWARM_LIMITS.maxAssignTickets) {
    return {
      ok: false, status: 400,
      error: `at most ${SWARM_LIMITS.maxAssignTickets} tickets per assign request`,
    };
  }
  return {
    ok: true,
    value: {
      project,
      agent: parsedAgent.agent,
      assignments: ids.map((id) => ({ id, agent: parsedAgent.agent })),
    },
  };
}

export interface SwarmProjectRef {
  id: string;
  name: string | null;
  slug: string | null;
  state: string | null;
  url: string | null;
  archivedAt: string | null;
  /** Repo mapped to this project (`repo_project_map`), when one is known. */
  repo: string | null;
}

export interface SwarmRestriction {
  restricted: boolean;
  allowedAgents: string[];
  /** Whether the picked agent may write here; null when no agent is picked. */
  agentAllowed: boolean | null;
}

/** One open issue row as the Worker reads it, before dedupe/ordering. */
export interface SwarmTicketInput {
  id: string;
  /** Display key, e.g. `PRJ-988`, `MUD-12`, `github:Hum2a/repo#12`. */
  key: string;
  identifier: string | null;
  title: string | null;
  sourceKind: string | null;
  kind: string | null;
  stateName: string | null;
  stateType: string | null;
  /** Native ticket status (`todo`, `in_progress`, …) when this is a PRJ ticket. */
  status: string | null;
  priority: number | null;
  agentKey: string | null;
  blocked: boolean;
  countsInStats: boolean;
  createdAt: string | null;
  updatedAt: string | null;
  startedAt: string | null;
  pickedUpAt: string | null;
  url: string | null;
  /** Native-copy origin fields: the Linear/GitHub ticket this PRJ copy mirrors. */
  originId: string | null;
  originIdentifier: string | null;
  originRepo: string | null;
  originNumber: number | null;
  originUrl: string | null;
}

/** A deduped queue row. `href` is the in-app ticket page. */
export interface SwarmTicket {
  id: string;
  key: string;
  title: string | null;
  sourceKind: string;
  stateName: string | null;
  stateType: string | null;
  status: string | null;
  priority: number | null;
  priorityLabel: string;
  /** Assignee on the ticket, if any. Assignment alone is not a claim. */
  agentKey: string | null;
  /** Agent holding the ticket (started/in review), from data — never faked. */
  claimedBy: string | null;
  blocked: boolean;
  /** Distinct open blocked tickets this ticket transitively unblocks. */
  unblocks: number;
  createdAt: string | null;
  updatedAt: string | null;
  startedAt: string | null;
  pickedUpAt: string | null;
  url: string | null;
  href: string;
  /** Origin ticket this PRJ copy was imported from, when there is one. */
  origin: { identifier: string | null; repo: string | null; number: number | null; url: string | null } | null;
}

export interface SwarmCounts {
  /** Deduped open tickets in the project (ready + blocked + claimed + backlog, overlaps aside). */
  open: number;
  ready: number;
  blocked: number;
  inProgress: number;
  inReview: number;
  backlog: number;
  /** Ready subset with no assignee — the assignable pile (PRJ-991). */
  unassignedReady: number;
}

export interface SwarmEdge {
  blockerId: string;
  blockedId: string;
}

const PRIORITY_LABELS: Record<number, string> = { 1: "Urgent", 2: "High", 3: "Medium", 4: "Low" };

export function swarmPriorityLabel(priority: number | null): string {
  if (!priority) return "No priority";
  return PRIORITY_LABELS[priority] ?? `P${priority}`;
}

function isReview(ticket: Pick<SwarmTicketInput, "stateName" | "status">): boolean {
  return ticket.status === "in_review" || /review/i.test(ticket.stateName ?? "");
}

function isStarted(ticket: Pick<SwarmTicketInput, "stateName" | "stateType" | "status">): boolean {
  return ticket.status === "in_progress" || ticket.stateType === "started" || isReview(ticket);
}

function isParked(ticket: Pick<SwarmTicketInput, "stateType" | "status">): boolean {
  return ticket.status === "backlog" || ticket.stateType === "backlog" || ticket.stateType === "triage";
}

export function isSwarmReady(ticket: SwarmTicketInput): boolean {
  return !ticket.blocked && !isStarted(ticket) && !isParked(ticket);
}

/**
 * Identity keys a row can be matched by. A native PRJ import copy carries
 * `originId` (the Linear issue row id) or `originRepo`+`originNumber` (the
 * GitHub issue); the origin row itself is keyed by its own id / display id,
 * so the two rows union into one group.
 */
function identityKeys(ticket: SwarmTicketInput): string[] {
  const keys = [`id:${ticket.id}`];
  if (ticket.originId) keys.push(`id:${ticket.originId}`);
  if (ticket.originRepo && ticket.originNumber != null) {
    keys.push(`github:${ticket.originRepo.toLowerCase()}#${ticket.originNumber}`);
  }
  const githubDisplay = /^github:([^#]+)#(\d+)$/i.exec(ticket.key.trim());
  if (githubDisplay?.[1] && githubDisplay[2]) {
    keys.push(`github:${githubDisplay[1].toLowerCase()}#${Number(githubDisplay[2])}`);
  }
  return keys;
}

/**
 * Collapse origin copies: the same work may appear once as e.g. `MUD-12`
 * (Linear) and once as its PRJ import copy. Prefer the PRJ copy for agent
 * workflow (claim/comments/relations all work there — see the agent guide's
 * dedupe note), then a row that counts in stats, then the oldest row.
 * Mirror duplicates (`countsInStats = false`) never survive on their own,
 * matching `statsSql` / `isOpenDashboardTicket` everywhere else.
 */
export function dedupeSwarmTickets(tickets: readonly SwarmTicketInput[]): SwarmTicketInput[] {
  const parent = tickets.map((_, index) => index);
  const find = (index: number): number => {
    let root = index;
    while (parent[root] !== root) root = parent[root] as number;
    let cursor = index;
    while (parent[cursor] !== root) {
      const next = parent[cursor] as number;
      parent[cursor] = root;
      cursor = next;
    }
    return root;
  };
  const byKey = new Map<string, number>();
  tickets.forEach((ticket, index) => {
    for (const key of identityKeys(ticket)) {
      const seen = byKey.get(key);
      if (seen == null) byKey.set(key, index);
      else parent[find(index)] = find(seen);
    }
  });
  const groups = new Map<number, SwarmTicketInput[]>();
  tickets.forEach((ticket, index) => {
    const root = find(index);
    const group = groups.get(root) ?? [];
    group.push(ticket);
    groups.set(root, group);
  });
  const rank = (ticket: SwarmTicketInput): [number, number, string, string] => [
    ticket.sourceKind === "projects" ? 0 : 1,
    ticket.countsInStats ? 0 : 1,
    ticket.createdAt ?? "9999",
    ticket.key,
  ];
  const kept: SwarmTicketInput[] = [];
  for (const group of groups.values()) {
    const sorted = [...group].sort((a, b) => {
      const [aNative, aCounts, aCreated, aKey] = rank(a);
      const [bNative, bCounts, bCreated, bKey] = rank(b);
      return aNative - bNative || aCounts - bCounts || aCreated.localeCompare(bCreated) || aKey.localeCompare(bKey);
    });
    const winner = sorted[0];
    if (winner && winner.countsInStats) kept.push(winner);
  }
  return kept;
}

/**
 * Transitive unblocks per ticket id, following open `blocks` edges only.
 * The Worker supplies edges whose blocked side is open and blocked (the
 * same edge set `buildBlockerPaths` walks); cycles are counted once.
 */
export function swarmUnblocks(edges: readonly SwarmEdge[]): Map<string, number> {
  const blocksOf = new Map<string, string[]>();
  for (const edge of edges) {
    if (!edge.blockerId || !edge.blockedId || edge.blockerId === edge.blockedId) continue;
    const list = blocksOf.get(edge.blockerId) ?? [];
    if (!list.includes(edge.blockedId)) list.push(edge.blockedId);
    blocksOf.set(edge.blockerId, list);
  }
  const counts = new Map<string, number>();
  for (const blockerId of blocksOf.keys()) {
    const seen = new Set<string>();
    const stack = [...(blocksOf.get(blockerId) ?? [])];
    while (stack.length > 0) {
      const id = stack.pop() as string;
      if (id === blockerId || seen.has(id)) continue;
      seen.add(id);
      stack.push(...(blocksOf.get(id) ?? []));
    }
    counts.set(blockerId, seen.size);
  }
  return counts;
}

function toSwarmTicket(ticket: SwarmTicketInput, unblocks: number): SwarmTicket {
  const agentKey = canonicalAgentKey(ticket.agentKey);
  const started = isStarted(ticket);
  return {
    id: ticket.id,
    key: ticket.key,
    title: ticket.title,
    sourceKind: ticket.sourceKind ?? "linear",
    stateName: ticket.stateName,
    stateType: ticket.stateType,
    status: ticket.status,
    priority: ticket.priority && ticket.priority > 0 ? ticket.priority : null,
    priorityLabel: swarmPriorityLabel(ticket.priority),
    agentKey,
    claimedBy: started ? agentKey : null,
    blocked: ticket.blocked,
    unblocks,
    createdAt: ticket.createdAt,
    updatedAt: ticket.updatedAt,
    startedAt: ticket.startedAt,
    pickedUpAt: ticket.pickedUpAt,
    url: ticket.url,
    href: `/issues/${encodeURIComponent(ticket.key)}`,
    origin:
      ticket.originId || ticket.originIdentifier || ticket.originRepo
        ? {
            identifier: ticket.originIdentifier,
            repo: ticket.originRepo,
            number: ticket.originNumber,
            url: ticket.originUrl,
          }
        : null,
  };
}

/** Root-blockers first (unblocks), then priority, then oldest, then key. */
export function compareSwarmTickets(a: SwarmTicket, b: SwarmTicket): number {
  const priority = (ticket: SwarmTicket) => ticket.priority ?? 5;
  return (
    b.unblocks - a.unblocks ||
    priority(a) - priority(b) ||
    (a.createdAt ?? "9999").localeCompare(b.createdAt ?? "9999") ||
    a.key.localeCompare(b.key)
  );
}

export interface SwarmQueue {
  /** Ready tickets in start order, capped at `limit`. */
  queue: SwarmTicket[];
  /** Claimed work (in progress / in review), newest claim first, capped. */
  claimed: SwarmTicket[];
  counts: SwarmCounts;
  /** True when ready work exists beyond the returned queue. */
  truncated: boolean;
}

export function buildSwarmQueue(input: {
  tickets: readonly SwarmTicketInput[];
  edges: readonly SwarmEdge[];
  limit: number;
}): SwarmQueue {
  const deduped = dedupeSwarmTickets(input.tickets);
  // Edges may point at the origin copy that dedupe dropped; remap every
  // dropped id onto the kept row of its group so unblocks still land.
  const keptIds = new Set(deduped.map((ticket) => ticket.id));
  const remap = new Map<string, string>();
  for (const ticket of input.tickets) {
    if (keptIds.has(ticket.id)) continue;
    const winner = deduped.find((kept) =>
      identityKeys(kept).some((key) => identityKeys(ticket).includes(key)),
    );
    if (winner) remap.set(ticket.id, winner.id);
  }
  const edges = input.edges.map((edge) => ({
    blockerId: remap.get(edge.blockerId) ?? edge.blockerId,
    blockedId: remap.get(edge.blockedId) ?? edge.blockedId,
  }));
  const unblocks = swarmUnblocks(edges);
  const rows = deduped.map((ticket) => toSwarmTicket(ticket, unblocks.get(ticket.id) ?? 0));
  const ready = rows
    .filter((row, index) => isSwarmReady(deduped[index] as SwarmTicketInput))
    .sort(compareSwarmTickets);
  const claimed = rows
    .filter((row) => row.status === "in_progress" || row.status === "in_review" || row.stateType === "started")
    .sort((a, b) => (b.startedAt ?? b.pickedUpAt ?? "").localeCompare(a.startedAt ?? a.pickedUpAt ?? "") || a.key.localeCompare(b.key));
  const counts: SwarmCounts = {
    open: rows.length,
    ready: ready.length,
    blocked: rows.filter((row) => row.blocked).length,
    inProgress: rows.filter((row) => (row.status === "in_progress" || row.stateType === "started") && !isReview(row)).length,
    inReview: rows.filter((row) => isReview(row)).length,
    backlog: rows.filter((row, index) => isParked(deduped[index] as SwarmTicketInput)).length,
    unassignedReady: ready.filter((row) => !row.agentKey).length,
  };
  return {
    queue: ready.slice(0, input.limit),
    claimed: claimed.slice(0, input.limit),
    counts,
    truncated: ready.length > input.limit,
  };
}

export interface SwarmProjectSummary extends SwarmProjectRef {
  counts: SwarmCounts;
}

/** Projects with the most ready work first, then name. */
export function compareSwarmProjects(a: SwarmProjectSummary, b: SwarmProjectSummary): number {
  return (
    b.counts.ready - a.counts.ready ||
    b.counts.open - a.counts.open ||
    (a.name ?? a.slug ?? a.id).localeCompare(b.name ?? b.slug ?? b.id)
  );
}

const SITE = "https://projects.humza.website";

function ticketLink(ticket: SwarmTicket): string {
  return `[${ticket.key}](${SITE}${ticket.href})`;
}

function originNote(ticket: SwarmTicket): string {
  if (!ticket.origin) return "";
  const ref = ticket.origin.identifier
    ?? (ticket.origin.repo && ticket.origin.number != null ? `${ticket.origin.repo}#${ticket.origin.number}` : null);
  if (!ref) return "";
  return ticket.origin.url ? ` (origin [${ref}](${ticket.origin.url}))` : ` (origin ${ref})`;
}

/**
 * Split the ready queue for the picked agent (PRJ-991): tickets explicitly
 * assigned to them first (queue order preserved), then the rest of the
 * ready queue. Assignment is a starting order, not a claim or a lane.
 */
export function partitionSwarmQueue(
  queue: readonly SwarmTicket[],
  agentKey: string,
): { assigned: SwarmTicket[]; rest: SwarmTicket[] } {
  const assigned: SwarmTicket[] = [];
  const rest: SwarmTicket[] = [];
  for (const ticket of queue) {
    (ticket.agentKey === agentKey ? assigned : rest).push(ticket);
  }
  return { assigned, rest };
}

export interface SwarmPromptInput {
  project: SwarmProjectRef;
  agent: AgentIdentity;
  queue: readonly SwarmTicket[];
  counts: SwarmCounts;
  restriction: SwarmRestriction;
  /** Ready tickets beyond the queue shown, when the queue was capped. */
  truncated?: boolean;
}

/**
 * The one-tap start prompt Humza pastes into any agent session. Pure and
 * deterministic: the same project/agent/queue always produces the same
 * text, whether it comes from the /swarm page or `GET /api/swarm`.
 */
export function swarmStartPrompt(input: SwarmPromptInput): string {
  const { project, agent, queue, counts, restriction } = input;
  const projectName = project.name ?? project.slug ?? project.id;
  const isProjectsRepo =
    project.slug === "project-management" || project.repo?.toLowerCase() === "hum2a/project-management";
  const lines: string[] = [
    `You are ${agent.displayName} (agent key \`${agent.key}\`). Start a swarm run on the **${projectName}** project${project.repo ? ` (\`${project.repo}\`)` : ""}.`,
    "",
    "Swarm rules: any agent can take any ticket on this project — specialists are malleable, lanes are not rigid, and there is no schedule or polling. Work the queue below in order, one claimed ticket at a time, until it is empty or Humza stops you.",
    "",
    `Project: [${projectName}](${SITE}/projects/${encodeURIComponent(project.slug ?? project.id)}) · ${counts.ready} ready (${counts.unassignedReady} unassigned) · ${counts.blocked} blocked · ${counts.inProgress} in progress · ${counts.inReview} in review · ${counts.backlog} backlog`,
    `Live queue (re-check before each claim): \`GET /api/swarm?project=${encodeURIComponent(project.slug ?? project.id)}&agent=${agent.key}\` on ${SITE} (token required; see ${SITE}/api/agent-guide).`,
  ];
  const ticketLine = (ticket: SwarmTicket, index: number) => {
    const unblocks = ticket.unblocks > 0 ? ` · unblocks ${ticket.unblocks}` : "";
    const assignee =
      ticket.agentKey === agent.key
        ? " · assigned to you"
        : ticket.agentKey
          ? ` · assigned ${ticket.agentKey} (reassigning is fine — claim it)`
          : " · unassigned";
    return `${index + 1}. ${ticketLink(ticket)} ${ticket.title ?? "(untitled)"} — ${ticket.priorityLabel}${unblocks}${assignee}${originNote(ticket)}`;
  };
  if (queue.length === 0) {
    lines.push(
      "## Queue (root-blockers first, then priority, then oldest)",
      "No ready tickets right now. Report that to Humza with the blocked/claimed counts above and stop — do not invent work or pull from backlog without his say-so.",
    );
  } else {
    const { assigned, rest } = partitionSwarmQueue(queue, agent.key);
    let index = 0;
    if (assigned.length > 0) {
      lines.push(
        "## Assigned to you — claim these first, in this order",
        "Humza explicitly assigned these to you. Claim and work them first, in this order, before the rest of the queue.",
      );
      for (const ticket of assigned) lines.push(ticketLine(ticket, index++));
      if (rest.length > 0) {
        lines.push(
          "",
          "## Rest of the ready queue (root-blockers first, then priority, then oldest)",
          "Then continue with these — any agent can take any of them, assigned or unassigned.",
        );
        for (const ticket of rest) lines.push(ticketLine(ticket, index++));
      }
    } else {
      lines.push("## Queue (root-blockers first, then priority, then oldest)");
      for (const ticket of rest) lines.push(ticketLine(ticket, index++));
    }
    if (input.truncated) {
      lines.push(`…plus ${counts.ready - queue.length} more ready tickets — refetch the live queue when you reach the end.`);
    }
  }
  if (restriction.restricted) {
    lines.push(
      "",
      restriction.agentAllowed
        ? `Project write restriction: only ${restriction.allowedAgents.join(", ")} (plus Humza) may write here — you are on the list.`
        : `⚠ Project write restriction: only ${restriction.allowedAgents.join(", ")} (plus Humza) may write here, and \`${agent.key}\` is not on the list. Do not start writes; ask Humza to lift it or pick another agent/project.`,
    );
  }
  lines.push(
    "",
    "## Before each ticket",
    "- Re-verify it live (ticket page/context or the swarm endpoint): skip anything now claimed, in progress/in review, blocked, done, cancelled or parked in backlog, and say you skipped it. This prompt is a snapshot; copying it claimed nothing.",
    "- Claim first, then work: native tickets via `POST /api/tickets/PRJ-n/claim` (assigns you + in_progress) and a short plan comment. For a Linear/GitHub origin with a PRJ copy, claim the PRJ copy and link back to the origin instead of double-counting. One claimed ticket at a time; release it if you stop.",
    "- Read the repo's own rules first (AGENTS.md / docs) and reuse the authorised working copy for that repo. Check for an existing PR or another agent already on it before duplicating work.",
    "",
    "## While working",
    "- Keep ticket and PR linked both ways (PR body names the ticket key as a link; ticket comment links the PR), fill every ticket field that honestly applies, and never invent estimates or dates.",
    "- Ship tests and docs with the feature; run the repo's typecheck/test/build gates and report counts. Never print, paste or commit secrets; never force-push or rebase main.",
    isProjectsRepo
      ? "- Authority: this is Projects itself — co-maintainers may merge and deploy once CI is green. Merging to main deploys production, so never merge around a red gate."
      : "- Authority: PR-only by default. Merge, deploy, publish or spend only when the project charter or Humza explicitly says so for this batch; a go-ahead for one pile does not carry to the next.",
    "- Decisions only Humza can make (scope, spend, secrets, legal, social posting, owner-only dashboard steps): batch them into one numbered list with a recommended default each, and keep working the unblocked rest meanwhile. Secrets, spend, legal and social never get a default — wait for his explicit call.",
    "- If you hit a blocker, name the exact blocker and whose call it needs on the ticket, then move to the next ready ticket instead of stalling the run.",
    "",
    "## Finishing each ticket",
    "- Move it to In Review with the PR linked; close it only when the acceptance criteria are met, with what shipped and how it was verified (tests, live check). Partial work goes back to Todo with the remainder named exactly.",
    "- Every ticket key or PR you send Humza must be a link. Report per batch: shipped (linked), skipped and why, blocked and whose call, and what only Humza can confirm.",
    "- Stop means stop: if Humza says stop, cancels, or drops a ticket/project, stop immediately, release claims, and do not revive it unless he reopens it. A cancellation binds the agent it was given to — check scope before flagging another agent.",
    "- No polling, schedules or pickup routines: work this run only, then report and wait for Humza's next direction.",
  );
  return lines.join("\n");
}

/** Restriction view for a picked agent (reads are never gated; writes are). */
export function swarmRestriction(
  allowedAgents: readonly string[],
  agent: string | null,
): SwarmRestriction {
  return {
    restricted: allowedAgents.length > 0,
    allowedAgents: [...allowedAgents],
    agentAllowed: agent ? isAgentAllowedForProject(allowedAgents, agent) : null,
  };
}

export function swarmAgentIdentity(agent: string | null): AgentIdentity | null {
  return agent ? agentIdentity(agent) : null;
}

/**
 * Swarm overview matrix (PRJ-989): who has tickets where, before clicking.
 *
 * Humza should not have to guess/search which agent holds tickets on which
 * project/category. The Worker supplies one aggregate row per
 * (project, assignee) over deduped open tickets; this pure builder shapes
 * the agent × project matrix, per-project agent chips, per-agent project
 * lists and per-category summaries, and applies the q/category/agent/
 * product filters so API, CLI and page agree. Counts are assignment-based:
 * `assigned` is open tickets whose agent_key is that agent (ready subset
 * included), `claimed` is the started/in-review subset. A project's
 * `counts.ready` is the whole ready queue any agent could take.
 */

export interface SwarmOverviewQuery {
  q: string | null;
  category: string | null;
  agent: string | null;
  product: string | null;
}

export function parseSwarmOverviewQuery(input: {
  q?: string | null;
  category?: string | null;
  agent?: string | null;
  product?: string | null;
}): { ok: true; value: SwarmOverviewQuery } | { ok: false; status: 400; error: string } {
  const clean = (value: string | null | undefined, max: number) => {
    const trimmed = value?.trim() ?? "";
    return trimmed.length > max ? null : trimmed || null;
  };
  const q = clean(input.q, SWARM_LIMITS.maxQueryLength);
  const category = clean(input.category, 120);
  const productRaw = clean(input.product, 80);
  if (q === null && input.q?.trim()) return { ok: false, status: 400, error: "invalid q" };
  if (category === null && input.category?.trim()) {
    return { ok: false, status: 400, error: "invalid category" };
  }
  if (productRaw === null && input.product?.trim()) {
    return { ok: false, status: 400, error: "invalid product" };
  }
  let agent: string | null = null;
  const agentRaw = input.agent?.trim() ?? "";
  if (agentRaw) {
    if (agentRaw.length > SWARM_LIMITS.maxAgentLength) {
      return { ok: false, status: 400, error: "invalid agent" };
    }
    agent =
      agentRaw.toLowerCase() === "unassigned" ? "unassigned" : canonicalAgentKey(agentRaw);
    if (!agent || !/^[a-z0-9][a-z0-9_-]*$/.test(agent)) {
      return { ok: false, status: 400, error: "invalid agent" };
    }
  }
  return {
    ok: true,
    value: {
      q,
      category,
      agent,
      product: productRaw ? (normalizeAgentProduct(productRaw) ?? productRaw) : null,
    },
  };
}

export interface SwarmCategoryRef {
  id: string;
  name: string;
  slug: string;
  colour: string | null;
  icon: string | null;
  sortOrder: number;
}

export interface SwarmCellCounts {
  /** Open deduped tickets assigned to this agent on this project. */
  assigned: number;
  /** Assigned subset that is ready (unblocked, unclaimed, not parked). */
  ready: number;
  /** Assigned subset started or in review. */
  claimed: number;
  blocked: number;
  inProgress: number;
  inReview: number;
  backlog: number;
}

export interface SwarmOverviewCell {
  projectId: string;
  agentKey: string;
  counts: SwarmCellCounts;
}

export interface SwarmOverviewProject extends SwarmProjectRef {
  categories: SwarmCategoryRef[];
  counts: SwarmCounts & { assigned: number; claimed: number; unassigned: number };
  /** Agents holding tickets here, most claimed then most assigned first. */
  agents: SwarmOverviewCell[];
}

export interface SwarmOverviewAgent extends AgentIdentity {
  counts: SwarmCellCounts;
  /** Projects where this agent holds at least one open ticket. */
  projectCount: number;
  projects: {
    projectId: string;
    slug: string | null;
    name: string | null;
    categories: string[];
    counts: SwarmCellCounts;
  }[];
}

export interface SwarmOverviewCategory extends SwarmCategoryRef {
  projectCount: number;
  counts: SwarmCounts & { assigned: number; claimed: number };
  agents: { agentKey: string; assigned: number; claimed: number }[];
}

export interface SwarmOverview {
  filters: SwarmOverviewQuery;
  totals: SwarmCounts & { assigned: number; claimed: number; projects: number; agents: number };
  categories: SwarmOverviewCategory[];
  agents: SwarmOverviewAgent[];
  projects: SwarmOverviewProject[];
  cells: SwarmOverviewCell[];
}

/** One Worker aggregate row: deduped open tickets for (project, assignee). */
export interface SwarmOverviewAggregate {
  projectId: string;
  agentKey: string | null;
  open: number;
  ready: number;
  blocked: number;
  inProgress: number;
  inReview: number;
  backlog: number;
}

const emptyCell = (): SwarmCellCounts => ({
  assigned: 0,
  ready: 0,
  claimed: 0,
  blocked: 0,
  inProgress: 0,
  inReview: 0,
  backlog: 0,
});

function addCell(target: SwarmCellCounts, row: SwarmOverviewAggregate): void {
  target.assigned += row.open;
  target.ready += row.ready;
  target.claimed += row.inProgress + row.inReview;
  target.blocked += row.blocked;
  target.inProgress += row.inProgress;
  target.inReview += row.inReview;
  target.backlog += row.backlog;
}

export const SWARM_UNASSIGNED: AgentIdentity = {
  key: "unassigned",
  product: "Unassigned",
  nickname: "Unassigned",
  displayName: "Unassigned",
};

function overviewIdentity(key: string): AgentIdentity {
  return key === "unassigned" ? SWARM_UNASSIGNED : (agentIdentity(key) as AgentIdentity);
}

export function buildSwarmOverview(input: {
  projects: readonly (SwarmProjectRef & { categories: SwarmCategoryRef[] })[];
  aggregates: readonly SwarmOverviewAggregate[];
  query: SwarmOverviewQuery;
}): SwarmOverview {
  const { query } = input;
  // Merge aggregate rows that canonicalise to the same agent (aliases).
  const cellMap = new Map<string, SwarmOverviewCell>();
  for (const row of input.aggregates) {
    if (row.open <= 0) continue;
    const agentKey = canonicalAgentKey(row.agentKey) ?? "unassigned";
    const id = `${row.projectId}\n${agentKey}`;
    const cell = cellMap.get(id) ?? { projectId: row.projectId, agentKey, counts: emptyCell() };
    addCell(cell.counts, row);
    cellMap.set(id, cell);
  }
  const allCells = [...cellMap.values()];

  const agentMatches = (key: string): boolean => {
    if (query.agent && key !== query.agent) return false;
    if (query.product && overviewIdentity(key).product !== query.product) return false;
    return true;
  };
  const categoryMatches = (categories: SwarmCategoryRef[]): boolean => {
    if (!query.category) return true;
    const wanted = query.category.toLowerCase();
    return categories.some(
      (category) =>
        category.id.toLowerCase() === wanted ||
        category.slug.toLowerCase() === wanted ||
        category.name.toLowerCase() === wanted,
    );
  };
  const q = query.q?.toLowerCase() ?? null;
  const projectMatchesQ = (
    project: SwarmProjectRef & { categories: SwarmCategoryRef[] },
    cells: SwarmOverviewCell[],
  ): boolean => {
    if (!q) return true;
    const fields = [
      project.name,
      project.slug,
      project.repo,
      ...project.categories.flatMap((category) => [category.name, category.slug]),
      ...cells.flatMap((cell) => {
        const identity = overviewIdentity(cell.agentKey);
        return [identity.key, identity.nickname, identity.product, identity.displayName];
      }),
    ];
    return fields.some((field) => field?.toLowerCase().includes(q));
  };

  const cellsByProject = new Map<string, SwarmOverviewCell[]>();
  for (const cell of allCells) {
    const list = cellsByProject.get(cell.projectId) ?? [];
    list.push(cell);
    cellsByProject.set(cell.projectId, list);
  }

  const projects: SwarmOverviewProject[] = [];
  for (const project of input.projects) {
    if (!categoryMatches(project.categories)) continue;
    const projectCells = (cellsByProject.get(project.id) ?? []).filter((cell) =>
      agentMatches(cell.agentKey),
    );
    // When filtering by agent/product, only projects that agent holds
    // tickets on survive — that is the "where does X have work" answer.
    if ((query.agent || query.product) && projectCells.length === 0) continue;
    if (!projectMatchesQ(project, cellsByProject.get(project.id) ?? [])) continue;
    const counts = {
      open: 0,
      ready: 0,
      blocked: 0,
      inProgress: 0,
      inReview: 0,
      backlog: 0,
      assigned: 0,
      claimed: 0,
      unassigned: 0,
      unassignedReady: 0,
    };
    for (const cell of cellsByProject.get(project.id) ?? []) {
      counts.open += cell.counts.assigned;
      counts.ready += cell.counts.ready;
      counts.blocked += cell.counts.blocked;
      counts.inProgress += cell.counts.inProgress;
      counts.inReview += cell.counts.inReview;
      counts.backlog += cell.counts.backlog;
      counts.claimed += cell.counts.claimed;
      if (cell.agentKey === "unassigned") {
        counts.unassigned += cell.counts.assigned;
        counts.unassignedReady += cell.counts.ready;
      }
      else counts.assigned += cell.counts.assigned;
    }
    const agents = [...projectCells].sort(
      (a, b) =>
        b.counts.claimed - a.counts.claimed ||
        b.counts.assigned - a.counts.assigned ||
        a.agentKey.localeCompare(b.agentKey),
    );
    projects.push({ ...project, counts, agents });
  }
  projects.sort(
    (a, b) =>
      b.counts.ready - a.counts.ready ||
      b.counts.open - a.counts.open ||
      (a.name ?? a.slug ?? a.id).localeCompare(b.name ?? b.slug ?? b.id),
  );
  const visibleProjectIds = new Set(projects.map((project) => project.id));
  const cells = allCells
    .filter((cell) => visibleProjectIds.has(cell.projectId) && agentMatches(cell.agentKey))
    .sort(
      (a, b) =>
        a.projectId.localeCompare(b.projectId) || b.counts.assigned - a.counts.assigned,
    );

  // Agents: every registry identity (except display-only codex) plus any
  // unknown key holding tickets, plus Unassigned when it holds tickets.
  const agentKeys = new Set<string>(
    AGENT_IDENTITIES.filter((identity) => identity.key !== "codex").map(
      (identity) => identity.key,
    ),
  );
  for (const cell of cells) agentKeys.add(cell.agentKey);
  const projectById = new Map(projects.map((project) => [project.id, project]));
  const agents: SwarmOverviewAgent[] = [...agentKeys]
    .filter((key) => agentMatches(key))
    .map((key) => {
      const own = cells.filter((cell) => cell.agentKey === key);
      const counts = emptyCell();
      for (const cell of own) {
        counts.assigned += cell.counts.assigned;
        counts.ready += cell.counts.ready;
        counts.claimed += cell.counts.claimed;
        counts.blocked += cell.counts.blocked;
        counts.inProgress += cell.counts.inProgress;
        counts.inReview += cell.counts.inReview;
        counts.backlog += cell.counts.backlog;
      }
      return {
        ...overviewIdentity(key),
        counts,
        projectCount: own.length,
        projects: own
          .map((cell) => {
            const project = projectById.get(cell.projectId);
            return {
              projectId: cell.projectId,
              slug: project?.slug ?? null,
              name: project?.name ?? null,
              categories: (project?.categories ?? []).map((category) => category.name),
              counts: cell.counts,
            };
          })
          .sort((a, b) => b.counts.assigned - a.counts.assigned),
      };
    })
    .sort(
      (a, b) =>
        b.counts.claimed - a.counts.claimed ||
        b.counts.assigned - a.counts.assigned ||
        a.nickname.localeCompare(b.nickname),
    );

  // Category summaries over the visible projects (a project in several
  // categories counts in each — his filing is exclusive, so no double
  // count in practice).
  const categoryMap = new Map<string, SwarmOverviewCategory>();
  for (const project of projects) {
    for (const category of project.categories) {
      const summary =
        categoryMap.get(category.id) ??
        ({
          ...category,
          projectCount: 0,
          counts: {
            open: 0,
            ready: 0,
            blocked: 0,
            inProgress: 0,
            inReview: 0,
            backlog: 0,
            assigned: 0,
            claimed: 0,
            unassignedReady: 0,
          },
          agents: [],
        } satisfies SwarmOverviewCategory);
      summary.projectCount += 1;
      summary.counts.open += project.counts.open;
      summary.counts.ready += project.counts.ready;
      summary.counts.blocked += project.counts.blocked;
      summary.counts.inProgress += project.counts.inProgress;
      summary.counts.inReview += project.counts.inReview;
      summary.counts.backlog += project.counts.backlog;
      summary.counts.assigned += project.counts.assigned;
      summary.counts.claimed += project.counts.claimed;
      summary.counts.unassignedReady += project.counts.unassignedReady;
      for (const cell of project.agents) {
        const chip = summary.agents.find((entry) => entry.agentKey === cell.agentKey);
        if (chip) {
          chip.assigned += cell.counts.assigned;
          chip.claimed += cell.counts.claimed;
        } else {
          summary.agents.push({
            agentKey: cell.agentKey,
            assigned: cell.counts.assigned,
            claimed: cell.counts.claimed,
          });
        }
      }
      categoryMap.set(category.id, summary);
    }
  }
  const categories = [...categoryMap.values()]
    .map((category) => ({
      ...category,
      agents: category.agents.sort(
        (a, b) => b.claimed - a.claimed || b.assigned - a.assigned,
      ),
    }))
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));

  const totals = {
    open: 0,
    ready: 0,
    blocked: 0,
    inProgress: 0,
    inReview: 0,
    backlog: 0,
    assigned: 0,
    claimed: 0,
    unassignedReady: 0,
    projects: projects.length,
    agents: agents.filter((agent) => agent.counts.assigned > 0).length,
  };
  for (const project of projects) {
    totals.open += project.counts.open;
    totals.ready += project.counts.ready;
    totals.blocked += project.counts.blocked;
    totals.inProgress += project.counts.inProgress;
    totals.inReview += project.counts.inReview;
    totals.backlog += project.counts.backlog;
    totals.assigned += project.counts.assigned;
    totals.claimed += project.counts.claimed;
    totals.unassignedReady += project.counts.unassignedReady;
  }

  return { filters: query, totals, categories, agents, projects, cells };
}
