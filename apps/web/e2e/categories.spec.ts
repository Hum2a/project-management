import { expect, test, type Page } from "@playwright/test";
import { fulfillApi } from "./api-fixture";

/**
 * Categories organiser (PRJ-708): /categories loads against a mocked
 * /api/categories list in the real backend shape, folders are visible, and
 * the New folder flow posts a create that then appears in the grid. The
 * mock is stateful within the test (POST appends, later GETs include it);
 * everything else (shell, /api/projects) falls through to the shared
 * fixture so the page renders as in other specs.
 */

const AT = "2026-12-15T12:00:00.000Z";

const rules = {
  includeProjectIds: [],
  excludeProjectIds: [],
  includeAgents: [],
  includeProducts: [],
  ticketCategories: [],
  autoAssign: { nameContains: [], agentKeys: [], products: [] },
  allowMultiple: true,
  requireApproval: false,
};

const permissions = {
  defaultLevel: "view",
  inherit: true,
  agents: {},
  products: { Grokbot: "edit" },
  humans: { level: "manage" },
};

interface CategoryRow {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  colour: string | null;
  icon: string | null;
  parentId: string | null;
  sortOrder: number;
  rules: typeof rules;
  permissions: typeof permissions;
  archived: boolean;
  projectIds: string[];
  projectCount: number;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

function row(partial: Partial<CategoryRow> & Pick<CategoryRow, "id" | "name" | "slug">): CategoryRow {
  return {
    description: null,
    colour: "#7c3aed",
    icon: "🎮",
    parentId: null,
    sortOrder: 0,
    rules,
    permissions,
    archived: false,
    projectIds: [],
    projectCount: 0,
    createdBy: "muse",
    createdAt: AT,
    updatedAt: AT,
    ...partial,
  };
}

async function installApi(page: Page) {
  const categories: CategoryRow[] = [
    row({
      id: "cat-games",
      name: "Games",
      slug: "games",
      description: "Games and playful interactive projects.",
      projectIds: ["project-ledger"],
      projectCount: 1,
    }),
    row({ id: "cat-apps-tools", name: "Apps & Tools", slug: "apps-tools", colour: "#2563eb", icon: "🛠️", sortOrder: 1 }),
  ];
  const created: Array<Record<string, unknown>> = [];

  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const json = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

    if (path === "/api/categories" && request.method() === "GET") {
      return json({ categories, uncategorisedProjectIds: [], total: categories.length });
    }
    if (path === "/api/categories" && request.method() === "POST") {
      const body = (request.postDataJSON() ?? {}) as Record<string, unknown>;
      created.push(body);
      const name = String(body.name ?? "Untitled");
      const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "category";
      const category = row({
        id: `cat-${slug}`,
        name,
        slug,
        sortOrder: categories.length,
        parentId: typeof body.parentId === "string" ? body.parentId : null,
      });
      categories.push(category);
      return json({ category }, 201);
    }
    if (path === "/api/categories/audit") {
      return json({
        audit: [
          {
            id: "audit-1",
            categoryId: "cat-games",
            action: "create",
            actor: "muse",
            detail: { name: "Games", slug: "games", projectIds: [] },
            createdAt: AT,
          },
        ],
        total: 1,
      });
    }
    const detail = /^\/api\/categories\/([^/]+)$/.exec(path);
    if (detail && request.method() === "GET") {
      const category = categories.find((entry) => entry.id === detail[1]);
      return category
        ? json({ category, projects: category.projectIds, audit: [] })
        : json({ error: "not found" }, 404);
    }
    return fulfillApi(route);
  });

  return { categories, created };
}

test("categories page loads and shows the folders (PRJ-708)", async ({ page }) => {
  await installApi(page);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/categories");
  await expect(page.getByRole("heading", { name: "Categories", exact: true })).toBeVisible();
  await expect(page.getByText("Games", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("Apps & Tools", { exact: true }).first()).toBeVisible();
  expect(errors).toEqual([]);

  // Mobile: folder still visible, no horizontal overflow.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/categories");
  await expect(page.getByText("Games", { exact: true }).first()).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
});

test("creating a folder posts to the API and it appears (PRJ-708)", async ({ page }) => {
  const { created } = await installApi(page);
  await page.goto("/categories");
  await expect(page.getByText("Games", { exact: true }).first()).toBeVisible();

  await page.getByRole("button", { name: "New folder" }).first().click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.getByLabel("Name", { exact: true }).fill("Shipped");
  await page.getByRole("button", { name: "Create folder" }).click();

  await expect(page.getByText("Shipped", { exact: true }).first()).toBeVisible();
  expect(created).toHaveLength(1);
  expect(created[0]).toMatchObject({ name: "Shipped" });
});
