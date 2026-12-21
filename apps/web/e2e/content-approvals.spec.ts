import { expect, test } from "@playwright/test";
import { fulfillApi } from "./api-fixture";

const noOverflow = async (page: import("@playwright/test").Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const shots = process.env.CONTENT_SHOTS_DIR;

test("approvals: checklists per version, a decision per platform, rights records; nothing publishes", async ({ page }) => {
  const writes: string[] = [];
  await page.route("**/api/**", (route) => {
    const request = route.request();
    if (request.method() !== "GET") writes.push(`${request.method()} ${new URL(request.url()).pathname}`);
    return fulfillApi(route);
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/content/CNT-2");

  const approvals = page.locator("[data-slot=card]").filter({ has: page.getByText("Approvals", { exact: true }) });
  await expect(approvals.getByText("Before anyone can approve")).toBeVisible();
  await expect(approvals.getByText("Move the item to Waiting for approval first")).toBeVisible();
  await expect(approvals.getByText("instagram-bounceyballer")).toBeVisible();
  await expect(approvals.getByText("Waiting for a decision")).toBeVisible();
  await expect(approvals.getByRole("button", { name: "Approve" })).toBeDisabled();

  // Tick a checklist line for this version.
  const line = page.getByRole("checkbox", { name: /Frame rate checked on the actual exported file/ });
  await line.click();
  await expect(page.getByText(/Checked by humza/).first()).toBeVisible();
  await expect(line).toBeChecked();

  // Ask for changes on one platform: a note is required.
  await approvals.getByRole("button", { name: "Ask for changes" }).click();
  await approvals.getByRole("textbox", { name: "Note" }).fill("Caption is too long for Instagram");
  await approvals.getByRole("button", { name: "Record decision" }).click();
  await expect(approvals.getByText("Changes requested", { exact: true })).toBeVisible();
  await approvals.getByText(/Decision history/).click();
  await expect(approvals.getByText(/Caption is too long for Instagram/).last()).toBeVisible();

  // Keep a rights record.
  const rights = page.locator("[data-slot=card]").filter({ has: page.getByText("Rights records", { exact: true }) });
  await rights.getByRole("button", { name: "Add a rights record" }).click();
  await rights.getByRole("textbox", { name: /Who holds the rights/ }).fill("Pixabay");
  await rights.getByRole("button", { name: "Keep record" }).click();
  await expect(rights.getByText(/RR-\d+ · Licence/)).toBeVisible();

  // Scheduling stays shut, and nothing here ever posts.
  expect(writes.some((w) => w.includes("/publish"))).toBe(false);
  expect(writes).toEqual(expect.arrayContaining(["PUT /api/content/CNT-2/checks", "POST /api/content/CNT-2/approvals", "POST /api/content/rights"]));
  if (shots) await page.screenshot({ path: `${shots}/approvals-desktop.png`, fullPage: true });

  await page.setViewportSize({ width: 375, height: 812 });
  await expect(approvals.getByText("instagram-bounceyballer", { exact: true })).toBeVisible();
  expect(await noOverflow(page)).toBeLessThanOrEqual(1);
  if (shots) await page.screenshot({ path: `${shots}/approvals-phone.png`, fullPage: true });
});
