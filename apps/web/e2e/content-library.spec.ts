import { expect, test } from "@playwright/test";
import { fulfillApi } from "./api-fixture";

const noOverflow = async (page: import("@playwright/test").Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const shots = process.env.CONTENT_SHOTS_DIR;

test("library: import by upload and link, versions, final, frame-rate check, collections, two-way item link", async ({ page }) => {
  const writes: string[] = [];
  await page.route("**/api/**", (route) => {
    const request = route.request();
    if (request.method() !== "GET") writes.push(`${request.method()} ${new URL(request.url()).pathname}`);
    return fulfillApi(route);
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/content/library");
  await expect(page.getByRole("heading", { name: "Library", exact: true })).toBeVisible();
  const grid = page.getByRole("list", { name: "Library files" });
  await expect(grid.getByRole("link", { name: /Water hero turnaround/ })).toBeVisible();
  await expect(page.getByText("files up to 5 MB are kept in the database")).toBeVisible();

  // Upload: nothing but the file is needed.
  await page.getByLabel("Choose files").setInputFiles({ name: "Lantern_festival-loop.png", mimeType: "image/png", buffer: Buffer.from("png") });
  await expect(page.getByText("Imported as ASSET-5")).toBeVisible();
  await expect(grid.getByRole("link", { name: /Lantern festival loop/ })).toBeVisible();
  // Too big for database storage: refused before sending, with the way forward.
  await page.getByLabel("Choose files").setInputFiles({ name: "big.mp4", mimeType: "video/mp4", buffer: Buffer.alloc(5 * 1024 * 1024 + 1) });
  await expect(page.getByText(/import it as a link/).first()).toBeVisible();

  // Link import.
  await page.getByLabel("Link to import").fill("https://drive.google.com/file/d/xyz/view");
  await page.getByLabel("Title for the link").fill("Festival master");
  await page.getByRole("button", { name: "Import link" }).click();
  await expect(page.getByText("Imported ASSET-6")).toBeVisible();

  // Filters live in the URL; list view.
  await page.getByLabel("Character").selectOption("Water hero");
  await expect(page).toHaveURL(/character=Water\+hero/);
  await expect(page.getByText("1 file match")).toBeVisible();
  await page.getByRole("button", { name: "List" }).click();
  await expect(page).toHaveURL(/view=list/);
  await page.getByRole("button", { name: "Clear filters" }).click();
  if (shots) await page.screenshot({ path: `${shots}/library-desktop.png`, fullPage: true });

  // Detail: versions, final, frame rate recorded only with a method.
  await page.goto("/content/library/ASSET-2");
  await expect(page.getByRole("heading", { name: "Moonlit duel take 1" })).toBeVisible();
  await expect(page.getByText("Frame rate claimed as 60 fps but not checked on the actual file")).toBeVisible();
  await page.getByRole("button", { name: "Make current" }).click();
  await expect(page.getByText("Made current", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Mark final" }).click();
  await expect(page.getByRole("button", { name: "Final" })).toHaveAttribute("aria-pressed", "true");
  await page.getByLabel("Measured fps").fill("10");
  await page.getByRole("button", { name: "Save details" }).click();
  await expect(page.getByText(/how the frame rate was measured/)).toBeVisible();
  await page.getByLabel("How it was measured").fill("ffprobe on the exported mp4");
  await page.getByRole("button", { name: "Save details" }).click();
  await expect(page.getByText("Measured 10 fps: will look laggy")).toBeVisible();
  await expect(page.getByText("Claimed 60 fps but measured 10 fps")).toBeVisible();

  // Collections from the asset page.
  await page.getByLabel("Add to collection").selectOption("COL-1");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByRole("button", { name: "Remove from Water hero refs" })).toBeVisible();
  if (shots) await page.screenshot({ path: `${shots}/asset-desktop.png`, fullPage: true });

  // Two-way: the item page lists its library files.
  await page.getByRole("link", { name: "CNT-1 · Moonlit ruins duel" }).click();
  await expect(page).toHaveURL(/\/content\/CNT-1$/);
  await expect(page.getByRole("link", { name: "ASSET-2 · Moonlit duel take 1" })).toBeVisible();

  expect(writes).toEqual(expect.arrayContaining([
    "POST /api/content/library/upload", "POST /api/content/library", "POST /api/content/library/ASSET-2/current", "POST /api/content/library/ASSET-2/final",
    "PATCH /api/content/library/ASSET-2", "PUT /api/content/collections/COL-1/assets",
  ]));
  // The oversized file never left the browser.
  expect(writes.filter((w) => w === "POST /api/content/library/upload")).toHaveLength(1);
});

test("library fits a 375px phone", async ({ page }) => {
  await page.route("**/api/**", (route) => fulfillApi(route));
  await page.setViewportSize({ width: 375, height: 812 });
  for (const path of ["/content/library", "/content/library/ASSET-3"]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    expect(await noOverflow(page)).toBeLessThanOrEqual(1);
  }
  if (shots) await page.screenshot({ path: `${shots}/asset-phone.png`, fullPage: true });
});
