import { expect, test, type Page } from "@playwright/test";
import { fulfillApi } from "./api-fixture";

const ACCOUNT = { id: "00000000-0000-4000-8000-000000000001", name: "Projects", role: "owner" };

async function signedInOwner(page: Page) {
  const posts: { path: string; body: unknown }[] = [];
  await page.route("**/api/**", (route) => fulfillApi(route));
  await page.route("**/api/auth/me", (route) =>
    route.fulfill({
      json: {
        enabled: true,
        user: { id: "u1", email: "owner@example.test", name: "Owner" },
        account: ACCOUNT,
        accounts: [ACCOUNT],
        siteAdmin: true,
      },
    }),
  );
  await page.route("**/api/account", (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    return route.fulfill({ json: { members: [{ id: "u1", email: "owner@example.test", name: "Owner", role: "owner" }], invitations: [] } });
  });
  await page.route("**/api/account/audit", (route) => route.fulfill({ json: { entries: [] } }));
  await page.route("**/api/account/connections", (route) => route.fulfill({ json: { connections: [] } }));
  await page.route("**/api/account/tokens**", async (route) => {
    const url = new URL(route.request().url());
    const method = route.request().method();
    if (method !== "GET") posts.push({ path: url.pathname, body: route.request().postDataJSON() ?? null });
    if (url.pathname === "/api/account/tokens" && method === "GET") {
      return route.fulfill({
        json: {
          agents: ["muse", "tepig"],
          encryptionConfigured: true,
          tokens: [
            { id: "tok-copy", agent: "muse", label: "laptop", createdAt: "2026-12-17T00:00:00Z", createdBy: "owner@example.test", lastUsedAt: null, expiresAt: null, copyable: true },
            { id: "tok-legacy", agent: "tepig", createdAt: "2026-12-17T00:00:00Z", createdBy: "owner@example.test", lastUsedAt: null, expiresAt: null, copyable: false },
          ],
        },
      });
    }
    if (url.pathname === "/api/account/tokens" && method === "POST") {
      return route.fulfill({ status: 201, json: { id: "tok-new", agent: "tepig", token: "pmb_minted_e2e", copyable: true } });
    }
    if (url.pathname === "/api/account/tokens/tok-copy/reveal") {
      return route.fulfill({ json: { id: "tok-copy", agent: "muse", token: "pmb_copy_e2e" } });
    }
    if (url.pathname === "/api/account/tokens/tok-legacy/rotate") {
      return route.fulfill({ json: { id: "tok-legacy", agent: "tepig", token: "pmb_rotate_e2e", copyable: true } });
    }
    return route.fulfill({ json: { ok: true } });
  });
  return { posts };
}

test("owner can mint, copy, and rotate agent tokens from account settings", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const { posts } = await signedInOwner(page);
  await page.goto("/settings/account");
  await expect(page.getByRole("heading", { name: "Agent tokens" })).toBeVisible();
  await expect(page.locator('select[aria-label="Agent"] option[value="tepig"]')).toHaveCount(1);
  await expect(page.getByText("Hash-only — rotate once to copy")).toBeVisible();

  await page.locator('select[name="agent"]').selectOption("tepig");
  await page.getByLabel("Optional label").fill("trial");
  await page.getByRole("button", { name: "Mint" }).click();
  await expect(page.getByText("pmb_minted_e2e")).toBeVisible();
  expect(posts).toContainEqual({ path: "/api/account/tokens", body: { agent: "tepig", label: "trial" } });

  await page.getByRole("listitem").filter({ hasText: "Turtwig (Muse)" }).getByRole("button", { name: "Copy" }).click();
  expect(posts.some((post) => post.path === "/api/account/tokens/tok-copy/reveal")).toBe(true);

  await page.getByRole("button", { name: "Rotate & copy" }).click();
  expect(posts.some((post) => post.path === "/api/account/tokens/tok-legacy/rotate")).toBe(true);
});
