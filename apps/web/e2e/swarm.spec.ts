import { expect, test, type Page } from "@playwright/test";
import { fulfillApi } from "./api-fixture";

async function expectNoOverflow(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
}

test("swarm launcher: desk entry, pick project + any agent, copy prompt, no claim write (PRJ-988)", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const calls: string[] = [];
  await page.route("**/api/**", (route) => {
    const url = new URL(route.request().url());
    calls.push(`${route.request().method()} ${url.pathname}${url.search}`);
    return fulfillApi(route);
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/desk");
  await expect(page.getByRole("heading", { name: "Swarm Launcher" })).toBeVisible();
  await page.getByRole("link", { name: /Launch a swarm/ }).click();
  await expect(page).toHaveURL(/\/swarm$/);
  await expect(page.getByRole("heading", { name: "Swarm Launcher" })).toBeVisible();
  // Desktop nav carries it too.
  await expect(page.getByRole("link", { name: "Swarm Launcher" }).first()).toBeVisible();

  // Overview matrix (PRJ-989): who has tickets where, before clicking.
  // Exact heading role avoids matching the loading copy that also contains
  // "Who has tickets where"; then wait for the matrix cell itself (PRJ-1831).
  await expect(page.getByRole("heading", { name: "Who has tickets where", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Webapps 3" })).toBeVisible();
  const ledgerCell = page.getByRole("button", { name: /Claude on Ledger: 2 assigned, 1 claimed/ }).first();
  await expect(ledgerCell).toBeVisible();
  await ledgerCell.click();
  await expect(page).toHaveURL(/project=ledger&agent=claude/);
  expect(calls).toContain("GET /api/swarm/overview");

  await page.getByRole("button", { name: "Start Turtwig (Muse)", exact: true }).click();
  await expect(page.getByText("Fixture native ticket")).toBeVisible();
  await expect(page.getByText("Unblocks 1")).toBeVisible();
  await expect(page.getByLabel(/Start prompt for Turtwig/)).toHaveValue(/Turtwig \(Muse\)/);

  // Any agent can take the queue: switch to Dot, prompt refetches for Dot.
  await page.getByRole("button", { name: "Start Dot (GPT)" }).click();
  await expect(page.getByLabel(/Start prompt for Dot/)).toHaveValue(/Dot \(GPT\)/);
  expect(calls).toContain("GET /api/swarm/projects");
  expect(calls).toContain("GET /api/swarm?project=ledger&agent=muse");
  expect(calls).toContain("GET /api/swarm?project=ledger&agent=dot");

  await page.getByRole("button", { name: /Copy start prompt/ }).click();
  await expect(page.getByRole("button", { name: /Copied/ })).toBeVisible();
  const clipboard = await page.evaluate(() => navigator.clipboard.readText());
  expect(clipboard).toContain("Dot (GPT)");
  // Copying claims nothing: no write call was made at all.
  expect(calls.every((call) => call.startsWith("GET "))).toBe(true);
  await expectNoOverflow(page);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/swarm?project=ledger&agent=dot");
  await expect(page.getByRole("heading", { name: "Swarm Launcher" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Who has tickets where", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Webapps 3" })).toBeVisible();
  await expect(page.getByText("Fixture native ticket")).toBeVisible();
  await expectNoOverflow(page);
});

test("swarm assignment: filter unassigned, select, assign, undo (PRJ-991)", async ({ page }) => {
  const calls: string[] = [];
  const posts: unknown[] = [];
  await page.route("**/api/**", (route) => {
    const url = new URL(route.request().url());
    calls.push(`${route.request().method()} ${url.pathname}`);
    if (url.pathname === "/api/swarm/assign") {
      posts.push(JSON.parse(route.request().postData() ?? "{}"));
    }
    return fulfillApi(route);
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/swarm?project=ledger&agent=dot");
  await expect(page.getByText("Fixture unassigned ticket")).toBeVisible();
  await expect(page.getByText("1 unassigned ready")).toBeVisible();

  // Filter to unassigned, select all visible, assign to Dot from the sticky bar.
  await page.getByRole("button", { name: "Unassigned 1" }).click();
  await expect(page.getByText("Fixture native ticket")).toBeHidden();
  await page.getByRole("button", { name: "Select all visible" }).click();
  await page.getByRole("button", { name: /Assign 1 to Dot/ }).click();
  await expect(page.getByRole("button", { name: "Undo assignment" })).toBeVisible();
  expect(calls).toContain("POST /api/swarm/assign");
  expect(posts[0]).toEqual({
    project: "ledger",
    agent: "dot",
    ticketIds: ["projects:PRJ-621"],
  });

  // Undo re-POSTs the previous assignments.
  await page.getByRole("button", { name: "Undo assignment" }).click();
  await expect.poll(() => posts.length).toBe(2);
  expect(posts[1]).toEqual({
    project: "ledger",
    assignments: [{ id: "projects:PRJ-621", agent: null }],
  });
  await expectNoOverflow(page);
});
