import { describe, expect, it } from "vitest";
import {
  blankDraft,
  categoriesForProject,
  categoryTree,
  descendantIds,
  draftPayload,
  filterCategories,
  flattenTree,
  movedSiblingIds,
  normalizeCategoriesResponse,
  parseList,
  rulesMatchProject,
  safeColour,
  slugify,
  uncategorisedIds,
  type Category,
} from "./categories.ts";

const category = (partial: Partial<Category>): Category => ({
  id: "c1",
  name: "Games",
  slug: "games",
  description: null,
  colour: "#f59e0b",
  icon: "🎮",
  parentId: null,
  sortOrder: 0,
  rules: { nameContains: [], agents: [], products: [], includeProjectIds: [], excludeProjectIds: [], includeAgents: [], includeProducts: [], ticketCategories: [], allowMultiple: true, requireApproval: false },
  permissions: { defaultLevel: "view", inherit: true, agents: {}, products: {}, humansLevel: "manage" },
  archived: false,
  projectIds: [],
  projectCount: 0,
  audit: [],
  ...partial,
});

describe("normalizeCategoriesResponse", () => {
  it("accepts aliases and fills defaults", () => {
    const response = normalizeCategoriesResponse({
      categories: [
        {
          id: "a", name: "Apps", color: "#3b82f6", archivedAt: "2026-12-01T00:00:00Z",
          projectIds: ["p1", "p1"], rules: { contains: "kart, bounce" },
          permissions: { default: "edit", agents: [{ agentKey: "muse", level: "manage" }] },
        },
        { id: "b", name: "Games" },
      ],
      uncategorizedProjectIds: ["p9"],
    });
    expect(response.categories[0]).toMatchObject({ colour: "#3b82f6", archived: true, projectCount: 1 });
    expect(response.categories[0]?.rules.nameContains).toEqual(["kart", "bounce"]);
    expect(response.categories[0]?.permissions).toMatchObject({ defaultLevel: "edit", agents: { muse: "manage" } });
    expect(response.categories[1]).toMatchObject({ slug: "games", archived: false, projectIds: [] });
    expect(response.uncategorisedProjectIds).toEqual(["p9"]);
  });

  it("reads the real backend shape (nested autoAssign, humans level)", () => {
    const response = normalizeCategoriesResponse({
      categories: [{
        id: "cat-games", name: "Games", slug: "games", colour: "#7c3aed", archived: false,
        projectIds: ["p1"], projectCount: 1,
        rules: {
          includeProjectIds: [], excludeProjectIds: ["p2"], includeAgents: [], includeProducts: [],
          ticketCategories: ["defects"],
          autoAssign: { nameContains: ["kart"], agentKeys: ["muse"], products: ["Grokbot"] },
          allowMultiple: false, requireApproval: true,
        },
        permissions: { defaultLevel: "view", inherit: true, agents: {}, products: { Grokbot: "edit" }, humans: { level: "manage" } },
      }],
      uncategorisedProjectIds: [],
      total: 1,
    });
    expect(response.categories[0]?.rules).toMatchObject({
      nameContains: ["kart"], agents: ["muse"], products: ["Grokbot"],
      excludeProjectIds: ["p2"], ticketCategories: ["defects"], allowMultiple: false, requireApproval: true,
    });
    expect(response.categories[0]?.permissions.humansLevel).toBe("manage");
  });

  it("survives junk payloads", () => {
    expect(normalizeCategoriesResponse(null).categories).toEqual([]);
    expect(normalizeCategoriesResponse({ categories: "nope" }).categories).toEqual([]);
  });
});

describe("categoryTree", () => {
  it("nests children, promotes orphans and breaks cycles", () => {
    const tree = categoryTree([
      category({ id: "root", name: "Root" }),
      category({ id: "child", name: "Child", parentId: "root" }),
      category({ id: "grand", name: "Grand", parentId: "child" }),
      category({ id: "orphan", name: "Orphan", parentId: "missing" }),
      category({ id: "loop-a", name: "Loop A", parentId: "loop-b" }),
      category({ id: "loop-b", name: "Loop B", parentId: "loop-a" }),
    ]);
    const flat = flattenTree(tree);
    expect(flat.map((node) => node.category.id).sort()).toEqual(
      ["child", "grand", "loop-a", "loop-b", "orphan", "root"],
    );
    expect(flat.find((node) => node.category.id === "grand")?.depth).toBe(2);
    expect(flat.find((node) => node.category.id === "orphan")?.depth).toBe(0);
  });

  it("descendantIds covers the whole subtree", () => {
    const all = [
      category({ id: "root" }),
      category({ id: "child", parentId: "root" }),
      category({ id: "grand", parentId: "child" }),
      category({ id: "other" }),
    ];
    expect([...descendantIds(all, "root")].sort()).toEqual(["child", "grand", "root"]);
  });
});

describe("membership helpers", () => {
  const all = [
    category({ id: "a", projectIds: ["p1"], projectCount: 1 }),
    category({ id: "b", projectIds: ["p1", "p2"], projectCount: 2 }),
    category({ id: "old", archived: true, projectIds: ["p3"], projectCount: 1 }),
  ];

  it("finds every category a project sits in", () => {
    expect(categoriesForProject(all, "p1").map((c) => c.id)).toEqual(["a", "b"]);
  });

  it("derives uncategorised from active categories when the server omits it", () => {
    const response = { categories: all, uncategorisedProjectIds: [], audit: [] };
    expect(uncategorisedIds(response, ["p1", "p2", "p3", "p4"])).toEqual(["p3", "p4"]);
  });

  it("prefers the server uncategorised list, dropping unknown ids", () => {
    const response = { categories: all, uncategorisedProjectIds: ["p4", "ghost"], audit: [] };
    expect(uncategorisedIds(response, ["p1", "p4"])).toEqual(["p4"]);
  });
});

describe("filterCategories and rulesMatchProject", () => {
  const all = [
    category({ id: "a", name: "Games", projectIds: ["p1"], projectCount: 1 }),
    category({ id: "b", name: "Infra", archived: true }),
  ];
  const nameOf = (id: string) => (id === "p1" ? "Kart Party" : id);

  it("searches names and filed project names, and applies the filter", () => {
    expect(filterCategories(all, "kart", "all", nameOf).map((c) => c.id)).toEqual(["a"]);
    expect(filterCategories(all, "", "archived", nameOf).map((c) => c.id)).toEqual(["b"]);
    expect(filterCategories(all, "", "empty", nameOf).map((c) => c.id)).toEqual(["b"]);
  });

  it("matches name, agent and product rules case-insensitively", () => {
    const project = { name: "Kart Party", agentKeys: ["muse"], products: ["Muse"] };
    const base = { nameContains: [], agents: [], products: [], includeProjectIds: [], excludeProjectIds: [], includeAgents: [], includeProducts: [], ticketCategories: [], allowMultiple: true, requireApproval: false };
    expect(rulesMatchProject({ ...base, nameContains: ["KART"] }, project)).toBe(true);
    expect(rulesMatchProject({ ...base, agents: ["muse"] }, project)).toBe(true);
    expect(rulesMatchProject({ ...base, products: ["Muse"] }, project)).toBe(true);
    expect(rulesMatchProject({ ...base, nameContains: ["bounce"] }, project)).toBe(false);
    expect(rulesMatchProject(base, project)).toBe(false);
  });
});

describe("drafts, reorder and small helpers", () => {
  it("builds the canonical write payload", () => {
    const draft = { ...blankDraft(3), name: "  Side Quests ", description: " fun " };
    expect(draftPayload(draft)).toMatchObject({
      name: "Side Quests", description: "fun", parentId: null, sortOrder: 3,
      rules: { autoAssign: { nameContains: [], agentKeys: [], products: [] } },
      permissions: { humans: { level: "manage" } },
    });
    expect(draftPayload(draft)).not.toHaveProperty("slug");
    expect(draftPayload({ ...draft, slug: "My Slug" })).toMatchObject({ slug: "my-slug" });
  });

  it("moves a category within its siblings only", () => {
    const all = [
      category({ id: "a", sortOrder: 0 }),
      category({ id: "b", sortOrder: 1 }),
      category({ id: "kid", parentId: "a", sortOrder: 0 }),
    ];
    expect(movedSiblingIds(all, "b", -1)).toEqual(["b", "a"]);
    expect(movedSiblingIds(all, "a", -1)).toBeNull();
    expect(movedSiblingIds(all, "kid", 1)).toBeNull();
  });

  it("slugifies, parses lists and rejects unsafe colours", () => {
    expect(slugify("Take Your Day!")).toBe("take-your-day");
    expect(parseList("a, b\na,,c")).toEqual(["a", "b", "c"]);
    expect(safeColour("#abc")).toBe("#abc");
    expect(safeColour("red; background:url(x)")).toBe("#f59e0b");
    expect(safeColour(null)).toBe("#f59e0b");
  });
});
