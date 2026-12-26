import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { parseAst } from "vite";
import { enabled } from "../../worker/test/seeded-database";
import { seededReads } from "./seeded-reads";

// The local Playwright server runs the real Worker over db:seed. Include
// optional and disabled states explicitly so an unrelated 404 still fails.
const examples: Record<string, string> = {
  "agents/:key": "agents/muse",
  "projects/:id": "projects/sample:project:atlas",
  "issues/*": "issues/LAB-1",
  "documents/:id": "documents/qa-missing-document",
  "content/:id": "content/qa-missing-content",
  "content/library/:id": "content/library/ASSET-999999",
  "content/characters/:id": "content/characters/CHAR-999999",
  "content/library/:id/takes": "content/library/ASSET-999999/takes",
  "content/archive/:id": "content/archive/ASSET-999999",
  "digests/:week": "digests/2026-06-01",
  "recap/:year": "recap/2026",
  search: "search?q=projects",
  "*": "qa-missing-page",
};

type AstNode = { type?: string; [key: string]: unknown };

function walk(node: unknown, visit: (node: AstNode) => void) {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const item of node) walk(item, visit);
    return;
  }
  const ast = node as AstNode;
  if (typeof ast.type === "string") visit(ast);
  for (const value of Object.values(ast)) walk(value, visit);
}

function routeCases(code: string) {
  const app = parseAst(code, { lang: "tsx" } as never);
  const routes: string[] = [];
  walk(app, (node) => {
    if (node.type !== "JSXOpeningElement") return;
    const name = node.name as AstNode | undefined;
    if (name?.type !== "JSXIdentifier" || name.name !== "Route") return;
    for (const attr of (node.attributes as AstNode[]) ?? []) {
      if (attr.type !== "JSXAttribute") throw Error("Route spread needs explicit QA coverage");
      const attrName = (attr.name as AstNode | undefined)?.name;
      if (attrName === "index") routes.push("/");
      if (attrName !== "path") continue;
      const value = attr.value as AstNode | null;
      if (!value || value.type !== "Literal" || typeof value.value !== "string") {
        throw Error("Route needs a static test example");
      }
      const path = value.value;
      if (/[:*?]/.test(path) && !examples[path]) throw Error("Missing seeded example for " + path);
      routes.push("/" + (examples[path] ?? path));
    }
  });
  return routes;
}

const routes = routeCases(readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8"));
const exceptions: Record<string, string> = {
  "/digest": "POST /api/digest/preview 401", // Anonymous admin preview
  "/secrets": "GET /api/secrets?limit=200&offset=0 401", // Anonymous owner-only vault
  "/documents/qa-missing-document": "GET /api/documents/qa-missing-document 404", // No seeded documents
  "/content/qa-missing-content": "GET /api/content/qa-missing-content 404", // No seeded content items
  "/content/library/ASSET-999999": "GET /api/content/library/ASSET-999999 404", // No seeded library assets
  "/content/characters/CHAR-999999": "GET /api/content/characters/CHAR-999999 404", // No seeded character sheets
  "/content/library/ASSET-999999/takes": "GET /api/content/library/ASSET-999999/takes 404", // No seeded library assets
  "/content/archive/ASSET-999999": "GET /api/content/archive/ASSET-999999 404", // No finished work seeded
};

function observe(page: Page, route: string) {
  const errors: string[] = [];
  const responses: string[] = [];
  const reads = new Set<string>();
  page.on("pageerror", error => errors.push(error.message));
  page.on("requestfailed", req => {
    if (new URL(req.url()).pathname.startsWith("/api/")) errors.push(req.method() + " " + req.url() + " failed");
  });
  page.on("response", res => {
    const url = new URL(res.url());
    if (!url.pathname.startsWith("/api/")) return;
    const response = res.request().method() + " " + url.pathname + url.search + " " + res.status();
    responses.push(response);
    if (res.request().method() === "GET") reads.add(decodeURIComponent(url.pathname));
    if (!res.ok() && exceptions[route] !== response) errors.push(response);
  });
  return { errors, responses, reads };
}

test("route inventory includes the shell, details and fallback and refuses unknown parameters", () => {
  expect(routes).toEqual(expect.arrayContaining(["/", "/ops", "/help", "/api-docs", "/login", "/settings/account",
    ...Object.keys(seededReads), ...Object.values(examples).map(path => "/" + path)]));
  expect(new Set(routes).size).toBe(routes.length);
  expect(() => routeCases('<Route path="new/:id" />')).toThrow("Missing seeded example");
});

test.beforeEach(() => {
  expect(enabled, "Use a disposable local PostgreSQL database with db:seed").toBe(true);
});

for (const route of routes) {
  test("route/API contract " + route, async ({ page }) => {
    const { errors, responses, reads } = observe(page, route);
    await page.goto(route);
    const heading = page.locator("h1").first();
    await expect(heading).toBeVisible();
    await page.waitForLoadState("networkidle");
    if (route === "/qa-missing-page") await expect(heading).toHaveText("Page not found");
    else await expect(heading).not.toHaveText("Page not found");
    for (const path of seededReads[route] ?? []) {
      expect([...reads]).toContain(path.replace(":id", route.split("/").at(-1)!));
    }
    if (exceptions[route]) expect(responses).toContain(exceptions[route]);
    if (route === "/digest") await expect(page.getByRole("heading", {name:"Admin access required"})).toBeVisible();
    if (route === "/ops") expect(responses).toContain("GET /api/dialog?channel=ping&limit=8 200");
    expect(errors, route).toEqual([]);
  });
}

test("native ticket detail uses the allocated seed key on repeated seeds", async ({ page }) => {
  const { errors, reads } = observe(page, "/issues");
  await page.goto("/issues?source=projects");
  const ticket = page.getByText("Sample native ticket", {exact:true}).first();
  await expect(ticket).toBeVisible();
  await page.waitForLoadState("networkidle");
  await ticket.click();
  await expect(page).toHaveURL(/\/issues\/PRJ-\d+$/);
  await expect(page.getByRole("heading", {name:/Sample native ticket/}).first()).toBeVisible();
  await page.waitForLoadState("networkidle");
  expect([...reads]).toContain("/api" + new URL(page.url()).pathname);
  expect(errors).toEqual([]);
});

test("observer catches the broken ping query, a 500, a transport failure and a page exception", async ({ page }) => {
  await page.goto("/help");
  await page.waitForLoadState("networkidle");
  const { errors } = observe(page, "/help");
  await page.route("**/api/qa-server-error", route => route.fulfill({status:500, json:{}}));
  await page.route("**/api/qa-offline", route => route.abort());
  await page.evaluate(async () => {
    // Workspace pings are public. An unread filter requires an explicit recipient.
    await fetch("/api/pings?unread=1").then(r => r.text());
    await fetch("/api/qa-server-error").then(r => r.text());
    await fetch("/api/qa-offline").catch(() => {});
    setTimeout(() => { throw Error("QA render failure"); }, 0);
  });
  await expect.poll(() => errors).toEqual(expect.arrayContaining([
    "GET /api/pings?unread=1 400", "GET /api/qa-server-error 500",
    expect.stringContaining("/api/qa-offline failed"), "QA render failure",
  ]));
});
