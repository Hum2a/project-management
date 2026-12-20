import { describe, expect, it } from "vitest";
import {
  AGENT_IDENTITIES,
  AGENT_PRODUCTS,
  KNOWN_AGENTS,
  agentDisplayName,
  agentIdentity,
  agentIdentityGroups,
  agentInProduct,
  agentKeysForProduct,
  agentMatchesSearch,
  agentNickname,
  agentProduct,
  groupAgentsByProduct,
  normalizeAgentProduct,
} from "../src/agents.ts";
import { BOARD_AGENTS } from "../src/board.ts";

describe("agent identity product + nickname (PRJ-707)", () => {
  it("maps every board agent, keeping keys stable", () => {
    for (const key of BOARD_AGENTS) {
      const identity = agentIdentity(key);
      expect(identity?.key, key).toBe(key);
      expect(identity?.product, key).toBeTruthy();
      expect(identity?.nickname, key).toBeTruthy();
    }
    // No new auth identities are minted by the display layer.
    expect([...BOARD_AGENTS]).toEqual([...KNOWN_AGENTS, "persona-bot"]);
    expect(KNOWN_AGENTS).not.toContain("codex");
  });

  it("matches Humza's mapping", () => {
    expect(agentIdentity("muse")).toEqual({
      key: "muse", product: "Muse", nickname: "Turtwig", displayName: "Turtwig (Muse)",
    });
    expect(agentIdentity("grok")).toEqual({
      key: "grok", product: "Grokbot", nickname: "Mudkip", displayName: "Mudkip (Grokbot)",
    });
    expect(agentIdentity("persona-bot")).toMatchObject({ product: "Grokbot", nickname: "Persona Bot" });
    expect(agentIdentity("dot")).toMatchObject({ product: "GPT", nickname: "Dot" });
    expect(agentIdentity("codex")).toMatchObject({ product: "GPT", nickname: "Codex", displayName: "Codex (GPT)" });
    expect(agentIdentity("antigravity")).toEqual({
      key: "antigravity", product: "Antigravity", nickname: "Antigravity", displayName: "Antigravity",
    });
    expect(agentIdentity("claude")?.displayName).toBe("Claude");
    expect(agentIdentity("opencode")).toMatchObject({ product: "OpenCode", nickname: "OpenCode" });
    expect(agentIdentity("lifesmart-junior")).toEqual({
      key: "lifesmart-junior",
      product: "Grokbot",
      nickname: "LifeSmart Junior",
      displayName: "LifeSmart Junior (Grokbot)",
    });
    expect(agentIdentity("tepig")).toEqual({
      key: "tepig", product: "Hermes", nickname: "Tepig", displayName: "Tepig (Hermes)",
    });
    expect(agentIdentity("humza")).toMatchObject({ product: "Human", nickname: "Humza" });
  });

  it("groups the independent Grokbot bots under Grokbot with own nicknames", () => {
    expect(agentKeysForProduct("Grokbot")).toEqual([
      "grok", "masterb8er", "bgr8m8", "lifesmart-junior", "adens-bot", "slopbot", "persona-bot",
    ]);
    const nicknames = agentKeysForProduct("grokbot").map((key) => agentNickname(key));
    expect(new Set(nicknames).size).toBe(nicknames.length);
    expect(agentKeysForProduct("GPT")).toEqual(["dot", "codex"]);
    expect(agentKeysForProduct("Muse")).toEqual(["muse"]);
    expect(agentKeysForProduct("Hermes")).toEqual(["tepig"]);
    expect(AGENT_PRODUCTS).toContain("Hermes");
  });

  it("resolves aliases, labels and case to the canonical identity", () => {
    expect(agentIdentity("turtwig")?.key).toBe("muse");
    expect(agentIdentity("mudkip")?.key).toBe("grok");
    expect(agentIdentity("hermes")?.key).toBe("tepig");
    expect(agentIdentity("agent:muse")?.displayName).toBe("Turtwig (Muse)");
    expect(agentIdentity("  GROK ")?.nickname).toBe("Mudkip");
    expect(agentDisplayName(null)).toBe("Unassigned");
    expect(agentIdentity("")).toBeNull();
    expect(agentIdentity(undefined)).toBeNull();
    expect(agentProduct(null)).toBeNull();
  });

  it("falls back to product == nickname for unknown keys", () => {
    expect(agentIdentity("new-bot")).toEqual({
      key: "new-bot", product: "New Bot", nickname: "New Bot", displayName: "New Bot",
    });
  });

  it("normalizes product filters and rejects unknown products", () => {
    expect(normalizeAgentProduct("grokbot")).toBe("Grokbot");
    expect(normalizeAgentProduct(" Grok Bot ")).toBe("Grokbot");
    expect(normalizeAgentProduct("gpt")).toBe("GPT");
    expect(normalizeAgentProduct("nope")).toBeNull();
    expect(normalizeAgentProduct("")).toBeNull();
    expect(normalizeAgentProduct(null)).toBeNull();
    expect(agentInProduct("persona-bot", "grokbot")).toBe(true);
    expect(agentInProduct("muse", "grokbot")).toBe(false);
    expect(agentInProduct("muse", "nope")).toBe(false);
    expect(agentKeysForProduct("nope")).toEqual([]);
  });

  it("searches by key, alias, product, nickname and display name", () => {
    for (const q of ["muse", "turtwig", "Muse", "Turtwig (Muse)", "TURT"]) {
      expect(agentMatchesSearch("muse", q), q).toBe(true);
    }
    expect(agentMatchesSearch("grok", "mudkip")).toBe(true);
    expect(agentMatchesSearch("persona-bot", "grokbot")).toBe(true);
    expect(agentMatchesSearch("persona-bot", "persona")).toBe(true);
    expect(agentMatchesSearch("dot", "gpt")).toBe(true);
    expect(agentMatchesSearch("tepig", "hermes")).toBe(true);
    expect(agentMatchesSearch("tepig", "Tepig (Hermes)")).toBe(true);
    expect(agentMatchesSearch("muse", "grokbot")).toBe(false);
    expect(agentMatchesSearch("muse", "")).toBe(true);
    expect(agentMatchesSearch(null, "muse")).toBe(false);
  });

  it("groups by product then nickname", () => {
    const groups = groupAgentsByProduct(
      ["persona-bot", "muse", "grok", "dot", "codex", "claude", "unknown-bot", null],
      (key) => key,
    );
    expect(groups.map((group) => group.product)).toEqual([
      "Claude", "GPT", "Grokbot", "Muse", "Unknown Bot", "Unassigned",
    ]);
    // Nickname order inside Grokbot: Mudkip before Persona Bot.
    expect(groups[2]?.agents).toEqual(["grok", "persona-bot"]);
    expect(groups[1]?.agents).toEqual(["codex", "dot"]);
  });

  it("identity groups cover the registry and honour product/query filters", () => {
    const all = agentIdentityGroups();
    expect(all.flatMap((group) => group.agents.map((a) => a.key)).sort()).toEqual(
      AGENT_IDENTITIES.map((a) => a.key).sort(),
    );
    expect(all.map((group) => group.product)).toEqual([...AGENT_PRODUCTS]);
    expect(agentIdentityGroups("grokbot")).toHaveLength(1);
    expect(agentIdentityGroups("grokbot")[0]?.agents).toHaveLength(7);
    expect(agentIdentityGroups(null, "turtwig")[0]?.agents.map((a) => a.key)).toEqual(["muse"]);
    expect(agentIdentityGroups("nope")).toEqual([]);
    expect(agentIdentityGroups("GPT", "dot")[0]?.agents.map((a) => a.key)).toEqual(["dot"]);
  });
});

describe("blockers product grouping (PRJ-707)", () => {
  it("annotates agent groups and buckets them by product", async () => {
    const { buildBlockersReport } = await import("../src/blockers.ts");
    const base = {
      title: "t", url: null, stateName: "In Progress", stateType: "started",
      projectId: "p", projectName: "P", blocked: true, deleted: false,
      countsInStats: true, kind: "issue",
    };
    const report = buildBlockersReport({
      issues: [
        { ...base, id: "1", identifier: "PRJ-1", agent: "grok" },
        { ...base, id: "2", identifier: "PRJ-2", agent: "persona-bot" },
        { ...base, id: "3", identifier: "PRJ-3", agent: "muse" },
      ],
      edges: [],
      generatedAt: "2026-12-17T00:00:00.000Z",
      lastSyncAt: null,
      agent: null,
      project: null,
      projectIds: null,
    });
    expect(report.agents.find((g) => g.agent === "grok")).toMatchObject({
      product: "Grokbot", nickname: "Mudkip", displayName: "Mudkip (Grokbot)",
    });
    expect(report.productGroups).toEqual([
      { product: "Grokbot", agents: ["grok", "persona-bot"], blocked: 2, blocking: 0 },
      { product: "Muse", agents: ["muse"], blocked: 1, blocking: 0 },
    ]);
    expect(report.unassigned).toMatchObject({ product: null, displayName: "Unassigned" });
  });
});
