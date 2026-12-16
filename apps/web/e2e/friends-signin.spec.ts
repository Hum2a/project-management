import { expect, test, type Page, type Route } from "@playwright/test";

// UI fixture for friends' sign-in. The private API is mocked at the network layer;
// apps/worker/test/private-friends.test.ts covers the same flows against Postgres.
type Call = { method: string; path: string; body: unknown };
const TOKEN = "AbCdEfGhIjKlMnOpQrStUvWxYzAbCdEf";

async function mockPrivate(page: Page, options: { signedIn?: boolean; methods?: object; site?: object } = {}) {
  const calls: Call[] = [];
  const state = { signedIn: options.signedIn ?? false, accounts: [] as { id: string; name: string; role: string }[] };
  await page.route("**/api/v2/**", async (route: Route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace("/api/v2/", "");
    const body = req.postData() ? JSON.parse(req.postData()!) : undefined;
    calls.push({ method: req.method(), path, body });
    const json = (data: unknown, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(data) });
    if (path === "auth/methods") return json(options.methods ?? { code: true, link: true, google: true });
    if (path === "auth/link" || path === "auth/code") return json({ ok: true });
    if (path === "auth/google") return json({ url: "https://accounts.google.com/o/oauth2/v2/auth?client_id=test" });
    if (path === "auth/magic") {
      if (body.token !== TOKEN) return json({ error: "unauthorized" }, 401);
      state.signedIn = true;
      return json({ ok: true });
    }
    if (!state.signedIn) return json({ error: "unauthorized" }, 401);
    if (path === "me") return json({ who: "friend", accounts: state.accounts, invitations: [] });
    if (path === "site") return json(options.site ?? { canCreate: state.accounts.length === 0, workspaces: 1, used: state.accounts.length, admin: false });
    if (path === "workspaces") {
      state.accounts.push({ id: "11111111-1111-4111-8111-111111111111", name: body.name, role: "owner" });
      return json({ account: state.accounts[0]!.id, space: "22222222-2222-4222-8222-222222222222" });
    }
    if (path.endsWith("/records") && req.method() === "POST") return json({ id: "p1" });
    if (path.endsWith("/account")) return json({ spaces: [{ id: "22222222-2222-4222-8222-222222222222", name: body?.space ?? "Projects", role: "admin" }], people: [], agents: [], keys: [], pending: [], members: [] });
    if (path.endsWith("/audit")) return json({ events: [] });
    if (path.endsWith("/records")) return json({ records: [], next: null });
    if (path === "auth/logout-all" || path === "auth/logout") { state.signedIn = false; return json({ ok: true }); }
    return json({ error: "not found" }, 404);
  });
  return calls;
}

test("offers a magic link, Google and the email code, and never says who is invited", async ({ page }) => {
  const calls = await mockPrivate(page);
  await page.goto("/spaces");
  await page.getByLabel("Invited email").fill("friend@example.com");
  await page.getByRole("button", { name: "Email me a sign-in link" }).click();
  await expect(page.getByRole("status")).toContainText("If friend@example.com is invited");
  expect(calls.find((c) => c.path === "auth/link")?.body).toEqual({ email: "friend@example.com", next: "/spaces" });

  await page.getByRole("button", { name: "Send code" }).click();
  await expect(page.getByLabel(/Eight-digit code for friend@example.com/)).toBeVisible();

  await page.route("https://accounts.google.com/**", (route) => route.fulfill({ body: "google" }));
  await page.getByRole("button", { name: "Continue with Google" }).click();
  await page.waitForURL(/accounts\.google\.com/);
  expect(calls.find((c) => c.path === "auth/google")?.body).toEqual({ next: "/spaces" });
});

test("shows only the code form when the owner path is the only method", async ({ page }) => {
  await mockPrivate(page, { methods: { code: true, link: false, google: false } });
  await page.goto("/spaces");
  await expect(page.getByLabel("Invited email")).toBeVisible();
  await expect(page.getByRole("button", { name: "Email me a sign-in link" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Continue with Google" })).toHaveCount(0);
  await page.goto("/spaces?signin=failed");
  await expect(page.getByRole("alert")).toContainText("did not complete");
});

test("spends a magic link only on Continue, strips it from the URL and onboards a workspace", async ({ page }) => {
  const calls = await mockPrivate(page);
  await page.goto(`/spaces#magic=${TOKEN}&next=${encodeURIComponent("/spaces?from=mail")}`);
  await expect(page.getByRole("heading", { name: "Finish signing in" })).toBeVisible();
  expect(page.url()).not.toContain(TOKEN);
  expect(calls.some((c) => c.path === "auth/magic")).toBe(false);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("heading", { name: "Create your workspace" })).toBeVisible();
  expect(new URL(page.url()).search).toBe("?from=mail");

  await page.getByLabel("Workspace name").fill("Friend studio");
  await page.getByLabel("First project").fill("Website relaunch");
  await page.getByRole("button", { name: "Create workspace and project" }).click();
  await expect(page.getByRole("combobox", { name: "Workspace", exact: true })).toHaveValue("11111111-1111-4111-8111-111111111111");
  expect(calls.find((c) => c.path === "workspaces")?.body).toEqual({ name: "Friend studio", space: "Projects" });
  expect(calls.find((c) => c.path.endsWith("/records") && c.method === "POST")?.body)
    .toEqual({ title: "Website relaunch", body: "Created with the workspace.", kind: "project" });
});

test("rejects a spent link with a clear message", async ({ page }) => {
  await mockPrivate(page);
  await page.goto(`/spaces#magic=${"Z".repeat(32)}`);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("alert")).toContainText("expired or was already used");
});

test("lets a collaborator without quota see a clear next step and sign out everywhere", async ({ page }) => {
  const calls = await mockPrivate(page, { signedIn: true, site: { canCreate: false, workspaces: 0, used: 0, admin: false } });
  await page.goto("/spaces");
  await expect(page.getByRole("status")).toContainText("Ask a workspace owner to invite this email address");
  await expect(page.getByRole("heading", { name: "Create your workspace" })).toHaveCount(0);
  await page.getByRole("button", { name: "Sign out everywhere" }).click();
  await expect(page.getByLabel("Invited email")).toBeVisible();
  expect(calls.some((c) => c.path === "auth/logout-all")).toBe(true);
});
