import { expect, test } from "@playwright/test";
import { fulfillApi } from "./api-fixture";

const ACCOUNT = { id: "00000000-0000-4000-8000-000000000001", name: "Projects", role: "owner" };

test("owner can find, copy and issue MCP keys from Settings", async ({ page, context }, testInfo) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const posts: { path: string; method: string; body: unknown }[] = [];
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
  await page.route("**/api/account/mcp-credentials**", async (route) => {
    const url = new URL(route.request().url());
    const method = route.request().method();
    if (method !== "GET") posts.push({ path: url.pathname, method, body: route.request().postDataJSON() ?? null });
    if (url.pathname === "/api/account/mcp-credentials" && method === "GET") {
      return route.fulfill({
        json: {
          enabled: true,
          endpoint: "/api/mcp",
          agents: ["muse", "tepig", "grok", "slopbot"],
          encryptionConfigured: true,
          projects: [
            { id: "p-one", name: "Postmark Valley" },
            { id: "p-two", name: "Take Your Day" },
          ],
          credentials: [
            {
              id: "cred-1", source: "account", agent: "muse", label: "laptop",
              projects: [{ id: "p-one", name: "Postmark Valley" }], status: "active",
              createdAt: "2026-12-20T00:00:00Z", createdBy: "owner@example.test",
              lastUsedAt: null, expiresAt: null, copyable: true, capabilities: ["read", "write", "admin", "super_admin"],
            },
            {
              id: "cred-grok", source: "account", agent: "grok", label: null,
              projects: [{ id: "p-one", name: "Postmark Valley" }], status: "active",
              createdAt: "2026-12-20T00:00:00Z", createdBy: "owner@example.test",
              lastUsedAt: null, expiresAt: "2027-01-01T00:00:00Z", copyable: true, capabilities: ["read"],
            },
            {
              id: "legacy:slopbot:0", source: "operator", agent: "slopbot", label: null,
              projects: [{ id: "p-two", name: "Take Your Day" }], status: "active",
              createdAt: null, createdBy: null, lastUsedAt: null, expiresAt: null, copyable: false,
            },
          ],
        },
      });
    }
    if (url.pathname === "/api/account/mcp-credentials" && method === "POST") {
      return route.fulfill({ status: 201, json: { id: "cred-2", agent: "tepig", token: "pm_mcp_issued_e2e", copyable: true } });
    }
    if (url.pathname === "/api/account/mcp-credentials/grant-all-access") {
      return route.fulfill({ json: { product: "Grokbot", updated: [{ id: "cred-grok", agent: "grok" }], converted: [{ id: "cred-slop", agent: "slopbot", token: "pm_mcp_converted_e2e" }] } });
    }
    if (url.pathname === "/api/account/mcp-credentials/cred-1/reveal") {
      return route.fulfill({ json: { id: "cred-1", agent: "muse", token: "pm_mcp_existing_e2e" } });
    }
    return route.fulfill({ json: { ok: true } });
  });

  const nativeDialogs: string[] = [];
  page.on("dialog", (dialog) => {
    nativeDialogs.push(dialog.message());
    void dialog.dismiss();
  });

  await page.goto("/settings/mcp");
  await expect(page.getByRole("heading", { name: "MCP keys" })).toBeVisible();
  await expect(page.getByText(/stored as a hash only, so the existing key cannot be copied or edited/i)).toBeVisible();
  await expect(page.getByRole("button", { name: /grant all access to all grokbot keys/i })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("mcp-keys.png"), fullPage: true });

  await page.getByRole("button", { name: /^copy key$/i }).first().click();
  expect(posts.some((post) => post.path === "/api/account/mcp-credentials/cred-1/reveal")).toBe(true);

  await page.getByRole("button", { name: /grant all access to all grokbot keys/i }).click();
  const grantDialog = page.getByRole("dialog", { name: "Grant all access?" });
  await expect(grantDialog).toBeVisible();
  await grantDialog.getByRole("button", { name: "Cancel" }).click();
  await expect(grantDialog).toBeHidden();
  expect(posts.some((post) => post.path === "/api/account/mcp-credentials/grant-all-access")).toBe(false);
  await page.getByRole("button", { name: /grant all access to all grokbot keys/i }).click();
  await expect(grantDialog).toBeVisible();
  await grantDialog.getByRole("button", { name: "Grant all access" }).click();
  await expect(page.getByText("pm_mcp_converted_e2e")).toBeVisible();
  expect(posts).toContainEqual({
    path: "/api/account/mcp-credentials/grant-all-access", method: "POST", body: { product: "Grokbot" },
  });
  await page.screenshot({ path: testInfo.outputPath("mcp-keys-all-access.png"), fullPage: true });

  await page.locator('select[aria-label="Agent"]').selectOption("tepig");
  await page.getByLabel(/take your day/i).first().check();
  await page.getByRole("button", { name: /issue key & copy/i }).click();
  await expect(page.getByText("pm_mcp_issued_e2e")).toBeVisible();
  expect(posts).toContainEqual({
    path: "/api/account/mcp-credentials", method: "POST",
    body: { agent: "tepig", projectIds: ["p-two"], capabilities: ["read", "write", "admin", "super_admin"] },
  });

  // Revoking also uses the modal: Cancel sends nothing, Confirm deletes.
  const museKey = page.getByRole("listitem").filter({ hasText: "laptop" }).first();
  await museKey.getByRole("button", { name: "Revoke" }).click();
  const revokeDialog = page.getByRole("dialog", { name: "Revoke MCP key?" });
  await expect(revokeDialog).toBeVisible();
  await revokeDialog.getByRole("button", { name: "Cancel" }).click();
  await expect(revokeDialog).toBeHidden();
  expect(posts.some((post) => post.method === "DELETE" && post.path === "/api/account/mcp-credentials/cred-1")).toBe(false);
  await museKey.getByRole("button", { name: "Revoke" }).click();
  await revokeDialog.getByRole("button", { name: "Revoke key" }).click();
  await expect.poll(() => posts.some((post) => post.method === "DELETE" && post.path === "/api/account/mcp-credentials/cred-1")).toBe(true);
  expect(nativeDialogs).toEqual([]);
});
