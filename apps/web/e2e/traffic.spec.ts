import { expect, test } from "@playwright/test";
import { fulfillApi } from "./api-fixture";

test("unlock, inspect and filter API traffic, then lock", async ({ page }) => {
  const paths: string[] = [];
  await page.route("**/api/**", (route) => {
    const url = new URL(route.request().url());
    if (url.pathname !== "/api/logs") return fulfillApi(route);
    expect(route.request().headers().authorization).toBe("Bearer test-reader");
    paths.push(url.search);
    const stat = {
      current_period: true,
      calls: 7,
      errors: 1,
      failures: 1,
      throttled: 0,
      replays: 0,
      unchanged: 0,
      p50: 5,
      p95: 50,
      p99: 90,
      mean: 15,
      peak: 90,
    };
    return route.fulfill({
      json: {
        from: Number(url.searchParams.get("from")),
        to: Number(url.searchParams.get("to")),
        step: 3600000,
        stats: [stat, { ...stat, bucket: 0 }, { ...stat, route: "/api/health" }, { ...stat, slot: "1-03" }],
        items: [
          { at_ms: Date.now(), method: "GET", route: "/api/health", status: 503, duration: 22, id: "request-example" },
        ],
        nextCursor: null,
      },
    });
  });
  await page.goto("/traffic");
  await page.getByLabel("Log reader token").fill("test-reader");
  await page.getByRole("button", { name: "View traffic" }).click();
  await expect(page.getByText("request-example")).toBeVisible();
  await page.getByRole("button", { name: "Show latency" }).click();
  await expect(page.getByText("Response time · ms")).toBeVisible();
  await page.getByRole("button", { name: "503", exact: true }).click();
  await expect.poll(() => paths.at(-1)).toContain("status=503");
  await page.getByRole("button", { name: "Lock", exact: true }).click();
  await expect(page.getByLabel("Log reader token")).toHaveValue("");
  expect(paths.join("")).not.toContain("test-reader");
});
