import { expect, test, type Page, type Route } from "@playwright/test";
import { fulfillApi } from "./api-fixture";

function issue(id: string, identifier: string, title: string, sourceKind = "projects") {
  return {
    id,
    identifier,
    displayId: identifier,
    sourceKind,
    title,
    stateName: "Todo",
    stateType: "unstarted",
    priority: 2,
    estimate: 2,
    agentKey: "muse",
    projectId: "project-ledger",
    projectName: "Ledger",
    milestoneName: null,
    assigneeName: null,
    createdAt: "2026-12-10T12:00:00.000Z",
    completedAt: null,
    archivedAt: null,
    deletedAt: null,
    url: null,
    blocked: false,
    startedAt: null,
    updatedAt: "2026-12-15T12:00:00.000Z",
    pickedUpAt: null,
  };
}

const issues = [
  issue("projects:PRJ-1", "PRJ-1", "Native one"),
  issue("projects:PRJ-2", "PRJ-2", "Native two"),
  issue("linear-3", "MUD-3", "Linear row", "linear"),
];

function detail(item: ReturnType<typeof issue>) {
  const native = item.sourceKind === "projects";
  return {
    ...item,
    description: `Details for ${item.identifier}`,
    teamName: "Product",
    labels: [],
    events: [],
    comments: [
      { id: "comment-1", body: "First comment", userName: "Muse", authorAgent: "muse", createdAt: "2026-12-14T10:00:00.000Z", deletedAt: null },
      { id: "comment-2", body: "Second comment", userName: "Muse", authorAgent: "muse", createdAt: "2026-12-14T11:00:00.000Z", deletedAt: null },
      { id: "comment-3", body: "Third comment", userName: "Muse", authorAgent: "muse", createdAt: "2026-12-14T12:00:00.000Z", deletedAt: null },
      { id: "comment-4", body: "Fourth comment", userName: "Muse", authorAgent: "muse", createdAt: "2026-12-14T13:00:00.000Z", deletedAt: null },
    ],
    attachments: [],
    relations: [],
    native: native
      ? {
          key: item.identifier,
          number: 1,
          creatorAgent: "opencode",
          creatorLogin: null,
          authVia: "board-token",
          status: "todo",
          origin: "api",
          originRepo: null,
          originNumber: null,
          originUrl: null,
          labels: [],
          watchers: [],
          parent: null,
          children: [],
        }
      : null,
  };
}

function json(route: Route, body: unknown) {
  return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
}

async function setupIssues(page: Page, calls: { path: string; body: unknown }[] = []) {
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    if (path === "/api/issues") {
      return json(route, { page: 1, pageSize: 40, total: issues.length, issues });
    }
    const direct = /^\/api\/issues\/([^/]+)$/.exec(path);
    if (direct) {
      const key = decodeURIComponent(direct[1]!);
      const found = issues.find((item) => item.identifier === key || item.id === key);
      return found ? json(route, detail(found)) : route.fulfill({ status: 404, json: { error: "not found" } });
    }
    if (request.method() === "PATCH" || request.method() === "POST") {
      calls.push({ path, body: request.postDataJSON() });
      return json(route, { ok: true });
    }
    return fulfillApi(route);
  });
}

async function signIn(page: Page) {
  await page.getByRole("button", { name: /Read-only/ }).first().click();
  await page.getByLabel("Board or GitHub token").fill("fixture-token");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("button", { name: /Acting as Turtwig \(Muse\)/ })).toBeVisible();
}

test("issues can be triaged from the peek sheet without opening each ticket", async ({ page }) => {
  const calls: { path: string; body: unknown }[] = [];
  await setupIssues(page, calls);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/issues");
  await expect(page.getByText("Native one")).toBeVisible();
  await signIn(page);

  // Quick look opens the side pane directly from the list row.
  await page.getByRole("button", { name: "Quick look at PRJ-1" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.getByRole("heading", { name: /PRJ-1 Native one/ })).toBeVisible();
  await expect(page.getByText("1 of 3")).toBeVisible();
  await expect(page.getByText("Details for PRJ-1")).toBeVisible();
  await expect(page.getByText("Showing the latest 3 of 4 comments.")).toBeVisible();
  await page.getByRole("button", { name: "Show all 4" }).click();
  await expect(page.getByText("First comment")).toBeVisible();

  // Triage without opening the full issue page.
  await page.getByRole("button", { name: "Mark done" }).click();
  await expect.poll(() => calls.length).toBe(1);
  expect(calls[0]).toEqual({ path: "/api/tickets/PRJ-1", body: { status: "done" } });

  // Move through the list without closing the peek.
  await page.getByRole("button", { name: "Next issue" }).click();
  await expect(page.getByRole("heading", { name: /PRJ-2 Native two/ })).toBeVisible();
  await expect(page.getByText("2 of 3")).toBeVisible();
  await page.getByRole("button", { name: "Previous issue" }).click();
  await expect(page.getByRole("heading", { name: /PRJ-1 Native one/ })).toBeVisible();
  await expect(page.getByText("1 of 3")).toBeVisible();
});

test("issues sort, page size and table quick look stay in the URL", async ({ page }) => {
  await setupIssues(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/issues");
  await expect(page.getByText("1–3 of 3")).toBeVisible();

  await page.getByLabel("Sort issues").selectOption("title");
  await expect(page).toHaveURL(/sort=title/);
  await expect(page).toHaveURL(/dir=asc/);
  await page.getByRole("button", { name: /Reverse sort order/ }).click();
  await expect(page).toHaveURL(/dir=desc/);

  await page.getByLabel("Rows per page").selectOption("20");
  await expect(page).toHaveURL(/pageSize=20/);

  await page.getByRole("button", { name: "Table" }).click();
  await expect(page).toHaveURL(/view=table/);
  await page.getByRole("button", { name: "Quick look at PRJ-2" }).click();
  await expect(page.getByRole("heading", { name: /PRJ-2 Native two/ })).toBeVisible();
  await expect(page.getByText("2 of 3")).toBeVisible();

  // Mobile list still fits.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/issues");
  await expect(page.getByText("Native one")).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
