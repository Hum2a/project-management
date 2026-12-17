import { readFile } from "node:fs/promises";
import { expect, test, type Page, type Route } from "@playwright/test";
import { fulfillApi } from "./api-fixture";

const messages = [
  {
    id: "m1",
    type: "log",
    from: "muse",
    to: "grok",
    channel: "grok-bot-direct",
    kind: "log",
    message: "Alpha\n**not bold**\n<script>not html</script>",
    ticket: null,
    chainId: "chain-1",
    parentId: null,
    depth: 0,
    createdAt: "2026-12-14T09:00:00.000Z",
    read: false,
  },
  {
    id: "p1",
    type: "ping",
    from: "muse",
    to: "humza",
    channel: "ping",
    kind: "question",
    message: "Which layout for PRJ-615?",
    ticket: "PRJ-615",
    chainId: "chain-2",
    parentId: null,
    depth: 0,
    createdAt: "2026-12-14T10:00:00.000Z",
    read: false,
  },
  {
    id: "m2",
    type: "log",
    from: "grok",
    to: "muse",
    channel: "direct",
    kind: "log",
    message: "Beta reply",
    ticket: null,
    chainId: "chain-1",
    parentId: "m1",
    depth: 1,
    createdAt: "2026-12-14T12:00:00.000Z",
    read: false,
  },
  {
    id: "p2",
    type: "ping",
    from: "dot",
    to: "muse",
    channel: "ping",
    kind: "blocked",
    message: "Blocked on ADE-66",
    ticket: "linear:ADE-66",
    chainId: "chain-3",
    parentId: null,
    depth: 0,
    createdAt: "2026-12-15T11:00:00.000Z",
    read: true,
  },
];

function json(route: Route, body: unknown) {
  return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
}

async function setupDialog(page: Page, dialogCalls: string[]) {
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/api/dialog") {
      dialogCalls.push(url.search);
      return json(route, { messages, next: null });
    }
    return fulfillApi(route);
  });
}

test("dialog searches, filters, groups, switches timeline and exports plain text", async ({ page }) => {
  const dialogCalls: string[] = [];
  await setupDialog(page, dialogCalls);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/dialog");
  await expect(page.getByRole("heading", { name: "Dialog" })).toBeVisible();
  await expect(page.getByTestId("dialog-body")).toHaveCount(4);
  expect(dialogCalls[0]).toContain("limit=100");

  // Plain text stays plain text, even with markdown-ish characters and angle brackets.
  const firstBody = page.getByTestId("dialog-body").filter({ hasText: "**not bold**" });
  await expect(firstBody).toBeVisible();
  await expect(firstBody.locator("strong")).toHaveCount(0);
  await expect(firstBody.locator("script")).toHaveCount(0);

  // Search + active chip + clear.
  await page.getByLabel("Search dialog").fill("alpha");
  await expect(page.getByText("Which layout for PRJ-615?")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Remove Search filter" })).toBeVisible();
  await page.getByRole("button", { name: "Remove Search filter" }).click();
  await expect(page.getByText("Which layout for PRJ-615?")).toBeVisible();

  // Kind / read / ticket / channel filters combine in the URL.
  await page.getByLabel("Dialog kind").selectOption("blocked");
  await expect(page.getByText("Blocked on ADE-66")).toBeVisible();
  await expect(page.getByText("Which layout for PRJ-615?")).toHaveCount(0);
  await expect(page).toHaveURL(/kind=blocked/);
  await page.getByRole("button", { name: "Clear filters" }).first().click();
  await expect(page).not.toHaveURL(/kind=blocked/);

  await page.getByLabel("Dialog read").selectOption("unread");
  await expect(page.getByText("Which layout for PRJ-615?")).toBeVisible();
  await expect(page.getByText("Blocked on ADE-66")).toHaveCount(0);
  await page.getByRole("button", { name: "Clear filters" }).first().click();
  await expect(page).not.toHaveURL(/read=unread/);

  await page.getByLabel("Dialog ticket").fill("PRJ-615");
  // Assert both the result count and content in the same retry while filters settle.
  await expect(page.getByTestId("dialog-body")).toHaveText(["Which layout for PRJ-615?"]);
  await page.getByRole("button", { name: "Clear filters" }).first().click();
  await expect(page.getByLabel("Dialog ticket")).toHaveValue("");

  await page.getByLabel("Dialog channel").selectOption("ping");
  await expect(page.getByTestId("dialog-body")).toHaveCount(2);
  await expect(page.getByText("Alpha", { exact: false })).toHaveCount(0);
  await page.getByRole("button", { name: "Clear filters" }).first().click();
  await expect(page).not.toHaveURL(/channel=ping/);

  // Pair filter and API query stay in the URL.
  await page.getByLabel("Dialog agent").selectOption("muse");
  await page.getByLabel("Pair with").selectOption("grok");
  await expect(page).toHaveURL(/agent=muse/);
  await expect(page).toHaveURL(/with=grok/);
  await expect(page.getByTestId("dialog-body")).toHaveCount(2);
  await expect(page.getByText("Which layout for PRJ-615?")).toHaveCount(0);
  await page.getByRole("button", { name: "Clear filters" }).first().click();
  await expect(page.getByTestId("dialog-body")).toHaveCount(4);

  // Threads collapse and expand.
  await page.getByRole("button", { name: "Collapse all" }).click();
  await expect(page.getByTestId("dialog-body")).toHaveCount(0);
  await page.getByRole("button", { name: "Expand all" }).click();
  await expect(page.getByTestId("dialog-body")).toHaveCount(4);

  // Timeline view groups by UK day and keeps threads together in order.
  await page.getByRole("button", { name: "Timeline" }).click();
  await expect(page).toHaveURL(/view=timeline/);
  await expect(page.getByRole("heading", { name: /14 Dec 2026/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: /15 Dec 2026/ })).toBeVisible();
  await expect(page.getByTestId("dialog-body")).toHaveCount(4);

  // Export downloads the filtered plain-text transcript.
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export .txt" }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe("dialog.txt");
  const path = await download.path();
  expect(path).toBeTruthy();
  const text = await readFile(path!, "utf8");
  expect(text).toContain("Which layout for PRJ-615?");
  expect(text).toContain("Blocked on ADE-66");
  expect(text).toContain("grok-bot-direct");

  // Mobile stays in frame.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/dialog?view=timeline");
  await expect(page.getByRole("heading", { name: "Dialog" })).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
