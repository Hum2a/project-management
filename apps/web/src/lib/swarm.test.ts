import { describe, expect, it } from "vitest";
import { filterSwarmProjects, isSwarmAgent, swarmAgentGroups, swarmApiPath, type SwarmProjectSummary } from "./swarm";

const projects: SwarmProjectSummary[] = [
  {
    id: "p1", name: "Lifesmart", slug: "lifesmart", state: "started", url: null, archivedAt: null,
    repo: "Hum2a/lifesmart",
    counts: { open: 5, ready: 3, blocked: 1, inProgress: 1, inReview: 0, backlog: 0 },
  },
  {
    id: "p2", name: "Kart Party", slug: "kart-party", state: "started", url: null, archivedAt: null,
    repo: null,
    counts: { open: 2, ready: 0, blocked: 2, inProgress: 0, inReview: 0, backlog: 0 },
  },
];

describe("swarm web helpers (PRJ-988)", () => {
  it("groups startable agents by product, excluding Humza and codex", () => {
    const groups = swarmAgentGroups();
    const keys = groups.flatMap((group) => group.agents.map((identity) => identity.key));
    expect(keys).toContain("muse");
    expect(keys).toContain("persona-bot");
    expect(keys).not.toContain("humza");
    expect(keys).not.toContain("codex");
    const grokbot = groups.find((group) => group.product === "Grokbot");
    expect(grokbot?.agents.map((identity) => identity.nickname)).toContain("Mudkip");
    expect(isSwarmAgent("dot")).toBe(true);
    expect(isSwarmAgent("humza")).toBe(false);
    expect(isSwarmAgent(null)).toBe(false);
  });

  it("filters projects by name, slug or repo", () => {
    expect(filterSwarmProjects(projects, "").map((p) => p.slug)).toEqual(["lifesmart", "kart-party"]);
    expect(filterSwarmProjects(projects, "KART").map((p) => p.slug)).toEqual(["kart-party"]);
    expect(filterSwarmProjects(projects, "hum2a/life").map((p) => p.slug)).toEqual(["lifesmart"]);
    expect(filterSwarmProjects(projects, "nope")).toEqual([]);
  });

  it("builds the API path", () => {
    expect(swarmApiPath("lifesmart", "dot")).toBe("/api/swarm?project=lifesmart&agent=dot");
  });
});
