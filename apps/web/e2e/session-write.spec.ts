import { expect, test, type Page } from "@playwright/test";
import { fulfillApi } from "./api-fixture";

interface SignedInProfile {
  email: string;
  name: string;
  role: "owner" | "admin" | "member";
  accountName?: string;
  siteAdmin?: boolean;
  sessionCookie?: string;
}

async function installSignedInApi(page: Page, profile: SignedInProfile, captureWrites = false) {
  const writes: { path: string; method: string; headers: Record<string, string>; body: unknown }[] = [];
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    if (path === "/api/openapi.json") return route.continue();
    const account = {
      id: "00000000-0000-4000-8000-000000000001",
      name: profile.accountName ?? "Projects",
      role: profile.role,
    };
    if (path === "/api/auth/me") {
      return route.fulfill({
        json: {
          enabled: true,
          user: { id: "u1", email: profile.email, name: profile.name },
          account,
          accounts: [account],
          siteAdmin: profile.siteAdmin ?? profile.role === "owner",
        },
      });
    }
    if (path === "/api/auth/logout") return route.fulfill({ json: { ok: true } });
    if (path === "/api/tickets" && request.method() === "POST") {
      if (captureWrites) {
        writes.push({
          path,
          method: request.method(),
          headers: request.headers(),
          body: request.postDataJSON(),
        });
      }
      return route.fulfill({ status: 201, json: { key: "PRJ-901", url: "http://127.0.0.1:4173/issues/PRJ-901" } });
    }
    if (path === "/api/tickets/PRJ-901" && request.method() === "PATCH") {
      if (captureWrites) {
        writes.push({
          path,
          method: request.method(),
          headers: request.headers(),
          body: request.postDataJSON(),
        });
      }
      return route.fulfill({ json: { ok: true } });
    }
    if (path === "/api/account" && request.method() === "GET") {
      return route.fulfill({
        json: {
          members: [{ id: "u1", email: profile.email, name: profile.name, role: profile.role }],
          invitations: [],
        },
      });
    }
    if (path === "/api/account/tokens" && request.method() === "GET") {
      return route.fulfill({ json: { agents: ["muse"], encryptionConfigured: true, tokens: [] } });
    }
    if (path === "/api/account/audit") return route.fulfill({ json: { entries: [] } });
    if (path === "/api/account/connections") return route.fulfill({ json: { connections: [] } });
    return fulfillApi(route);
  });
  if (profile.sessionCookie) {
    await page.context().addCookies([
      { name: "pm.session_token", value: profile.sessionCookie, url: "http://127.0.0.1:4173" },
    ]);
  }
  return { writes };
}

async function openNewTicketDialog(page: Page) {
  await expect(page.getByRole("button", { name: /Read-only/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Acting as Humza \(Human\)/ }).first()).toBeVisible();
  await page.getByRole("button", { name: "New ticket" }).click();
  const dialog = page.getByRole("dialog", { name: "New native ticket" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel("Board or GitHub token")).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Sign in to write" })).toHaveCount(0);
  await expect(dialog.getByText(/not signed in to write/i)).toHaveCount(0);
  return dialog;
}

async function createTicketInDialog(page: Page, dialog: ReturnType<Page["getByRole"]>, title: string) {
  await dialog.getByLabel("Title").fill(title);
  await dialog.getByRole("button", { name: /Ticket type: Choose a type/ }).click();
  await page.getByPlaceholder("Search types or categories…").fill("task");
  await page.getByRole("option", { name: "Task", exact: true }).click();
  await dialog.getByRole("button", { name: "Create ticket", exact: true }).click();
  await expect(page).toHaveURL(/\/issues\/PRJ-901$/);
}

for (const role of ["owner", "member"] as const) {
  test(`signed-in ${role} creates a ticket from the session without a token prompt (PRJ-1831)`, async ({ page }) => {
    const { writes } = await installSignedInApi(
      page,
      {
        email: `${role}@example.test`,
        name: role === "owner" ? "Owner" : "Member",
        role,
        sessionCookie: `fixture-${role}-session`,
      },
      true,
    );
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/issues");
    const dialog = await openNewTicketDialog(page);
    await createTicketInDialog(page, dialog, `Session ${role} ticket`);
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({
      path: "/api/tickets",
      method: "POST",
      body: { title: `Session ${role} ticket`, agent: "humza" },
    });
    expect(writes[0]?.headers.authorization).toBeUndefined();
    expect(writes[0]?.headers["x-agent"]).toBeUndefined();
    expect((writes[0]?.headers.cookie ?? "")).toContain(`pm.session_token=fixture-${role}-session`);
  });
}

test("member sees account membership but not owner/admin agent-token controls (PRJ-1831)", async ({ page }) => {
  await installSignedInApi(page, {
    email: "member@example.test",
    name: "Member",
    role: "member",
    accountName: "Shared account",
    sessionCookie: "fixture-member-session",
  });
  await page.goto("/settings/account");
  await expect(page.getByRole("heading", { name: "Account settings" })).toBeVisible();
  await expect(page.getByText("member@example.test", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Agent tokens" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Mint$/ })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Invite to this account" })).toHaveCount(0);

  await page.goto("/settings/mcp");
  await expect(page.getByText("Only the account owner can see or manage MCP keys.")).toBeVisible();

  // The member can still write through the signed-in session.
  await page.goto("/issues?source=projects");
  const dialog = await openNewTicketDialog(page);
  await dialog.getByRole("button", { name: "Cancel" }).click();
});

test("owner still sees agent-token controls while using session writes (PRJ-1831)", async ({ page }) => {
  await installSignedInApi(page, {
    email: "owner@example.test",
    name: "Owner",
    role: "owner",
    sessionCookie: "fixture-owner-session",
  });
  await page.goto("/settings/account");
  await expect(page.getByRole("heading", { name: "Agent tokens" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Mint$/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /Read-only/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Acting as Humza \(Human\)/ }).first()).toBeVisible();
});

test("the header chip shows the signed-in session first and keeps an agent token optional (PRJ-1831)", async ({ page }) => {
  await installSignedInApi(page, {
    email: "member@example.test",
    name: "Member",
    role: "member",
    sessionCookie: "fixture-chip-session",
  });
  await page.goto("/issues");
  await page.getByRole("button", { name: /Acting as Humza \(Human\)/ }).first().click();
  const dialog = page.getByRole("dialog", { name: "Signed in to write" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText(/Signed in as member@example.test in Projects/)).toBeVisible();
  await expect(dialog.getByText(/Writes use your account session as Humza \(Human\)/)).toBeVisible();
  await expect(dialog.getByLabel("Board or GitHub token")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Use an agent token instead" }).click();
  await expect(dialog.getByLabel("Agent token (optional)")).toBeVisible();
  await dialog.getByRole("button", { name: "Close" }).click();
  const storage = await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }));
  expect(storage).not.toContain("pm-agent-token");
});

test("mobile signed-in member writes from the session without a token prompt or overflow (PRJ-1831)", async ({ page }) => {
  const { writes } = await installSignedInApi(
    page,
    {
      email: "member@example.test",
      name: "Member",
      role: "member",
      sessionCookie: "fixture-mobile-session",
    },
    true,
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/issues");
  await expect(page.getByTestId("shell")).toHaveAttribute("data-layout", "mobile");
  await expect(page.getByRole("button", { name: /Read-only/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Acting as Humza \(Human\)/ }).first()).toBeVisible();
  await page.getByRole("button", { name: "New ticket" }).click();
  const dialog = page.getByRole("dialog", { name: "New native ticket" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel("Board or GitHub token")).toHaveCount(0);
  await dialog.getByLabel("Title").fill("Mobile session ticket");
  await dialog.getByRole("button", { name: /Ticket type: Choose a type/ }).click();
  await page.getByPlaceholder("Search types or categories…").fill("task");
  await page.getByRole("option", { name: "Task", exact: true }).click();
  await dialog.getByRole("button", { name: "Create ticket", exact: true }).click();
  await expect(page).toHaveURL(/\/issues\/PRJ-901$/);
  expect(writes).toHaveLength(1);
  expect(writes[0]?.headers.authorization).toBeUndefined();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});

test("API Explorer uses the signed-in session for writes without copying agent credentials (PRJ-1831)", async ({ page }) => {
  const { writes } = await installSignedInApi(
    page,
    {
      email: "member@example.test",
      name: "Member",
      role: "member",
      sessionCookie: "fixture-explorer-session",
    },
    true,
  );
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/api-docs");
  await expect(page.getByRole("button", { name: "Use browser sign-in" })).toBeVisible();
  await expect(page.getByRole("radio", { name: "Your browser sign-in" })).toBeChecked();
  await expect(page.getByText(/Cookie: signed-in account session \(same-origin\)/).first()).toBeVisible();

  await page.getByLabel("Search endpoints").fill("Create a native PRJ-* ticket");
  await page.getByRole("button", { name: "Try POST /api/tickets", exact: true }).click();
  const form = page.getByRole("form", { name: "Try POST /api/tickets" });
  await expect(form.getByText(/This endpoint needs a signed-in account session/)).toHaveCount(0);
  await expect(form.getByText(/Cookie: signed-in account session/).first()).toBeVisible();
  await form.getByRole("button", { name: "Send POST" }).click();
  const dialog = page.getByRole("dialog", { name: "Send POST request?" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Send POST" }).click();
  await expect(form.getByText("201")).toBeVisible();
  expect(writes).toHaveLength(1);
  expect(writes[0]?.headers.authorization).toBeUndefined();
  expect(writes[0]?.headers["x-agent"]).toBeUndefined();
  expect(writes[0]?.headers.cookie ?? "").toContain("pm.session_token=fixture-explorer-session");
  // No agent credential was copied into the explorer or stored.
  const storage = await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }));
  expect(storage).not.toContain("pm-agent-token");
  expect(await page.evaluate(() => document.body.innerText)).not.toContain("pm-agent-token");
});

test("API Explorer keeps admin endpoints owner-gated for signed-in members (PRJ-1831)", async ({ page }) => {
  await installSignedInApi(page, {
    email: "member@example.test",
    name: "Member",
    role: "member",
    sessionCookie: "fixture-member-session",
  });
  await page.goto("/api-docs");
  await page.getByLabel("Search endpoints").fill("/api/sync/receipts");
  await page.getByRole("button", { name: "Try GET /api/sync/receipts", exact: true }).click();
  const form = page.getByRole("form", { name: "Try GET /api/sync/receipts" });
  await expect(form.getByText(/This admin endpoint needs the site owner's signed-in session or an admin token/)).toBeVisible();
});
