import { expect, test, type Page, type Route } from "@playwright/test";
import { deskBody, fulfillApi } from "./api-fixture";

const blockerPing = {
  id: "ping-blocker-1",
  from: "muse",
  to: "humza",
  kind: "blocked",
  priority: "normal",
  message: "Your ticket linear:ADE-66 is blocking 1 open ticket: linear:ADE-70. Unblocking it clears work for others.",
  ticket: "linear:ADE-66",
  depth: 0,
  createdAt: "2026-12-16T09:07:44.000Z",
  expiresAt: "2026-12-23T09:07:44.000Z",
  read: false,
  readAt: null,
  autoSource: "blocker",
};

const questionPing = {
  id: "ping-q-1",
  from: "dot",
  to: "humza",
  kind: "question",
  priority: "high",
  message: "Which layout do you want for PRJ-615?",
  ticket: "PRJ-615",
  depth: 0,
  createdAt: "2026-12-16T10:00:00.000Z",
  expiresAt: "2026-12-23T10:00:00.000Z",
  read: false,
  readAt: null,
  autoSource: null,
};

const ade66 = {
  identifier: "ADE-66",
  displayId: "linear:ADE-66",
  sourceKind: "linear",
  title: "Signed mobile release pipeline to TestFlight and Play internal testing",
  stateName: "Backlog",
  agentKey: "humza",
  projectName: "freeparkingfinder",
  priority: 2,
  blocked: true,
  url: "https://linear.app/mudkips-army/issue/ADE-66/signed-mobile-release-pipeline",
  description: "Builds must be signed and uploaded without anyone pasting keys into chat.",
  relations: [
    { role: "blocks", otherIdentifier: "linear:ADE-70", otherTitle: "Device testing via TestFlight and Play closed testing" },
    { role: "blocked-by", otherIdentifier: "linear:ADE-55", otherTitle: "Apple Developer and Google Play Console accounts (cost money)" },
  ],
};

function json(route: Route, body: unknown, status = 200) {
  return route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
}

async function installQolApi(page: Page, calls: { path: string; body: unknown }[]) {
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    if (route.request().method() === "POST" || route.request().method() === "PATCH") {
      calls.push({ path, body: route.request().postDataJSON() });
      if (path === "/api/tickets") return json(route, { key: "PRJ-999", url: "https://projects.humza.website/issues/PRJ-999" }, 201);
      if (path.endsWith("/convert")) return json(route, { convertedTicketKey: "PRJ-999", ticket: { key: "PRJ-999" } }, 201);
      if (path.endsWith("/state")) return json(route, { ok: true, updated: 1 });
      return json(route, { ok: true });
    }
    if (path === "/api/pings") return json(route, { pings: [questionPing, blockerPing], unreadCount: 2 });
    // Context endpoint does not serve Linear keys yet: exercise the fallback.
    if (path === "/api/tickets/ADE-66/context") return json(route, { error: "not found" }, 404);
    if (path === "/api/issues/ADE-66") return json(route, ade66);
    if (path === "/api/desk") {
      return json(route, {
        ...deskBody,
        counts: { ...deskBody.counts, inbox: 3, unreadPings: 2, unreadBoard: 1 },
        inbox: [
          {
            id: "ping:ping-blocker-1", channel: "ping", title: "blocked from muse",
            body: blockerPing.message, from: "muse", createdAt: blockerPing.createdAt,
            unread: true, ticketRef: "linear:ADE-66", projectName: null,
            href: "/issues/linear%3AADE-66", pingId: "ping-blocker-1", boardId: null,
          },
          ...deskBody.inbox,
        ],
      });
    }
    if (path === "/api/board") {
      return json(route, {
        posts: [
          {
            id: "post-qol-1", author: "dot", kind: "needs-help",
            title: "Need a call on linear:ADE-66 signing",
            body: "Blocked on **ADE-66** — see linear:ADE-70 downstream.",
            links: ["linear:ADE-66"], audience: ["humza"],
            createdAt: "2026-12-16T11:00:00.000Z", expiresAt: null, read: false, readAt: null,
          },
          {
            id: "post-qol-2", author: "grok", kind: "update", title: "Morning note",
            body: "All green.", links: [], audience: "all",
            createdAt: "2026-12-16T08:00:00.000Z", expiresAt: null, read: true, readAt: "2026-12-16T08:30:00.000Z",
          },
        ],
      });
    }
    return fulfillApi(route);
  });
}

async function signIn(page: Page) {
  await page.getByRole("button", { name: /Read-only/ }).first().click();
  await page.getByLabel("Board or GitHub token").fill("fixture-token");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("button", { name: /Acting as muse/ })).toBeVisible();
}

async function expectNoOverflow(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
}

test("pings group auto blockers, normalise linear refs and show ticket context (PRJ-701)", async ({ page }) => {
  const calls: { path: string; body: unknown }[] = [];
  await installQolApi(page, calls);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/pings?agent=humza");
  await expect(page.getByRole("heading", { name: "Pings" })).toBeVisible();
  await expect(page.getByText("1 automatic blocker ping")).toBeVisible();
  await expect(page.getByText(/holding up 1 downstream ticket/)).toBeVisible();
  // Unread badge in nav.
  await expect(page.getByLabel("3 unread").first()).toBeVisible();

  await page.getByRole("button", { name: /automatic blocker ping/ }).click();
  await expect(page.getByText("ADE-66 is blocking 1 ticket: ADE-70")).toBeVisible();
  const chip = page.getByRole("link", { name: "ADE-66", exact: true }).first();
  await expect(chip).toHaveAttribute("href", "/issues/ADE-66");

  await page.getByRole("button", { name: "Detail + actions" }).last().click();
  await expect(page.getByText("Signed mobile release pipeline to TestFlight and Play internal testing")).toBeVisible();
  await expect(page.getByText("Device testing via TestFlight and Play closed testing")).toBeVisible();
  await expect(page.getByText(/Unblocking ADE-66 clears 1 downstream ticket: ADE-70/)).toBeVisible();
  await expect(page.getByRole("link", { name: "Linear", exact: true }).first()).toHaveAttribute("href", /linear\.app\/mudkips-army\/issue\/ADE-66/);
  await expectNoOverflow(page);

  // Search narrows to the question ping.
  await page.getByLabel("Search pings").fill("layout");
  await expect(page.getByText("Which layout do you want for PRJ-615?")).toBeVisible();
  await expect(page.getByText("1 automatic blocker ping")).toHaveCount(0);
});

test("inbox groups blockers and one-tap decision replies on the ticket (PRJ-702)", async ({ page }) => {
  const calls: { path: string; body: unknown }[] = [];
  await installQolApi(page, calls);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/inbox");
  await expect(page.getByRole("heading", { name: "Needs Humza" })).toBeVisible();
  await expect(page.getByText("1 automatic blocker ping")).toBeVisible();
  await expect(page.getByText("Which layout do you want?")).toBeVisible();

  await signIn(page);
  await page.getByRole("button", { name: "Detail + actions" }).first().click();
  await expect(page.getByRole("button", { name: "Approve", exact: true }).first()).toBeVisible();
  await page.getByRole("button", { name: "Use your default" }).first().click();
  await expect.poll(() => calls.map((call) => call.path)).toEqual([
    "/api/tickets/PRJ-615/comments",
    "/api/pings/read",
  ]);
  expect(calls[0]?.body).toEqual({ body: "Use your recommended default and keep moving — no need to wait on me." });

  // Keyboard: j then e expands the next card.
  await page.keyboard.press("j");
  await page.keyboard.press("e");
  await expectNoOverflow(page);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/inbox");
  await expect(page.getByRole("heading", { name: "Needs Humza" })).toBeVisible();
  await expectNoOverflow(page);
});

test("board search, normalised chips, mark all read and convert (PRJ-703)", async ({ page }) => {
  const calls: { path: string; body: unknown }[] = [];
  await installQolApi(page, calls);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/board?agent=humza");
  await expect(page.getByRole("heading", { name: "Board", exact: true })).toBeVisible();
  await expect(page.getByText("Need a call on linear:ADE-66 signing")).toBeVisible();
  await expect(page.getByRole("link", { name: "ADE-66", exact: true }).first()).toHaveAttribute("href", "/issues/ADE-66");

  await page.getByLabel("Search board").fill("morning");
  await expect(page.getByText("Morning note")).toBeVisible();
  await expect(page.getByText("Need a call on linear:ADE-66 signing")).toHaveCount(0);
  await page.getByLabel("Search board").fill("");

  await signIn(page);
  // Signed in as muse, viewer humza: mark-all stays disabled with a reason.
  await expect(page.getByRole("button", { name: "Mark all read" })).toBeDisabled();
  await page.getByLabel("For you").selectOption("muse");
  await page.getByRole("button", { name: "Detail + actions" }).first().click();
  await expect(page.getByText("Signed mobile release pipeline to TestFlight and Play internal testing")).toBeVisible();
  await page.getByRole("button", { name: "Convert to ticket" }).click();
  await expect.poll(() => calls.some((call) => call.path === "/api/board/post-qol-1/convert")).toBe(true);
  await expect(page.getByRole("link", { name: "Open PRJ-999" })).toBeVisible();
  await expectNoOverflow(page);
});
