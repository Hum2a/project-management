import { expect, test } from "@playwright/test";
import { fulfillApi } from "./api-fixture";

const noOverflow = async (page: import("@playwright/test").Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const shots = process.env.CONTENT_SHOTS_DIR;

test("analytics: totals, top posts, and typing in numbers for a post that has none", async ({ page }) => {
  const writes: string[] = [];
  await page.route("**/api/**", (route) => {
    const request = route.request();
    if (request.method() !== "GET") writes.push(`${request.method()} ${new URL(request.url()).pathname}`);
    return fulfillApi(route);
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/content/analytics");
  await expect(page.getByRole("heading", { name: "Analytics" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Last 30 days" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("table", { name: "Top posts by views" }).getByText("Moonlit ruins duel")).toBeVisible();
  await expect(page.getByRole("table", { name: "Top posts by views" }).getByText("4.2K")).toBeVisible();

  const needs = page.getByRole("list", { name: "Posts that need numbers" });
  await expect(needs.getByText("Bounce reel 12")).toBeVisible();
  await expect(needs.getByRole("link", { name: "Open the post" })).toHaveAttribute("href", "https://www.instagram.com/reel/def/");
  await needs.getByRole("button", { name: "Add numbers" }).click();
  await needs.getByRole("textbox", { name: "Views" }).fill("12.5");
  await needs.getByRole("button", { name: "Save numbers" }).click();
  await expect(page.getByText("Numbers only, like 4200")).toBeVisible();
  await needs.getByRole("textbox", { name: "Views" }).fill("1,800");
  await needs.getByRole("textbox", { name: "Likes" }).fill("90");
  await needs.getByRole("button", { name: "Save numbers" }).click();
  await expect(page.getByText("Every post in this period has numbers.")).toBeVisible();
  await expect(page.getByRole("table", { name: "Top posts by views" }).getByText("Bounce reel 12")).toBeVisible();

  await page.getByRole("button", { name: "Last 90 days" }).click();
  await expect(page).toHaveURL(/days=90/);
  expect(writes).toEqual(["PUT /api/content/CNT-2/metrics/instagram-bounceyballer"]);

  if (shots) await page.screenshot({ path: `${shots}/analytics-desktop.png`, fullPage: true });
  await page.setViewportSize({ width: 375, height: 812 });
  // The phone layout mounts the page afresh (a brief skeleton), so wait for it on a slow runner.
  await expect(page.getByRole("heading", { name: "Analytics" })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("button", { name: "Last year" })).toBeVisible({ timeout: 15_000 });
  expect(await noOverflow(page)).toBeLessThanOrEqual(1);
  if (shots) await page.screenshot({ path: `${shots}/analytics-phone.png`, fullPage: true });
});
