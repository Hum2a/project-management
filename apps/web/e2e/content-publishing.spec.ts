import { expect, test } from "@playwright/test";
import { fulfillApi } from "./api-fixture";

const noOverflow = async (page: import("@playwright/test").Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const shots = process.env.CONTENT_SHOTS_DIR;

test("publishing: a caption per platform, an export package that says not to post, and no post without approval", async ({ page }) => {
  const writes: string[] = [];
  await page.route("**/api/**", (route) => {
    const request = route.request();
    if (request.method() !== "GET") writes.push(`${request.method()} ${new URL(request.url()).pathname}`);
    return fulfillApi(route);
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/content/CNT-2");

  const card = page.locator("[data-slot=card]").filter({ has: page.getByText("Publishing", { exact: true }) });
  await expect(card.getByText("Projects never posts for you", { exact: false })).toBeVisible();
  await expect(card.getByText("No caption written yet")).toBeVisible();

  // An AI-made reel needs the AI label: the caption saves, and the problem shows.
  await card.getByRole("button", { name: "Write caption" }).click();
  await card.getByRole("textbox", { name: "Caption" }).fill("Bounce bounce");
  await card.getByRole("textbox", { name: "Hashtags" }).fill("#bounce, reel");
  await card.getByRole("button", { name: "Save caption" }).click();
  await expect(card.getByText("AI-generated content must be labelled: turn on the AI label")).toBeVisible();
  await expect(card.getByText(/Bounce bounce\s+#bounce #reel/)).toBeVisible();

  await card.getByRole("button", { name: "Edit caption" }).click();
  await card.getByLabel("Turn on the platform's AI-generated label").check();
  await card.getByRole("button", { name: "Save caption" }).click();
  await expect(card.getByText("AI-generated content must be labelled: turn on the AI label")).toHaveCount(0);

  // The package says not to post while there is no approval.
  await card.getByRole("button", { name: "Export package" }).click();
  await expect(card.getByText("Do not post yet.")).toBeVisible();
  await expect(card.getByText(/NOT APPROVED: do not post\./)).toBeVisible();

  // Recording a post needs a link on the platform and an approval.
  await card.getByRole("button", { name: "I posted it" }).click();
  await card.getByRole("textbox", { name: "Link to the live post" }).fill("https://example.com/reel/1");
  await card.getByRole("button", { name: "Record post" }).click();
  await expect(page.getByText(/not a Instagram link|not an Instagram link|expected instagram.com/)).toBeVisible();
  await card.getByRole("textbox", { name: "Link to the live post" }).fill("https://www.instagram.com/reel/abc/");
  await card.getByRole("button", { name: "Record post" }).click();
  await expect(page.getByText(/No recorded approval for this version and platform/)).toBeVisible();
  await expect(card.getByText("Not posted")).toBeVisible();

  expect(writes).toEqual(expect.arrayContaining(["PUT /api/content/CNT-2/captions/instagram-bounceyballer", "POST /api/content/CNT-2/publish"]));
  if (shots) await page.screenshot({ path: `${shots}/publishing-desktop.png`, fullPage: true });
  await page.setViewportSize({ width: 375, height: 812 });
  await expect(card.getByRole("button", { name: "Export package" })).toBeVisible();
  expect(await noOverflow(page)).toBeLessThanOrEqual(1);
  if (shots) await page.screenshot({ path: `${shots}/publishing-phone.png`, fullPage: true });
});
