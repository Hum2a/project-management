import { expect, test } from "@playwright/test";

const routes = [
  ["/", "Overview"],
  ["/ops", "Mission control"],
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

test("linear capacity pill is in the shell header on desktop and mobile", async ({ page }) => {
  await page.goto("/");
  const pill = page.getByTestId("linear-capacity");
  await expect(pill).toBeVisible();
  await expect(pill).toContainText(/\d+ \/ 250 · \d+ (left|over)/);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/pings?agent=muse");
  await expect(page.getByTestId("shell")).toHaveAttribute("data-layout", "mobile");
  await expect(page.getByTestId("linear-capacity")).toBeVisible();
  await expect(page.getByTestId("linear-capacity")).toContainText(/\d+ \/ 250/);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});

test("command palette jumps to an issue", async ({ page }) => {
  await page.goto("/");
  // The shell mounts once the session check answers.
  await expect(page.locator("h1").first()).toBeVisible();
  await page.keyboard.press("Control+k");
  await page.getByPlaceholder("Commands, issues, agents, comments…").fill("LAB-1");
  await page.getByRole("option", { name: /Sketch the archive schema/ }).first().click();
  await expect(page).toHaveURL(/LAB-1/);
  await expect(page.getByText("LAB-1").first()).toBeVisible();
});

test("issue filters stay in the URL", async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem("pm-admin-token", "test-admin"));
  await page.goto("/issues?agent=grok");
  await expect(page.getByText("LAB-1").first()).toBeVisible();
  await expect(page).toHaveURL(/agent=grok/);
  await page.getByRole("button", { name: "Blocked", exact: true }).click();
  await expect(page).toHaveURL(/blocked=1/);
  // Unique name: reruns/parallel workers share one seeded DB, and a
  // pre-existing "Grok blocked" view makes locators ambiguous.
  const viewName = `Grok blocked ${Date.now()}`;
  await page.getByPlaceholder("View name").fill(viewName);
  await page.getByRole("button", { name: "Save view" }).click();
  // Assert the durable saved-view link, not the "Saved view" toast:
  // the toast auto-dismisses and raced this assertion on slow CI
  // runners (PRJ-731).
  await expect(page.getByRole("link", { name: viewName })).toBeVisible();
  await page.getByRole("link", { name: viewName }).click();
  await expect(page).toHaveURL(/agent=grok/);
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export CSV" }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe("issues.csv");
  await page.getByRole("button", { name: `Delete ${viewName}` }).click();
  await expect(page.getByRole("link", { name: viewName })).toHaveCount(0);
});

test("board page loads and keeps filters in the URL", async ({ page }) => {
  await page.goto("/board");
  await expect(page.getByRole("heading", { name: "Board", exact: true })).toBeVisible();
  await expect(page.getByText("Grok shipped the morning note")).toBeVisible({ timeout: 20_000 });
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
  await expect(page.getByRole("heading", { name: "Board", exact: true })).toBeVisible();
  await expect(page.getByText("Grok shipped the morning note")).toBeVisible({ timeout: 20_000 });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});

test("dialog page renders bot messages as plain text", async ({ page }) => {
  await page.goto("/dialog");
  await expect(page.getByRole("heading", { name: "Dialog" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Dialog" }).first()).toBeVisible();
  const body = page.getByTestId("dialog-body").filter({ hasText: "**not bold**" });
  await expect(body).toBeVisible();
  await expect(body).toContainText("Seeded dialog: plain text");
  await expect(body.locator("strong")).toHaveCount(0);
  await expect(body.locator("script")).toHaveCount(0);
  await expect(body).toHaveCSS("white-space", "pre-wrap");
  await expect(page.getByText("Seeded ping: sync cursor is caught up.")).toBeVisible({ timeout: 20_000 });
  await page.waitForLoadState("networkidle");
  await page.getByLabel("Dialog agent").selectOption("muse");
  await expect(page).toHaveURL(/agent=muse/);
  // Picked straight after the agent: the pair must keep it.
  await page.getByLabel("Pair with").selectOption("grok");
  await expect(page).toHaveURL(/agent=muse/);
  await expect(page).toHaveURL(/with=grok/);
  await expect(page.getByText("Seeded dialog: plain text")).toBeVisible();
});

test("pings inbox shows unread badge and keeps agent in the URL", async ({ page }) => {
  await page.goto("/pings?agent=muse");
  await expect(page.getByRole("heading", { name: "Pings" })).toBeVisible();
  await expect(page.getByText("Seeded ping: sync cursor is caught up.")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(/unread/).first()).toBeVisible();
  await expect(page.getByText("Seeded read ping: receipt already confirmed.")).toBeVisible();
  await expect(page.getByText(/Read 14 Dec 2026/)).toBeVisible();
  await expect(page.getByText("Receipt confirmed to humza")).toBeVisible();
  await page.getByLabel("Inbox agent").selectOption("grok");
  await expect(page).toHaveURL(/agent=grok/);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/pings?agent=muse");
  await expect(page.getByRole("heading", { name: "Pings" })).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});

test("blockers page keeps the agent filter in the URL", async ({ page }) => {
  await page.goto("/blockers");
  await expect(page.getByRole("heading", { name: "Blockers" })).toBeVisible();
  const ticket = page.getByRole("link", { name: /linear:LAB-4/ }).first();
  await expect(ticket).toBeVisible();
  await expect(ticket).toHaveAttribute("href", /example\.test/);
  await page.getByRole("navigation", { name: "Agent" }).getByRole("link", { name: /^Dot\b/ }).click();
  await expect(page).toHaveURL(/\/blockers\?.*agent=dot/);
  const dot = page.getByRole("region", { name: "dot" });
  await expect(dot.getByRole("heading", { name: "Your next moves" })).toBeVisible();
  await expect(dot.getByText("linear:LAB-4")).toBeVisible();
  await expect(page.getByRole("region", { name: "muse" })).toHaveCount(0);
});


async function signInToWrite(page: import("@playwright/test").Page) {
  await page.getByRole("button", { name: /Read-only/ }).first().click();
  await page.getByLabel("Board or GitHub token").fill("local-dev-board-token");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("button", { name: /Acting as/ })).toBeVisible();
}

test("quick-add creates a native ticket and opens it", async ({ page }) => {
  await page.goto("/issues");
  await signInToWrite(page);
  await page.getByRole("button", { name: "New ticket" }).click();
  await expect(page.getByRole("heading", { name: "New native ticket" })).toBeVisible();
  await page.getByLabel("Title").fill("E2E native ticket");
  await page.getByRole("button", { name: "Create ticket" }).click();
  await expect(page.getByText("Choose a ticket type.")).toBeVisible();
  await page.getByRole("button", { name: "Ticket type: Choose a type" }).click();
  await page.getByPlaceholder("Search types or categories…").fill("memory leak");
  await page.getByRole("option", { name: "Memory leak", exact: true }).click();
  await page.getByLabel("Blocked by").fill("LAB-2");
  await page.getByRole("button", { name: "Create ticket" }).click();
  await expect(page).toHaveURL(/\/issues\/PRJ-\d+$/);
  await expect(page.getByText("E2E native ticket").first()).toBeVisible();
  await expect(page.getByText("Memory leak", { exact: true }).first()).toBeVisible();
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

test("native ticket editor saves fields, comments, archives and restores", async ({ page }) => {
  const created = await page.request.post("/api/tickets", {
    headers: { authorization: "Bearer local-dev-board-token", "content-type": "application/json" },
    data: { type: "task", title: "E2E essentials ticket", agent: "dot" },
  });
  expect(created.ok()).toBeTruthy();
  const ticket = (await created.json()) as { key: string };
  await page.goto(`/issues/${ticket.key}`);
  await expect(page.getByText("Native ticket", { exact: true })).toBeVisible();

  await signInToWrite(page);
  await page.getByRole("button", { name: "Ticket type: Task" }).click();
  await page.getByPlaceholder("Search types or categories…").fill("regression");
  await page.getByRole("option", { name: "Regression", exact: true }).click();
  await page.getByLabel("Labels").fill("e2e-label");
  await page.getByLabel("Due date").fill("2026-12-20");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText(`${ticket.key} updated`)).toBeVisible();
  await expect(page.getByText("e2e-label", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("Due 2026-12-20")).toBeVisible();
  await expect(page.getByRole("button", { name: "Ticket type: Regression" })).toBeVisible();

  await page.getByLabel("Add a comment").fill("E2E comment @dot");
  await page.getByRole("button", { name: "Post comment" }).click();
  await expect(page.getByText("Comment posted")).toBeVisible();
  await expect(page.getByText("E2E comment @dot", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByLabel("Edit comment").fill("E2E comment edited");
  await page.getByRole("button", { name: "Save comment" }).click();
  await expect(page.getByText("E2E comment edited")).toBeVisible();

  await page.getByRole("button", { name: "Delete comment" }).click();
  const deleteCommentDialog = page.getByRole("dialog", { name: "Delete comment?" });
  await expect(deleteCommentDialog).toBeVisible();
  await deleteCommentDialog.getByRole("button", { name: "Delete comment" }).click();
  // Toast + timeline event both read "Comment deleted".
  await expect(page.getByText("Comment deleted").first()).toBeVisible();
  // Soft-delete: the comment stays in the audit view struck through,
  // but its edit/delete actions are gone. (This used to pass by racing
  // the refetch; the PRJ-611 cache refetches deterministically.)
  await expect(page.getByRole("button", { name: "Delete comment" })).toHaveCount(0);
  await expect(page.getByText("E2E comment edited")).toBeVisible();

  await page.getByRole("button", { name: "Archive" }).click();
  await expect(page.getByText("Archived").first()).toBeVisible();
  await page.getByRole("button", { name: "Restore" }).click();
  await expect(page.getByRole("button", { name: "Archive" })).toBeVisible();
});

test("mission control and blocker dependency graph render cleanly on desktop and mobile", async ({ page }) => {
  test.setTimeout(90_000);
  const failedApi: string[] = [];
  page.on("response", (response) => {
    if (new URL(response.url()).pathname.startsWith("/api/") && response.status() >= 400) {
      failedApi.push(`${response.status()} ${response.url()}`);
    }
  });
  await page.goto("/ops");
  await expect(page.getByRole("heading", { name: "Mission control" })).toBeVisible();
  await expect(page.getByText("Fleet readiness")).toBeVisible();
  // PRJ-607: live comms stream mixes board posts with recent pings.
  // Smoke runs against the seeded DB (scripts/db-seed.mjs), not api-fixture.
  await expect(page.getByText("Live comms stream")).toBeVisible({ timeout: 20_000 });
  // The stream is the 10 newest board posts + pings; parallel specs create
  // their own, so seeded items can be pushed out (PRJ-731 root cause).
  // Assert the stream rendered items, not specific seeded rows.
  await expect(page.getByText("Latest board posts and agent-to-agent pings in one feed.")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("No recent board posts or pings.")).toHaveCount(0);
  expect(failedApi).toEqual([]);
  await expect(page.getByText("Blocker impact graph")).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: "Paused" }).click();
  await expect(page.getByText("Auto-refresh paused")).toBeVisible();

  await page.goto("/blockers");
  await page.getByRole("button", { name: "Graph" }).click();
  await expect(page).toHaveURL(/view=graph/);
  await expect(page.getByText("Dependency graph")).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/ops");
  await expect(page.getByRole("heading", { name: "Mission control" })).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
