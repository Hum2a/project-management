import { expect, test } from "@playwright/test";
import { fulfillApi } from "./api-fixture";

test("health checks: run one, filter red, history, mobile no overflow", async ({ page }) => {
  const posts: unknown[] = [];
  await page.route("**/api/**", (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/api/health-checks/run") posts.push(JSON.parse(route.request().postData() ?? "{}"));
    return fulfillApi(route);
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/health");
  await expect(page.getByRole("heading", { name: "Health checks" })).toBeVisible();
  await expect(page.getByText("Database summary").first()).toBeVisible();
  await expect(page.getByText("fixture error")).toBeVisible();
  await page.getByRole("button", { name: "red", exact: true }).click();
  await expect(page.getByText("MCP server summary")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Database" })).toBeHidden();
  await page.getByRole("button", { name: "all", exact: true }).click();
  await page.getByRole("button", { name: "Run", exact: true }).first().click();
  await expect(page.getByText("Now green").first()).toBeVisible();
  expect(posts).toEqual([{ checkId: "database" }]);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/health");
  await expect(page.getByRole("heading", { name: "Health checks" })).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
