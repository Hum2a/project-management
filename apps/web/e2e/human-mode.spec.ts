import { expect, test, type Page } from "@playwright/test";
import path from "node:path";
import { fulfillApi } from "./api-fixture";

async function installApi(page: Page) {
  await page.route("**/api/**", (route) => fulfillApi(route));
}

async function expectNoOverflow(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
}

test("desktop: unified sign-in, quick actions and review queue (PRJ-620/621/624)", async ({ page }) => {
  await installApi(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/issues/PRJ-620");
  await expect(page.getByTestId("ticket-quick-actions")).toBeVisible();
  await expect(page.getByRole("button", { name: "Copy as agent prompt" })).toBeVisible();
  await expect(page.getByTestId("quick-comment")).toBeVisible();
  // No per-form token boxes any more.
  await expect(page.getByLabel("Board or GitHub token")).toHaveCount(0);
  await expectNoOverflow(page);

  // Sign in once via the header chip; identity becomes visible.
  await page.getByRole("button", { name: /Read-only/ }).first().click();
  await page.getByLabel("Board or GitHub token").fill("fixture-token");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("button", { name: /Acting as Turtwig \(Muse\)/ })).toBeVisible();

  await page.goto("/pulls?bucket=ready");
  await expect(page.getByTestId("pull-buckets")).toContainText("Ready (1)");
  await expect(page.getByTestId("pull-buckets")).toContainText("CI failing (1)");
  await expect(page.getByText("Ready fixture PR")).toBeVisible();
  await expect(page.getByRole("link", { name: "PRJ-624" })).toBeVisible();
  await expectNoOverflow(page);
});

test("mobile 390x844: Your desk tab, FAB quick-add, quick ticket actions (PRJ-623)", async ({ page }) => {
  await installApi(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("shell")).toHaveAttribute("data-layout", "mobile");
  await page.getByRole("tab", { name: "Your desk" }).click();
  await expect(page.getByText("Needs your decision")).toBeVisible();
  await expect(page.getByText("Desk PR")).toBeVisible();
  await expectNoOverflow(page);

  await page.getByRole("button", { name: "New ticket" }).last().click();
  await expect(page.getByLabel("Title")).toBeVisible();
  await expect(page.getByLabel("Board or GitHub token")).toHaveCount(0);
  await page.keyboard.press("Escape");

  await page.goto("/issues/PRJ-620");
  await expect(page.getByTestId("ticket-quick-actions")).toBeVisible();
  await expect(page.getByLabel("Quick status")).toBeVisible();
  await expect(page.getByTestId("quick-comment")).toBeVisible();
  await expectNoOverflow(page);
});

async function captureIfRequested(page: Page, filename: string) {
  const dir = process.env.PM_SCREENSHOT_DIR;
  if (!dir) return;
  await page.screenshot({ path: path.join(dir, filename) });
}

test("overseer nav defaults, Fun group, breadcrumbs, recent pages, and shortcuts (PRJ-622)", async ({ page }) => {
  await installApi(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/desk");

  // Overseer mode is active by default: primary human groups are visible, secondary groups collapsed.
  await expect(page.locator("html")).toHaveAttribute("data-overseer-nav", "on");
  await expect(page.getByRole("link", { name: "Your desk" }).first()).toBeVisible();
  await expect(page.getByRole("link", { name: "Needs Humza" }).first()).toBeVisible();
  const funToggle = page.getByTestId("nav-group-fun").getByRole("button", { name: "Fun" });
  const insightsToggle = page.getByTestId("nav-group-insights").getByRole("button", { name: "Insights" });
  await expect(funToggle).toHaveAttribute("aria-expanded", "false");
  await expect(insightsToggle).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByRole("link", { name: "Galaxy" })).toHaveCount(0);
  await expectNoOverflow(page);
  await captureIfRequested(page, "prj-622-desktop-dark-1440.png");

  // Two-click reachability: expand Fun -> click Galaxy.
  await funToggle.click();
  await expect(funToggle).toHaveAttribute("aria-expanded", "true");
  await page.getByRole("link", { name: "Galaxy" }).click();
  await expect(page).toHaveURL(/\/galaxy/);
  await expectNoOverflow(page);

  // Detail-page breadcrumbs on issue, project, and agent pages + Recent tracking.
  await page.goto("/issues/PRJ-620");
  const issueBreadcrumb = page.getByRole("navigation", { name: "Breadcrumb" });
  await expect(issueBreadcrumb.getByRole("link", { name: "Issues" })).toBeVisible();
  await expect(issueBreadcrumb).toContainText("PRJ-620");
  await expectNoOverflow(page);

  await page.goto("/projects/project-ledger");
  const projectBreadcrumb = page.getByRole("navigation", { name: "Breadcrumb" });
  await expect(projectBreadcrumb.getByRole("link", { name: "Projects" })).toBeVisible();
  await expect(projectBreadcrumb).toContainText("Ledger");
  await expectNoOverflow(page);

  await page.goto("/agents/agent%3Aquill");
  const agentBreadcrumb = page.getByRole("navigation", { name: "Breadcrumb" });
  await expect(agentBreadcrumb.getByRole("link", { name: "Agents" })).toBeVisible();
  await expect(agentBreadcrumb).toContainText("Quill");
  await expectNoOverflow(page);

  // Recent section surfaces non-pinned detail visits in sidebar and Command Palette.
  await expect(page.getByTestId("nav-recent")).toContainText("PRJ-620");
  await page.keyboard.press("Control+k");
  await expect(page.getByRole("option", { name: /PRJ-620/ }).first()).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // Keyboard shortcut g -> i keeps working.
  await page.keyboard.press("g");
  await page.keyboard.press("i");
  await expect(page).toHaveURL(/\/issues/);

  // Appearance settings: switch to Light + All groups and verify persistence across reload.
  await page.getByRole("button", { name: "Appearance settings" }).click();
  await page.getByRole("radio", { name: "Light theme" }).click();
  await page.getByRole("radio", { name: "All groups" }).click();
  await page.keyboard.press("Escape");
  await expect(page.locator("html")).toHaveAttribute("data-overseer-nav", "off");
  await captureIfRequested(page, "prj-622-desktop-light-1440.png");

  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-overseer-nav", "off");
  await expect(page.getByTestId("nav-group-insights").getByRole("button", { name: "Insights" })).toHaveAttribute(
    "aria-expanded",
    "true",
  );

  // Restore Overseer for mobile checks, verify Fun group, Recent, and detail breadcrumbs at 390x844 (light & dark).
  await page.getByRole("button", { name: "Appearance settings" }).click();
  await page.getByRole("radio", { name: "Overseer" }).click();
  await page.keyboard.press("Escape");

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/desk");
  await expect(page.getByRole("tab", { name: "Your desk" })).toBeVisible();
  await expectNoOverflow(page);
  await captureIfRequested(page, "prj-622-mobile-light-390.png");

  await page.getByRole("tab", { name: "More" }).click();
  const more = page.getByTestId("mobile-more");
  await expect(more.getByText("Human work", { exact: true })).toBeVisible();
  await expect(more.getByText("Fun", { exact: true })).toBeVisible();
  // Galaxy was visited earlier, so it also appears under Recent; the
  // Fun-group link is the last match.
  await expect(more.getByRole("link", { name: "Galaxy" }).last()).toBeVisible();
  await expect(more.getByTestId("mobile-more-recent")).toContainText("PRJ-620");
  await expectNoOverflow(page);

  await page.goto("/issues/PRJ-620");
  await expect(page.getByRole("navigation", { name: "Breadcrumb" }).getByRole("link", { name: "Issues" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Back" })).toBeVisible();
  await expectNoOverflow(page);

  await page.evaluate(() => {
    localStorage.setItem("pm-theme", "dark");
  });
  await page.reload();
  await expect(page.locator("html")).toHaveClass(/dark/);
  await expectNoOverflow(page);
  await captureIfRequested(page, "prj-622-mobile-dark-390.png");
});
