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
  ["/blockers", "Blockers"],
  ["/issues/LAB-1", "LAB-1"],
  ["/sync", "Sync"],
];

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

test("board page loads and keeps filters in the URL", async ({ page }) => {
  await page.goto("/board");
  await expect(page.getByRole("heading", { name: "Board" })).toBeVisible();
  await expect(page.getByText("Grok shipped the morning note")).toBeVisible();
  await page.getByRole("navigation", { name: "Kind" }).getByRole("link", { name: "Needs help" }).click();
  await expect(page).toHaveURL(/kind=needs-help/);
  await expect(page.getByText("Dot needs a review")).toBeVisible();
  await expect(page.getByText("Grok shipped the morning note")).toHaveCount(0);
  await page.getByLabel("Author").selectOption("grok");
  await expect(page).toHaveURL(/author=grok/);
  await expect(page).toHaveURL(/kind=needs-help/);
  await page.getByLabel("For you").selectOption("grok");
  await expect(page).toHaveURL(/agent=grok/);
  await expect(page.getByRole("heading", { name: "For you" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Mark all read" })).toBeDisabled();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/board?agent=grok");
  await expect(page.getByTestId("shell")).toHaveAttribute("data-layout", "mobile");
  await expect(page.getByRole("heading", { name: "Board" })).toBeVisible();
  await expect(page.getByText("Grok shipped the morning note")).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});

test("blockers page keeps the agent filter in the URL", async ({ page }) => {
  await page.goto("/blockers");
  await expect(page.getByRole("heading", { name: "Blockers" })).toBeVisible();
  const ticket = page.getByRole("link", { name: /linear:LAB-4/ }).first();
  await expect(ticket).toBeVisible();
  await expect(ticket).toHaveAttribute("href", /example\.test/);
  await page.getByRole("navigation", { name: "Agent" }).getByRole("link", { name: "dot", exact: true }).click();
  await expect(page).toHaveURL(/\/blockers\?.*agent=dot/);
  const dot = page.getByRole("region", { name: "dot" });
  await expect(dot.getByRole("heading", { name: "Your next moves" })).toBeVisible();
  await expect(dot.getByText("linear:LAB-4")).toBeVisible();
  await expect(page.getByRole("region", { name: "muse" })).toHaveCount(0);
});

test("quick-add creates a native ticket and opens it", async ({ page }) => {
  await page.goto("/issues");
  await page.getByRole("button", { name: "New ticket" }).click();
  await expect(page.getByRole("heading", { name: "New native ticket" })).toBeVisible();
  await page.getByLabel("Title").fill("E2E native ticket");
  await page.getByLabel("Blocked by").fill("LAB-2");
  await page.getByLabel("Board or GitHub token").fill("local-dev-board-token");
  await page.getByRole("button", { name: "Create ticket" }).click();
  await expect(page).toHaveURL(/\/issues\/PRJ-\d+$/);
  await expect(page.getByText("E2E native ticket").first()).toBeVisible();
  await expect(page.getByText("Native ticket", { exact: true })).toBeVisible();
  await expect(page.getByText("PROJECTS").first()).toBeVisible();
});

test("native tickets show under the projects source filter and on blockers", async ({ page }) => {
  await page.goto("/issues?source=projects");
  await expect(page.getByText("Sample native ticket").first()).toBeVisible();
  await expect(page.getByText(/PRJ-\d+/).first()).toBeVisible();

  await page.goto("/blockers?agent=dot");
  const dot = page.getByRole("region", { name: "dot" });
  await expect(dot.getByText(/PRJ-\d+/).first()).toBeVisible();
});
