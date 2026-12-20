import { expect, test, type Page } from "@playwright/test";

// The e2e Worker runs with sign-in off. These tests mock the sign-in API to
// check the browser side of sign-in being on.
const TOKEN = "abcdefghijklmnopqrstuvwxyzABCDEF";
const ACCOUNT = { id: "00000000-0000-4000-8000-000000000001", name: "Projects", role: "owner" };

async function signedOut(page: Page) {
  let signedIn = false;
  const posts: { path: string; body: unknown }[] = [];
  await page.route("**/api/auth/**", async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    if (route.request().method() === "POST") posts.push({ path, body: route.request().postDataJSON() });
    if (path === "/api/auth/me") {
      return signedIn
        ? route.fulfill({ json: { enabled: true, user: { id: "u1", email: "owner@example.test", name: "" }, account: ACCOUNT, accounts: [ACCOUNT], siteAdmin: true } })
        : route.fulfill({ status: 401, json: { error: "sign in required" } });
    }
    if (path === "/api/auth/methods") return route.fulfill({ json: { enabled: true, methods: { link: true, google: true } } });
    if (path === "/api/auth/link") return route.fulfill({ json: { ok: true } });
    if (path === "/api/auth/magic" || path === "/api/auth/code") {
      signedIn = true;
      return route.fulfill({ json: { ok: true } });
    }
    if (path === "/api/auth/logout") {
      signedIn = false;
      return route.fulfill({ json: { ok: true } });
    }
    return route.fulfill({ status: 404, json: { error: "not found" } });
  });
  return { posts };
}

test("signed-out visitors land on /login and keep where they were going", async ({ page }) => {
  await signedOut(page);
  await page.goto("/projects?sort=name");
  await expect(page).toHaveURL(/\/login\?next=%2Fprojects%3Fsort%3Dname$/);
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Continue with Google" })).toBeVisible();

  await page.goto("/");
  await expect(page).toHaveURL(/\/login$/);
});

test("an email link signs in only after Continue, then opens the page asked for", async ({ page }) => {
  const { posts } = await signedOut(page);
  await page.goto("/login?next=%2Fprojects");
  await page.getByLabel("Email").fill("owner@example.test");
  await page.getByRole("button", { name: "Email me a sign-in link and code" }).click();
  await expect(page.getByRole("status")).toContainText("owner@example.test");
  expect(posts).toContainEqual({ path: "/api/auth/link", body: { email: "owner@example.test", next: "/projects" } });

  await page.goto(`/login#magic=${TOKEN}&next=%2Fprojects`);
  // The token leaves the address bar before anything is sent.
  await expect(page).toHaveURL(/\/login$/);
  expect(posts.some((post) => post.path === "/api/auth/magic")).toBe(false);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page).toHaveURL(/\/projects$/);
  expect(posts).toContainEqual({ path: "/api/auth/magic", body: { token: TOKEN } });

  await page.getByRole("button", { name: "Account: Projects" }).click();
  await page.getByRole("menuitem", { name: "Sign out", exact: true }).click();
  await expect(page).toHaveURL(/\/login/);
});

test("a 6-digit code emails signs in by typing or pasting it", async ({ page }) => {
  const { posts } = await signedOut(page);
  await page.goto("/login?next=%2Fprojects");
  await page.getByLabel("Email").fill("owner@example.test");
  await page.getByRole("button", { name: "Email me a sign-in link and code" }).click();
  await page.getByLabel("Sign-in code").fill("123 456");
  await page.getByRole("button", { name: "Sign in with code" }).click();
  await expect(page).toHaveURL(/\/projects$/);
  expect(posts).toContainEqual({ path: "/api/auth/code", body: { email: "owner@example.test", code: "123456" } });
});

test("a failed link shows an error and never sends anyone off-site", async ({ page }) => {
  await signedOut(page);
  await page.goto("/login?signin=failed&next=https%3A%2F%2Fevil.example");
  await expect(page.getByRole("alert")).toContainText("did not finish");
  await page.goto(`/login#magic=${TOKEN}&next=https%3A%2F%2Fevil.example`);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page).toHaveURL("http://127.0.0.1:4173/");
});
