import { expect, test, type Page } from "@playwright/test";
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
  await expect(page.getByRole("button", { name: /Acting as muse/ })).toBeVisible();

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
  await expect(page.getByText("Ready to review", { exact: true }).last()).toBeVisible();
  await expect(page.getByText("Ready fixture PR")).toBeVisible();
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
