import { API_ENDPOINTS, hashBoardToken } from "@pm/core";
import pg from "pg";
import { describe, expect, it } from "vitest";
import worker from "../src/index.ts";

const databaseUrl = process.env.DATABASE_URL ?? "";
const enabled = databaseUrl.startsWith("postgres") && !databaseUrl.includes("neon.tech");

let ip = 0;
async function call(path: string, init: { method?: string; token?: string; json?: unknown } = {}) {
  ip += 1;
  const headers: Record<string, string> = { "cf-connecting-ip": `192.0.2.${(ip % 250) + 1}` };
  if (init.token) headers.authorization = `Bearer ${init.token}`;
  if (init.json !== undefined) headers["content-type"] = "application/json";
  const request = new Request(`http://pm.test${path}`, { method: init.method ?? (init.json !== undefined ? "POST" : "GET"), headers, body: init.json !== undefined ? JSON.stringify(init.json) : undefined });
  const response = await worker.fetch(request, { DATABASE_URL: databaseUrl, ADMIN_TOKEN: "test-admin", ASSETS: { fetch: () => Promise.resolve(new Response("asset")) } } as never, {} as ExecutionContext);
  const text = await response.text();
  // biome-ignore lint/suspicious/noExplicitAny: test reads arbitrary JSON shapes
  let body: any = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = text; }
  return { status: response.status, body };
}


describe("costs (pure)", () => {
  it("every prompt, provider and cost route is catalogued", () => {
    const paths = API_ENDPOINTS.filter((e) => e.tag === "Content").map((e) => `${e.method} ${e.path}`);
    for (const key of ["GET /api/content/prompts", "POST /api/content/prompts", "GET /api/content/prompts/:id", "PATCH /api/content/prompts/:id",
      "GET /api/content/providers", "POST /api/content/providers", "PATCH /api/content/providers/:key", "GET /api/content/costs", "POST /api/content/costs"]) expect(paths).toContain(key);
  });
  it("writes need a token", async () => {
    expect((await call("/api/content/prompts", { json: { title: "x", body: "y" } })).status).toBe(401);
    expect((await call("/api/content/costs", { json: { provider: "x", amountPence: 1 } })).status).toBe(401);
  });
});

describe.skipIf(!enabled)("costs against Postgres (PRJ-1846)", () => {
  const claude = `test-costs-claude-${crypto.randomUUID()}`;
  const suffix = crypto.randomUUID().slice(0, 8);

  it("prompts keep versions, agents cannot allow spend, costs are flagged against budgets", async () => {
    const client = new pg.Client({ connectionString: databaseUrl });
    await client.connect();
    try {
      await client.query("DELETE FROM agent_board_tokens WHERE id = 'test:costs:claude'");
      await client.query("INSERT INTO agent_board_tokens (id, agent, token_hash) VALUES ($1, 'claude', $2)", ["test:costs:claude", await hashBoardToken(claude)]);

      // Prompts: a key in the wording is refused; changing the wording keeps the old one.
      expect((await call("/api/content/prompts", { token: claude, json: { title: "bad", body: `sk-${"z".repeat(30)}` } })).status).toBe(400);
      const prompt = await call("/api/content/prompts", { token: claude, json: { title: `Duel ${suffix}`, body: "Wide shot", kind: "video", tags: [`t${suffix}`] } });
      expect(prompt.status).toBe(201);
      expect(prompt.body).toMatchObject({ id: expect.stringMatching(/^PRM-\d+$/), version: 1 });
      const pid = prompt.body.id as string;
      expect((await call(`/api/content/prompts/${pid}`, { method: "PATCH", token: claude, json: { body: "Close-up" } })).body.version).toBe(2);
      expect((await call(`/api/content/prompts/${pid}`, { method: "PATCH", token: claude, json: { notes: "fine" } })).body.version).toBe(2);
      const detail = await call(`/api/content/prompts/${pid}`);
      expect(detail.body.versions.map((v: { body: string }) => v.body)).toEqual(["Close-up", "Wide shot"]);
      expect((await call(`/api/content/prompts?q=t${suffix}`)).body.prompts.map((p: { id: string }) => p.id)).toEqual([pid]);

      // Providers: agents may add free ones; paid or a budget is a person's call.
      const key = `p${suffix}`;
      expect((await call("/api/content/providers", { token: claude, json: { key, name: "Paid", plan: "paid" } })).status).toBe(403);
      expect((await call("/api/content/providers", { token: claude, json: { key, name: "Leak", credentialRef: `sk-${"q".repeat(30)}` } })).status).toBe(400);
      const provider = await call("/api/content/providers", { token: claude, json: { key, name: `Provider ${suffix}`, kind: "video", credentialRef: "TEST_PROVIDER_KEY" } });
      expect(provider.status).toBe(201);
      expect(provider.body).toMatchObject({ plan: "free", monthlyBudgetPence: 0, credential: "Worker secret TEST_PROVIDER_KEY" });
      expect(JSON.stringify(provider.body)).not.toContain("sk-");
      expect((await call("/api/content/providers", { token: claude, json: { key, name: "again" } })).status).toBe(409);
      expect((await call(`/api/content/providers/${key}`, { method: "PATCH", token: claude, json: { monthlyBudgetPence: 500 } })).status).toBe(403);
      expect((await call(`/api/content/providers/${key}`, { method: "PATCH", token: claude, json: { notes: "free credits" } })).status).toBe(200);

      // Costs: free spend is recorded and flagged; unknown providers and future dates are refused.
      expect((await call("/api/content/costs", { token: claude, json: { provider: "nobody-here", amountPence: 1 } })).status).toBe(400);
      expect((await call("/api/content/costs", { token: claude, json: { provider: key, amountPence: 1, promptId: "PRM-999999" } })).status).toBe(400);
      const zero = await call("/api/content/costs", { token: claude, json: { provider: key, amountPence: 0, promptId: pid } });
      expect(zero.status).toBe(201);
      expect(zero.body.month).toMatchObject({ over: false, warning: null });
      const spent = await call("/api/content/costs", { token: claude, json: { provider: key, amountPence: 25, promptId: pid, note: "test" } });
      expect(spent.body.month).toMatchObject({ over: true, spentPence: 25, warning: expect.stringContaining("approval") });
      const listed = await call(`/api/content/costs?provider=${key}`);
      expect(listed.body).toMatchObject({ totalPence: 25, byProvider: [{ provider: key, pence: 25 }] });
      expect(listed.body.entries).toHaveLength(2);
      expect((await call(`/api/content/prompts/${pid}`)).body.costs).toEqual({ totalPence: 25, entries: 2 });
      const providers = (await call("/api/content/providers")).body.providers as { key: string; month: { over: boolean } }[];
      expect(providers.find((p) => p.key === key)?.month.over).toBe(true);
      expect((await call("/api/content/costs?from=2027-02-01&to=2026-01-01")).status).toBe(400);

      await call(`/api/content/providers/${key}`, { method: "PATCH", token: claude, json: { archived: true } });
      await call(`/api/content/prompts/${pid}`, { method: "PATCH", token: claude, json: { archived: true } });
    } finally {
      await client.end();
    }
  });
});
