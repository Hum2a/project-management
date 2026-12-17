import { agentIdentity, canonicalAgentKey, normalizeAgentProduct } from "./agents.ts";

/**
 * Project categories (PRJ-708): organiser groups for projects, with nested
 * parents, auto-assign rules and per-agent/product permissions.
 *
 * Permission resolution (see effectivePermission): maintainers
 * (humza/muse/grok) always manage; then an explicit agent entry; then an
 * explicit product entry (via agentIdentity, so `persona-bot` inherits a
 * `Grokbot` grant); then, when `inherit` is set and a parent chain is
 * supplied, the parent's effective level; finally `defaultLevel`. The
 * `humans` level applies to a null agent (a signed-in human with no agent
 * key). Writes require `manage` — enforced in the worker.
 */

export const CATEGORY_PERMISSION_LEVELS = ["none", "view", "edit", "manage"] as const;
export type CategoryPermissionLevel = (typeof CATEGORY_PERMISSION_LEVELS)[number];

export const CATEGORY_ADMIN_AGENTS: readonly string[] = ["humza", "muse", "grok"];

export function isCategoryAdmin(agentKey: string | null | undefined): boolean {
  const key = canonicalAgentKey(agentKey);
  return key != null && CATEGORY_ADMIN_AGENTS.includes(key);
}

export const CATEGORY_LIMITS = {
  name: 80,
  slug: 80,
  description: 500,
  icon: 32,
  idLength: 80,
  projectIds: 500,
  ruleList: 200,
  ruleEntry: 200,
  bulkIds: 200,
  reorderIds: 500,
  auditLimitMax: 200,
} as const;

export interface CategoryAutoAssignRules {
  nameContains: string[];
  agentKeys: string[];
  products: string[];
}

export interface CategoryRules {
  includeProjectIds: string[];
  excludeProjectIds: string[];
  includeAgents: string[];
  includeProducts: string[];
  ticketCategories: string[];
  autoAssign: CategoryAutoAssignRules;
  allowMultiple: boolean;
  requireApproval: boolean;
}

export interface CategoryPermissions {
  defaultLevel: CategoryPermissionLevel;
  inherit: boolean;
  agents: Record<string, CategoryPermissionLevel>;
  products: Record<string, CategoryPermissionLevel>;
  humans: { level: CategoryPermissionLevel };
}

/** The category shape the API returns (worker builds it from rows). */
export interface ProjectCategory {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  colour: string | null;
  icon: string | null;
  parentId: string | null;
  sortOrder: number;
  rules: CategoryRules;
  permissions: CategoryPermissions;
  archived: boolean;
  projectIds: string[];
  projectCount: number;
  createdBy: string | null;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface CategoryDraft {
  name?: string;
  slug?: string;
  description?: string | null;
  colour?: string | null;
  icon?: string | null;
  parentId?: string | null;
  sortOrder?: number;
  archived?: boolean;
  rules?: CategoryRules;
  permissions?: CategoryPermissions;
  projectIds?: string[];
}

export type CategoryResult<T> = { ok: true; value: T } | { ok: false; error: string };

function fail<T>(error: string): CategoryResult<T> {
  return { ok: false, error };
}

/** Starter categories seeded by migration 1001 for the owner account. */
export const STARTER_CATEGORIES: readonly {
  id: string;
  name: string;
  slug: string;
  description: string;
  colour: string;
  icon: string;
  sortOrder: number;
}[] = [
  {
    id: "cat-games",
    name: "Games",
    slug: "games",
    description: "Games and playful interactive projects.",
    colour: "#7c3aed",
    icon: "🎮",
    sortOrder: 0,
  },
  {
    id: "cat-apps-tools",
    name: "Apps & Tools",
    slug: "apps-tools",
    description: "Apps, utilities and everyday tools.",
    colour: "#2563eb",
    icon: "🛠️",
    sortOrder: 1,
  },
  {
    id: "cat-infrastructure",
    name: "Infrastructure",
    slug: "infrastructure",
    description: "Hosting, deployment, bots and plumbing.",
    colour: "#0891b2",
    icon: "🧱",
    sortOrder: 2,
  },
  {
    id: "cat-client-work",
    name: "Client Work",
    slug: "client-work",
    description: "Work for clients and other people.",
    colour: "#d97706",
    icon: "💼",
    sortOrder: 3,
  },
  {
    id: "cat-experiments",
    name: "Experiments",
    slug: "experiments",
    description: "Spikes, prototypes and what-ifs.",
    colour: "#db2777",
    icon: "🧪",
    sortOrder: 4,
  },
];

export function slugifyCategory(name: string): string {
  const slug = name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, CATEGORY_LIMITS.slug)
    .replace(/-+$/g, "");
  return slug || "category";
}

export function defaultCategoryRules(): CategoryRules {
  return {
    includeProjectIds: [],
    excludeProjectIds: [],
    includeAgents: [],
    includeProducts: [],
    ticketCategories: [],
    autoAssign: { nameContains: [], agentKeys: [], products: [] },
    allowMultiple: true,
    requireApproval: false,
  };
}

export function defaultCategoryPermissions(): CategoryPermissions {
  return {
    defaultLevel: "view",
    inherit: true,
    agents: {},
    products: {},
    humans: { level: "manage" },
  };
}

const CONTROL = /[\u0000-\u001f\u007f]/;
const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.:-]*$/;
const AGENT_KEY_PATTERN = /^[a-z0-9][a-z0-9_-]*$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseStringList(raw: unknown, field: string, map: (entry: string) => string | null = (entry) => entry): CategoryResult<string[]> {
  if (!Array.isArray(raw) || raw.length > CATEGORY_LIMITS.ruleList) {
    return fail(`${field} must be a list of at most ${CATEGORY_LIMITS.ruleList} strings`);
  }
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") return fail(`${field} must be a list of strings`);
    const trimmed = item.trim();
    if (!trimmed || trimmed.length > CATEGORY_LIMITS.ruleEntry || CONTROL.test(trimmed)) {
      return fail(`${field} entries must be 1-${CATEGORY_LIMITS.ruleEntry} characters`);
    }
    const mapped = map(trimmed);
    if (!mapped) return fail(`${field} entry "${trimmed}" is not valid`);
    if (!out.includes(mapped)) out.push(mapped);
  }
  return { ok: true, value: out };
}

const agentEntry = (entry: string): string | null => {
  const key = canonicalAgentKey(entry);
  return key && AGENT_KEY_PATTERN.test(key) ? key : null;
};

const productEntry = (entry: string): string => normalizeAgentProduct(entry) ?? entry;

function parseBoolean(raw: unknown, field: string): CategoryResult<boolean> {
  return typeof raw === "boolean" ? { ok: true, value: raw } : fail(`${field} must be true or false`);
}

/** Strict rules validation for writes. Missing fields fall back to defaults. */
export function parseCategoryRules(raw: unknown): CategoryResult<CategoryRules> {
  if (!isRecord(raw)) return fail("rules must be an object");
  const value = defaultCategoryRules();
  const lists: [keyof CategoryRules, (entry: string) => string | null][] = [
    ["includeProjectIds", (entry) => entry],
    ["excludeProjectIds", (entry) => entry],
    ["includeAgents", agentEntry],
    ["includeProducts", productEntry],
    ["ticketCategories", (entry) => entry],
  ];
  for (const [field, map] of lists) {
    if (field in raw) {
      const parsed = parseStringList(raw[field], `rules.${field}`, map);
      if (!parsed.ok) return parsed;
      (value[field] as string[]) = parsed.value;
    }
  }
  if ("autoAssign" in raw) {
    const auto = raw.autoAssign;
    if (!isRecord(auto)) return fail("rules.autoAssign must be an object");
    const autoLists: [keyof CategoryAutoAssignRules, (entry: string) => string | null][] = [
      ["nameContains", (entry) => entry],
      ["agentKeys", agentEntry],
      ["products", productEntry],
    ];
    for (const [field, map] of autoLists) {
      if (field in auto) {
        const parsed = parseStringList(auto[field], `rules.autoAssign.${field}`, map);
        if (!parsed.ok) return parsed;
        value.autoAssign[field] = parsed.value;
      }
    }
  }
  for (const field of ["allowMultiple", "requireApproval"] as const) {
    if (field in raw) {
      const parsed = parseBoolean(raw[field], `rules.${field}`);
      if (!parsed.ok) return parsed;
      value[field] = parsed.value;
    }
  }
  return { ok: true, value };
}

function parseLevel(raw: unknown, field: string): CategoryResult<CategoryPermissionLevel> {
  return typeof raw === "string" && (CATEGORY_PERMISSION_LEVELS as readonly string[]).includes(raw)
    ? { ok: true, value: raw as CategoryPermissionLevel }
    : fail(`${field} must be one of ${CATEGORY_PERMISSION_LEVELS.join(", ")}`);
}

function parseLevelMap(
  raw: unknown,
  field: string,
  mapKey: (key: string) => string | null,
): CategoryResult<Record<string, CategoryPermissionLevel>> {
  if (!isRecord(raw)) return fail(`${field} must be an object mapping names to levels`);
  const entries = Object.entries(raw);
  if (entries.length > CATEGORY_LIMITS.ruleList) return fail(`${field} has too many entries`);
  const out: Record<string, CategoryPermissionLevel> = {};
  for (const [key, level] of entries) {
    const mapped = mapKey(key.trim());
    if (!mapped || mapped.length > 40 || CONTROL.test(mapped)) {
      return fail(`${field} key "${key}" is not valid`);
    }
    const parsed = parseLevel(level, `${field}.${key}`);
    if (!parsed.ok) return parsed;
    out[mapped] = parsed.value;
  }
  return { ok: true, value: out };
}

/** Strict permissions validation for writes. Missing fields fall back to defaults. */
export function parseCategoryPermissions(raw: unknown): CategoryResult<CategoryPermissions> {
  if (!isRecord(raw)) return fail("permissions must be an object");
  const value = defaultCategoryPermissions();
  if ("defaultLevel" in raw) {
    const parsed = parseLevel(raw.defaultLevel, "permissions.defaultLevel");
    if (!parsed.ok) return parsed;
    value.defaultLevel = parsed.value;
  }
  if ("inherit" in raw) {
    const parsed = parseBoolean(raw.inherit, "permissions.inherit");
    if (!parsed.ok) return parsed;
    value.inherit = parsed.value;
  }
  if ("agents" in raw) {
    const parsed = parseLevelMap(raw.agents, "permissions.agents", agentEntry);
    if (!parsed.ok) return parsed;
    value.agents = parsed.value;
  }
  if ("products" in raw) {
    const parsed = parseLevelMap(raw.products, "permissions.products", (key) => key || null);
    if (!parsed.ok) return parsed;
    // Canonicalise known product names so `grokbot` and `Grokbot` are one grant.
    value.products = {};
    for (const [key, level] of Object.entries(parsed.value)) value.products[productEntry(key)] = level;
  }
  if ("humans" in raw) {
    const humans = raw.humans;
    const levelRaw = isRecord(humans) ? humans.level : humans;
    const parsed = parseLevel(levelRaw, "permissions.humans.level");
    if (!parsed.ok) return parsed;
    value.humans = { level: parsed.value };
  }
  return { ok: true, value };
}

/** Lenient rules read from stored jsonb: anything unusable becomes defaults. */
export function normalizeCategoryRules(raw: unknown): CategoryRules {
  const parsed = parseCategoryRules(isRecord(raw) ? raw : {});
  return parsed.ok ? parsed.value : defaultCategoryRules();
}

/** Lenient permissions read from stored jsonb. */
export function normalizeCategoryPermissions(raw: unknown): CategoryPermissions {
  const parsed = parseCategoryPermissions(isRecord(raw) ? raw : {});
  return parsed.ok ? parsed.value : defaultCategoryPermissions();
}

function parseColour(raw: unknown): CategoryResult<string | null> {
  if (raw === null || raw === "") return { ok: true, value: null };
  if (typeof raw !== "string") return fail("colour must be a hex colour like #2563eb");
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(raw.trim());
  if (!match?.[1]) return fail("colour must be a hex colour like #2563eb");
  const hex = match[1].toLowerCase();
  const full =
    hex.length === 3
      ? hex
          .split("")
          .map((char) => char + char)
          .join("")
      : hex;
  return { ok: true, value: `#${full}` };
}

function parseNullableText(raw: unknown, field: string, max: number): CategoryResult<string | null> {
  if (raw === null || raw === "") return { ok: true, value: null };
  if (typeof raw !== "string" || CONTROL.test(raw) || raw.trim().length > max) {
    return fail(`${field} must be ${max} characters or fewer`);
  }
  return { ok: true, value: raw.trim() || null };
}

function parseIdList(raw: unknown, field: string, max: number): CategoryResult<string[]> {
  if (!Array.isArray(raw) || raw.length > max) {
    return fail(`${field} must be a list of at most ${max} ids`);
  }
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string" || !ID_PATTERN.test(item.trim()) || item.trim().length > CATEGORY_LIMITS.idLength) {
      return fail(`${field} must be a list of ids`);
    }
    const id = item.trim();
    if (!out.includes(id)) out.push(id);
  }
  return { ok: true, value: out };
}

/** Create/patch body for a category. Unknown keys are ignored. */
export function parseCategoryDraft(body: unknown, mode: "create" | "patch"): CategoryResult<CategoryDraft> {
  if (!isRecord(body)) return fail("body must be an object");
  const value: CategoryDraft = {};
  if (mode === "create" || "name" in body) {
    if (typeof body.name !== "string" || CONTROL.test(body.name)) {
      return fail(`name must be 1-${CATEGORY_LIMITS.name} characters`);
    }
    const name = body.name.trim();
    if (name.length < 1 || name.length > CATEGORY_LIMITS.name) {
      return fail(`name must be 1-${CATEGORY_LIMITS.name} characters`);
    }
    value.name = name;
  }
  if ("slug" in body) {
    if (typeof body.slug !== "string" || slugifyCategory(body.slug) !== body.slug.trim().toLowerCase()) {
      return fail("slug must be lowercase words separated by hyphens");
    }
    value.slug = body.slug.trim().toLowerCase();
  }
  if ("description" in body) {
    const parsed = parseNullableText(body.description, "description", CATEGORY_LIMITS.description);
    if (!parsed.ok) return parsed;
    value.description = parsed.value;
  }
  const colourRaw = "colour" in body ? body.colour : body.color;
  if ("colour" in body || "color" in body) {
    const parsed = parseColour(colourRaw);
    if (!parsed.ok) return parsed;
    value.colour = parsed.value;
  }
  if ("icon" in body) {
    const parsed = parseNullableText(body.icon, "icon", CATEGORY_LIMITS.icon);
    if (!parsed.ok) return parsed;
    value.icon = parsed.value;
  }
  if ("parentId" in body) {
    if (body.parentId === null || body.parentId === "") value.parentId = null;
    else if (
      typeof body.parentId !== "string" ||
      !ID_PATTERN.test(body.parentId.trim()) ||
      body.parentId.trim().length > CATEGORY_LIMITS.idLength
    ) {
      return fail("parentId must be a category id or null");
    } else value.parentId = body.parentId.trim();
  }
  if ("sortOrder" in body) {
    if (typeof body.sortOrder !== "number" || !Number.isInteger(body.sortOrder) || body.sortOrder < 0 || body.sortOrder > 100_000) {
      return fail("sortOrder must be a non-negative integer");
    }
    value.sortOrder = body.sortOrder;
  }
  if ("archived" in body) {
    const parsed = parseBoolean(body.archived, "archived");
    if (!parsed.ok) return parsed;
    value.archived = parsed.value;
  }
  if ("rules" in body) {
    const parsed = parseCategoryRules(body.rules);
    if (!parsed.ok) return parsed;
    value.rules = parsed.value;
  }
  if ("permissions" in body) {
    const parsed = parseCategoryPermissions(body.permissions);
    if (!parsed.ok) return parsed;
    value.permissions = parsed.value;
  }
  if ("projectIds" in body) {
    const parsed = parseIdList(body.projectIds, "projectIds", CATEGORY_LIMITS.projectIds);
    if (!parsed.ok) return parsed;
    value.projectIds = parsed.value;
  }
  if (mode === "patch" && Object.keys(value).length === 0) return fail("nothing to update");
  return { ok: true, value };
}

export interface CategoryListQuery {
  q: string | null;
  archived: "hide" | "only" | "all";
  agent: string | null;
  product: string | null;
}

export function parseCategoryListQuery(query: {
  q?: string | null;
  archived?: string | null;
  agent?: string | null;
  product?: string | null;
}): CategoryResult<CategoryListQuery> {
  const archivedRaw = query.archived?.trim() || "hide";
  if (archivedRaw !== "hide" && archivedRaw !== "only" && archivedRaw !== "all") {
    return fail("archived must be hide, only or all");
  }
  const q = query.q?.trim() || null;
  if (q && q.length > 100) return fail("q must be 100 characters or fewer");
  let agent: string | null = null;
  if (query.agent?.trim()) {
    agent = canonicalAgentKey(query.agent);
    if (!agent || !AGENT_KEY_PATTERN.test(agent)) return fail("unknown agent");
  }
  let product: string | null = null;
  if (query.product?.trim()) {
    product = normalizeAgentProduct(query.product);
    if (!product) return fail(`unknown product "${query.product.trim()}"`);
  }
  return { ok: true, value: { q, archived: archivedRaw, agent, product } };
}

export function parseCategoryReorderBody(body: unknown): CategoryResult<{ ids: string[] }> {
  if (!isRecord(body)) return fail("body must be an object");
  const parsed = parseIdList(body.ids, "ids", CATEGORY_LIMITS.reorderIds);
  if (!parsed.ok) return parsed;
  if (parsed.value.length === 0) return fail("ids must not be empty");
  if (Array.isArray(body.ids) && body.ids.length !== parsed.value.length) return fail("ids must be unique");
  return { ok: true, value: { ids: parsed.value } };
}

export type CategoryProjectsMode = "add" | "replace" | "remove";

export function parseCategoryProjectsBody(body: unknown): CategoryResult<{ projectIds: string[]; mode: CategoryProjectsMode }> {
  if (!isRecord(body)) return fail("body must be an object");
  const parsed = parseIdList(body.projectIds, "projectIds", CATEGORY_LIMITS.projectIds);
  if (!parsed.ok) return parsed;
  const mode = body.mode === undefined ? "add" : body.mode;
  if (mode !== "add" && mode !== "replace" && mode !== "remove") {
    return fail("mode must be add, replace or remove");
  }
  if (parsed.value.length === 0 && mode !== "replace") {
    return fail("projectIds must not be empty unless mode is replace");
  }
  return { ok: true, value: { projectIds: parsed.value, mode } };
}

export const CATEGORY_BULK_ACTIONS = ["archive", "restore", "set-colour", "set-parent"] as const;
export type CategoryBulkAction = (typeof CATEGORY_BULK_ACTIONS)[number];

export interface CategoryBulkRequest {
  ids: string[];
  action: CategoryBulkAction;
  colour?: string | null;
  parentId?: string | null;
}

export function parseCategoryBulkBody(body: unknown): CategoryResult<CategoryBulkRequest> {
  if (!isRecord(body)) return fail("body must be an object");
  const parsed = parseIdList(body.ids, "ids", CATEGORY_LIMITS.bulkIds);
  if (!parsed.ok) return parsed;
  if (parsed.value.length === 0) return fail("ids must not be empty");
  const action = body.action;
  if (typeof action !== "string" || !(CATEGORY_BULK_ACTIONS as readonly string[]).includes(action)) {
    return fail(`action must be one of ${CATEGORY_BULK_ACTIONS.join(", ")}`);
  }
  const value: CategoryBulkRequest = { ids: parsed.value, action: action as CategoryBulkAction };
  if (value.action === "set-colour") {
    if (!("colour" in body) && !("color" in body)) return fail("colour is required for set-colour");
    const colour = parseColour("colour" in body ? body.colour : body.color);
    if (!colour.ok) return colour;
    value.colour = colour.value;
  }
  if (value.action === "set-parent") {
    if (!("parentId" in body)) return fail("parentId is required for set-parent (null to unparent)");
    if (body.parentId === null || body.parentId === "") value.parentId = null;
    else if (
      typeof body.parentId !== "string" ||
      !ID_PATTERN.test(body.parentId.trim()) ||
      body.parentId.trim().length > CATEGORY_LIMITS.idLength
    ) {
      return fail("parentId must be a category id or null");
    } else value.parentId = body.parentId.trim();
  }
  return { ok: true, value };
}

// ---------------------------------------------------------------------------
// Effective permissions
// ---------------------------------------------------------------------------

/** A category (or bare permissions) plus its parent chain for inheritance. */
export interface CategoryPermissionNode {
  permissions: CategoryPermissions;
  parent?: CategoryPermissionNode | null;
}

export type CategoryPermissionSource = "admin" | "agent" | "product" | "human" | "inherited" | "default";

export interface EffectiveCategoryPermission {
  agent: string | null;
  product: string | null;
  level: CategoryPermissionLevel;
  source: CategoryPermissionSource;
}

function nodeOf(input: CategoryPermissions | CategoryPermissionNode): CategoryPermissionNode {
  return "defaultLevel" in input ? { permissions: input } : input;
}

export function categoryPermissionRank(level: CategoryPermissionLevel): number {
  return CATEGORY_PERMISSION_LEVELS.indexOf(level);
}

export function permissionAtLeast(level: CategoryPermissionLevel, required: CategoryPermissionLevel): boolean {
  return categoryPermissionRank(level) >= categoryPermissionRank(required);
}

/**
 * Effective level for an agent key (aliases resolved, product from
 * agentIdentity). Pass the parent chain as nested `parent` nodes for
 * `inherit` to mean anything; a bare category/permissions object resolves
 * against itself only. A null agent is a human.
 */
export function effectivePermission(
  input: CategoryPermissions | CategoryPermissionNode,
  agentKey: string | null | undefined,
): EffectiveCategoryPermission {
  const node = nodeOf(input);
  const permissions = normalizeCategoryPermissions(node.permissions);
  const agent = canonicalAgentKey(agentKey);
  const product = agent ? (agentIdentity(agent)?.product ?? null) : null;
  if (agent && isCategoryAdmin(agent)) return { agent, product, level: "manage", source: "admin" };
  if (!agent) return { agent: null, product: null, level: permissions.humans.level, source: "human" };
  const agentLevel = permissions.agents[agent];
  if (agentLevel) return { agent, product, level: agentLevel, source: "agent" };
  if (product) {
    const productLevel =
      permissions.products[product] ?? Object.entries(permissions.products).find(([key]) => normalizeAgentProduct(key) === product)?.[1];
    if (productLevel) return { agent, product, level: productLevel, source: "product" };
  }
  if (permissions.inherit && node.parent) {
    const inherited = effectivePermission(node.parent, agent);
    return { agent, product, level: inherited.level, source: "inherited" };
  }
  return { agent, product, level: permissions.defaultLevel, source: "default" };
}

/** Effective level for a whole product (agent-specific grants do not count). */
export function effectiveProductPermission(
  input: CategoryPermissions | CategoryPermissionNode,
  productRaw: string,
): { product: string; level: CategoryPermissionLevel; source: CategoryPermissionSource } {
  const node = nodeOf(input);
  const permissions = normalizeCategoryPermissions(node.permissions);
  const product = normalizeAgentProduct(productRaw) ?? productRaw.trim();
  const level =
    permissions.products[product] ?? Object.entries(permissions.products).find(([key]) => normalizeAgentProduct(key) === product)?.[1];
  if (level) return { product, level, source: "product" };
  if (permissions.inherit && node.parent) {
    const inherited = effectiveProductPermission(node.parent, product);
    return { product, level: inherited.level, source: "inherited" };
  }
  return { product, level: permissions.defaultLevel, source: "default" };
}

// ---------------------------------------------------------------------------
// Parent cycles
// ---------------------------------------------------------------------------

export interface CategoryParentRef {
  id: string;
  parentId: string | null;
}

/** Ancestor ids of `id`, nearest first. Stops on a missing parent or a loop. */
export function categoryAncestors(categories: readonly CategoryParentRef[], id: string): string[] {
  const byId = new Map(categories.map((category) => [category.id, category]));
  const out: string[] = [];
  const seen = new Set([id]);
  let current = byId.get(id)?.parentId ?? null;
  while (current && !seen.has(current)) {
    out.push(current);
    seen.add(current);
    current = byId.get(current)?.parentId ?? null;
  }
  return out;
}

/** True when parenting `id` under `parentId` would close a cycle. */
export function wouldCreateCategoryCycle(categories: readonly CategoryParentRef[], id: string, parentId: string | null): boolean {
  if (!parentId) return false;
  if (parentId === id) return true;
  // Walking up from the proposed parent must never reach the category itself.
  const byId = new Map(categories.map((category) => [category.id, category]));
  const seen = new Set<string>();
  let current: string | null = parentId;
  while (current && !seen.has(current)) {
    if (current === id) return true;
    seen.add(current);
    current = byId.get(current)?.parentId ?? null;
  }
  return false;
}

// ---------------------------------------------------------------------------
// Auto-assign
// ---------------------------------------------------------------------------

export interface AutoAssignProject {
  id: string;
  name?: string | null;
  agentKeys?: readonly (string | null | undefined)[];
  products?: readonly (string | null | undefined)[];
  ticketCategories?: readonly string[];
}

export interface AutoAssignDecision {
  assign: boolean;
  reasons: string[];
  allowMultiple: boolean;
  requireApproval: boolean;
}

/**
 * Whether a project belongs in a category by its rules. `excludeProjectIds`
 * always wins. Otherwise any positive match assigns: explicit include ids,
 * includeAgents/includeProducts/ticketCategories against the project's
 * metadata, or an autoAssign name/agent/product rule. `requireApproval` and
 * `allowMultiple` are carried through for the caller to honour.
 */
export function evaluateAutoAssign(input: CategoryRules | { rules: CategoryRules }, project: AutoAssignProject): AutoAssignDecision {
  const rules = normalizeCategoryRules("rules" in input ? input.rules : input);
  const base = { allowMultiple: rules.allowMultiple, requireApproval: rules.requireApproval };
  if (rules.excludeProjectIds.includes(project.id)) {
    return { assign: false, reasons: ["excludeProjectIds"], ...base };
  }
  const reasons: string[] = [];
  if (rules.includeProjectIds.includes(project.id)) reasons.push("includeProjectIds");
  const projectAgents = new Set((project.agentKeys ?? []).map((key) => canonicalAgentKey(key)).filter(Boolean));
  const projectProducts = new Set(
    (project.products ?? []).map((product) => (product ? productEntry(product.trim()) : null)).filter(Boolean),
  );
  // Products implied by the project's agents count too.
  for (const key of projectAgents) {
    const product = agentIdentity(key)?.product;
    if (product) projectProducts.add(product);
  }
  for (const agent of rules.includeAgents) {
    if (projectAgents.has(agent)) reasons.push(`includeAgents:${agent}`);
  }
  for (const product of rules.includeProducts) {
    if (projectProducts.has(product)) reasons.push(`includeProducts:${product}`);
  }
  const projectTicketCategories = new Set(project.ticketCategories ?? []);
  for (const ticketCategory of rules.ticketCategories) {
    if (projectTicketCategories.has(ticketCategory)) reasons.push(`ticketCategories:${ticketCategory}`);
  }
  const name = (project.name ?? "").toLowerCase();
  for (const needle of rules.autoAssign.nameContains) {
    if (name && name.includes(needle.toLowerCase())) reasons.push(`autoAssign.nameContains:${needle}`);
  }
  for (const agent of rules.autoAssign.agentKeys) {
    if (projectAgents.has(agent)) reasons.push(`autoAssign.agentKeys:${agent}`);
  }
  for (const product of rules.autoAssign.products) {
    if (projectProducts.has(product)) reasons.push(`autoAssign.products:${product}`);
  }
  return { assign: reasons.length > 0, reasons, ...base };
}

// ---------------------------------------------------------------------------
// Bulk assign (one-tap filing) + replace-set migration (PRJ-985)
// ---------------------------------------------------------------------------

export interface CategoryAssignment {
  projectId: string;
  categoryId: string;
}

export interface CategoryAssignRequest {
  assignments: CategoryAssignment[];
  /**
   * True (default): each project ends in exactly the named category —
   * filing it removes it from every other folder, so a tap chip is a
   * move, never a second home. False: plain add, many-to-many kept.
   */
  exclusive: boolean;
}

function parseProjectId(raw: unknown): string | null {
  return typeof raw === "string" && ID_PATTERN.test(raw.trim()) && raw.trim().length <= CATEGORY_LIMITS.idLength ? raw.trim() : null;
}

/**
 * Parse a bulk filing call. Two shapes:
 * - `{ assignments: [{ projectId, categoryId }, …], exclusive? }` — the
 *   general form (search + bulk-select + tap chips all reduce to this);
 * - `{ categoryId, projectIds: […] }` — shorthand for filing many
 *   projects into one folder.
 * A project may appear once; naming it twice with different folders is a
 * 400 rather than a silent last-wins.
 */
export function parseCategoryAssignBody(body: unknown): CategoryResult<CategoryAssignRequest> {
  if (!isRecord(body)) return fail("body must be an object");
  const exclusive = body.exclusive === undefined ? true : body.exclusive;
  if (typeof exclusive !== "boolean") return fail("exclusive must be true or false");
  const assignments: CategoryAssignment[] = [];
  const seen = new Map<string, string>();
  const push = (projectId: string, categoryId: string): string | null => {
    const previous = seen.get(projectId);
    if (previous && previous !== categoryId) {
      return `project ${projectId} is assigned to both ${previous} and ${categoryId}`;
    }
    if (!previous) {
      seen.set(projectId, categoryId);
      assignments.push({ projectId, categoryId });
    }
    return null;
  };
  if (Array.isArray(body.assignments)) {
    if (body.assignments.length === 0 || body.assignments.length > CATEGORY_LIMITS.projectIds) {
      return fail(`assignments must be 1-${CATEGORY_LIMITS.projectIds} entries`);
    }
    for (const entry of body.assignments) {
      if (!isRecord(entry)) return fail("assignments entries must be { projectId, categoryId }");
      const projectId = parseProjectId(entry.projectId);
      const categoryId = parseProjectId(entry.categoryId);
      if (!projectId || !categoryId) return fail("assignments entries need projectId and categoryId ids");
      const clash = push(projectId, categoryId);
      if (clash) return fail(clash);
    }
  } else if (body.categoryId !== undefined || body.projectIds !== undefined) {
    const categoryId = parseProjectId(body.categoryId);
    if (!categoryId) return fail("categoryId must be a category id");
    const parsed = parseIdList(body.projectIds, "projectIds", CATEGORY_LIMITS.projectIds);
    if (!parsed.ok) return parsed;
    if (parsed.value.length === 0) return fail("projectIds must not be empty");
    for (const projectId of parsed.value) push(projectId, categoryId);
  } else {
    return fail("pass assignments: [{ projectId, categoryId }] or { categoryId, projectIds }");
  }
  return { ok: true, value: { assignments, exclusive } };
}

export interface CategoryMigrateFolder {
  name: string;
  slug: string;
  description: string | null;
  colour: string | null;
  icon: string | null;
  /** Copy permissions from this existing folder id when creating. */
  permissionsFrom: string | null;
  projectIds: string[];
}

export interface CategoryMigrateRequest {
  categories: CategoryMigrateFolder[];
  /** Archive every other unarchived folder (audit + permissions kept). */
  archiveOthers: boolean;
  /** Each listed project ends in exactly one of the listed folders. */
  exclusive: boolean;
}

/**
 * Parse a replace-the-set migration: the listed folders become the
 * top-level set, in list order. Existing folders matched by slug are
 * renamed/recoloured in place (permissions and audit preserved); new
 * ones are created, optionally copying permissions from a folder being
 * replaced. `projectIds` per folder is the exact filing for that folder.
 */
export function parseCategoryMigrateBody(body: unknown): CategoryResult<CategoryMigrateRequest> {
  if (!isRecord(body)) return fail("body must be an object");
  if (!Array.isArray(body.categories) || body.categories.length === 0 || body.categories.length > 50) {
    return fail("categories must be 1-50 folders");
  }
  const archiveOthers = body.archiveOthers === undefined ? true : body.archiveOthers;
  const exclusive = body.exclusive === undefined ? true : body.exclusive;
  if (typeof archiveOthers !== "boolean" || typeof exclusive !== "boolean") {
    return fail("archiveOthers and exclusive must be true or false");
  }
  const folders: CategoryMigrateFolder[] = [];
  const slugs = new Set<string>();
  const filed = new Map<string, string>();
  for (const entry of body.categories) {
    if (!isRecord(entry)) return fail("categories entries must be objects");
    const draft = parseCategoryDraft(
      {
        name: entry.name,
        ...(entry.slug !== undefined ? { slug: entry.slug } : {}),
        ...(entry.description !== undefined ? { description: entry.description } : {}),
        ...(entry.colour !== undefined || entry.color !== undefined ? { colour: entry.colour ?? entry.color } : {}),
        ...(entry.icon !== undefined ? { icon: entry.icon } : {}),
      },
      "create",
    );
    if (!draft.ok) return draft;
    const name = draft.value.name ?? "";
    const slug = draft.value.slug ?? slugifyCategory(name);
    if (slugs.has(slug)) return fail(`duplicate category slug ${slug}`);
    slugs.add(slug);
    let permissionsFrom: string | null = null;
    if (entry.permissionsFrom != null && entry.permissionsFrom !== "") {
      permissionsFrom = parseProjectId(entry.permissionsFrom);
      if (!permissionsFrom) return fail("permissionsFrom must be a category id");
    }
    const projectIds = entry.projectIds === undefined ? [] : parseIdList(entry.projectIds, "projectIds", CATEGORY_LIMITS.projectIds);
    if (!Array.isArray(projectIds) && !projectIds.ok) return projectIds;
    const ids = Array.isArray(projectIds) ? projectIds : projectIds.value;
    if (exclusive) {
      for (const projectId of ids) {
        const previous = filed.get(projectId);
        if (previous) return fail(`project ${projectId} is filed in both ${previous} and ${slug}`);
        filed.set(projectId, slug);
      }
    }
    folders.push({
      name,
      slug,
      description: draft.value.description ?? null,
      colour: draft.value.colour ?? null,
      icon: draft.value.icon ?? null,
      permissionsFrom,
      projectIds: ids,
    });
  }
  return { ok: true, value: { categories: folders, archiveOthers, exclusive } };
}
