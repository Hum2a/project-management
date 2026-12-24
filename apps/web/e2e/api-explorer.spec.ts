import { expect, test } from "@playwright/test";
import { fulfillApi } from "./api-fixture";

const FAKE_TOKEN = "ghp_e2eFAKEtokenVALUE0123456789abcdef";

test.use({ permissions: ["clipboard-read", "clipboard-write"] });

test("batch controls keep mixed ticket types and JSON in sync", async ({ page }) => {
  await page.route("**/api/**", (route) => new URL(route.request().url()).pathname === "/api/openapi.json" ? route.continue() : fulfillApi(route));
  await page.goto("/api-docs");
  await page.getByLabel("Search endpoints").fill("/api/tickets/import");
  await page.getByRole("button", { name: "Try POST /api/tickets/import", exact: true }).click();
  const form = page.getByRole("form", { name: "Try POST /api/tickets/import" });
  const read = async () => JSON.parse(await form.getByLabel(/JSON body/).inputValue());
  await form.getByRole("button", { name: "Duplicate", exact: true }).click();
  await form.getByRole("combobox", { name: "Category", exact: true }).selectOption("testing");
  await form.getByRole("button", { name: "Ticket type: Choose a type" }).click();
  await page.getByRole("option", { name: "Integration test", exact: true }).click();
  await form.getByLabel("Title", { exact: true }).fill("Exercise API");
  expect(await read()).toMatchObject({ dryRun: true, tickets: [
    { type: "memory-leak" }, { type: "unit-test" }, { title: "Exercise API", type: "integration-test", category: "testing" },
  ] });
  await form.getByRole("button", { name: "Remove", exact: true }).click();
  expect((await read()).tickets).toHaveLength(2);
  await form.getByRole("checkbox", { name: /Preview only/ }).uncheck();
  expect((await read()).dryRun).toBe(false);
});

test("explorer sends an authenticated write without leaking the token", async ({ page }) => {
  let seen: { method: string; authorization?: string; agent?: string; body: string } | null = null;
  await page.route("**/api/**", (route) => {
    const request = route.request();
    const pathname = new URL(request.url()).pathname;
    if (pathname === "/api/openapi.json") return route.continue();
    if (pathname === "/api/tickets" && request.method() === "POST") {
      seen = {
        method: request.method(),
        authorization: request.headers().authorization,
        agent: request.headers()["x-agent"],
        body: request.postData() ?? "",
      };
      return route.fulfill({
        status: 201,
        contentType: "application/json",
        headers: { "x-explorer-test": "yes" },
        body: JSON.stringify({ key: "PRJ-999", echo: "ok" }),
      });
    }
    return fulfillApi(route);
  });

  await page.goto("/api-docs");
  await page.getByLabel("Search endpoints").fill("Create a native PRJ-* ticket");
  await page.getByRole("radio", { name: "Agent (board or GitHub token)" }).check();
  await page.getByLabel("Board token or GitHub token").fill(FAKE_TOKEN);
  await page.getByLabel(/Agent key/).fill("muse");

  await page.getByRole("button", { name: "Try POST /api/tickets", exact: true }).click();
  const form = page.getByRole("form", { name: "Try POST /api/tickets" });
  await expect(form.getByLabel(/JSON body/)).toHaveValue(/"title"/);
  await expect(form.getByText(/Authorization: Bearer/).first()).toBeVisible();

  // Mutating requests need a confirmation step before anything is sent.
  await form.getByRole("button", { name: "Send POST" }).click();
  const dialog = page.getByRole("dialog", { name: "Send POST request?" });
  await expect(dialog).toBeVisible();
  expect(seen).toBeNull();
  await dialog.getByRole("button", { name: "Send POST" }).click();

  await expect(form.getByText("201")).toBeVisible();
  await expect(form.getByText(/\d+ ms/)).toBeVisible();
  await expect(form.getByRole("group", { name: /Response body/ }).or(form.getByLabel("Response body"))).toContainText("PRJ-999");
  await form.getByText(/Response headers/).click();
  await expect(form.getByText("x-explorer-test")).toBeVisible();

  expect(seen).toMatchObject({ method: "POST", authorization: `Bearer ${FAKE_TOKEN}`, agent: "muse" });

  // Copy as curl uses placeholders only.
  await form.getByRole("button", { name: "Copy as curl" }).click();
  const curl = await page.evaluate(() => navigator.clipboard.readText());
  expect(curl).toContain("curl -sS -X POST");
  expect(curl).toContain("Bearer $GITHUB_TOKEN");
  expect(curl).not.toContain(FAKE_TOKEN);

  // The token is not rendered anywhere in text, nor stored.
  expect(await page.evaluate(() => document.body.innerText)).not.toContain(FAKE_TOKEN);
  expect(await page.evaluate(() => document.documentElement.outerHTML)).not.toContain(FAKE_TOKEN);
  const storage = await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }));
  expect(storage).not.toContain(FAKE_TOKEN);
});

test("public GET can be tried and stays inside a phone viewport", async ({ page }) => {
  await page.route("**/api/**", (route) => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname === "/api/openapi.json") return route.continue();
    if (pathname === "/api/health") return route.fulfill({ status: 200, contentType: "application/json", body: '{"ok":true}' });
    return fulfillApi(route);
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/api-docs");
  await page.getByLabel("Search endpoints").fill("/api/health");
  await page.getByRole("button", { name: "Try GET /api/health", exact: true }).click();
  const form = page.getByRole("form", { name: "Try GET /api/health" });
  await form.getByRole("button", { name: "Send GET" }).click();
  await expect(form.getByText("200")).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});

test("space service docs explain the synthetic-only boundary and never send a production request", async ({ page }) => {
  let serviceRequests = 0;
  await page.route("**/api/**", (route) => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname === "/api/openapi.json") return route.continue();
    if (pathname.includes("/service/projects")) serviceRequests++;
    return fulfillApi(route);
  });
  await page.goto("/api-docs");
  await page.getByLabel("Search endpoints").fill("Synthetic closed-rehearsal project summaries");
  await page.getByRole("button", { name: "Try GET /api/v2/accounts/{accountId}/spaces/{spaceId}/service/projects", exact: true }).click();
  await expect(page.getByText(/Synthetic rehearsal only/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Send GET", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Close GET /api/v2/accounts/{accountId}/spaces/{spaceId}/service/projects", exact: true }).click();
  await page.getByRole("button", { name: "Copy curl", exact: true }).click();
  const curl = await page.evaluate(() => navigator.clipboard.readText());
  expect(curl).toContain("$REHEARSAL_ORIGIN");
  expect(curl).toContain("Bearer $SPACE_SERVICE_TOKEN");
  expect(curl).not.toContain("projects.humza.website");
  expect(serviceRequests).toBe(0);
});

test("synthetic owner management docs cannot issue or rotate a production key", async ({ page }) => {
  let writes=0;
  await page.route("**/api/**",(route)=>{
    const pathname=new URL(route.request().url()).pathname;
    if(pathname==="/api/openapi.json")return route.continue();
    if(pathname.includes("/service/credentials"))writes++;
    return fulfillApi(route);
  });
  await page.goto("/api-docs");
  await page.getByLabel("Search endpoints").fill("Loopback rehearsal owner issues one synthetic expiring");
  await page.getByRole("button",{name:"Try POST /api/v2/accounts/{accountId}/spaces/{spaceId}/service/credentials",exact:true}).click();
  await expect(page.getByText(/Loopback rehearsal only/)).toBeVisible();
  await expect(page.getByRole("button",{name:"Send POST",exact:true})).toHaveCount(0);
  await page.getByRole("button",{name:"Close POST /api/v2/accounts/{accountId}/spaces/{spaceId}/service/credentials",exact:true}).click();
  await page.getByRole("button",{name:"Copy curl",exact:true}).click();
  const curl=await page.evaluate(()=>navigator.clipboard.readText());
  expect(curl).toContain("$REHEARSAL_ORIGIN");
  expect(curl).toContain("$REHEARSAL_COOKIE_JAR");
  expect(curl).not.toContain("projects.humza.website");
  expect(writes).toBe(0);
});

test("dedicated private-space MCP example is local-only and cannot send a production request", async ({ page }) => {
  let calls=0;
  await page.route("**/api/**",route=>{
    const path=new URL(route.request().url()).pathname;
    if(path==="/api/openapi.json")return route.continue();
    if(path.endsWith("/service/mcp"))calls++;
    return fulfillApi(route);
  });
  await page.goto("/api-docs");
  await page.getByLabel("Search endpoints").fill("Loopback MCP: space_list_projects");
  await page.getByRole("button",{name:"Try POST /api/v2/accounts/{accountId}/spaces/{spaceId}/service/mcp",exact:true}).click();
  await expect(page.getByText(/Synthetic rehearsal only/)).toBeVisible();
  await expect(page.getByRole("button",{name:"Send POST",exact:true})).toHaveCount(0);
  await page.getByRole("button",{name:"Close POST /api/v2/accounts/{accountId}/spaces/{spaceId}/service/mcp",exact:true}).click();
  await page.getByRole("button",{name:"Copy curl",exact:true}).click();
  const curl=await page.evaluate(()=>navigator.clipboard.readText());
  expect(curl).toContain("-X POST");
  expect(curl).toContain("$REHEARSAL_ORIGIN");
  expect(curl).toContain("Bearer $SPACE_SERVICE_TOKEN");
  expect(curl).toContain("tools/list");
  expect(curl).not.toContain("projects.humza.website");
  expect(calls).toBe(0);
});
