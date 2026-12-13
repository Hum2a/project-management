import { expect, test } from "@playwright/test";

const routes = [
  ["/", "Overview"],
  ["/agents", "Agents"],
  ["/agents/grok", "grok"],
  ["/projects", "Projects"],
  ["/projects/atlas", "Atlas"],
  ["/flow", "Flow"],
  ["/activity", "Activity"],
  ["/issues", "Issues"],
  ["/issues/LAB-1", "LAB-1"],
  ["/sync", "Sync"],
  ["/analytics", "Analytics"],
];

test("analytics shows work mix and hides cycles when none exist", async ({ page }) => {
  await page.goto("/analytics");
  await expect(page.getByText("Agent specialisation")).toBeVisible();
  await expect(page.getByText("Compare two periods")).toBeVisible();
  await expect(page.getByText("Work types")).toBeVisible();
  await expect(page.getByText("Workload balance")).toBeVisible();
  await expect(page.getByText("Idle with queued work")).toBeVisible();
  await expect(page.getByText("Cycle completion")).toHaveCount(0);
});

test("dashboard routes render seeded data", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  for (const [path, text] of routes) {
    await page.goto(path);
    await expect(page.getByText(text).first()).toBeVisible();
  }
  expect(errors).toEqual([]);
});

test("command palette jumps to an issue", async ({ page }) => {
  await page.goto("/");
  await page.keyboard.press("Control+k");
  await page.getByPlaceholder("Commands, issues, agents, comments…").fill("LAB-1");
  await page.getByRole("option", { name: /Sketch the archive schema/ }).first().click();
  await expect(page).toHaveURL(/LAB-1/);
  await expect(page.getByText("LAB-1").first()).toBeVisible();
});

test("issue filters stay in the URL", async ({ page }) => {
  await page.goto("/issues?agent=grok");
  await expect(page.getByText("LAB-1").first()).toBeVisible();
  await expect(page).toHaveURL(/agent=grok/);
  await page.getByRole("button", { name: "Blocked" }).click();
  await expect(page).toHaveURL(/blocked=1/);
  await page.getByPlaceholder("Preset name").fill("Grok blocked");
  await page.getByRole("button", { name: "Save preset" }).click();
  await page.getByRole("link", { name: "Grok blocked" }).click();
  await expect(page).toHaveURL(/agent=grok/);
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export CSV" }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe("issues.csv");
});
