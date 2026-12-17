/**
 * Project categories (PRJ-708) — types, tolerant response normalisation and
 * pure helpers for the folder organiser. The backend ships in parallel, so
 * reads accept the documented shape plus obvious aliases (`color`/`colour`,
 * `archivedAt`, record-or-array permission maps); writes always send the
 * documented canonical shape.
 */

export type PermissionLevel = "none" | "view" | "edit" | "manage";
export const PERMISSION_LEVELS: PermissionLevel[] = ["none", "view", "edit", "manage"];

export interface CategoryRules {
  /** Auto-assign when the project name contains any of these (case-insensitive). */
  nameContains: string[];
  /** Auto-assign when one of these agent keys works on the project. */
  agents: string[];
  /** Auto-assign when an agent of one of these products works on the project. */
  products: string[];
  /** Explicit include/exclude lists (round-tripped; edited via API). */
  includeProjectIds: string[];
  excludeProjectIds: string[];
  includeAgents: string[];
  includeProducts: string[];
  ticketCategories: string[];
  /** A project may sit in several categories at once. */
  allowMultiple: boolean;
  /** Rule matches need a human to approve before they are applied. */
  requireApproval: boolean;
}

export interface CategoryPermissions {
  defaultLevel: PermissionLevel;
  /** Fall back to the parent category's permissions when nothing matches. */
  inherit: boolean;
  /** Per-agent-key overrides; missing key = inherit/default. */
  agents: Record<string, PermissionLevel>;
  /** Per-product overrides; missing key = inherit/default. */
  products: Record<string, PermissionLevel>;
  /** Level for a signed-in human with no agent key. */
  humansLevel: PermissionLevel;
}

export interface CategoryAuditEntry {
  id: string;
  at: string | null;
  actor: string | null;
  action: string;
  detail: string | null;
  categoryId: string | null;
}

export interface Category {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  colour: string;
  icon: string | null;
  parentId: string | null;
  sortOrder: number;
  rules: CategoryRules;
  permissions: CategoryPermissions;
  archived: boolean;
  projectIds: string[];
  projectCount: number;
  audit: CategoryAuditEntry[];
}

export interface CategoriesResponse {
  categories: Category[];
  uncategorisedProjectIds: string[];
  audit: CategoryAuditEntry[];
}

export const CATEGORY_COLOURS = [
  "#f59e0b", "#ef4444", "#ec4899", "#a855f7", "#6366f1", "#3b82f6",
  "#06b6d4", "#14b8a6", "#22c55e", "#84cc16", "#eab308", "#78716c",
] as const;

export const CATEGORY_ICONS = [
  "📁", "🎮", "🛠️", "🌐", "📱", "🤖", "🎨", "📊", "🧪", "🚀", "💡", "🏠", "💰", "📚", "🎵", "⭐",
] as const;

export const DEFAULT_COLOUR = CATEGORY_COLOURS[0];

export function emptyRules(): CategoryRules {
  return { nameContains: [], agents: [], products: [], includeProjectIds: [], excludeProjectIds: [], includeAgents: [], includeProducts: [], ticketCategories: [], allowMultiple: true, requireApproval: false };
}

export function emptyPermissions(): CategoryPermissions {
  return { defaultLevel: "view", inherit: true, agents: {}, products: {}, humansLevel: "manage" };
}

const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

const asString = (value: unknown): string | null =>
  typeof value === "string" && value.trim() ? value.trim() : null;

const asStringList = (value: unknown): string[] => {
  if (Array.isArray(value)) return [...new Set(value.map(asString).filter((v): v is string => Boolean(v)))];
  const single = asString(value);
  return single ? parseList(single) : [];
};

/** "a, b\nc" -> ["a", "b", "c"], deduped, order preserved. */
export function parseList(text: string): string[] {
  return [...new Set(text.split(/[,\n]/).map((part) => part.trim()).filter(Boolean))];
}

export function slugify(name: string): string {
  return name.toLowerCase().trim().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "category";
}

/** Only colours we can safely drop into CSS colour-mix(); anything else falls back. */
export function safeColour(colour: string | null | undefined, fallback = DEFAULT_COLOUR): string {
  const value = (colour ?? "").trim();
  if (/^#[0-9a-f]{3,8}$/i.test(value)) return value;
  if (/^(oklch|rgb|rgba|hsl|hsla)\([\d\s.,%/a-z-]+\)$/i.test(value)) return value;
  return fallback;
}

function levelOf(value: unknown, fallback: PermissionLevel): PermissionLevel {
  const text = asString(value)?.toLowerCase();
  return (PERMISSION_LEVELS as string[]).includes(text ?? "") ? (text as PermissionLevel) : fallback;
}

/** Accepts `{ muse: "edit" }` or `[{ agentKey|key|product, level }]`. */
function levelMap(value: unknown): Record<string, PermissionLevel> {
  const out: Record<string, PermissionLevel> = {};
  if (Array.isArray(value)) {
    for (const entry of value) {
      const row = asRecord(entry);
      const key = asString(row.agentKey) ?? asString(row.key) ?? asString(row.product) ?? asString(row.name);
      if (key) out[key] = levelOf(row.level ?? row.permission, "view");
    }
    return out;
  }
  for (const [key, level] of Object.entries(asRecord(value))) out[key] = levelOf(level, "view");
  return out;
}

export function normalizeRules(value: unknown): CategoryRules {
  const raw = asRecord(value);
  // Backend shape nests the auto-assign lists under `autoAssign`
  // ({ nameContains, agentKeys, products }); flat aliases are tolerated.
  const auto = asRecord(raw.autoAssign);
  return {
    nameContains: asStringList(auto.nameContains ?? raw.nameContains ?? raw.contains ?? raw.namePatterns),
    agents: asStringList(auto.agentKeys ?? auto.agents ?? raw.agents ?? raw.agentKeys),
    products: asStringList(auto.products ?? raw.products ?? raw.agentProducts),
    includeProjectIds: asStringList(raw.includeProjectIds),
    excludeProjectIds: asStringList(raw.excludeProjectIds),
    includeAgents: asStringList(raw.includeAgents),
    includeProducts: asStringList(raw.includeProducts),
    ticketCategories: asStringList(raw.ticketCategories),
    allowMultiple: raw.allowMultiple !== false,
    requireApproval: raw.requireApproval === true,
  };
}

export function normalizePermissions(value: unknown): CategoryPermissions {
  const raw = asRecord(value);
  return {
    defaultLevel: levelOf(raw.defaultLevel ?? raw.default ?? raw.level, "view"),
    inherit: raw.inherit !== false,
    agents: levelMap(raw.agents ?? raw.agentLevels ?? raw.perAgent),
    products: levelMap(raw.products ?? raw.productLevels ?? raw.perProduct),
    humansLevel: levelOf(asRecord(raw.humans).level ?? raw.humans ?? raw.humansLevel, "manage"),
  };
}

/** Audit `detail` is a JSON object server-side; render the useful bits. */
function auditDetailText(value: unknown): string | null {
  const text = asString(value);
  if (text) return text;
  const row = asRecord(value);
  const parts = [
    asString(row.name),
    asString(row.mode) ? `mode ${asString(row.mode)}` : null,
    Array.isArray(row.fields) && row.fields.length ? `fields: ${row.fields.join(", ")}` : null,
    Array.isArray(row.projectIds) && row.projectIds.length ? `${row.projectIds.length} projects` : null,
    asString(row.colour),
    row.bulk === true ? "bulk" : null,
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : null;
}

export function normalizeAudit(value: unknown, categoryId: string | null = null): CategoryAuditEntry[] {
  if (!Array.isArray(value)) return [];
  return value.map((entry, index) => {
    const row = asRecord(entry);
    return {
      id: asString(row.id) ?? `${categoryId ?? "audit"}-${index}`,
      at: asString(row.at) ?? asString(row.createdAt) ?? asString(row.timestamp),
      actor: asString(row.actor) ?? asString(row.agentKey) ?? asString(row.by),
      action: asString(row.action) ?? asString(row.event) ?? asString(row.type) ?? "updated",
      detail: auditDetailText(row.detail) ?? asString(row.message) ?? asString(row.summary),
      categoryId: asString(row.categoryId) ?? categoryId,
    };
  });
}

export function normalizeCategory(value: unknown, index = 0): Category {
  const raw = asRecord(value);
  const id = asString(raw.id) ?? `category-${index}`;
  const name = asString(raw.name) ?? "Untitled category";
  const projectIds = asStringList(raw.projectIds ?? raw.projects);
  return {
    id,
    name,
    slug: asString(raw.slug) ?? slugify(name),
    description: asString(raw.description),
    colour: safeColour(asString(raw.colour) ?? asString(raw.color)),
    icon: asString(raw.icon),
    parentId: asString(raw.parentId) ?? asString(raw.parent_id),
    sortOrder: typeof raw.sortOrder === "number" ? raw.sortOrder : index,
    rules: normalizeRules(raw.rules),
    permissions: normalizePermissions(raw.permissions),
    archived: raw.archived === true || Boolean(asString(raw.archivedAt)),
    projectIds,
    projectCount: typeof raw.projectCount === "number" ? raw.projectCount : projectIds.length,
    audit: normalizeAudit(raw.audit ?? raw.history, id),
  };
}

export function normalizeCategoriesResponse(value: unknown): CategoriesResponse {
  const raw = asRecord(value);
  const list = Array.isArray(raw.categories) ? raw.categories : Array.isArray(value) ? value : [];
  const categories = sortCategories(list.map((entry, index) => normalizeCategory(entry, index)));
  return {
    categories,
    uncategorisedProjectIds: asStringList(raw.uncategorisedProjectIds ?? raw.uncategorizedProjectIds),
    audit: normalizeAudit(raw.audit ?? raw.history),
  };
}

/** Sibling order: sortOrder, then name — stable regardless of API order. */
export function sortCategories(categories: Category[]): Category[] {
  return [...categories].sort(
    (a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name) || a.id.localeCompare(b.id),
  );
}

export interface CategoryNode {
  category: Category;
  depth: number;
  children: CategoryNode[];
}

/**
 * Tree by parentId. Orphans (missing/archived-away parent) surface as roots
 * and cycles are broken, so every category appears exactly once.
 */
export function categoryTree(categories: Category[]): CategoryNode[] {
  const byId = new Map(categories.map((category) => [category.id, category]));
  const childrenOf = new Map<string, Category[]>();
  const roots: Category[] = [];
  for (const category of sortCategories(categories)) {
    const parent = category.parentId && category.parentId !== category.id ? byId.get(category.parentId) : undefined;
    if (parent) childrenOf.set(parent.id, [...(childrenOf.get(parent.id) ?? []), category]);
    else roots.push(category);
  }
  const seen = new Set<string>();
  const build = (category: Category, depth: number): CategoryNode | null => {
    if (seen.has(category.id)) return null;
    seen.add(category.id);
    const children = (childrenOf.get(category.id) ?? [])
      .map((child) => build(child, depth + 1))
      .filter((node): node is CategoryNode => Boolean(node));
    return { category, depth, children };
  };
  const tree = roots.map((root) => build(root, 0)).filter((node): node is CategoryNode => Boolean(node));
  // Anything left unseen sits in a parent cycle: promote it to a root.
  for (const category of sortCategories(categories)) {
    if (!seen.has(category.id)) {
      const node = build(category, 0);
      if (node) tree.push(node);
    }
  }
  return tree;
}

export function flattenTree(nodes: CategoryNode[]): CategoryNode[] {
  return nodes.flatMap((node) => [node, ...flattenTree(node.children)]);
}

/** The category plus every descendant — invalid parents for itself. */
export function descendantIds(categories: Category[], id: string): Set<string> {
  const out = new Set<string>([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const category of categories) {
      if (category.parentId && out.has(category.parentId) && !out.has(category.id)) {
        out.add(category.id);
        grew = true;
      }
    }
  }
  return out;
}

export function categoriesForProject(categories: Category[], projectId: string): Category[] {
  return categories.filter((category) => category.projectIds.includes(projectId));
}

/** Server list when present, otherwise derived: in no (active) category. */
export function uncategorisedIds(
  response: CategoriesResponse,
  projectIds: string[],
): string[] {
  const known = new Set(projectIds);
  if (response.uncategorisedProjectIds.length > 0) {
    return response.uncategorisedProjectIds.filter((id) => known.has(id));
  }
  const filed = new Set(response.categories.filter((c) => !c.archived).flatMap((c) => c.projectIds));
  return projectIds.filter((id) => !filed.has(id));
}

export type CategoryFilter = "all" | "active" | "archived" | "filled" | "empty";

export function filterCategories(
  categories: Category[],
  query: string,
  filter: CategoryFilter,
  projectName: (id: string) => string,
): Category[] {
  const needle = query.trim().toLowerCase();
  return categories.filter((category) => {
    if (filter === "active" && category.archived) return false;
    if (filter === "archived" && !category.archived) return false;
    if (filter === "filled" && category.projectCount === 0) return false;
    if (filter === "empty" && category.projectCount > 0) return false;
    if (!needle) return true;
    const haystack = [
      category.name, category.slug, category.description ?? "",
      ...category.projectIds.map(projectName),
    ].join(" ").toLowerCase();
    return haystack.includes(needle);
  });
}

/**
 * Client-side preview of the auto-assign rules. Name match is exact; agent
 * and product matches use the project's top agents, so treat the result as
 * "would probably file here", not the server's verdict.
 */
export function rulesMatchProject(
  rules: CategoryRules,
  project: { id?: string; name: string | null; agentKeys: string[]; products: string[] },
): boolean {
  if (project.id && rules.excludeProjectIds.includes(project.id)) return false;
  if (project.id && rules.includeProjectIds.includes(project.id)) return true;
  if (rules.includeAgents.some((agent) => project.agentKeys.includes(agent))) return true;
  if (rules.includeProducts.some((product) => project.products.includes(product))) return true;
  const name = (project.name ?? "").toLowerCase();
  if (rules.nameContains.some((part) => part && name.includes(part.toLowerCase()))) return true;
  if (rules.agents.some((agent) => project.agentKeys.includes(agent))) return true;
  if (rules.products.some((product) => project.products.includes(product))) return true;
  return false;
}

export function rulesAreEmpty(rules: CategoryRules): boolean {
  return [rules.nameContains, rules.agents, rules.products, rules.includeProjectIds, rules.includeAgents, rules.includeProducts, rules.ticketCategories]
    .every((list) => list.length === 0);
}

/** Move `id` one step within its sibling list; returns the full new id order. */
export function movedSiblingIds(categories: Category[], id: string, direction: -1 | 1): string[] | null {
  const target = categories.find((category) => category.id === id);
  if (!target) return null;
  const siblings = sortCategories(categories.filter((c) => (c.parentId ?? null) === (target.parentId ?? null)));
  const index = siblings.findIndex((category) => category.id === id);
  const swap = index + direction;
  if (index < 0 || swap < 0 || swap >= siblings.length) return null;
  const ids = siblings.map((category) => category.id);
  [ids[index], ids[swap]] = [ids[swap]!, ids[index]!];
  return ids;
}

export interface CategoryDraft {
  name: string;
  slug: string;
  description: string;
  colour: string;
  icon: string;
  parentId: string;
  sortOrder: number;
  archived: boolean;
  rules: CategoryRules;
  permissions: CategoryPermissions;
}

export function draftFromCategory(category: Category): CategoryDraft {
  return {
    name: category.name,
    slug: category.slug,
    description: category.description ?? "",
    colour: category.colour,
    icon: category.icon ?? "",
    parentId: category.parentId ?? "",
    sortOrder: category.sortOrder,
    archived: category.archived,
    rules: structuredClone(category.rules),
    permissions: structuredClone(category.permissions),
  };
}

export function blankDraft(sortOrder: number, parentId = ""): CategoryDraft {
  return {
    name: "", slug: "", description: "", colour: DEFAULT_COLOUR, icon: "📁",
    parentId, sortOrder, archived: false, rules: emptyRules(), permissions: emptyPermissions(),
  };
}

/** Canonical write payload for POST/PATCH /api/categories[/:id]. */
export function draftPayload(draft: CategoryDraft): Record<string, unknown> {
  const name = draft.name.trim();
  return {
    name,
    // Omit a blank slug: the server derives it and suffixes duplicates
    // instead of rejecting the create with a slug conflict.
    ...(draft.slug.trim() ? { slug: slugify(draft.slug) } : {}),
    description: draft.description.trim() || null,
    // The API only accepts hex colours.
    colour: /^#[0-9a-f]{3,6}$/i.test(draft.colour.trim()) ? draft.colour.trim() : DEFAULT_COLOUR,
    icon: draft.icon.trim() || null,
    parentId: draft.parentId || null,
    sortOrder: Number.isFinite(draft.sortOrder) ? Math.max(0, Math.round(draft.sortOrder)) : 0,
    archived: draft.archived,
    rules: {
      includeProjectIds: draft.rules.includeProjectIds,
      excludeProjectIds: draft.rules.excludeProjectIds,
      includeAgents: draft.rules.includeAgents,
      includeProducts: draft.rules.includeProducts,
      ticketCategories: draft.rules.ticketCategories,
      autoAssign: {
        nameContains: draft.rules.nameContains,
        agentKeys: draft.rules.agents,
        products: draft.rules.products,
      },
      allowMultiple: draft.rules.allowMultiple,
      requireApproval: draft.rules.requireApproval,
    },
    permissions: {
      defaultLevel: draft.permissions.defaultLevel,
      inherit: draft.permissions.inherit,
      agents: draft.permissions.agents,
      products: draft.permissions.products,
      humans: { level: draft.permissions.humansLevel },
    },
  };
}

export function toggleId(ids: ReadonlySet<string>, id: string): Set<string> {
  const next = new Set(ids);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}
