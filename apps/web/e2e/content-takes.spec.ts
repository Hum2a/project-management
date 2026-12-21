import { expect, test } from "@playwright/test";
import { fulfillApi } from "./api-fixture";

const noOverflow = async (page: import("@playwright/test").Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const shots = process.env.CONTENT_SHOTS_DIR;

test("takes: compare side by side, review, choose with a reason, and find it in finished work", async ({ page }) => {
  const writes: string[] = [];
  await page.route("**/api/**", (route) => {
    const request = route.request();
    if (request.method() !== "GET") writes.push(`${request.method()} ${new URL(request.url()).pathname}`);
    return fulfillApi(route);
  });
  await page.setViewportSize({ width: 1440, height: 900 });

  // Nothing finished yet.
  await page.goto("/content/archive");
  await expect(page.getByRole("heading", { name: "Finished work", exact: true })).toBeVisible();
  await expect(page.getByText("Nothing finished yet")).toBeVisible();

  // From a file with two takes to the compare view.
  await page.goto("/content/library/ASSET-3");
  await page.getByRole("link", { name: "Compare takes" }).click();
  await expect(page).toHaveURL(/\/content\/library\/ASSET-3\/takes$/);
  await expect(page.getByRole("heading", { name: "Compare takes" })).toBeVisible();
  const take1 = page.getByRole("article", { name: /ASSET-2/ });
  const take2 = page.getByRole("article", { name: /ASSET-3/ });
  // The rejected take still shows when there are fewer than two good ones.
  await expect(take1).toBeVisible();
  await expect(take1.getByRole("button", { name: "Reject" })).toHaveAttribute("aria-pressed", "true");
  await expect(take1.getByLabel("Note for ASSET-2")).toHaveValue("Laggy on the turn");
  // Frame rate differs between the takes, and the table says so.
  await expect(page.getByRole("rowheader", { name: /Frame rate \(differs\)/ })).toBeVisible();

  await take2.getByRole("button", { name: "Maybe" }).click();
  await expect(take2.getByRole("button", { name: "Maybe" })).toHaveAttribute("aria-pressed", "true");
  await take2.getByLabel("Note for ASSET-3").fill("Better turn");
  await take2.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Note saved")).toBeVisible();

  // Choosing needs a reason; then it is current, final and kept.
  await take2.getByRole("button", { name: "Choose this take" }).click();
  await take2.getByLabel("Why does this take win?").fill("Smoother turn, fewer artefacts");
  await take2.getByLabel(/Also mark it final/).check();
  await take2.getByRole("button", { name: "Choose ASSET-3" }).click();
  await expect(page.getByText("ASSET-3 was chosen")).toBeVisible();
  await expect(take2.getByText("Chosen", { exact: true })).toBeVisible();
  await expect(take2.getByRole("button", { name: "Keep" })).toHaveAttribute("aria-pressed", "true");
  if (shots) await page.screenshot({ path: `${shots}/takes-desktop.png`, fullPage: true });

  // Finished work keeps the story.
  await page.goto("/content/archive");
  const list = page.getByRole("list", { name: "Finished work" });
  await expect(list.getByRole("link", { name: /Moonlit duel take 2/ })).toBeVisible();
  await expect(list.getByText("2 takes tried")).toBeVisible();
  await list.getByRole("link", { name: /Moonlit duel take 2/ }).click();
  await expect(page).toHaveURL(/\/content\/archive\/ASSET-3$/);
  await expect(page.getByText("Smoother turn, fewer artefacts").first()).toBeVisible();
  const story = page.getByRole("list", { name: "Takes tried" });
  await expect(story.getByText("Laggy on the turn")).toBeVisible();
  await expect(story.getByText("Chosen")).toBeVisible();
  if (shots) await page.screenshot({ path: `${shots}/archive-entry-desktop.png`, fullPage: true });
  expect(writes).toEqual(expect.arrayContaining(["POST /api/content/library/ASSET-3/review", "POST /api/content/library/ASSET-3/choose"]));

  // Phone: no sideways scroll on any of the three pages.
  await page.setViewportSize({ width: 375, height: 812 });
  for (const path of ["/content/library/ASSET-3/takes", "/content/archive", "/content/archive/ASSET-3"]) {
    await page.goto(path);
    await expect(page.locator("h1").first()).toBeVisible();
    expect(await noOverflow(page)).toBeLessThanOrEqual(1);
  }
  if (shots) await page.screenshot({ path: `${shots}/archive-entry-phone.png`, fullPage: true });
});
