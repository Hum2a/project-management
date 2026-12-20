import { expect, test, type Page } from "@playwright/test";
import { fulfillApi } from "./api-fixture";

async function installApi(page: Page) {
  await page.route("**/api/**", (route) => fulfillApi(route));
}

async function signIn(page: Page) {
  await page
    .getByRole("button", { name: /Read-only/ })
    .first()
    .click();
  await page.getByLabel("Board or GitHub token").fill("fixture-token");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("button", { name: /Acting as Turtwig \(Muse\)/ })).toBeVisible();
}

async function expectNoOverflow(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
}

test("your desk groups decisions, inbox, PRs, blockers and CI (PRJ-615)", async ({ page }) => {
  await installApi(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/desk");
  await expect(page.getByRole("heading", { name: "Your desk" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Needs your decision" })).toBeVisible();
  await expect(page.getByText("Decide the desk layout").first()).toBeVisible();
  await expect(page.getByRole("heading", { name: "Quick submit" })).toBeVisible();
  await expect(page.getByText("Recent updates", { exact: true })).toBeVisible();
  // Huge one-tap action buttons (min 48px) on the decision card.
  const approve = page.getByRole("button", { name: "Approve", exact: true }).first();
  await expect(approve).toBeVisible();
  expect((await approve.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(48);
  await expect(page.getByRole("button", { name: "Approve all (1)" })).toBeEnabled();
  // Search + kind filter + shortcut help.
  await page.getByLabel("Search desk").fill("no-such-card");
  await expect(page.getByText("Nothing matches")).toBeVisible();
  await page.getByLabel("Search desk").fill("");
  await page.getByRole("heading", { name: "Needs your decision" }).click();
  await page.keyboard.press("?");
  await expect(page.getByRole("heading", { name: "Keyboard shortcuts" })).toBeVisible();
  await expect(page.getByText("Done (selected card)")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByText("Desk PR")).toBeVisible();
  await expect(page.getByText("Blocked follow-up")).toBeVisible();
  await expect(page.getByText("Hum2a/example")).toBeVisible();
  // First nav item on desktop.
  const nav = page.getByRole("link", { name: "Your desk" }).first();
  await expect(nav).toBeVisible();
  await expectNoOverflow(page);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/desk");
  await expect(page.getByRole("tab", { name: "Your desk" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Your desk" })).toBeVisible();
  await expectNoOverflow(page);
});

test("your desk approve-all posts the visible card ids and toasts the count", async ({ page }) => {
  const calls: { path: string; body: unknown }[] = [];
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/api/desk/actions/approve-all" && route.request().method() === "POST") {
      calls.push({ path: url.pathname, body: route.request().postDataJSON() });
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          ok: true,
          count: 1,
          approved: ["ticket:PRJ-615"],
          keys: ["PRJ-615"],
          results: [{
            id: "ticket:PRJ-615",
            key: "PRJ-615",
            ok: true,
            message: "Approved — recorded on PRJ-615",
            route: "native-comment",
            recordedOnly: false,
            undo: { v: 1, action: "approve", actor: "muse", at: "2026-12-16T01:00:00.000Z", expiresAt: "2026-12-17T01:00:00.000Z", steps: [] },
            error: null,
            status: 200,
          }],
          failed: [],
          remaining: 0,
          skipped: 0,
          message: "Approved 1 item",
        }),
      });
    }
    if (url.pathname === "/api/desk/actions/undo" && route.request().method() === "POST") {
      calls.push({ path: url.pathname, body: route.request().postDataJSON() });
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ok: true, undone: "approve", message: "Undid approve", redo: null }),
      });
    }
    return fulfillApi(route);
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/desk");
  await signIn(page);
  await page.getByRole("button", { name: "Approve all (1)" }).click();
  await expect.poll(() => calls.map((call) => call.path)).toEqual(["/api/desk/actions/approve-all"]);
  expect(calls[0]?.body).toMatchObject({ agent: "humza", kind: "all", cardIds: ["ticket:PRJ-615"] });
  await expect(page.getByText("Approved 1 item")).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => calls.map((call) => call.path)).toEqual(["/api/desk/actions/approve-all", "/api/desk/actions/undo"]);
  await expectNoOverflow(page);
});

test("needs humza inbox replies on the ticket and marks the ping read (PRJ-616)", async ({ page }) => {
  const calls: { path: string; body: unknown }[] = [];
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    if (route.request().method() === "POST") {
      calls.push({ path: url.pathname, body: route.request().postDataJSON() });
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) });
    }
    return fulfillApi(route);
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/inbox");
  await expect(page.getByRole("heading", { name: "Needs Humza" })).toBeVisible();
  await expect(page.getByText("Which layout do you want?")).toBeVisible();
  await expect(page.getByRole("button", { name: /Approve all/ })).toBeVisible();

  await signIn(page);
  await page.getByRole("button", { name: "Detail + actions" }).first().click();
  await page.getByRole("button", { name: "Reply on PRJ-615" }).first().click();
  await page.getByLabel(/Reply to question from muse/).fill("The two-column one, please.");
  await page.getByRole("button", { name: "Send reply" }).click();

  await expect.poll(() => calls.map((call) => call.path)).toEqual(["/api/tickets/PRJ-615/comments", "/api/pings/read"]);
  expect(calls[0]?.body).toEqual({ body: "The two-column one, please." });
  expect(calls[1]?.body).toEqual({ ping_ids: ["ping-1"] });

  // Channel filter lives in the URL.
  await page.getByRole("link", { name: "Owner tickets" }).click();
  await expect(page).toHaveURL(/channel=ticket/);
  await expectNoOverflow(page);
});

test("projects pin favourites, hide empty and keep filters in the URL (PRJ-618)", async ({ page }) => {
  await installApi(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/projects");
  await expect(page.getByText("Empty Opera GX Mod")).toBeVisible();
  await expect(page.getByText("1 blocked · 2 stale")).toBeVisible();

  await page.getByRole("button", { name: "Pin Ledger to favourites" }).click();
  await expect(page.getByRole("heading", { name: "Favourites" })).toBeVisible();

  await page.getByRole("link", { name: "Hide empty" }).click();
  await expect(page).toHaveURL(/show=hideEmpty/);
  await expect(page.getByText("Empty Opera GX Mod")).toHaveCount(0);
  await expect(page.getByText("Ledger").first()).toBeVisible();

  // Favourites persist across visits (browser storage).
  await page.goto("/projects");
  await expect(page.getByRole("heading", { name: "Favourites" })).toBeVisible();
  await expectNoOverflow(page);
});

test("bulk triage updates native tickets and skips Linear rows (PRJ-619)", async ({ page }) => {
  const issue = (id: string, identifier: string, sourceKind: string, title: string) => ({
    id,
    identifier,
    displayId: identifier,
    sourceKind,
    title,
    stateName: "Todo",
    stateType: "unstarted",
    priority: 2,
    estimate: null,
    agentKey: "muse",
    projectId: null,
    projectName: "Ledger",
    milestoneName: null,
    assigneeName: null,
    createdAt: "2026-12-14T12:00:00.000Z",
    completedAt: null,
    archivedAt: null,
    deletedAt: null,
    url: null,
    blocked: false,
    startedAt: null,
    updatedAt: "2026-12-15T12:00:00.000Z",
    pickedUpAt: null,
  });
  const calls: { path: string; body: unknown }[] = [];
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/api/issues") {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          page: 1,
          pageSize: 40,
          total: 3,
          issues: [
            issue("projects:PRJ-1", "PRJ-1", "projects", "Native one"),
            issue("linear-2", "MUD-2", "linear", "Linear row"),
            issue("projects:PRJ-3", "PRJ-3", "projects", "Native three"),
          ],
        }),
      });
    }
    if (url.pathname === "/api/tickets/bulk") {
      calls.push({ path: url.pathname, body: route.request().postDataJSON() });
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ updated: ["PRJ-1"], failed: [{ key: "PRJ-3", error: "ticket is archived" }] }),
      });
    }
    return fulfillApi(route);
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/issues");
  await expect(page.getByText("Native one")).toBeVisible();

  await page.getByLabel("Select PRJ-1", { exact: true }).click();
  await page.getByLabel(/Select MUD-2/).click();
  await page.getByLabel("Select PRJ-3", { exact: true }).click();
  await expect(page.getByText("2 native tickets selected")).toBeVisible();
  await expect(page.getByText("1 non-native skipped")).toBeVisible();

  await page.getByLabel("Bulk status").selectOption("in_progress");
  await page.getByLabel("Bulk add labels").fill("triaged");
  await signIn(page);
  await page.getByRole("button", { name: "Apply to 2 tickets" }).click();

  await expect.poll(() => calls.length).toBe(1);
  expect(calls[0]?.body).toEqual({
    keys: ["PRJ-1", "PRJ-3"],
    patch: { status: "in_progress" },
    addLabels: ["triaged"],
  });
  // Partial failure is reported per key.
  await expect(page.getByText("1 updated, 1 failed:")).toBeVisible();
  await expect(page.getByText(/ticket is archived/)).toBeVisible();
  await expectNoOverflow(page);
});
