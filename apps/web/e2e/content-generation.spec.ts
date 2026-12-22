import { expect, test } from "@playwright/test";
import { fulfillApi } from "./api-fixture";

test("animation: one tap approves generation and starts it (PRJ-1849)", async ({ page }) => {
  const writes: string[] = [];
  await page.route("**/api/**", (route) => {
    const request = route.request();
    if (request.method() !== "GET") writes.push(`${request.method()} ${new URL(request.url()).pathname}`);
    return fulfillApi(route);
  });
  await page.goto("/content");
  const id = await page.evaluate(async () => {
    const post = (path: string, body: unknown) => fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.json());
    const created = await post("/api/content", { title: "Lantern keeper", type: "animation" });
    const id = created.item.id as string;
    await post(`/api/content/${id}/stage`, { to: "script", expectedVersion: created.item.version });
    return id;
  });
  writes.length = 0;
  await page.goto(`/content/${id}`);
  await page.getByRole("button", { name: "Approve generation and start" }).click();
  await expect(page.getByText("Generation approved and started")).toBeVisible();
  expect(writes).toEqual([`POST /api/content/${id}/generation-approval`, `POST /api/content/${id}/stage`]);
});
