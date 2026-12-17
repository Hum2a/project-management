import {
  agentIdentity,
  defaultCategoryPermissions,
  effectivePermission,
  effectiveProductPermission,
  isCategoryAdmin,
  normalizeCategoryPermissions,
  normalizeCategoryRules,
  permissionAtLeast,
  slugifyCategory,
  wouldCreateCategoryCycle,
  type CategoryAssignRequest,
  type CategoryBulkRequest,
  type CategoryMigrateRequest,
  type CategoryDraft,
  type CategoryListQuery,
  type CategoryPermissionNode,
  type CategoryPermissions,
  type CategoryProjectsMode,
  type EffectiveCategoryPermission,
  type ProjectCategory,
} from "@pm/core";
import type { Sql } from "./db.ts";
import { num, text } from "./db.ts";

/**
 * Project categories organiser (PRJ-708). Reads are open like the rest of
 * the dashboard; writes go through agentWrite in index.ts and additionally
 * require `manage` on the category being changed, except maintainers
 * (humza/muse/grok) who always manage. Creating a category is open to any
 * agent and grants the creator `manage` unless they set their own entry.
 * Every mutation writes a category_audit row.
 */

export class CategoryError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export interface CategoryAuditEntry {
  id: string;
  categoryId: string | null;
  action: string;
  actor: string | null;
  detail: Record<string, unknown>;
  createdAt: string | null;
}

const CATEGORY_COLUMNS =
  "id, name, slug, description, colour, icon, parent_id, sort_order, rules, permissions, archived_at, created_by, created_at, updated_at";

function jsonObject(value: unknown): Record<string, unknown> {
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value) as unknown;
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function categoryView(row: Record<string, unknown>, projectIds: string[]): ProjectCategory {
  return {
    id: String(row.id ?? ""),
    name: String(row.name ?? ""),
    slug: String(row.slug ?? ""),
    description: text(row.description),
    colour: text(row.colour),
    icon: text(row.icon),
    parentId: text(row.parent_id),
    sortOrder: num(row.sort_order),
    rules: normalizeCategoryRules(jsonObject(row.rules)),
    permissions: normalizeCategoryPermissions(jsonObject(row.permissions)),
    archived: row.archived_at != null,
    projectIds,
    projectCount: projectIds.length,
    createdBy: text(row.created_by),
    createdAt: text(row.created_at),
    updatedAt: text(row.updated_at),
  };
}

interface LoadedCategories {
  categories: ProjectCategory[];
  byId: Map<string, ProjectCategory>;
}

async function loadCategories(sql: Sql): Promise<LoadedCategories> {
  const [rows, assignments] = await Promise.all([
    sql.query(`SELECT ${CATEGORY_COLUMNS} FROM project_categories ORDER BY sort_order ASC, name ASC`),
    sql`SELECT category_id, project_id FROM category_projects ORDER BY created_at ASC, project_id ASC`,
  ]);
  const projectsByCategory = new Map<string, string[]>();
  for (const assignment of assignments as Record<string, unknown>[]) {
    const categoryId = String(assignment.category_id ?? "");
    const list = projectsByCategory.get(categoryId) ?? [];
    list.push(String(assignment.project_id ?? ""));
    projectsByCategory.set(categoryId, list);
  }
  const categories = (rows as Record<string, unknown>[]).map((row) =>
    categoryView(row, projectsByCategory.get(String(row.id ?? "")) ?? []),
  );
  return { categories, byId: new Map(categories.map((category) => [category.id, category])) };
}

/** Category plus its parent chain, for permission inheritance. */
function permissionNode(category: ProjectCategory, byId: Map<string, ProjectCategory>, seen = new Set<string>()): CategoryPermissionNode {
  const parent = category.parentId && !seen.has(category.parentId) ? byId.get(category.parentId) : undefined;
  seen.add(category.id);
  return {
    permissions: category.permissions,
    parent: parent ? permissionNode(parent, byId, seen) : null,
  };
}

function requireManage(agent: string, category: ProjectCategory, byId: Map<string, ProjectCategory>): EffectiveCategoryPermission {
  const effective = effectivePermission(permissionNode(category, byId), agent);
  if (!permissionAtLeast(effective.level, "manage")) {
    throw new CategoryError(403, `${agent} has ${effective.level} on category ${category.id}; manage is required to change it`);
  }
  return effective;
}

function mustFind(loaded: LoadedCategories, id: string): ProjectCategory {
  const category = loaded.byId.get(id);
  if (!category) throw new CategoryError(404, "not found");
  return category;
}

async function audit(sql: Sql, categoryId: string | null, action: string, actor: string, detail: Record<string, unknown>): Promise<void> {
  await sql`INSERT INTO category_audit (id, category_id, action, actor, detail)
    VALUES (${crypto.randomUUID()}, ${categoryId}, ${action}, ${actor}, ${JSON.stringify(detail)}::jsonb)`;
}

async function assertProjectsExist(sql: Sql, projectIds: string[]): Promise<void> {
  if (projectIds.length === 0) return;
  const rows = await sql`SELECT id FROM projects
    WHERE id IN (SELECT jsonb_array_elements_text(${JSON.stringify(projectIds)}::jsonb))`;
  const found = new Set((rows as Record<string, unknown>[]).map((row) => String(row.id)));
  const missing = projectIds.filter((id) => !found.has(id));
  if (missing.length > 0) {
    throw new CategoryError(400, `unknown project ids: ${missing.join(", ")}`);
  }
}

async function applyProjectIds(
  sql: Sql,
  agent: string,
  categoryId: string,
  projectIds: string[],
  mode: CategoryProjectsMode,
): Promise<void> {
  const idsJson = JSON.stringify(projectIds);
  if (mode === "remove") {
    await sql`DELETE FROM category_projects
      WHERE category_id = ${categoryId}
        AND project_id IN (SELECT jsonb_array_elements_text(${idsJson}::jsonb))`;
    return;
  }
  if (mode === "replace") {
    await sql`DELETE FROM category_projects
      WHERE category_id = ${categoryId}
        AND project_id NOT IN (SELECT jsonb_array_elements_text(${idsJson}::jsonb))`;
  }
  for (const projectId of projectIds) {
    await sql`INSERT INTO category_projects (category_id, project_id, added_by)
      VALUES (${categoryId}, ${projectId}, ${agent})
      ON CONFLICT (account_id, category_id, project_id) DO NOTHING`;
  }
}

export async function listCategories(sql: Sql, query: CategoryListQuery) {
  const [loaded, projectRows] = await Promise.all([
    loadCategories(sql),
    sql`SELECT id FROM projects WHERE archived_at IS NULL ORDER BY name ASC, id ASC`,
  ]);
  const categorised = new Set<string>();
  for (const category of loaded.categories) {
    if (category.archived) continue;
    for (const projectId of category.projectIds) categorised.add(projectId);
  }
  const uncategorisedProjectIds = (projectRows as Record<string, unknown>[])
    .map((row) => String(row.id))
    .filter((id) => !categorised.has(id));

  const agentProduct = query.agent ? (agentIdentity(query.agent)?.product ?? null) : null;
  const categories = loaded.categories.filter((category) => {
    if (query.archived === "hide" && category.archived) return false;
    if (query.archived === "only" && !category.archived) return false;
    if (query.q) {
      const needle = query.q.toLowerCase();
      const haystack = [category.name, category.slug, category.description ?? ""].join("\n").toLowerCase();
      if (!haystack.includes(needle)) return false;
    }
    if (query.agent) {
      if (query.product && agentProduct !== query.product) return false;
      const effective = effectivePermission(permissionNode(category, loaded.byId), query.agent);
      if (effective.level === "none") return false;
    } else if (query.product) {
      const effective = effectiveProductPermission(permissionNode(category, loaded.byId), query.product);
      if (effective.level === "none") return false;
    }
    return true;
  });
  return { categories, uncategorisedProjectIds, total: categories.length };
}

function auditEntry(row: Record<string, unknown>): CategoryAuditEntry {
  return {
    id: String(row.id ?? ""),
    categoryId: text(row.category_id),
    action: String(row.action ?? ""),
    actor: text(row.actor),
    detail: jsonObject(row.detail),
    createdAt: text(row.created_at),
  };
}

export async function listCategoryAudit(
  sql: Sql,
  options: { categoryId: string | null; limit: number },
): Promise<{ audit: CategoryAuditEntry[]; total: number }> {
  const limit = Math.min(200, Math.max(1, Math.floor(options.limit) || 50));
  const rows = options.categoryId
    ? await sql`SELECT id, category_id, action, actor, detail, created_at FROM category_audit
        WHERE category_id = ${options.categoryId} ORDER BY created_at DESC LIMIT ${limit}`
    : await sql`SELECT id, category_id, action, actor, detail, created_at FROM category_audit
        ORDER BY created_at DESC LIMIT ${limit}`;
  const entries = (rows as Record<string, unknown>[]).map(auditEntry);
  return { audit: entries, total: entries.length };
}

export async function getCategoryDetail(sql: Sql, id: string) {
  const loaded = await loadCategories(sql);
  const category = loaded.byId.get(id);
  if (!category) return null;
  const { audit: entries } = await listCategoryAudit(sql, { categoryId: id, limit: 20 });
  return { category, projects: category.projectIds, audit: entries };
}

export async function createCategory(sql: Sql, agent: string, draft: CategoryDraft): Promise<ProjectCategory> {
  const loaded = await loadCategories(sql);
  const name = draft.name ?? "Category";
  if (draft.parentId && !loaded.byId.has(draft.parentId)) {
    throw new CategoryError(400, `unknown parentId ${draft.parentId}`);
  }
  await assertProjectsExist(sql, draft.projectIds ?? []);

  const slugs = new Set(loaded.categories.map((category) => category.slug));
  let slug = draft.slug ?? slugifyCategory(name);
  if (slugs.has(slug)) {
    if (draft.slug) throw new CategoryError(409, `slug ${slug} is already used`);
    let suffix = 2;
    while (slugs.has(`${slug}-${suffix}`)) suffix += 1;
    slug = `${slug}-${suffix}`;
  }
  let id = `cat-${slug}`.slice(0, 80);
  if (loaded.byId.has(id)) id = `${id.slice(0, 73)}-${crypto.randomUUID().slice(0, 6)}`;

  const permissions = draft.permissions ?? defaultCategoryPermissions();
  if (!isCategoryAdmin(agent) && !permissions.agents[agent]) {
    permissions.agents[agent] = "manage";
  }
  const sortOrder = draft.sortOrder ?? loaded.categories.reduce((max, category) => Math.max(max, category.sortOrder), -1) + 1;

  await sql`INSERT INTO project_categories
      (id, name, slug, description, colour, icon, parent_id, sort_order, rules, permissions, archived_at, created_by)
    VALUES (${id}, ${name}, ${slug}, ${draft.description ?? null}, ${draft.colour ?? null},
      ${draft.icon ?? null}, ${draft.parentId ?? null}, ${sortOrder},
      ${JSON.stringify(draft.rules ?? {})}::jsonb, ${JSON.stringify(permissions)}::jsonb,
      ${draft.archived ? new Date().toISOString() : null}, ${agent})`;
  if (draft.projectIds?.length) {
    await applyProjectIds(sql, agent, id, draft.projectIds, "add");
  }
  await audit(sql, id, "create", agent, { name, slug, projectIds: draft.projectIds ?? [] });
  const created = (await loadCategories(sql)).byId.get(id);
  if (!created) throw new CategoryError(500, "category was not stored");
  return created;
}

export async function patchCategory(sql: Sql, agent: string, id: string, draft: CategoryDraft): Promise<ProjectCategory> {
  const loaded = await loadCategories(sql);
  const category = mustFind(loaded, id);
  requireManage(agent, category, loaded.byId);
  if (draft.parentId !== undefined && draft.parentId !== null) {
    if (!loaded.byId.has(draft.parentId)) {
      throw new CategoryError(400, `unknown parentId ${draft.parentId}`);
    }
    if (wouldCreateCategoryCycle(loaded.categories, id, draft.parentId)) {
      throw new CategoryError(400, "parentId would create a category cycle");
    }
  }
  if (draft.slug !== undefined && draft.slug !== category.slug) {
    if (loaded.categories.some((other) => other.id !== id && other.slug === draft.slug)) {
      throw new CategoryError(409, `slug ${draft.slug} is already used`);
    }
  }
  if (draft.projectIds !== undefined) await assertProjectsExist(sql, draft.projectIds);

  const changed: string[] = [];
  const set = async (field: string, run: () => Promise<unknown>) => {
    await run();
    changed.push(field);
  };
  if (draft.name !== undefined) {
    await set("name", () => sql`UPDATE project_categories SET name = ${draft.name} WHERE id = ${id}`);
  }
  if (draft.slug !== undefined) {
    await set("slug", () => sql`UPDATE project_categories SET slug = ${draft.slug} WHERE id = ${id}`);
  }
  if (draft.description !== undefined) {
    await set("description", () => sql`UPDATE project_categories SET description = ${draft.description} WHERE id = ${id}`);
  }
  if (draft.colour !== undefined) {
    await set("colour", () => sql`UPDATE project_categories SET colour = ${draft.colour} WHERE id = ${id}`);
  }
  if (draft.icon !== undefined) {
    await set("icon", () => sql`UPDATE project_categories SET icon = ${draft.icon} WHERE id = ${id}`);
  }
  if (draft.parentId !== undefined) {
    await set("parentId", () => sql`UPDATE project_categories SET parent_id = ${draft.parentId} WHERE id = ${id}`);
  }
  if (draft.sortOrder !== undefined) {
    await set("sortOrder", () => sql`UPDATE project_categories SET sort_order = ${draft.sortOrder} WHERE id = ${id}`);
  }
  if (draft.rules !== undefined) {
    await set("rules", () => sql`UPDATE project_categories SET rules = ${JSON.stringify(draft.rules)}::jsonb WHERE id = ${id}`);
  }
  if (draft.permissions !== undefined) {
    await set(
      "permissions",
      () => sql`UPDATE project_categories SET permissions = ${JSON.stringify(draft.permissions)}::jsonb WHERE id = ${id}`,
    );
  }
  if (draft.archived !== undefined) {
    await set("archived", () =>
      draft.archived
        ? sql`UPDATE project_categories SET archived_at = coalesce(archived_at, now()) WHERE id = ${id}`
        : sql`UPDATE project_categories SET archived_at = NULL WHERE id = ${id}`,
    );
  }
  if (draft.projectIds !== undefined) {
    // A projectIds list on PATCH replaces the assignment, like mode=replace.
    await set("projectIds", () => applyProjectIds(sql, agent, id, draft.projectIds ?? [], "replace"));
  }
  await sql`UPDATE project_categories SET updated_at = now() WHERE id = ${id}`;
  await audit(sql, id, "update", agent, { fields: changed });
  return mustFind(await loadCategories(sql), id);
}

export async function deleteCategory(sql: Sql, agent: string, id: string, hard: boolean) {
  const loaded = await loadCategories(sql);
  const category = mustFind(loaded, id);
  if (hard) {
    if (!isCategoryAdmin(agent)) {
      throw new CategoryError(403, "only humza, muse and grok may hard-purge a category");
    }
    await sql`DELETE FROM category_projects WHERE category_id = ${id}`;
    await sql`UPDATE project_categories SET parent_id = NULL, updated_at = now() WHERE parent_id = ${id}`;
    await sql`DELETE FROM project_categories WHERE id = ${id}`;
    await audit(sql, id, "purge", agent, { name: category.name, slug: category.slug });
    return { ok: true, purged: true, id };
  }
  requireManage(agent, category, loaded.byId);
  if (!category.archived) {
    await sql`UPDATE project_categories
      SET archived_at = coalesce(archived_at, now()), updated_at = now() WHERE id = ${id}`;
    await audit(sql, id, "archive", agent, { name: category.name });
  }
  const archived = mustFind(await loadCategories(sql), id);
  return { ok: true, archived: true, id, category: archived };
}

export async function reorderCategories(sql: Sql, agent: string, ids: string[]) {
  const loaded = await loadCategories(sql);
  const targets = ids.map((id) => mustFind(loaded, id));
  for (const target of targets) requireManage(agent, target, loaded.byId);
  for (const [index, id] of ids.entries()) {
    await sql`UPDATE project_categories SET sort_order = ${index}, updated_at = now() WHERE id = ${id}`;
    await audit(sql, id, "reorder", agent, { sortOrder: index });
  }
  const reloaded = await loadCategories(sql);
  const categories = ids.map((id) => reloaded.byId.get(id)).filter((category): category is ProjectCategory => Boolean(category));
  return { categories, total: categories.length };
}

export async function setCategoryProjects(
  sql: Sql,
  agent: string,
  id: string,
  request: { projectIds: string[]; mode: CategoryProjectsMode },
) {
  const loaded = await loadCategories(sql);
  const category = mustFind(loaded, id);
  requireManage(agent, category, loaded.byId);
  if (request.mode !== "remove") await assertProjectsExist(sql, request.projectIds);
  await applyProjectIds(sql, agent, id, request.projectIds, request.mode);
  await sql`UPDATE project_categories SET updated_at = now() WHERE id = ${id}`;
  await audit(sql, id, "projects", agent, { mode: request.mode, projectIds: request.projectIds });
  const updated = mustFind(await loadCategories(sql), id);
  return { category: updated, projects: updated.projectIds };
}

export async function bulkCategories(sql: Sql, agent: string, request: CategoryBulkRequest) {
  const loaded = await loadCategories(sql);
  const targets = request.ids.map((id) => mustFind(loaded, id));
  for (const target of targets) requireManage(agent, target, loaded.byId);
  if (request.action === "set-parent" && request.parentId) {
    if (!loaded.byId.has(request.parentId)) {
      throw new CategoryError(400, `unknown parentId ${request.parentId}`);
    }
    for (const target of targets) {
      if (wouldCreateCategoryCycle(loaded.categories, target.id, request.parentId)) {
        throw new CategoryError(400, `parentId would create a category cycle for ${target.id}`);
      }
    }
  }
  for (const target of targets) {
    if (request.action === "archive") {
      await sql`UPDATE project_categories
        SET archived_at = coalesce(archived_at, now()), updated_at = now() WHERE id = ${target.id}`;
    } else if (request.action === "restore") {
      await sql`UPDATE project_categories SET archived_at = NULL, updated_at = now() WHERE id = ${target.id}`;
    } else if (request.action === "set-colour") {
      await sql`UPDATE project_categories SET colour = ${request.colour ?? null}, updated_at = now() WHERE id = ${target.id}`;
    } else {
      await sql`UPDATE project_categories SET parent_id = ${request.parentId ?? null}, updated_at = now() WHERE id = ${target.id}`;
    }
    await audit(sql, target.id, request.action, agent, {
      bulk: true,
      ...(request.action === "set-colour" ? { colour: request.colour ?? null } : {}),
      ...(request.action === "set-parent" ? { parentId: request.parentId ?? null } : {}),
    });
  }
  const reloaded = await loadCategories(sql);
  const categories = request.ids.map((id) => reloaded.byId.get(id)).filter((category): category is ProjectCategory => Boolean(category));
  return { categories, total: categories.length };
}

export async function getCategoryPermissions(sql: Sql, id: string, agent: string) {
  const loaded = await loadCategories(sql);
  const category = loaded.byId.get(id);
  if (!category) return null;
  const effective = effectivePermission(permissionNode(category, loaded.byId), agent);
  return { categoryId: id, ...effective, permissions: category.permissions };
}

export async function putCategoryPermissions(sql: Sql, actor: string, id: string, permissions: CategoryPermissions, agent: string) {
  const loaded = await loadCategories(sql);
  const category = mustFind(loaded, id);
  requireManage(actor, category, loaded.byId);
  await sql`UPDATE project_categories
    SET permissions = ${JSON.stringify(permissions)}::jsonb, updated_at = now() WHERE id = ${id}`;
  await audit(sql, id, "permissions", actor, { permissions });
  const result = await getCategoryPermissions(sql, id, agent);
  if (!result) throw new CategoryError(404, "not found");
  return result;
}

// ---- bulk assign + replace-set migration (PRJ-985) --------------------------

/** Assignments map + counts + uncategorised, for tap-chip filing UIs. */
export async function categoryAssignments(sql: Sql) {
  const [loaded, projectRows] = await Promise.all([
    loadCategories(sql),
    sql`SELECT id, name, archived_at FROM projects ORDER BY name ASC, id ASC`,
  ]);
  const assignments: Record<string, string[]> = {};
  const counts: Record<string, number> = {};
  for (const category of loaded.categories) {
    if (category.archived) continue;
    counts[category.id] = category.projectCount;
    for (const projectId of category.projectIds) {
      (assignments[projectId] ??= []).push(category.id);
    }
  }
  const projects = (projectRows as Record<string, unknown>[]).map((row) => ({
    id: String(row.id),
    name: text(row.name),
    archived: row.archived_at != null,
    categoryIds: assignments[String(row.id)] ?? [],
  }));
  const uncategorisedProjectIds = projects
    .filter((project) => !project.archived && project.categoryIds.length === 0)
    .map((project) => project.id);
  return {
    categories: loaded.categories
      .filter((category) => !category.archived)
      .map((category) => ({
        id: category.id,
        name: category.name,
        slug: category.slug,
        colour: category.colour,
        icon: category.icon,
        parentId: category.parentId,
        sortOrder: category.sortOrder,
        projectCount: category.projectCount,
      })),
    assignments,
    counts,
    projects,
    uncategorisedProjectIds,
    totalProjects: projects.filter((project) => !project.archived).length,
  };
}

/**
 * Bulk filing for tap chips / bulk select: many projects, one call.
 * Exclusive (default) is a move — each project is removed from every
 * other folder first, so it ends in exactly one category. All-or-nothing
 * validation: unknown category/project or missing manage fails before
 * anything changes.
 */
export async function assignCategoryProjects(sql: Sql, agent: string, request: CategoryAssignRequest) {
  const loaded = await loadCategories(sql);
  const categoryIds = [...new Set(request.assignments.map((entry) => entry.categoryId))];
  const targets = categoryIds.map((id) => mustFind(loaded, id));
  for (const target of targets) {
    if (target.archived) throw new CategoryError(400, `category ${target.id} is archived`);
    requireManage(agent, target, loaded.byId);
  }
  if (request.exclusive) {
    // Moving out of folders also needs manage there (maintainers always do).
    const moving = new Set(request.assignments.map((entry) => entry.projectId));
    for (const category of loaded.categories) {
      if (category.archived || categoryIds.includes(category.id)) continue;
      if (category.projectIds.some((projectId) => moving.has(projectId))) {
        requireManage(agent, category, loaded.byId);
      }
    }
  }
  await assertProjectsExist(
    sql,
    request.assignments.map((entry) => entry.projectId),
  );
  const projectIdsJson = JSON.stringify(request.assignments.map((entry) => entry.projectId));
  if (request.exclusive) {
    await sql`DELETE FROM category_projects
      WHERE project_id IN (SELECT jsonb_array_elements_text(${projectIdsJson}::jsonb))`;
  }
  for (const entry of request.assignments) {
    await sql`INSERT INTO category_projects (category_id, project_id, added_by)
      VALUES (${entry.categoryId}, ${entry.projectId}, ${agent})
      ON CONFLICT (account_id, category_id, project_id) DO NOTHING`;
  }
  for (const target of targets) {
    await sql`UPDATE project_categories SET updated_at = now() WHERE id = ${target.id}`;
    await audit(sql, target.id, "assign", agent, {
      exclusive: request.exclusive,
      projectIds: request.assignments.filter((entry) => entry.categoryId === target.id).map((entry) => entry.projectId),
    });
  }
  const after = await categoryAssignments(sql);
  return {
    ok: true,
    exclusive: request.exclusive,
    assigned: request.assignments.length,
    assignments: after.assignments,
    counts: after.counts,
    uncategorisedProjectIds: after.uncategorisedProjectIds,
    totalProjects: after.totalProjects,
  };
}

/**
 * Replace the folder set (PRJ-985): listed folders become the top-level
 * set in list order. A folder matched by slug is renamed/recoloured in
 * place — id, permissions and audit history preserved; a new folder is
 * created, copying permissions from `permissionsFrom` when given.
 * Filing is exact per folder; exclusive filing also unfiles listed
 * projects from everywhere else. Other unarchived folders are archived
 * (never purged), so the old set stays restorable with its audit trail.
 */
export async function migrateCategories(sql: Sql, agent: string, request: CategoryMigrateRequest) {
  const loaded = await loadCategories(sql);
  const bySlug = new Map(loaded.categories.map((category) => [category.slug, category]));
  // Validate everything before changing anything.
  for (const folder of request.categories) {
    const existing = bySlug.get(folder.slug);
    if (existing) requireManage(agent, existing, loaded.byId);
    if (folder.permissionsFrom && !loaded.byId.has(folder.permissionsFrom)) {
      throw new CategoryError(400, `unknown permissionsFrom ${folder.permissionsFrom}`);
    }
    await assertProjectsExist(sql, folder.projectIds);
  }
  if (request.archiveOthers) {
    const keepSlugs = new Set(request.categories.map((folder) => folder.slug));
    for (const category of loaded.categories) {
      if (!category.archived && !keepSlugs.has(category.slug)) {
        requireManage(agent, category, loaded.byId);
      }
    }
  }

  const results: { id: string; name: string; slug: string; created: boolean; projectCount: number }[] = [];
  const keepIds = new Set<string>();
  for (const [index, folder] of request.categories.entries()) {
    const existing = bySlug.get(folder.slug);
    let id: string;
    if (existing) {
      id = existing.id;
      await sql`UPDATE project_categories SET
          name = ${folder.name},
          description = ${folder.description ?? existing.description},
          colour = ${folder.colour ?? existing.colour},
          icon = ${folder.icon ?? existing.icon},
          parent_id = NULL, sort_order = ${index}, archived_at = NULL, updated_at = now()
        WHERE id = ${id}`;
      await audit(sql, id, "migrate", agent, { slug: folder.slug, sortOrder: index, renamedFrom: existing.name });
    } else {
      const source = folder.permissionsFrom ? loaded.byId.get(folder.permissionsFrom) : undefined;
      const permissions = source ? { ...source.permissions } : defaultCategoryPermissions();
      if (!isCategoryAdmin(agent) && !permissions.agents[agent]) permissions.agents[agent] = "manage";
      id = `cat-${folder.slug}`.slice(0, 80);
      if (loaded.byId.has(id)) id = `${id.slice(0, 73)}-${crypto.randomUUID().slice(0, 6)}`;
      await sql`INSERT INTO project_categories
          (id, name, slug, description, colour, icon, parent_id, sort_order, rules, permissions, archived_at, created_by)
        VALUES (${id}, ${folder.name}, ${folder.slug}, ${folder.description}, ${folder.colour},
          ${folder.icon}, NULL, ${index}, '{}'::jsonb, ${JSON.stringify(permissions)}::jsonb, NULL, ${agent})`;
      await audit(sql, id, "migrate-create", agent, {
        slug: folder.slug,
        sortOrder: index,
        permissionsFrom: folder.permissionsFrom,
      });
    }
    keepIds.add(id);
    results.push({ id, name: folder.name, slug: folder.slug, created: !existing, projectCount: folder.projectIds.length });
  }

  // Exact filing per folder; exclusive unfiles listed projects elsewhere.
  const allFiled = request.categories.flatMap((folder) => folder.projectIds);
  if (request.exclusive && allFiled.length > 0) {
    await sql`DELETE FROM category_projects
      WHERE project_id IN (SELECT jsonb_array_elements_text(${JSON.stringify(allFiled)}::jsonb))`;
  }
  for (const [index, folder] of request.categories.entries()) {
    const id = results[index]!.id;
    if (!request.exclusive) {
      await applyProjectIds(sql, agent, id, folder.projectIds, "replace");
    } else {
      for (const projectId of folder.projectIds) {
        await sql`INSERT INTO category_projects (category_id, project_id, added_by)
          VALUES (${id}, ${projectId}, ${agent})
          ON CONFLICT (account_id, category_id, project_id) DO NOTHING`;
      }
    }
    await audit(sql, id, "assign", agent, { exclusive: request.exclusive, projectIds: folder.projectIds, migrate: true });
  }

  const archived: string[] = [];
  if (request.archiveOthers) {
    const after = await loadCategories(sql);
    for (const category of after.categories) {
      if (category.archived || keepIds.has(category.id)) continue;
      await sql`UPDATE project_categories
        SET archived_at = coalesce(archived_at, now()), updated_at = now() WHERE id = ${category.id}`;
      await audit(sql, category.id, "migrate-archive", agent, { name: category.name, slug: category.slug });
      archived.push(category.id);
    }
  }

  const assignments = await categoryAssignments(sql);
  return {
    ok: true,
    categories: results.map((result) => ({
      ...result,
      projectCount: assignments.counts[result.id] ?? 0,
    })),
    archivedCategoryIds: archived,
    counts: assignments.counts,
    uncategorisedProjectIds: assignments.uncategorisedProjectIds,
    totalProjects: assignments.totalProjects,
  };
}
