import { expect, test, type Page } from "@playwright/test";
import { fulfillApi } from "./api-fixture";

const row = (agentKey: string, done: number) => ({
  agentKey,
  done,
  inProgress: 1,
  inReview: 0,
  wip: 1,
  canceled: 0,
  thisWeek: 1,
  lastWeek: 0,
  medianCycleMs: 3_600_000,
  medianLeadMs: 7_200_000,
  prsOpened: 0,
  prsMerged: 0,
});

async function installApi(page: Page) {
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/agents") {
      return route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({
          agents: [row("muse", 50), row("grok", 40), row("persona-bot", 10), row("dot", 5), row("claude", 3)],
          bySource: [],
        }),
      });
    }
    return fulfillApi(route);
  });
}

test("agents page groups by product then nickname, search by either (PRJ-707)", async ({ page }) => {
  await installApi(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/agents");
  await expect(page.getByText("Grokbot · 2 agents")).toBeVisible();
  await expect(page.getByText("Muse · 1 agent")).toBeVisible();
  await expect(page.getByRole("link", { name: /Turtwig \(Muse\)/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /Mudkip \(Grokbot\)/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /Persona Bot \(Grokbot\)/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /Dot \(GPT\)/ })).toBeVisible();

  // Search by nickname, then by product.
  await page.getByLabel("Filter agents").fill("turtwig");
  await expect(page.getByRole("link", { name: /Turtwig \(Muse\)/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /Mudkip \(Grokbot\)/ })).toHaveCount(0);
  await page.getByLabel("Filter agents").fill("grokbot");
  await expect(page.getByRole("link", { name: /Mudkip \(Grokbot\)/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /Persona Bot \(Grokbot\)/ })).toBeVisible();
  await page.getByLabel("Filter agents").fill("");

  // Product filter.
  await page.getByLabel("Filter by product").selectOption("GPT");
  await expect(page.getByRole("link", { name: /Dot \(GPT\)/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /Turtwig \(Muse\)/ })).toHaveCount(0);

  // Mobile: grouped headings, no overflow.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/agents");
  await expect(page.getByRole("heading", { name: "Grokbot" })).toBeVisible();
  await expect(page.getByText("Turtwig (Muse)")).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
});

test("board author picker groups agents under product optgroups (PRJ-707)", async ({ page }) => {
  await installApi(page);
  await page.goto("/board");
  const author = page.getByLabel("Author");
  await expect(author.locator('optgroup[label="Grokbot"] option[value="grok"]')).toHaveText("Mudkip (Grokbot)");
  await expect(author.locator('optgroup[label="Muse"] option[value="muse"]')).toHaveText("Turtwig (Muse)");
  await author.selectOption("persona-bot");
  await expect(page).toHaveURL(/author=persona-bot/);
});
