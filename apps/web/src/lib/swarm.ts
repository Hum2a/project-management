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
