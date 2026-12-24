import { expect, test } from "@playwright/test";

const date = "2026-12-14T12:00:00.000Z";

test("Mission control shows the supported ping feed beside board posts", async ({ page }) => {
  const failedPingRequests: string[] = [];
  page.on("response", (response) => {
    if (new URL(response.url()).pathname === "/api/pings" && !response.ok()) {
      failedPingRequests.push(response.url());
    }
  });

  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/api/pings") {
      await route.fulfill({ status: 400, json: { error: "for or from is required" } });
      return;
    }
    const fixtures: Record<string, unknown> = {
      "/api/auth/me": { enabled: false },
      "/api/stats": {
        generatedAt: date, issues: { total: 0, open: 0, done: 0, blocked: 0 },
        tickets: { total: 0, blocked: 0, overdue: 0, stale: 0 },
        board: { total: 1, live: 1 }, pings: { total: 1, unread: 1 },
        projects: { total: 0, active: 0 }, lastSyncAt: date,
      },
      "/api/stats/agents": { agents: [] },
      "/api/blockers": { totals: { blocked: 0, blocking: 0 }, paths: { roots: [] } },
      "/api/ci": { repos: [] },
      "/api/pulls": { pulls: [] },
      "/api/board": {
        posts: [{ id: "board-fixture", author: "dot", kind: "update", title: "Board entry fixture", links: [], createdAt: date }],
      },
    };
    if (url.pathname === "/api/dialog" && url.searchParams.get("channel") === "ping") {
      await route.fulfill({
        json: { messages: [{
          id: "ping-fixture", type: "ping", from: "muse", to: "dot",
          kind: "heads-up", priority: "normal", message: "Ping entry fixture",
          ticket: null, createdAt: date, read: false,
        }] },
      });
      return;
    }
    if (url.pathname in fixtures) {
      await route.fulfill({ json: fixtures[url.pathname] });
      return;
    }
    await route.fulfill({ status: 404, json: { error: "No fixture for this optional endpoint" } });
  });

  await page.goto("/ops");
  await expect(page.getByRole("heading", { name: "Mission control" })).toBeVisible();
  await expect(page.getByText("Board entry fixture")).toBeVisible();
  await expect(page.getByText("Ping entry fixture")).toBeVisible();
  expect(failedPingRequests).toEqual([]);
});

test("the admin-only digest offers public digests and retries after access is set", async ({ page }) => {
  await page.route("**/api/digest/preview", async (route) => {
    if (route.request().headers().authorization !== "Bearer e2e-token") {
      await route.fulfill({ status: 401, json: { error: "Unauthorized" } });
      return;
    }
    await route.fulfill({ json: { date: "2026-12-14", subject: "Preview fixture", text: "Weekly summary" } });
  });

  await page.goto("/digest");
  await expect(page.getByRole("heading", { name: "Admin access required" })).toBeVisible();
  await expect(page.getByRole("link", { name: "View published digests" })).toHaveAttribute("href", "/digests");
  await page.evaluate(() => sessionStorage.setItem("pm-admin-token", "e2e-token"));
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("heading", { name: "Preview fixture" })).toBeVisible();
});

for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
  test(`unknown routes offer recovery at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto("/not-a-projects-route");
    await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Go to overview" })).toHaveAttribute("href", "/");
    await page.getByRole("link", { name: "Search Projects" }).click();
    await expect(page).toHaveURL("/search");
  });
}

for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
  test(`a document with a valid source record renders its title and body at ${viewport.width}px (PRJ-1831)`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.route("**/api/documents/smoke-document", (route) => route.fulfill({
      json: {
        id: "smoke-document",
        title: "Document fixture",
        content: "The seeded documentation body.",
        projectId: null,
        projectName: null,
        url: null,
        updatedAt: "2026-12-14T12:00:00.000Z",
      },
    }));
    await page.goto("/documents/smoke-document");
    await expect(page.getByRole("heading", { name: "Document fixture" })).toBeVisible();
    await expect(page.getByText("The seeded documentation body.")).toBeVisible();
    await expect(page.getByText("Could not load this view")).toHaveCount(0);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  });
}

test("a missing document shows the not-found error state (PRJ-1831)", async ({ page }) => {
  await page.route("**/api/documents/missing-document", (route) =>
    route.fulfill({ status: 404, json: { error: "not found" } }),
  );
  await page.goto("/documents/missing-document");
  await expect(page.getByRole("heading", { name: "Document", exact: true })).toBeVisible();
  await expect(page.getByText("Could not load this view")).toBeVisible();
  await expect(page.getByText("not found", { exact: true })).toBeVisible();
});

test("a failed lazy chunk shows the error boundary, not a blank page (PRJ-758)", async ({ page }) => {
  await page.route("**/assets/galaxy-*.js", (route) => route.abort());
  await page.goto("/galaxy");
  await expect(page.getByRole("heading", { name: "Something broke on this page" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Reload page" })).toBeVisible();
});
