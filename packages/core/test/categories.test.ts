import { describe, expect, it } from "vitest";
import {
  STARTER_CATEGORIES,
  categoryAncestors,
  defaultCategoryPermissions,
  effectivePermission,
  effectiveProductPermission,
  evaluateAutoAssign,
  parseCategoryAssignBody,
  parseCategoryBulkBody,
  parseCategoryMigrateBody,
  parseCategoryDraft,
  parseCategoryListQuery,
  parseCategoryProjectsBody,
  parseCategoryReorderBody,
  slugifyCategory,
  wouldCreateCategoryCycle,
  type CategoryPermissions,
} from "../src/categories.ts";

function permissions(extra: Partial<CategoryPermissions> = {}): CategoryPermissions {
  return { ...defaultCategoryPermissions(), ...extra };
}

describe("category drafts", () => {
  it("slugifies names and parses a create body with defaults filled in", () => {
    expect(slugifyCategory("Apps & Tools!")).toBe("apps-and-tools");
    expect(slugifyCategory("  Café   Kart  ")).toBe("cafe-kart");
    expect(slugifyCategory("!!!")).toBe("category");
    const parsed = parseCategoryDraft(
      { name: " Games ", colour: "#ABC", icon: "🎮", projectIds: ["p1", "p1", "p2"] },
      "create",
    );
    expect(parsed).toEqual({
      ok: true,
      value: { name: "Games", colour: "#aabbcc", icon: "🎮", projectIds: ["p1", "p2"] },
    });
  });

  it("rejects bad names, colours, slugs and empty patches", () => {
    expect(parseCategoryDraft({}, "create").ok).toBe(false);
    expect(parseCategoryDraft({ name: "x".repeat(81) }, "create").ok).toBe(false);
    expect(parseCategoryDraft({ colour: "purple" }, "patch").ok).toBe(false);
    expect(parseCategoryDraft({ slug: "Not A Slug" }, "patch").ok).toBe(false);
    expect(parseCategoryDraft({ unknown: true }, "patch").ok).toBe(false);
    expect(parseCategoryDraft({ parentId: null, archived: true }, "patch")).toEqual({
      ok: true,
      value: { parentId: null, archived: true },
    });
  });

  it("validates and canonicalises rules and permissions", () => {
    const parsed = parseCategoryDraft(
      {
        name: "Client Work",
        rules: {
          includeAgents: ["turtwig", "muse"],
          autoAssign: { nameContains: ["kart"], products: ["grokbot"] },
          requireApproval: true,
        },
        permissions: {
          defaultLevel: "none",
          agents: { mudkip: "edit" },
          products: { grokbot: "view" },
          humans: { level: "manage" },
        },
      },
      "create",
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.rules?.includeAgents).toEqual(["muse"]);
    expect(parsed.value.rules?.autoAssign.products).toEqual(["Grokbot"]);
    expect(parsed.value.rules?.allowMultiple).toBe(true);
    expect(parsed.value.permissions?.agents).toEqual({ grok: "edit" });
    expect(parsed.value.permissions?.products).toEqual({ Grokbot: "view" });
    expect(parseCategoryDraft({ rules: { allowMultiple: "yes" } }, "patch").ok).toBe(false);
    expect(parseCategoryDraft({ permissions: { defaultLevel: "owner" } }, "patch").ok).toBe(false);
    expect(parseCategoryDraft({ permissions: { agents: { dot: "superuser" } } }, "patch").ok).toBe(false);
  });
});

describe("category queries and bulk bodies", () => {
  it("parses list filters with archived=hide by default", () => {
    expect(parseCategoryListQuery({})).toEqual({
      ok: true,
      value: { q: null, archived: "hide", agent: null, product: null },
    });
    expect(parseCategoryListQuery({ archived: "all", agent: "turtwig", product: "grok bot", q: " kart " })).toEqual({
      ok: true,
      value: { q: "kart", archived: "all", agent: "muse", product: "Grokbot" },
    });
    expect(parseCategoryListQuery({ archived: "sometimes" }).ok).toBe(false);
    expect(parseCategoryListQuery({ product: "Nope" }).ok).toBe(false);
  });

  it("parses reorder, projects and bulk bodies", () => {
    expect(parseCategoryReorderBody({ ids: ["cat-games", "cat-apps-tools"] }).ok).toBe(true);
    expect(parseCategoryReorderBody({ ids: ["a", "a"] }).ok).toBe(false);
    expect(parseCategoryReorderBody({ ids: [] }).ok).toBe(false);
    expect(parseCategoryProjectsBody({ projectIds: ["p1"] })).toEqual({
      ok: true,
      value: { projectIds: ["p1"], mode: "add" },
    });
    expect(parseCategoryProjectsBody({ projectIds: [], mode: "replace" }).ok).toBe(true);
    expect(parseCategoryProjectsBody({ projectIds: [], mode: "add" }).ok).toBe(false);
    expect(parseCategoryBulkBody({ ids: ["a"], action: "set-colour", colour: "#123456" })).toEqual({
      ok: true,
      value: { ids: ["a"], action: "set-colour", colour: "#123456" },
    });
    expect(parseCategoryBulkBody({ ids: ["a"], action: "set-parent", parentId: null }).ok).toBe(true);
    expect(parseCategoryBulkBody({ ids: ["a"], action: "set-parent" }).ok).toBe(false);
    expect(parseCategoryBulkBody({ ids: ["a"], action: "explode" }).ok).toBe(false);
  });
});

describe("effectivePermission", () => {
  it("gives maintainers manage and humans their level", () => {
    const locked = permissions({ defaultLevel: "none", humans: { level: "view" } });
    expect(effectivePermission(locked, "muse")).toEqual({
      agent: "muse", product: "Muse", level: "manage", source: "admin",
    });
    expect(effectivePermission(locked, "mudkip").level).toBe("manage");
    expect(effectivePermission(locked, null)).toEqual({
      agent: null, product: null, level: "view", source: "human",
    });
  });

  it("prefers agent grants over product grants over the default", () => {
    const perms = permissions({
      defaultLevel: "none",
      agents: { "persona-bot": "edit" },
      products: { Grokbot: "view" },
    });
    expect(effectivePermission(perms, "persona-bot")).toEqual({
      agent: "persona-bot", product: "Grokbot", level: "edit", source: "agent",
    });
    expect(effectivePermission(perms, "masterb8er")).toEqual({
      agent: "masterb8er", product: "Grokbot", level: "view", source: "product",
    });
    expect(effectivePermission(perms, "dot")).toEqual({
      agent: "dot", product: "GPT", level: "none", source: "default",
    });
  });

  it("inherits from the parent chain only when inherit is set", () => {
    const parent = { permissions: permissions({ defaultLevel: "none", agents: { dot: "manage" } }) };
    const child = { permissions: permissions({ defaultLevel: "view", inherit: true }), parent };
    expect(effectivePermission(child, "dot")).toEqual({
      agent: "dot", product: "GPT", level: "manage", source: "inherited",
    });
    const noInherit = { permissions: permissions({ defaultLevel: "view", inherit: false }), parent };
    expect(effectivePermission(noInherit, "dot").level).toBe("view");
    // An explicit grant on the child still beats the parent.
    const explicit = {
      permissions: permissions({ inherit: true, agents: { dot: "none" } }),
      parent,
    };
    expect(effectivePermission(explicit, "dot").level).toBe("none");
    expect(effectiveProductPermission(child, "gpt")).toEqual({
      product: "GPT", level: "none", source: "inherited",
    });
  });
});

describe("category cycles", () => {
  const tree = [
    { id: "a", parentId: null },
    { id: "b", parentId: "a" },
    { id: "c", parentId: "b" },
  ];
  it("detects self and descendant parenting", () => {
    expect(wouldCreateCategoryCycle(tree, "a", "a")).toBe(true);
    expect(wouldCreateCategoryCycle(tree, "a", "c")).toBe(true);
    expect(wouldCreateCategoryCycle(tree, "c", "a")).toBe(false);
    expect(wouldCreateCategoryCycle(tree, "c", null)).toBe(false);
    expect(categoryAncestors(tree, "c")).toEqual(["b", "a"]);
  });
});

describe("evaluateAutoAssign", () => {
  const rules = {
    includeProjectIds: ["p1"],
    excludeProjectIds: ["p2"],
    includeAgents: ["dot"],
    includeProducts: ["Grokbot"],
    ticketCategories: ["bug"],
    autoAssign: { nameContains: ["kart"], agentKeys: ["claude"], products: ["GPT"] },
    allowMultiple: false,
    requireApproval: true,
  };
  it("excludes win over every positive match", () => {
    const decision = evaluateAutoAssign(rules, { id: "p2", name: "Kart Party", agentKeys: ["dot"] });
    expect(decision.assign).toBe(false);
    expect(decision.reasons).toEqual(["excludeProjectIds"]);
    expect(decision.requireApproval).toBe(true);
    expect(decision.allowMultiple).toBe(false);
  });
  it("matches ids, names, agents, products and ticket categories", () => {
    expect(evaluateAutoAssign(rules, { id: "p1" }).reasons).toContain("includeProjectIds");
    expect(evaluateAutoAssign(rules, { id: "p9", name: "Kart Party" }).assign).toBe(true);
    expect(evaluateAutoAssign(rules, { id: "p9", agentKeys: ["persona-bot"] }).reasons)
      .toContain("includeProducts:Grokbot");
    expect(evaluateAutoAssign(rules, { id: "p9", agentKeys: ["claude"] }).assign).toBe(true);
    expect(evaluateAutoAssign(rules, { id: "p9", ticketCategories: ["bug"] }).assign).toBe(true);
    expect(evaluateAutoAssign(rules, { id: "p9", name: "Other" })).toEqual({
      assign: false, reasons: [], allowMultiple: false, requireApproval: true,
    });
  });
});

describe("starter categories", () => {
  it("has the five seeded categories with unique ids and slugs", () => {
    expect(STARTER_CATEGORIES.map((category) => category.id)).toEqual([
      "cat-games", "cat-apps-tools", "cat-infrastructure", "cat-client-work", "cat-experiments",
    ]);
    expect(new Set(STARTER_CATEGORIES.map((category) => category.slug)).size).toBe(5);
    for (const category of STARTER_CATEGORIES) {
      expect(category.slug).toBe(slugifyCategory(category.name).replace("apps-and-tools", "apps-tools"));
      expect(category.colour).toMatch(/^#[0-9a-f]{6}$/);
    }
  });
});

describe("bulk assign + migrate parsers (PRJ-985)", () => {
  it("assign: shorthand and general form, exclusive by default", () => {
    const short = parseCategoryAssignBody({ categoryId: "cat-games", projectIds: ["p1", "p2", "p1"] });
    expect(short.ok && short.value).toEqual({
      exclusive: true,
      assignments: [
        { projectId: "p1", categoryId: "cat-games" },
        { projectId: "p2", categoryId: "cat-games" },
      ],
    });
    const general = parseCategoryAssignBody({
      assignments: [{ projectId: "p1", categoryId: "cat-games" }],
      exclusive: false,
    });
    expect(general.ok && general.value.exclusive).toBe(false);
  });

  it("assign: a project in two folders is a 400, not last-wins", () => {
    expect(parseCategoryAssignBody({
      assignments: [
        { projectId: "p1", categoryId: "cat-games" },
        { projectId: "p1", categoryId: "cat-webapps" },
      ],
    }).ok).toBe(false);
    expect(parseCategoryAssignBody({}).ok).toBe(false);
    expect(parseCategoryAssignBody({ categoryId: "cat-games", projectIds: [] }).ok).toBe(false);
  });

  it("migrate: exact eight-folder set parses with defaults", () => {
    const names = ["Lifesmart", "Bgr8", "B8", "Aden", "Games", "Webapps", "Npm packages", "Forgotten"];
    const parsed = parseCategoryMigrateBody({
      categories: names.map((name, index) => ({ name, projectIds: [`p${index}`] })),
    });
    expect(parsed.ok && parsed.value.archiveOthers).toBe(true);
    expect(parsed.ok && parsed.value.exclusive).toBe(true);
    expect(parsed.ok && parsed.value.categories.map((folder) => folder.slug)).toEqual([
      "lifesmart", "bgr8", "b8", "aden", "games", "webapps", "npm-packages", "forgotten",
    ]);
  });

  it("migrate: duplicate slug or double-filed project is rejected", () => {
    expect(parseCategoryMigrateBody({
      categories: [{ name: "Games" }, { name: "Games", slug: "games" }],
    }).ok).toBe(false);
    expect(parseCategoryMigrateBody({
      categories: [
        { name: "Games", projectIds: ["p1"] },
        { name: "Forgotten", projectIds: ["p1"] },
      ],
    }).ok).toBe(false);
    // Non-exclusive migration may file in two folders.
    expect(parseCategoryMigrateBody({
      exclusive: false,
      categories: [
        { name: "Games", projectIds: ["p1"] },
        { name: "Forgotten", projectIds: ["p1"] },
      ],
    }).ok).toBe(true);
    expect(parseCategoryMigrateBody({ categories: [] }).ok).toBe(false);
  });
});
