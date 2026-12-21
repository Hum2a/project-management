import { expect, test } from "@playwright/test";
import { fulfillApi } from "./api-fixture";

const noOverflow = async (page: import("@playwright/test").Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const shots = process.env.CONTENT_SHOTS_DIR;

test("prompts and costs: versions, a free provider, a refused budget and a flagged cost", async ({ page }) => {
  const writes: string[] = [];
  await page.route("**/api/**", (route) => {
    const request = route.request();
    if (request.method() !== "GET") writes.push(`${request.method()} ${new URL(request.url()).pathname}`);
    return fulfillApi(route);
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/content/costs");
  await expect(page.getByRole("heading", { name: "Prompts and costs" })).toBeVisible();

  // Prompts: open one, see the earlier wording, save a new version, add another.
  const prompts = page.getByRole("list", { name: "Prompts" });
  await expect(prompts.getByText("Moonlit duel, wide")).toBeVisible();
  await expect(prompts.getByText("Version 2")).toBeVisible();
  await prompts.getByRole("button", { name: "Open" }).click();
  await page.getByText("Earlier versions (1)").click();
  await expect(page.getByText("Two rivals duel at night")).toBeVisible();
  await page.getByRole("textbox", { name: "Edit the wording" }).fill("Two rivals duel on moonlit ruins, close-up");
  await page.getByRole("button", { name: "Save as a new version" }).click();
  await expect(prompts.getByText("Version 3")).toBeVisible();
  await page.getByRole("button", { name: "New prompt" }).click();
  await page.getByRole("textbox", { name: "Prompt title" }).fill("Bounce intro");
  await page.getByRole("textbox", { name: "Prompt wording" }).fill("A ball bounces into frame");
  await page.getByRole("button", { name: "Save prompt" }).click();
  await expect(prompts.getByText("Bounce intro")).toBeVisible();
  await page.getByRole("textbox", { name: "Search prompts" }).fill("bounce");
  await expect(prompts.getByText("Moonlit duel, wide")).toBeHidden();

  // Providers: the key is only ever a secret's name; a budget is refused for this (agent) browser.
  const providers = page.getByRole("list", { name: "Providers" });
  await expect(providers.getByText("Free only · nothing spent this month · Key: Worker secret KLING_API_KEY")).toBeVisible();
  await providers.getByText("Monthly budget").click();
  await page.getByRole("textbox", { name: "Monthly budget for Kling in pounds" }).fill("10");
  await providers.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Spending needs Humza's approval", { exact: false }).first()).toBeVisible();

  // Costs: recording spend on a free-only provider is kept and flagged.
  await page.getByRole("button", { name: "Record a cost" }).click();
  await page.getByRole("combobox", { name: "Provider" }).last().selectOption("kling");
  await page.getByRole("textbox", { name: "Amount in pounds" }).fill("0.40");
  await page.getByRole("button", { name: "Record cost" }).click();
  await expect(providers.getByText("Over")).toBeVisible();
  await expect(page.getByRole("list", { name: "Spend by provider" }).getByText("£0.40")).toBeVisible();

  expect(writes).toEqual(expect.arrayContaining(["PATCH /api/content/prompts/PRM-1", "POST /api/content/prompts", "PATCH /api/content/providers/kling", "POST /api/content/costs"]));
  expect(writes.some((w) => w.includes("/approvals") || w.endsWith("/publish"))).toBe(false);

  if (shots) await page.screenshot({ path: `${shots}/costs-desktop.png`, fullPage: true });
  await page.setViewportSize({ width: 375, height: 812 });
  await expect(page.getByRole("button", { name: "New prompt" })).toBeVisible();
  expect(await noOverflow(page)).toBeLessThanOrEqual(1);
  if (shots) await page.screenshot({ path: `${shots}/costs-phone.png`, fullPage: true });
});
