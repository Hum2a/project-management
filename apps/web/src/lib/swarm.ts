import {
  agentIdentityGroups,
  type AgentIdentity,
  type AgentProductGroup,
  type SwarmCounts,
  type SwarmProjectRef,
  type SwarmProjectSummary,
  type SwarmRestriction,
  type SwarmTicket,
} from "@pm/core";

export type { SwarmCounts, SwarmProjectRef, SwarmProjectSummary, SwarmRestriction, SwarmTicket };

/** `GET /api/swarm` body (see docs/swarm.md). */
export interface SwarmResponse {
  generatedAt: string;
  lastSyncAt: string | null;
  project: SwarmProjectRef;
  agent: AgentIdentity | null;
  restriction: SwarmRestriction;
  counts: SwarmCounts;
  queue: SwarmTicket[];
  claimed: SwarmTicket[];
  truncated: boolean;
  fetchTruncated: boolean;
  limit: number;
  prompt: string | null;
}

/** `GET /api/swarm/projects` body. */
export interface SwarmProjectsResponse {
  generatedAt: string;
  lastSyncAt: string | null;
  projects: SwarmProjectSummary[];
  total: number;
}

/**
 * Agents Humza can start: every registry identity except himself (human)
 * and `codex` (display-mapped only, not an auth key — it cannot claim).
 * Grouped by product, then nickname, like everywhere else.
 */
export function swarmAgentGroups(): AgentProductGroup<AgentIdentity>[] {
  return agentIdentityGroups()
    .map((group) => ({
      product: group.product,
      agents: group.agents.filter((identity) => identity.key !== "humza" && identity.key !== "codex"),
    }))
    .filter((group) => group.agents.length > 0);
}

export function isSwarmAgent(key: string | null | undefined): boolean {
  if (!key) return false;
  return swarmAgentGroups().some((group) => group.agents.some((identity) => identity.key === key));
}

/** Searchable project picker: name, slug or repo contains, case-insensitive. */
export function filterSwarmProjects(
  projects: readonly SwarmProjectSummary[],
  query: string,
): SwarmProjectSummary[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...projects];
  return projects.filter((project) =>
    [project.name, project.slug, project.repo, project.id].some((field) =>
      field?.toLowerCase().includes(q),
    ),
  );
}

export function swarmApiPath(project: string, agent: string): string {
  const params = new URLSearchParams({ project, agent });
  return `/api/swarm?${params.toString()}`;
}

import type {
  SwarmOverview,
  SwarmOverviewAgent,
  SwarmOverviewCell,
  SwarmOverviewProject,
} from "@pm/core";

export type { SwarmOverview, SwarmOverviewAgent, SwarmOverviewCell, SwarmOverviewProject };

/** `GET /api/swarm/overview` body (PRJ-989). */
export interface SwarmOverviewResponse extends SwarmOverview {
  generatedAt: string;
  lastSyncAt: string | null;
}

export interface SwarmOverviewFilters {
  q: string;
  category: string | null;
  agent: string | null;
  product: string | null;
}

export interface SwarmMatrixRow {
  project: SwarmOverviewProject;
  /** Cells for the visible agent columns, keyed by agent key. */
  cells: Map<string, SwarmOverviewCell>;
}

export interface SwarmMatrix {
  rows: SwarmMatrixRow[];
  /** Agent columns holding tickets in the filtered view, busiest first. */
  columns: (SwarmOverviewAgent & { visibleAssigned: number; visibleClaimed: number })[];
}

/**
 * Local matrix filtering over one unfiltered overview fetch, so category /
 * product / search taps are instant. Mirrors the API filters: an agent or
 * product filter keeps only projects that agent/product holds tickets on.
 */
export function filterSwarmOverview(
  overview: SwarmOverview,
  filters: SwarmOverviewFilters,
): SwarmMatrix {
  const q = filters.q.trim().toLowerCase();
  const agentByKey = new Map(overview.agents.map((agent) => [agent.key, agent]));
  const cellVisible = (cell: SwarmOverviewCell): boolean => {
    if (filters.agent && cell.agentKey !== filters.agent) return false;
    if (filters.product && agentByKey.get(cell.agentKey)?.product !== filters.product) {
      return false;
    }
    return true;
  };
  const rows: SwarmMatrixRow[] = [];
  for (const project of overview.projects) {
    if (
      filters.category &&
      !project.categories.some(
        (category) => category.slug === filters.category || category.id === filters.category,
      )
    ) {
      continue;
    }
    const visibleCells = project.agents.filter(cellVisible);
    if ((filters.agent || filters.product) && visibleCells.length === 0) continue;
    if (q) {
      const fields = [
        project.name,
        project.slug,
        project.repo,
        ...project.categories.flatMap((category) => [category.name, category.slug]),
        ...project.agents.flatMap((cell) => {
          const identity = agentByKey.get(cell.agentKey);
          return identity
            ? [identity.key, identity.nickname, identity.product, identity.displayName]
            : [cell.agentKey];
        }),
      ];
      if (!fields.some((field) => field?.toLowerCase().includes(q))) continue;
    }
    rows.push({
      project,
      cells: new Map(visibleCells.map((cell) => [cell.agentKey, cell])),
    });
  }
  const totals = new Map<string, { assigned: number; claimed: number }>();
  for (const row of rows) {
    for (const cell of row.cells.values()) {
      const total = totals.get(cell.agentKey) ?? { assigned: 0, claimed: 0 };
      total.assigned += cell.counts.assigned;
      total.claimed += cell.counts.claimed;
      totals.set(cell.agentKey, total);
    }
  }
  const columns = [...totals.entries()]
    .map(([key, total]) => {
      const agent = agentByKey.get(key);
      return agent
        ? { ...agent, visibleAssigned: total.assigned, visibleClaimed: total.claimed }
        : null;
    })
    .filter((agent): agent is NonNullable<typeof agent> => agent != null)
    .sort(
      (a, b) =>
        b.visibleClaimed - a.visibleClaimed ||
        b.visibleAssigned - a.visibleAssigned ||
        a.nickname.localeCompare(b.nickname),
    );
  return { rows, columns };
}

/** `POST /api/swarm/assign` body (PRJ-991). */
export interface SwarmAssignResult {
  project: SwarmProjectRef;
  agent: string | null;
  updated: { id: string; key: string; from: string | null; to: string | null }[];
  unchanged: { id: string; key: string; agent: string | null }[];
  undo: { project: string; assignments: { id: string; agent: string | null }[] };
}

/** Queue assignment filter chips on /swarm (PRJ-991). */
export type SwarmQueueFilter = "all" | "unassigned" | "mine" | "others";

export function filterSwarmQueue(
  queue: readonly SwarmTicket[],
  filter: SwarmQueueFilter,
  agent: string,
): SwarmTicket[] {
  switch (filter) {
    case "unassigned":
      return queue.filter((ticket) => !ticket.agentKey);
    case "mine":
      return queue.filter((ticket) => ticket.agentKey === agent);
    case "others":
      return queue.filter((ticket) => ticket.agentKey && ticket.agentKey !== agent);
    default:
      return [...queue];
  }
}
