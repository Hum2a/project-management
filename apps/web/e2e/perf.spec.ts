import { expect, test } from "@playwright/test";
import { fulfillApi } from "./api-fixture";

/** PRJ-609/610/614 UI: pending paging, refresh-summary, slim shell meta. */
test("pending page pages with limit/offset and shows totals", async ({ page }) => {
  const pendingCalls: string[] = [];
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/api/pending") pendingCalls.push(url.search);
    return fulfillApi(route);
  });
  await page.goto("/pending");
  await expect(page.getByText("Showing 1–2 of 3")).toBeVisible();
  await expect(page.getByText("Pending fixture 1")).toBeVisible();
  await page.getByRole("button", { name: "Show more" }).click();
  await expect(page).toHaveURL(/offset=2/);
  await expect(page.getByText("Showing 3–3 of 3")).toBeVisible();
  await expect(page.getByText("Pending fixture 3")).toBeVisible();
  expect(pendingCalls[0]).toContain("limit=50");
  expect(pendingCalls[0]).toContain("offset=0");
  expect(pendingCalls.at(-1)).toContain("offset=2");
});

test("agent standup is cache-only until Refresh summary is clicked", async ({ page }) => {
  const standupCalls: string[] = [];
  const metaCalls: string[] = [];
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith("/standup")) standupCalls.push(url.search);
    if (url.pathname === "/api/meta") metaCalls.push(url.search);
    return fulfillApi(route);
  });
  await page.goto("/agents/muse");
  await expect(page.getByText("AI summary not generated yet")).toBeVisible({ timeout: 15_000 });
  expect(standupCalls).toEqual([""]);
  // Shell + source filter share one slim meta request shape (PRJ-614).
  expect(metaCalls.length).toBeGreaterThan(0);
  expect(metaCalls.every((search) => search === "?include=shell")).toBe(true);
  await page.getByRole("button", { name: "Refresh summary" }).click();
  await expect.poll(() => standupCalls.at(-1)).toBe("?refresh=1");
});
