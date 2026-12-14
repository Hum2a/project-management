import { canonicalAgentKey } from "./agents.ts";

/**
 * Open blocked work, grouped for an orchestrator.
 * "Blocked" is `issues.blocked`, the same flag the dashboard stores
 * (a `blocked` label or an incoming `blocks` relation at sync time).
 * "Open" matches project health: not deleted, not completed, not canceled,
 * and the row counts in dashboard stats (not a pull request, not a mirror).
 */

export interface BlockerStatus {
  name: string | null;
  type: string | null;
}

export interface BlockerParty {
  identifier: string;
  title: string | null;
  status: BlockerStatus;
  agent: string | null;
}

export interface BlockedTicket {
  identifier: string;
  title: string | null;
  project: { id: string | null; name: string | null };
  url: string | null;
  status: BlockerStatus;
  blockedBy: BlockerParty[];
}

export interface BlockingTicket {
  identifier: string;
  title: string | null;
  project: { id: string | null; name: string | null };
  url: string | null;
  status: BlockerStatus;
  blocks: BlockerParty[];
}

export interface AgentBlockerGroup {
  agent: string | null;
  blocked: number;
  blocking: number;
  blockedTickets: BlockedTicket[];
  blockingTickets: BlockingTicket[];
}

export interface ProjectBlockerCount {
  id: string | null;
  name: string | null;
  blocked: number;
  blocking: number;
}

export interface BlockersReport {
  generatedAt: string;
  lastSyncAt: string | null;
  filters: { agent: string | null; project: string | null };
  totals: { blocked: number; blocking: number };
  agents: AgentBlockerGroup[];
  unassigned: AgentBlockerGroup;
  projects: ProjectBlockerCount[];
}

export interface BlockerIssueInput {
  id: string;
  identifier: string;
  title: string | null;
  url: string | null;
  stateName: string | null;
  stateType: string | null;
  projectId: string | null;
  projectName: string | null;
  agent: string | null;
  blocked: boolean;
  deleted: boolean;
  countsInStats: boolean;
  kind: string | null;
}

export interface BlockerEdgeInput {
  blockerId: string;
  blockedId: string;
}

const UNASSIGNED_FILTERS = new Set(["unassigned", "none", "unlabeled", "unlabelled"]);

export function parseBlockerFilters(input: {
  agent?: string | null;
  project?: string | null;
}): { ok: true; agent: string | null; project: string | null } | { ok: false; error: string } {
  const project = input.project?.trim() ?? "";
  if (project.length > 200) return { ok: false, error: "invalid project" };
  const agentRaw = input.agent?.trim() ?? "";
  if (!agentRaw) return { ok: true, agent: null, project: project || null };
  if (agentRaw.length > 80) return { ok: false, error: "invalid agent" };
  if (UNASSIGNED_FILTERS.has(agentRaw.toLowerCase())) return { ok: true, agent: "unassigned", project: project || null };
  const key = canonicalAgentKey(agentRaw);
  if (!key || !/^[a-z0-9_-]+$/.test(key)) return { ok: false, error: "invalid agent" };
  return { ok: true, agent: key, project: project || null };
}

export function isOpenDashboardTicket(
  issue: Pick<BlockerIssueInput, "deleted" | "stateType" | "countsInStats" | "kind">,
): boolean {
  if (issue.deleted || !issue.countsInStats) return false;
  if ((issue.kind ?? "issue") === "pull_request") return false;
  const type = issue.stateType ?? "";
  return type !== "completed" && type !== "canceled";
}

function byIdentifier(a: { identifier: string }, b: { identifier: string }): number {
  return a.identifier.localeCompare(b.identifier);
}

function statusOf(issue: BlockerIssueInput): BlockerStatus {
  return { name: issue.stateName, type: issue.stateType };
}

function partyOf(issue: BlockerIssueInput): BlockerParty {
  return {
    identifier: issue.identifier,
    title: issue.title,
    status: statusOf(issue),
    agent: issue.agent,
  };
}

function emptyGroup(agent: string | null): AgentBlockerGroup {
  return { agent, blocked: 0, blocking: 0, blockedTickets: [], blockingTickets: [] };
}

export function buildBlockersReport(input: {
  issues: readonly BlockerIssueInput[];
  edges: readonly BlockerEdgeInput[];
  generatedAt: string;
  lastSyncAt: string | null;
  agent: string | null;
  project: string | null;
  /** Null means no project filter. An empty list means the filter matched nothing. */
  projectIds: readonly string[] | null;
}): BlockersReport {
  const issues = input.issues.map((issue) => ({ ...issue, agent: canonicalAgentKey(issue.agent) }));
  const byId = new Map<string, BlockerIssueInput>();
  for (const issue of issues) byId.set(issue.id, issue);

  const projectOk = (issue: BlockerIssueInput) =>
    input.projectIds == null || (issue.projectId != null && input.projectIds.includes(issue.projectId));
  const agentOk = (issue: BlockerIssueInput) => {
    if (input.agent == null) return true;
    if (input.agent === "unassigned") return issue.agent == null;
    return issue.agent === input.agent;
  };

  const openBlocked = issues.filter((issue) => issue.blocked && isOpenDashboardTicket(issue));
  const openBlockedIds = new Set(openBlocked.map((issue) => issue.id));

  const pairs = new Map<string, { blockerId: string; blockedId: string }>();
  for (const edge of input.edges) {
    if (!edge.blockerId || !edge.blockedId || edge.blockerId === edge.blockedId) continue;
    if (!openBlockedIds.has(edge.blockedId)) continue;
    if (!byId.has(edge.blockerId)) continue;
    const blocker = byId.get(edge.blockerId);
    if (!blocker || blocker.deleted) continue;
    pairs.set(`${edge.blockerId}\0${edge.blockedId}`, edge);
  }

  const blockedBy = new Map<string, BlockerParty[]>();
  const blocks = new Map<string, BlockerParty[]>();
  for (const edge of pairs.values()) {
    const blocker = byId.get(edge.blockerId);
    const blocked = byId.get(edge.blockedId);
    if (!blocker || !blocked) continue;
    const onto = blockedBy.get(edge.blockedId) ?? [];
    onto.push(partyOf(blocker));
    blockedBy.set(edge.blockedId, onto);
    if (!isOpenDashboardTicket(blocker)) continue;
    const from = blocks.get(edge.blockerId) ?? [];
    from.push(partyOf(blocked));
    blocks.set(edge.blockerId, from);
  }

  const groups = new Map<string, AgentBlockerGroup>();
  const unassigned = emptyGroup(null);

  const take = (issue: BlockerIssueInput): AgentBlockerGroup | null => {
    if (!projectOk(issue) || !agentOk(issue)) return null;
    if (issue.agent == null) return unassigned;
    const existing = groups.get(issue.agent);
    if (existing) return existing;
    const created = emptyGroup(issue.agent);
    groups.set(issue.agent, created);
    return created;
  };

  for (const issue of openBlocked) {
    const group = take(issue);
    if (!group) continue;
    const related = blockedBy.get(issue.id) ?? [];
    related.sort(byIdentifier);
    group.blockedTickets.push({
      identifier: issue.identifier,
      title: issue.title,
      project: { id: issue.projectId, name: issue.projectName },
      url: issue.url,
      status: statusOf(issue),
      blockedBy: related,
    });
  }

  for (const [blockerId, related] of blocks) {
    const issue = byId.get(blockerId);
    if (!issue || !isOpenDashboardTicket(issue)) continue;
    const group = take(issue);
    if (!group) continue;
    related.sort(byIdentifier);
    group.blockingTickets.push({
      identifier: issue.identifier,
      title: issue.title,
      project: { id: issue.projectId, name: issue.projectName },
      url: issue.url,
      status: statusOf(issue),
      blocks: related,
    });
  }

  const finish = (group: AgentBlockerGroup) => {
    group.blockedTickets.sort(byIdentifier);
    group.blockingTickets.sort(byIdentifier);
    group.blocked = group.blockedTickets.length;
    group.blocking = group.blockingTickets.length;
  };
  for (const group of groups.values()) finish(group);
  finish(unassigned);

  const ranked = [...groups.values()]
    .filter((group) => group.blocked > 0 || group.blocking > 0)
    .sort((a, b) => b.blocked - a.blocked || b.blocking - a.blocking || (a.agent ?? "").localeCompare(b.agent ?? ""));

  const showUnassigned = input.agent == null || input.agent === "unassigned";
  const unassignedOut = showUnassigned ? unassigned : emptyGroup(null);
  const agents = input.agent === "unassigned" ? [] : ranked;

  const projects = new Map<string, ProjectBlockerCount>();
  const bump = (issue: { project: { id: string | null; name: string | null } }, field: "blocked" | "blocking") => {
    const key = issue.project.id ?? "";
    const row = projects.get(key) ?? { id: issue.project.id, name: issue.project.name, blocked: 0, blocking: 0 };
    row[field] += 1;
    projects.set(key, row);
  };
  for (const group of [...agents, unassignedOut]) {
    for (const ticket of group.blockedTickets) bump(ticket, "blocked");
    for (const ticket of group.blockingTickets) bump(ticket, "blocking");
  }

  return {
    generatedAt: input.generatedAt,
    lastSyncAt: input.lastSyncAt,
    filters: { agent: input.agent, project: input.project },
    totals: {
      blocked: agents.reduce((sum, group) => sum + group.blocked, 0) + unassignedOut.blocked,
      blocking: agents.reduce((sum, group) => sum + group.blocking, 0) + unassignedOut.blocking,
    },
    agents,
    unassigned: unassignedOut,
    projects: [...projects.values()].sort(
      (a, b) => b.blocked - a.blocked || b.blocking - a.blocking || (a.name ?? "\uffff").localeCompare(b.name ?? "\uffff"),
    ),
  };
}
