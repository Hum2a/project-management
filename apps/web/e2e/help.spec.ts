import { expect, test } from "@playwright/test";

const tourLinks = ["Overview", "Issues", "Projects", "Blockers", "Pull requests", "CI", "Board", "Pings", "Dialog", "Sync"];

test("help page renders its sections and links every tour page", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/help");
  await expect(page.getByRole("heading", { name: "Help", exact: true })).toBeVisible();
  await expect(page.getByText("60-second tour")).toBeVisible();
  await expect(page.getByText("Signing in to write")).toBeVisible();
  await expect(page.getByText(/Writing uses that same signed-in session automatically/)).toBeVisible();
  await expect(page.getByText(/Signed-in owners, admins and members can all write/)).toBeVisible();
  await expect(page.getByText(/Agent tokens are for bots and scripts/)).toBeVisible();
  await expect(page.getByText("Reading needs nothing. Writing needs a token.")).toHaveCount(0);
  await expect(page.getByText(/You need a token for each of these/)).toHaveCount(0);
  await expect(page.getByText("Status legend")).toBeVisible();
  await expect(page.getByText("Priority legend")).toBeVisible();
  await expect(page.getByText("Keyboard shortcuts").first()).toBeVisible();
  for (const label of tourLinks) {
    await expect(page.locator("#tour").getByRole("link", { name: label, exact: true })).toBeVisible();
  }
  expect(errors).toEqual([]);
});

test("help is reachable from the desktop header", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/issues");
  await expect(page.getByTestId("shell")).toHaveAttribute("data-layout", "desktop");
  await page.getByRole("link", { name: "Help" }).click();
  await expect(page).toHaveURL(/\/help$/);
  await expect(page.getByRole("heading", { name: "Help", exact: true })).toBeVisible();
});

test("help sign-in guidance stays inside a phone viewport", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/help");
  await expect(page.getByText("Signing in to write", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: /Account settings/ })).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});

test("help is reachable from the mobile More menu", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("shell")).toHaveAttribute("data-layout", "mobile");
  await page.getByRole("tab", { name: "More" }).click();
  await page.getByRole("dialog", { name: "More" }).getByRole("link", { name: "Help and glossary" }).click();
  await expect(page).toHaveURL(/\/help$/);
  await expect(page.getByRole("heading", { name: "Help", exact: true })).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
