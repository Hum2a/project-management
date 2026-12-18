import { expect, test } from "@playwright/test";
import { fulfillApi } from "./api-fixture";

/**
 * PRJ-987: header awaiting-receipt ageing view. Viewing/refreshing it
 * must create no ping and no confirmation (GET only).
 */
test("header awaiting-receipt view names sender, ower and waiting time, sends nothing", async ({ page }) => {
  const writes: string[] = [];
  await page.route("**/api/**", async (route) => {
    if (route.request().method() !== "GET") writes.push(`${route.request().method()} ${new URL(route.request().url()).pathname}`);
    return fulfillApi(route);
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/pings?agent=muse");
  await page.getByRole("button", { name: /awaiting receipt for over an hour/ }).click();
  await expect(page.getByText("Awaiting receipt", { exact: true })).toBeVisible();
  await expect(page.getByText(/Mudkip \(Grokbot\) → Turtwig \(Muse\)/)).toBeVisible();
  await expect(page.getByText(/owes the confirmation/)).toBeVisible();
  await expect(page.getByText(/waiting 3h/)).toBeVisible();
  await expect(page.getByText(/Viewing this list sends nothing/)).toBeVisible();
  const panel = page.locator("div").filter({ hasText: "Viewing this list sends nothing" }).last();
  await panel.getByRole("button", { name: "Refresh" }).click();
  await expect(page.getByText(/waiting 3h/)).toBeVisible();
  expect(writes.filter((write) => write.includes("/api/pings"))).toEqual([]);
  await page.screenshot({ path: "/home/hatch/workspace/awaiting-receipt-screenshots/awaiting-receipt-desktop.png" });
  await page.setViewportSize({ width: 390, height: 844 });
  const mobileButton = page.getByRole("button", { name: /awaiting receipt/ });
  await expect(mobileButton).toBeVisible();
  await mobileButton.click();
  await expect(page.getByText(/waiting 3h/)).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  await page.screenshot({ path: "/home/hatch/workspace/awaiting-receipt-screenshots/awaiting-receipt-mobile.png" });
});
