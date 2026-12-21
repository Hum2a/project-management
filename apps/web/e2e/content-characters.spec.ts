import { expect, test } from "@playwright/test";
import { fulfillApi } from "./api-fixture";

const noOverflow = async (page: import("@playwright/test").Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const shots = process.env.CONTENT_SHOTS_DIR;

test("characters: create a sheet, fill reference slots, copy the pack, rename, archive", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const writes: string[] = [];
  await page.route("**/api/**", (route) => {
    const request = route.request();
    if (request.method() !== "GET") writes.push(`${request.method()} ${new URL(request.url()).pathname}`);
    return fulfillApi(route);
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/content/characters");
  await expect(page.getByRole("heading", { name: "Characters", exact: true })).toBeVisible();
  const list = page.getByRole("list", { name: "Characters" });
  await expect(list.getByRole("link", { name: /Water hero/ })).toBeVisible();
  await expect(list.getByText("1 to check")).toBeVisible();
  if (shots) await page.screenshot({ path: `${shots}/characters-desktop.png`, fullPage: true });

  // Existing sheet: turnaround, palette, flags.
  await list.getByRole("link", { name: /Water hero/ }).click();
  await expect(page).toHaveURL(/\/content\/characters\/CHAR-1$/);
  await expect(page.getByRole("heading", { name: "Water hero", level: 1 })).toBeVisible();
  await expect(page.getByText("Turnaround missing: three-quarter, side, back")).toBeVisible();
  await expect(page.getByRole("button", { name: "Copy Sea #11aabb" })).toBeVisible();

  // Add an expression: a label is required before it is sent.
  await page.getByLabel("File to add").fill("ASSET-3");
  await page.getByLabel("Where it goes").selectOption("expression");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByRole("button", { name: "Save reference images" }).click();
  await expect(page.getByText(/Give the expression on ASSET-3 a label/)).toBeVisible();
  expect(writes.filter((w) => w.endsWith("/references"))).toHaveLength(0);
  await page.getByLabel("Label for ASSET-3").fill("determined");
  await page.getByRole("button", { name: "Save reference images" }).click();
  await expect(page.getByText("Reference images saved")).toBeVisible();
  await expect(page.getByRole("link", { name: /determined/ })).toBeVisible();

  // Reference pack: only current images; the older take is left out with a reason.
  await page.getByRole("button", { name: "Copy reference pack" }).click();
  await expect(page.getByText(/Reference pack copied/)).toBeVisible();
  await expect(page.getByText("Check first", { exact: true })).toBeVisible();
  await expect(page.getByText(/^Character: Water hero/)).toBeVisible();
  if (shots) await page.screenshot({ path: `${shots}/character-desktop.png`, fullPage: true });

  // Rename reaches history.
  await page.getByRole("textbox", { name: /^Name/ }).fill("Tide hero");
  await page.getByRole("button", { name: "Save sheet" }).click();
  await expect(page.getByRole("heading", { name: "Tide hero", level: 1 })).toBeVisible();
  await expect(page.getByText("Renamed from Water hero")).toBeVisible();

  // Archive asks in our own dialog, then restores.
  await page.getByRole("button", { name: "Archive", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Archive" }).click();
  await expect(page.getByText("Archived", { exact: true }).first()).toBeVisible();
  await page.getByRole("button", { name: "Restore" }).click();
  await expect(page.getByRole("button", { name: "Archive", exact: true })).toBeVisible();

  // Phone: no sideways scroll.
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/content/characters/CHAR-1");
  await expect(page.getByRole("heading", { name: "Tide hero", level: 1 })).toBeVisible();
  expect(await noOverflow(page)).toBeLessThanOrEqual(1);
  if (shots) await page.screenshot({ path: `${shots}/character-phone.png`, fullPage: true });

  // Create from the list.
  await page.goto("/content/characters");
  await page.getByLabel("Character name").fill("Ember fox");
  await page.getByRole("button", { name: "Add character" }).click();
  await expect(page).toHaveURL(/\/content\/characters\/CHAR-2$/);
  await expect(page.getByText("No reference images yet")).toBeVisible();
  expect(await noOverflow(page)).toBeLessThanOrEqual(1);
  expect(writes).toContain("POST /api/content/characters");
});
