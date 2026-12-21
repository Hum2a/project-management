import { expect, test } from "@playwright/test";
import { fulfillApi } from "./api-fixture";

const noOverflow = async (page: import("@playwright/test").Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test("content: board, create, move, block, publish check stopped by the Turtwig rule", async ({ page }) => {
  const writes: string[] = [];
  await page.route("**/api/**", (route) => {
    const request = route.request();
    if (request.method() !== "GET") writes.push(`${request.method()} ${new URL(request.url()).pathname}`);
    return fulfillApi(route);
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/content");
  await expect(page.getByRole("heading", { name: "Content", exact: true })).toBeVisible();
  const board = page.getByRole("list", { name: "Pipeline board" });
  await expect(board.getByRole("link", { name: "Moonlit ruins duel" })).toBeVisible();
  await expect(board.getByText("Blocked (rights): Needs a rights decision")).toBeVisible();
  await expect(page.getByText("never as zero")).toBeVisible();

  // Moving from the card goes one stage forward.
  await board.getByRole("button", { name: "Move to Review" }).click();
  await expect(page.getByText("CNT-1 moved to Review")).toBeVisible();

  // Create: only title and type are needed, then it opens.
  await page.getByLabel("Title").fill("Lantern festival loop");
  await page.getByRole("button", { name: "Create" }).click();
  await expect(page).toHaveURL(/\/content\/CNT-4$/);
  await expect(page.getByRole("heading", { name: "Lantern festival loop" })).toBeVisible();

  // Blocking needs a kind and a note.
  await page.getByRole("button", { name: "Blocked" }).click();
  await page.getByLabel("What is blocking it").selectOption("asset");
  await page.getByLabel("Reason").fill("Waiting on the lantern turnaround");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Blocked (asset): Waiting on the lantern turnaround")).toBeVisible();
  await expect(page.getByRole("button", { name: "Resume at Idea" })).toBeVisible();

  // The Bounce reel shows the system rule on its target and the check is stopped and audited.
  await page.goto("/content/CNT-2");
  await expect(page.getByText("System rule: muse can never post to instagram @bounceyballer")).toBeVisible();
  await page.getByRole("button", { name: "Check" }).click();
  await expect(page.getByText(/System rule: Turtwig must never upload Bounce Reels/)).toBeVisible();
  await expect(page.getByText("Stopped by a system rule")).toBeVisible();

  expect(writes).toEqual(expect.arrayContaining([
    "POST /api/content/CNT-1/stage", "POST /api/content", "POST /api/content/CNT-4/stage", "POST /api/content/CNT-2/publish-check",
  ]));
});

test("content: platform accounts show the locked rule; pages fit a 375px phone", async ({ page }) => {
  await page.route("**/api/**", (route) => fulfillApi(route));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/content/accounts");
  await expect(page.getByRole("heading", { name: "Platform accounts" })).toBeVisible();
  await expect(page.getByText("muse can never post to instagram @bounceyballer").first()).toBeVisible();
  await expect(page.getByText(/cannot be edited or switched off/).first()).toBeVisible();

  await page.setViewportSize({ width: 375, height: 812 });
  for (const path of ["/content", "/content/CNT-1", "/content/accounts"]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
    expect(await noOverflow(page)).toBeLessThanOrEqual(1);
  }
  // On a phone the board becomes one column grouped by stage.
  await page.goto("/content");
  await expect(page.getByRole("region", { name: "Generation or production" })).toBeVisible();
});
