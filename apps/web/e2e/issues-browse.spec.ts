import { expect, test, type Page, type Route } from "@playwright/test";
import { apiBodies, fulfillApi } from "./api-fixture";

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
  const issueRequests: string[] = [];
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    if (path === "/api/issues") {
      issueRequests.push(`${url.pathname}${url.search}`);
      // Mirror the Worker fieldset guard: view= only accepts compact/full.
      const view = url.searchParams.get("view");
      if (view && view !== "compact" && view !== "full") {
        return route.fulfill({ status: 400, json: { error: `invalid view "${view}": use view=compact or view=full` } });
      }
      return json(route, { page: 1, pageSize: 40, total: issues.length, issues });
    }
    if (path === "/api/issues/stats") return json(route, apiBodies.issueStats);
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
  return { issueRequests };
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

test("issues sort, page size, layouts and table quick look stay in the URL", async ({ page }) => {
  const { issueRequests } = await setupIssues(page);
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

  await page.getByRole("button", { name: "Table", exact: true }).click();
  await expect(page).toHaveURL(/layout=table/);
  await expect(page.getByRole("button", { name: "Quick look at PRJ-2" })).toBeVisible();
  await page.getByRole("button", { name: "Quick look at PRJ-2" }).click();
  await expect(page.getByRole("heading", { name: /PRJ-2 Native two/ })).toBeVisible();
  await expect(page.getByText("2 of 3")).toBeVisible();
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "Board", exact: true }).click();
  await expect(page).toHaveURL(/layout=board/);
  await expect(page.getByRole("region", { name: "Issue board" })).toBeVisible();
  await expect(page).toHaveURL(/layout=board/);
  expect(issueRequests.length).toBeGreaterThan(0);
  expect(issueRequests.every((request) => !/[?&]view=(table|board)(&|$)/.test(request))).toBe(true);
  expect(issueRequests.every((request) => !/[?&]layout=/.test(request))).toBe(true);
  await expect(page.getByText("Could not load this view")).toHaveCount(0);

  // Mobile list still fits.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/issues");
  await expect(page.getByText("Native one")).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});

test("legacy layout bookmarks recover and API field selection stays separate (PRJ-1831)", async ({ page }) => {
  const { issueRequests } = await setupIssues(page);
  await page.setViewportSize({ width: 1440, height: 900 });

  // An old ?view=table bookmark still opens the table and is moved to layout=.
  await page.goto("/issues?view=table&agent=grok&sort=title&dir=asc");
  await expect(page).toHaveURL(/layout=table/);
  await expect(page).not.toHaveURL(/[?&]view=table/);
  await expect(page).toHaveURL(/agent=grok/);
  await expect(page.getByRole("button", { name: "Quick look at PRJ-1" })).toBeVisible();
  await expect(page.getByText("Could not load this view")).toHaveCount(0);
  await page.reload();
  await expect(page).toHaveURL(/layout=table/);
  await expect(page.getByRole("button", { name: "Quick look at PRJ-1" })).toBeVisible();
  expect(issueRequests.length).toBeGreaterThan(0);
  expect(issueRequests.some((request) => request.includes("agent=grok"))).toBe(true);
  expect(issueRequests.every((request) => !/[?&]view=(table|board)(&|$)/.test(request))).toBe(true);

  // An old ?view=board bookmark opens the board.
  await page.goto("/issues?view=board&agent=grok");
  await expect(page).toHaveURL(/layout=board/);
  await expect(page.getByRole("region", { name: "Issue board" })).toBeVisible();
  expect(issueRequests.at(-1)).not.toMatch(/view=(table|board)/);

  // API field selection (?view=compact) survives alongside a layout bookmark.
  await page.goto("/issues?layout=table&view=compact&agent=grok");
  await expect(page).toHaveURL(/layout=table/);
  await expect(page).toHaveURL(/view=compact/);
  await expect(page.getByRole("button", { name: "Quick look at PRJ-1" })).toBeVisible();
  await expect.poll(() => issueRequests.at(-1)).toContain("view=compact");
  expect(issueRequests.at(-1)).toContain("agent=grok");
  expect(issueRequests.at(-1)).not.toContain("layout=");
  expect(issueRequests.every((request) => !/[?&]view=(table|board)(&|$)/.test(request))).toBe(true);
});

test("legacy issue layout bookmarks recover on mobile without overflow (PRJ-1831)", async ({ page }) => {
  const { issueRequests } = await setupIssues(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/issues?view=board&agent=grok");
  await expect(page.getByTestId("shell")).toHaveAttribute("data-layout", "mobile");
  await expect(page).toHaveURL(/layout=board/);
  await expect(page).not.toHaveURL(/[?&]view=board/);
  await expect(page.getByRole("heading", { name: "Board", exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Issue board" })).toBeVisible();
  expect(issueRequests.length).toBeGreaterThan(0);
  expect(issueRequests.every((request) => !/[?&]view=(table|board)(&|$)/.test(request))).toBe(true);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);

  await page.goto("/issues?view=table&agent=grok");
  await expect(page).toHaveURL(/layout=table/);
  await expect(page.getByText("Native one")).toBeVisible();
  await expect(page.getByText("Could not load this view")).toHaveCount(0);
  expect(issueRequests.every((request) => !/[?&]view=(table|board)(&|$)/.test(request))).toBe(true);
  const tableOverflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(tableOverflow).toBeLessThanOrEqual(1);
});

test("issues page shows insight cards and filters the list from them", async ({ page }) => {
  await setupIssues(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/issues");

  const insights = page.getByRole("region", { name: "Issue insights" });
  await expect(insights).toBeVisible();
  await expect(insights.getByText("Total issues")).toBeVisible();
  await expect(insights.getByText("306")).toBeVisible();
  await expect(insights.getByText("28 in progress · 12 in review")).toBeVisible();
  await expect(insights.getByText("2 stale · 3 urgent")).toBeVisible();

  // Status, priority, source, agent and project rows all link to filtered lists.
  await insights.getByRole("link", { name: /^Done: 120 issues/ }).click();
  await expect(page).toHaveURL(/state=Done/);
  await insights.getByRole("link", { name: "Urgent priority: 3 open issues" }).click();
  await expect(page).toHaveURL(/priority=1/);
  await insights.getByRole("link", { name: "linear: 220 issues" }).click();
  await expect(page).toHaveURL(/source=linear/);
  await insights.getByRole("link", { name: "Turtwig (Muse): 3 open, 40 done, 2 in progress, 1 in review" }).click();
  await expect(page).toHaveURL(/agent=muse/);
  await insights.getByRole("link", { name: "Ledger: 12 open, 8 done" }).click();
  await expect(page).toHaveURL(/project=project-ledger/);

  // Clicking an active slice again clears it without losing the other filters.
  await insights.getByRole("link", { name: /^Done: 120 issues/ }).click();
  await expect(page).not.toHaveURL(/state=Done/);
  await expect(page).toHaveURL(/priority=1/);
});
