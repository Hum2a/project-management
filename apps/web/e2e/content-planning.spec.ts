import { expect, test } from "@playwright/test";
import { fulfillApi } from "./api-fixture";

const noOverflow = async (page: import("@playwright/test").Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const shots = process.env.CONTENT_SHOTS_DIR;

test("planning: a month of due, planned and posted work, a late series, a campaign and a template", async ({ page }) => {
  const writes: string[] = [];
  await page.route("**/api/**", (route) => {
    const request = route.request();
    if (request.method() !== "GET") writes.push(`${request.method()} ${new URL(request.url()).pathname}`);
    return fulfillApi(route);
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/content/plan?month=2027-02");

  await expect(page.getByRole("heading", { name: "Planning" })).toBeVisible();
  const calendar = page.getByRole("list", { name: "Calendar for February 2027" });
  await expect(calendar.getByText("Planned to post")).toBeVisible();
  await expect(calendar.getByText("Series due")).toBeVisible();
  await expect(calendar.getByRole("link", { name: "View post" })).toHaveAttribute("href", "https://www.instagram.com/reel/abc/");
  await page.getByRole("button", { name: "Next month" }).click();
  await expect(page).toHaveURL(/month=2027-03/);
  await expect(page.getByRole("list", { name: "Calendar for March 2027" })).toBeVisible();

  await expect(page.getByText("Every week · 4 days late")).toBeVisible();
  await page.getByRole("button", { name: "New series" }).click();
  await page.getByRole("textbox", { name: "Series name" }).fill("Devlogs");
  await page.getByRole("spinbutton", { name: "Days between pieces" }).fill("14");
  await page.getByRole("button", { name: "Add series" }).click();
  await expect(page.getByText("Every 14 days", { exact: false })).toBeVisible();

  await page.getByRole("button", { name: "New campaign" }).click();
  await page.getByRole("textbox", { name: "Campaign name" }).fill("Winter launch");
  await page.getByRole("button", { name: "Add campaign" }).click();
  await expect(page.getByText("0 of 0 published")).toBeVisible();
  await page.getByRole("button", { name: "Open" }).click();
  await page.getByRole("textbox", { name: "Content id to add" }).fill("cnt-2");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByRole("link", { name: "CNT-2 Bounce reel 12" })).toBeVisible();
  await expect(page.getByText("0 of 1 published")).toBeVisible();

  await page.getByRole("button", { name: "New template" }).click();
  await page.getByRole("textbox", { name: "Template name" }).fill("Weekly reel");
  await page.getByRole("combobox", { name: "Type" }).selectOption("reel");
  await page.getByRole("button", { name: "Add template" }).click();
  await page.getByRole("button", { name: "Use" }).click();
  await page.getByRole("textbox", { name: "Title for the new item" }).fill("Bounce reel 13");
  await page.getByRole("button", { name: "Create item" }).click();
  await expect(page).toHaveURL(/\/content\/CNT-2$/);

  expect(writes).toEqual(expect.arrayContaining(["POST /api/content/series", "POST /api/content/campaigns", "PUT /api/content/campaigns/CMP-1/items",
    "POST /api/content/templates", "POST /api/content/templates/TPL-1/use"]));
  expect(writes.some((w) => w.includes("/approvals") || w.endsWith("/publish"))).toBe(false);

  await page.goto("/content/plan?month=2027-02");
  await expect(page.getByRole("list", { name: "Calendar for February 2027" })).toBeVisible();
  if (shots) await page.screenshot({ path: `${shots}/planning-desktop.png`, fullPage: true });
  await page.setViewportSize({ width: 375, height: 812 });
  await expect(page.getByRole("button", { name: "Next month" })).toBeVisible();
  expect(await noOverflow(page)).toBeLessThanOrEqual(1);
  if (shots) await page.screenshot({ path: `${shots}/planning-phone.png`, fullPage: true });
});
