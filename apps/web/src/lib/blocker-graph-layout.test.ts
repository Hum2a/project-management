import { describe, expect, it } from "vitest";
import type { ChainNode, RootBlocker } from "@pm/core";
import {
  buildBlockerGraphLayout,
  collectChainIds,
  filterRootsByAgent,
} from "@/lib/blocker-graph-layout";

function ticket(identifier: string, agent: string | null, title = `Ticket ${identifier}`): ChainNode {
  return {
    identifier,
    title,
    agent,
    status: { name: "In Progress", type: "started" },
    project: { id: "proj-1", name: "Core" },
    url: `https://example.com/${identifier}`,
  };
}

describe("buildBlockerGraphLayout", () => {
  it("lays out roots, diamond dependencies, and transitive chains by depth", () => {
    const roots: RootBlocker[] = [
      {
        ticket: ticket("PRJ-1", "grok"),
        unblocks: 3,
        tree: [
          {
            ticket: ticket("PRJ-2", "muse"),
            cycle: false,
            children: [
              {
                ticket: ticket("PRJ-4", "antigravity"),
                cycle: false,
                children: [],
              },
            ],
          },
          {
            ticket: ticket("PRJ-3", "antigravity"),
            cycle: false,
            children: [
              {
                ticket: ticket("PRJ-4", "antigravity"),
                cycle: false,
                children: [],
              },
            ],
          },
        ],
      },
      {
        ticket: ticket("PRJ-10", "muse"),
        unblocks: 1,
        tree: [
          {
            ticket: ticket("PRJ-11", "grok"),
            cycle: false,
            children: [],
          },
        ],
      },
    ];

    const layout = buildBlockerGraphLayout(roots);
    expect(layout.nodes).toHaveLength(6);
    expect(layout.edges).toHaveLength(5);
    expect(layout.columns.map((c) => c.depth)).toEqual([0, 1, 2]);

    const root1 = layout.nodeMap.get("PRJ-1")!;
    const root10 = layout.nodeMap.get("PRJ-10")!;
    const mid2 = layout.nodeMap.get("PRJ-2")!;
    const leaf4 = layout.nodeMap.get("PRJ-4")!;

    expect(root1.depth).toBe(0);
    expect(root1.row).toBe(0);
    expect(root10.row).toBe(1);
    expect(mid2.depth).toBe(1);
    expect(leaf4.depth).toBe(2);
    expect(leaf4.upstream.sort()).toEqual(["PRJ-2", "PRJ-3"]);
    expect(root1.x).toBeLessThan(mid2.x);
    expect(mid2.x).toBeLessThan(leaf4.x);

    const chainFromMid = collectChainIds(layout, "PRJ-2");
    expect([...chainFromMid].sort()).toEqual(["PRJ-1", "PRJ-2", "PRJ-4"]);
    expect(chainFromMid.has("PRJ-10")).toBe(false);
  });

  it("handles cycle edges without infinite recursion", () => {
    const roots: RootBlocker[] = [
      {
        ticket: ticket("PRJ-1", "grok"),
        unblocks: 1,
        tree: [
          {
            ticket: ticket("PRJ-2", "muse"),
            cycle: false,
            children: [
              {
                ticket: ticket("PRJ-1", "grok"),
                cycle: true,
                children: [],
              },
            ],
          },
        ],
      },
    ];

    const layout = buildBlockerGraphLayout(roots);
    expect(layout.nodes).toHaveLength(2);
    const cycleEdge = layout.edges.find((e) => e.from === "PRJ-2" && e.to === "PRJ-1");
    expect(cycleEdge?.cycle).toBe(true);
    expect(cycleEdge?.path).toMatch(/^M /);
  });

  it("filters roots when an agent owns either the root or a downstream blocked ticket", () => {
    const roots: RootBlocker[] = [
      {
        ticket: ticket("PRJ-1", "grok"),
        unblocks: 1,
        tree: [{ ticket: ticket("PRJ-2", "antigravity"), cycle: false, children: [] }],
      },
      {
        ticket: ticket("PRJ-3", "muse"),
        unblocks: 1,
        tree: [{ ticket: ticket("PRJ-4", "slopbot"), cycle: false, children: [] }],
      },
    ];

    expect(filterRootsByAgent(roots, null)).toHaveLength(2);
    expect(filterRootsByAgent(roots, "antigravity").map((r) => r.ticket.identifier)).toEqual(["PRJ-1"]);
    expect(filterRootsByAgent(roots, "muse").map((r) => r.ticket.identifier)).toEqual(["PRJ-3"]);
    expect(filterRootsByAgent(roots, "dot")).toHaveLength(0);
  });

  it("returns an empty layout cleanly when there are no roots", () => {
    const layout = buildBlockerGraphLayout([]);
    expect(layout.nodes).toEqual([]);
    expect(layout.edges).toEqual([]);
    expect(layout.columns).toEqual([]);
    expect(collectChainIds(layout, "PRJ-1").size).toBe(0);
  });
});
