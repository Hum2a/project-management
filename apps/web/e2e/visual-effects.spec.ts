import { expect, test } from "@playwright/test";
import { fulfillApi } from "./api-fixture";

test.beforeEach(async ({ page }) => {
  await page.route("**/api/**", (route) => fulfillApi(route));
});

test("motion responds to control hover and can be switched off without leaving Projects", async ({ page }) => {
  await page.goto("/projects");
  await expect(page.locator(".bits-waves")).toBeVisible();
  const agents = page.locator('a[data-sidebar="menu-button"][href^="/agents"]').first();
  const icon = agents.locator("[data-motion-icon]");
  const before = await icon.innerHTML();
  await agents.hover();
  await expect.poll(() => icon.innerHTML(), { intervals: [50, 100] }).not.toBe(before);
  const card = page.locator(".bits-project").first();
  await card.hover();
  await expect(card).toHaveAttribute("style", /--spot-x/);
  await page.getByRole("button", { name: "Appearance settings" }).click();
  const effects = page.getByText("Page effects", { exact: true }).locator("..");
  await effects.getByText("Off", { exact: true }).click();
  await expect(page.locator(".bits-waves")).toHaveCount(0);
  await effects.getByText("On", { exact: true }).click();
  await expect(page.locator(".bits-waves")).toBeVisible();
});

test("reduced motion keeps mobile navigation usable without decorative canvases", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/projects");
  await expect(page.getByRole("heading", { name: "Projects", exact: true })).toBeVisible();
  await expect(page.locator("canvas")).toHaveCount(0);
  await page.getByRole("tab", { name: "More" }).click();
  await expect(page.getByRole("link", { name: "API traffic" })).toBeVisible();
  await expect(page.locator("[data-testid=mobile-more] [data-motion-icon]").first()).toBeVisible();
});
