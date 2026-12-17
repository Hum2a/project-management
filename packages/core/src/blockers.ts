import { agentIdentity, canonicalAgentKey, groupAgentsByProduct } from "./agents.ts";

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
  /** Product/nickname identity (PRJ-707); null product/nickname when unassigned. */
  product: string | null;
  nickname: string | null;
  displayName: string;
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

export interface ChainNode {
  identifier: string;
  title: string | null;
  url: string | null;
  status: BlockerStatus;
  agent: string | null;
  project: { id: string | null; name: string | null };
}

/** Blockers from the nearest hop out to the root. The last step is the root when `cycle` is false. */
export interface BlockerChainPath {
  steps: ChainNode[];
  root: string | null;
  cycle: boolean;
}

export interface WaitingTicket {
  ticket: ChainNode;
  paths: BlockerChainPath[];
}

export interface BlockerTreeNode {
  ticket: ChainNode;
  cycle: boolean;
  children: BlockerTreeNode[];
}

export interface RootBlocker {
  ticket: ChainNode;
  /** Distinct open blocked tickets this root transitively unblocks. */
  unblocks: number;
  tree: BlockerTreeNode[];
}

export interface BlockerPaths {
  roots: RootBlocker[];
  waiting: WaitingTicket[];
}

export interface BlockersReport {
  generatedAt: string;
  lastSyncAt: string | null;
  filters: { agent: string | null; project: string | null };
  totals: { blocked: number; blocking: number };
  agents: AgentBlockerGroup[];
  /** Same agent groups bucketed by product, then nickname. */
  productGroups: { product: string; agents: string[]; blocked: number; blocking: number }[];
  unassigned: AgentBlockerGroup;
  projects: ProjectBlockerCount[];
  paths: BlockerPaths;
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
  const identity = agentIdentity(agent);
  return {
    agent,
    product: identity?.product ?? null,
    nickname: identity?.nickname ?? null,
    displayName: identity?.displayName ?? "Unassigned",
    blocked: 0,
    blocking: 0,
    blockedTickets: [],
    blockingTickets: [],
  };
}

const PATH_CAP = 16;

function chainNode(issue: BlockerIssueInput): ChainNode {
  return {
    identifier: issue.identifier,
    title: issue.title,
    url: issue.url,
    status: { name: issue.stateName, type: issue.stateType },
    agent: issue.agent,
    project: { id: issue.projectId, name: issue.projectName },
  };
}

function pushId(map: Map<string, string[]>, key: string, value: string) {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

/**
 * Walk open `blocked by` edges to the tickets nothing else blocks.
 * `scopeIds` limits which blocked tickets count. Null counts every open blocked ticket.
 * Cycles are recorded and not followed again.
 */
export function buildBlockerPaths(
  rawIssues: readonly BlockerIssueInput[],
  edges: readonly BlockerEdgeInput[],
  scopeIds: ReadonlySet<string> | null = null,
): BlockerPaths {
  const issues = rawIssues.map((issue) => ({ ...issue, agent: canonicalAgentKey(issue.agent) }));
  const byId = new Map(issues.map((issue) => [issue.id, issue]));
  const openBlocked = new Set(
    issues.filter((issue) => issue.blocked && isOpenDashboardTicket(issue)).map((issue) => issue.id),
  );
  const inScope = (id: string) => (scopeIds == null ? true : scopeIds.has(id));
  const compareId = (a: string, b: string) => (byId.get(a)?.identifier ?? a).localeCompare(byId.get(b)?.identifier ?? b);

  const blockersOf = new Map<string, string[]>();
  const blocksOf = new Map<string, string[]>();
  const seenEdge = new Set<string>();
  for (const edge of edges) {
    if (!edge.blockerId || !edge.blockedId || edge.blockerId === edge.blockedId) continue;
    if (!openBlocked.has(edge.blockedId)) continue;
    const blocker = byId.get(edge.blockerId);
    if (!blocker || blocker.deleted || !isOpenDashboardTicket(blocker)) continue;
    const key = `${edge.blockerId}\0${edge.blockedId}`;
    if (seenEdge.has(key)) continue;
    seenEdge.add(key);
    pushId(blockersOf, edge.blockedId, edge.blockerId);
    pushId(blocksOf, edge.blockerId, edge.blockedId);
  }
  for (const list of blockersOf.values()) list.sort(compareId);
  for (const list of blocksOf.values()) list.sort(compareId);

  const pathsFor = (ticketId: string): BlockerChainPath[] => {
    const out: BlockerChainPath[] = [];
    const dfs = (id: string, stack: string[], steps: ChainNode[]) => {
      if (out.length >= PATH_CAP) return;
      const nexts = blockersOf.get(id) ?? [];
      if (nexts.length === 0) {
        const root = steps[steps.length - 1];
        if (root) out.push({ steps: steps.slice(), root: root.identifier, cycle: false });
        return;
      }
      for (const next of nexts) {
        if (out.length >= PATH_CAP) return;
        const blocker = byId.get(next);
        if (!blocker) continue;
        if (stack.includes(next)) {
          out.push({ steps: [...steps, chainNode(blocker)], root: null, cycle: true });
          continue;
        }
        steps.push(chainNode(blocker));
        stack.push(next);
        dfs(next, stack, steps);
        stack.pop();
        steps.pop();
      }
    };
    dfs(ticketId, [ticketId], []);
    return out;
  };

  const waiting: WaitingTicket[] = [...openBlocked]
    .filter((id) => inScope(id))
    .sort(compareId)
    .map((id) => ({ ticket: chainNode(byId.get(id)!), paths: pathsFor(id) }));

  const countUnblocks = (rootId: string): number => {
    const seen = new Set<string>();
    const stack = [rootId];
    while (stack.length > 0) {
      const id = stack.pop();
      if (!id) continue;
      for (const child of blocksOf.get(id) ?? []) {
        if (seen.has(child) || !openBlocked.has(child) || !inScope(child)) continue;
        seen.add(child);
        stack.push(child);
      }
    }
    return seen.size;
  };

  const treeFrom = (rootId: string): BlockerTreeNode[] => {
    const walk = (id: string, stack: Set<string>): BlockerTreeNode[] => {
      const children: BlockerTreeNode[] = [];
      for (const child of blocksOf.get(id) ?? []) {
        if (!openBlocked.has(child) || !inScope(child)) continue;
        const issue = byId.get(child);
        if (!issue) continue;
        if (stack.has(child)) {
          children.push({ ticket: chainNode(issue), cycle: true, children: [] });
          continue;
        }
        stack.add(child);
        children.push({ ticket: chainNode(issue), cycle: false, children: walk(child, stack) });
        stack.delete(child);
      }
      return children;
    };
    return walk(rootId, new Set([rootId]));
  };

  const roots: RootBlocker[] = [];
  for (const blockerId of blocksOf.keys()) {
    const blocker = byId.get(blockerId);
    if (!blocker || !isOpenDashboardTicket(blocker)) continue;
    if ((blockersOf.get(blockerId) ?? []).length > 0) continue;
    const unblocks = countUnblocks(blockerId);
    if (unblocks === 0) continue;
    roots.push({ ticket: chainNode(blocker), unblocks, tree: treeFrom(blockerId) });
  }
  roots.sort((a, b) => b.unblocks - a.unblocks || a.ticket.identifier.localeCompare(b.ticket.identifier));
  return { roots, waiting };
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

  const scopeIds = input.projectIds == null
    ? null
    : new Set(openBlocked.filter((issue) => projectOk(issue)).map((issue) => issue.id));
  const discovered = buildBlockerPaths(issues, [...pairs.values()], scopeIds);
  const issueByIdentifier = new Map(issues.map((issue) => [issue.identifier, issue]));
  const paths: BlockerPaths = {
    roots: discovered.roots.filter((root) => {
      const issue = issueByIdentifier.get(root.ticket.identifier);
      return issue ? agentOk(issue) : input.agent == null;
    }),
    waiting: discovered.waiting.filter((row) => {
      const issue = issueByIdentifier.get(row.ticket.identifier);
      return issue ? agentOk(issue) : false;
    }),
  };

  return {
    generatedAt: input.generatedAt,
    lastSyncAt: input.lastSyncAt,
    filters: { agent: input.agent, project: input.project },
    totals: {
      blocked: agents.reduce((sum, group) => sum + group.blocked, 0) + unassignedOut.blocked,
      blocking: agents.reduce((sum, group) => sum + group.blocking, 0) + unassignedOut.blocking,
    },
    agents,
    productGroups: groupAgentsByProduct(agents, (group) => group.agent).map((group) => ({
      product: group.product,
      agents: group.agents.map((entry) => entry.agent ?? "unassigned"),
      blocked: group.agents.reduce((sum, entry) => sum + entry.blocked, 0),
      blocking: group.agents.reduce((sum, entry) => sum + entry.blocking, 0),
    })),
    unassigned: unassignedOut,
    projects: [...projects.values()].sort(
      (a, b) => b.blocked - a.blocked || b.blocking - a.blocking || (a.name ?? "\uffff").localeCompare(b.name ?? "\uffff"),
    ),
    paths,
  };
}
