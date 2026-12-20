import { expect, test } from "@playwright/test";
import { fulfillApi } from "./api-fixture";

test.beforeEach(async ({ page }) => {
  await page.route("**/api/**", (route) => fulfillApi(route));
});

test("cards and toolbars collapse, persist, and stay clickable when linked", async ({ page }) => {
  await page.goto("/projects");
  await expect(page.getByRole("heading", { name: "Projects", exact: true })).toBeVisible();

  // A project card is collapsible from its header toggle.
  const card = page.locator(".bits-project").first();
  const trigger = card.locator("[data-collapse-trigger]").first();
  await expect(trigger).toHaveAttribute("aria-expanded", "true");
  const content = card.locator('[data-slot="collapsible-content"]').first();
  await expect(content).toHaveAttribute("data-state", "open");

  await trigger.click();
  await expect(trigger).toHaveAttribute("aria-expanded", "false");
  await expect(content).toHaveAttribute("data-state", "closed");
  await expect(content).toHaveAttribute("aria-hidden", "true");
  await expect.poll(async () => (await content.boundingBox())?.height ?? 0).toBeLessThan(1);

  // Collapsed state persists across a reload, and Space expands it again.
  await page.reload();
  const reloadedTrigger = page.locator(".bits-project [data-collapse-trigger]").first();
  await expect(reloadedTrigger).toHaveAttribute("aria-expanded", "false");
  await reloadedTrigger.focus();
  await reloadedTrigger.press("Space");
  await expect(reloadedTrigger).toHaveAttribute("aria-expanded", "true");

  // A linked KPI card's toggle must not follow the stretched card link.
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Overview", exact: true })).toBeVisible();
  const kpi = page.locator('[data-slot="card"][data-motion-target]').first();
  const kpiTrigger = kpi.locator("[data-collapse-trigger]").first();
  await kpiTrigger.click();
  await expect(page).toHaveURL(/\/$/);
  await expect(kpiTrigger).toHaveAttribute("aria-expanded", "false");

  // Toolbar cards collapse to their label strip too.
  await page.goto("/projects");
  const toolbar = page.locator('[data-slot="toolbar-card"]').first();
  const toolbarTrigger = toolbar.locator("[data-collapse-trigger]").first();
  await toolbarTrigger.click();
  await expect(toolbarTrigger).toHaveAttribute("aria-expanded", "false");
  await expect(toolbar.getByText("Filters and actions", { exact: true })).toBeVisible();
});

test("collapsible sections keep their headings visible while collapsed", async ({ page }) => {
  await page.goto("/projects?group=categories");
  await expect(page.getByRole("heading", { name: "Projects", exact: true })).toBeVisible();
  const section = page.locator('[data-slot="collapsible-section"]').first();
  const trigger = section.locator("[data-collapse-trigger]").first();
  await trigger.click();
  await expect(trigger).toHaveAttribute("aria-expanded", "false");
  await expect(section.locator('[data-slot="collapsible-header"]')).toBeVisible();
});
