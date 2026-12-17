import { expect, test, type Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fulfillApi } from "./api-fixture";

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const MOBILE = [
  { width: 375, height: 812 },
  { width: 390, height: 844 },
  { width: 430, height: 932 },
] as const;

async function installApi(page: Page) {
  await page.route("**/api/**", (route) => fulfillApi(route));
}

async function expectNoOverflow(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
}

test("manifest names the app and the build does not embed the sample archive", async ({ page }) => {
  const manifest = JSON.parse(fs.readFileSync(path.join(appRoot, "public/manifest.webmanifest"), "utf8")) as {
    name: string;
    theme_color: string;
  };
  expect(manifest.name).toBe("Project Management");
  expect(manifest.theme_color).toBe("#141416");
  const javascript = fs
    .readdirSync(path.join(appRoot, "dist/assets"))
    .filter((file) => file.endsWith(".js"))
    .map((file) => fs.readFileSync(path.join(appRoot, "dist/assets", file), "utf8"))
    .join("\n");
  expect(javascript).not.toContain("serviceWorker.register");
  expect(javascript).not.toContain("sample:label");

  await installApi(page);
  await page.goto("/");
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute("href", "/manifest.webmanifest");
  const served = await page.evaluate(async () => {
    const response = await fetch("/manifest.webmanifest");
    return response.json() as Promise<{ name: string }>;
  });
  expect(served.name).toBe("Project Management");
});

for (const viewport of MOBILE) {
  test(`mobile ${viewport.width}x${viewport.height} reads the API and stays in frame`, async ({ page }) => {
    const overviewHits: string[] = [];
    await page.route("**/api/**", (route) => {
      if (new URL(route.request().url()).pathname === "/api/overview") overviewHits.push(route.request().url());
      return fulfillApi(route);
    });
    await page.setViewportSize(viewport);
    await page.goto("/");
    await expect(page.getByTestId("shell")).toHaveAttribute("data-layout", "mobile");
    await expect(page.getByRole("tab", { name: "Overview" })).toBeVisible();
    await expect(page.getByText("306", { exact: true })).toBeVisible();
    await expectNoOverflow(page);
    expect(overviewHits.length).toBeGreaterThan(0);

    if (viewport.width === 390) {
      await page.screenshot({ path: "/opt/cursor/artifacts/mobile-home-390.png" });
    }

    await page.getByRole("button", { name: "Refresh" }).click();
    await expect.poll(() => overviewHits.length).toBeGreaterThan(1);

    await page.getByRole("tab", { name: "Issues" }).click();
    await expect(page.getByTestId("issue-card")).toBeVisible();
    await expect(page.getByText("API-306")).toBeVisible();
    await expectNoOverflow(page);
    if (viewport.width === 390) await page.screenshot({ path: "/opt/cursor/artifacts/mobile-issues-390.png" });

    await page.getByTestId("filters-button").click();
    await expect(page.getByTestId("filters-drawer")).toBeVisible();
    await expect(page.getByRole("button", { name: "quill", exact: true })).toBeVisible();
    if (viewport.width === 390) await page.screenshot({ path: "/opt/cursor/artifacts/mobile-filters-390.png" });
    await page.keyboard.press("Escape");

    await page.getByTestId("issue-card").click();
    await expect(page.getByTestId("issue-timeline")).toBeVisible();
    await expect(page.getByText("In Review", { exact: true })).toBeVisible();
    await expectNoOverflow(page);
    if (viewport.width === 390) await page.screenshot({ path: "/opt/cursor/artifacts/mobile-issue-390.png" });
    await page.getByRole("button", { name: "Back" }).click();

    await page.getByRole("tab", { name: "Agents" }).click();
    await page.getByRole("link", { name: /quill/i }).click();
    const heatmap = page.getByTestId("heatmap");
    // The agent page loads its chunk and history first; slow CI runners need longer.
    await expect(heatmap).toBeVisible({ timeout: 15_000 });
    const ratio = await heatmap.evaluate((element) => element.scrollWidth / element.clientWidth);
    expect(ratio).toBeGreaterThan(1.7);
    await expectNoOverflow(page);
    if (viewport.width === 390) await page.screenshot({ path: "/opt/cursor/artifacts/mobile-agents-390.png" });
    await page.getByRole("button", { name: "Back" }).click();

    await page.getByRole("tab", { name: "Projects" }).click();
    await expect(page.getByRole("link", { name: /Ledger/ })).toBeVisible();
    await expectNoOverflow(page);
    if (viewport.width === 390) await page.screenshot({ path: "/opt/cursor/artifacts/mobile-projects-390.png" });

    await page.getByTestId("search-button").click();
    await expect(page.getByTestId("search-sheet")).toBeVisible();
    await page.getByRole("combobox", { name: "Search the archive" }).fill("API-306");
    await expect(page.getByText("Worker archive row")).toBeVisible();
    await expectNoOverflow(page);
    if (viewport.width === 390) await page.screenshot({ path: "/opt/cursor/artifacts/mobile-search-390.png" });
  });
}

test("mobile more opens saved views, the digest, and sync", async ({ page }) => {
  await installApi(page);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/");
  await page.getByRole("tab", { name: "More" }).click();
  await page.getByRole("link", { name: "Saved views" }).click();
  await expect(page.getByRole("link", { name: "Quill review" })).toBeVisible();
  await expectNoOverflow(page);
  await page.getByRole("tab", { name: "More" }).click();
  await page.getByRole("link", { name: "Digest" }).click();
  await expect(page.getByText("Monday archive")).toBeVisible();
  await expectNoOverflow(page);
  await page.getByRole("tab", { name: "More" }).click();
  await page.getByRole("link", { name: "Sync", exact: true }).click();
  await expect(page.getByText("green", { exact: true })).toBeVisible();
  await expectNoOverflow(page);
});

test("charts stay inside a 375px screen", async ({ page }) => {
  await installApi(page);
  await page.setViewportSize({ width: 375, height: 812 });
  const routes = ["/flow", "/activity", "/projects/project-ledger", "/agents/agent%3Aquill", "/ci", "/pulls"];
  for (const route of routes) {
    await page.goto(route);
    const chart = page.locator("[data-slot=chart]").first();
    await expect(chart).toBeVisible();
    const box = await chart.boundingBox();
    expect(box?.width ?? 999).toBeLessThanOrEqual(375);
    await expectNoOverflow(page);
    if (route === "/ci") await expect(page.getByText("Hum2a/project-management")).toBeVisible();
    if (route === "/pulls") await expect(page.getByText("PR-1")).toBeVisible();
    if (route === "/activity") await expect(page.getByText("Hour of day")).toBeVisible();
  }
});

test("desktop keeps the dense shell on the same API", async ({ page }) => {
  await installApi(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await expect(page.getByTestId("shell")).toHaveAttribute("data-layout", "desktop");
  await expect(page.getByRole("tab")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Overview" })).toBeVisible();
  await expect(page.getByText("306", { exact: true })).toBeVisible();
  await expectNoOverflow(page);
  await page.screenshot({ path: "/opt/cursor/artifacts/desktop-overview-1440.png" });

  await page.getByRole("link", { name: "Issues", exact: true }).click();
  await expect(page.getByText("API-306")).toBeVisible();
  await expect(page.getByTestId("issue-card")).toHaveCount(0);
  await expectNoOverflow(page);
  await page.screenshot({ path: "/opt/cursor/artifacts/desktop-issues-1440.png" });

  await page.getByRole("link", { name: /API-306/ }).click();
  await expect(page.getByTestId("issue-timeline")).toBeVisible();
  await page.screenshot({ path: "/opt/cursor/artifacts/desktop-issue-1440.png" });

  await page.getByRole("link", { name: "Agents", exact: true }).click();
  await page.getByRole("link", { name: /quill/i }).click();
  await expect(page.getByText("Activity", { exact: true })).toBeVisible();
  await expectNoOverflow(page);
  await page.screenshot({ path: "/opt/cursor/artifacts/desktop-agents-1440.png" });
});

test("mobile tab bar stays pinned and pages scroll on overview, issues and agents", async ({ page }) => {
  await installApi(page);
  await page.setViewportSize({ width: 390, height: 844 });
  for (const route of ["/", "/issues", "/agents", "/projects"]) {
    await page.goto(route);
    await expect(page.getByTestId("shell")).toHaveAttribute("data-layout", "mobile");
    const nav = page.getByRole("tablist", { name: "Primary" });
    await expect(nav).toBeVisible();
    const box = await nav.boundingBox();
    expect(box).not.toBeNull();
    // Pinned to the bottom of the viewport, not pushed below the fold.
    expect(Math.abs((box?.y ?? 0) + (box?.height ?? 0) - 844)).toBeLessThanOrEqual(1);
    const scroller = page.getByTestId("mobile-scroller");
    await expect(scroller).toBeVisible();
    const fits = await scroller.evaluate(
      (el) => el.getBoundingClientRect().bottom <= 844 && el.clientHeight > 300,
    );
    expect(fits).toBe(true);
    await expectNoOverflow(page);
  }
});

test("mobile more menu reaches the newer pages", async ({ page }) => {
  await installApi(page);
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/projects");
  await page.getByRole("tab", { name: "More" }).click();
  for (const label of ["Analytics", "Compare agents", "Flow", "Activity", "Pull requests", "CI", "Pending", "Sources"]) {
    await expect(page.getByRole("link", { name: label, exact: true })).toBeVisible();
  }
  await expectNoOverflow(page);
});

test("mobile projects card truncates a long unbroken name inside the screen", async ({ page }) => {
  await page.route("**/api/**", (route) => {
    if (new URL(route.request().url()).pathname === "/api/projects") {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          projects: [
            {
              id: "project-long",
              name: "Persona-5-Royal-Main-Menu-Opera-GX-Mod-with-a-very-long-name",
              state: "backlog",
              progress: 0,
              archivedAt: null,
              targetDate: null,
              issueCount: 0,
              completedCount: 0,
              startedCount: 0,
            },
          ],
        }),
      });
    }
    return fulfillApi(route);
  });
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/projects");
  const card = page.getByRole("link", { name: /Persona-5-Royal/ });
  await expect(card).toBeVisible();
  const box = await card.boundingBox();
  expect((box?.x ?? 0) + (box?.width ?? 999)).toBeLessThanOrEqual(360);
  await expect(card.getByText("backlog", { exact: true })).toBeVisible();
  await expectNoOverflow(page);
});

// Mocked viewport checks supplement the exhaustive seeded route-contract sweep.
const LAYOUT_ROUTES = [
  "/", "/desk", "/inbox", "/ops", "/agents", "/agents/compare", "/projects", "/analytics", "/flow",
  "/activity", "/replay", "/issues", "/blockers", "/board", "/pings", "/dialog", "/sync",
  "/views", "/digest", "/digests", "/ask", "/achievements", "/galaxy",
  "/search", "/sources", "/pulls", "/ci", "/pending",
];

for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
  test(`mocked routes stay in frame at ${viewport.width}px`, async ({ page }) => {
    test.setTimeout(120_000);
    await installApi(page);
    await page.setViewportSize(viewport);
    for (const route of LAYOUT_ROUTES) {
      await page.goto(route);
      await expect(page.locator("h1").first()).toBeVisible();
      await expectNoOverflow(page);
    }
  });
}

test("desktop page title follows the type scale", async ({ page }) => {
  await installApi(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const size = await page.locator("h1").first().evaluate((el) => getComputedStyle(el).fontSize);
  expect(size).toBe("20px");
});
