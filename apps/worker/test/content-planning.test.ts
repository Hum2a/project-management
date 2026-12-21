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


describe("planning (pure)", () => {
  it("every planning route is catalogued", () => {
    const paths = API_ENDPOINTS.filter((e) => e.tag === "Content").map((e) => `${e.method} ${e.path}`);
    for (const key of ["GET /api/content/calendar", "PUT /api/content/:id/targets/:account/plan", "GET /api/content/series", "POST /api/content/series",
      "GET /api/content/series/:id", "PATCH /api/content/series/:id", "GET /api/content/campaigns", "POST /api/content/campaigns", "GET /api/content/campaigns/:id",
      "PATCH /api/content/campaigns/:id", "PUT /api/content/campaigns/:id/items", "GET /api/content/templates", "POST /api/content/templates",
      "PATCH /api/content/templates/:id", "POST /api/content/templates/:id/use"]) expect(paths).toContain(key);
  });
  it("writes need a token", async () => {
    expect((await call("/api/content/series", { json: { name: "x" } })).status).toBe(401);
  });
});

describe.skipIf(!enabled)("planning against Postgres (PRJ-1842)", () => {
  const claude = `test-planning-claude-${crypto.randomUUID()}`;
  const suffix = crypto.randomUUID().slice(0, 8);

  it("series, a template that makes an item with captions, a plan that is not approval, a campaign and the calendar", async () => {
    const client = new pg.Client({ connectionString: databaseUrl });
    await client.connect();
    try {
      await client.query("DELETE FROM agent_board_tokens WHERE id = 'test:planning:claude'");
      await client.query("INSERT INTO agent_board_tokens (id, agent, token_hash) VALUES ($1, 'claude', $2)", ["test:planning:claude", await hashBoardToken(claude)]);
      const account = await call("/api/content/platform-accounts", { token: claude, json: { platform: "x", handle: `plan${suffix}`, connection: "manual" } });
      const key = account.body.key as string;

      const seriesName = `Devlogs ${suffix}`;
      const series = await call("/api/content/series", { token: claude, json: { name: seriesName, cadenceDays: 7, defaultType: "article", defaultTargets: [key] } });
      expect(series.status).toBe(201);
      expect(series.body).toMatchObject({ id: expect.stringMatching(/^SER-\d+$/), cadenceDays: 7, itemCount: 0 });
      expect((await call("/api/content/series", { token: claude, json: { name: seriesName.toUpperCase() } })).status).toBe(409);

      const tpl = await call("/api/content/templates", { token: claude, json: { name: `Devlog ${suffix}`, type: "article", series: seriesName, tags: ["devlog"], targets: [key],
        captions: { [key]: { text: "New devlog", hashtags: ["devlog"], aiLabel: true } } } });
      expect(tpl.status).toBe(201);
      expect((await call("/api/content/templates", { token: claude, json: { name: "bad", type: "article", targets: ["nope-nope"] } })).status).toBe(400);

      const used = await call(`/api/content/templates/${tpl.body.id}/use`, { token: claude, json: { title: `Devlog ${suffix} #1` } });
      expect(used.status).toBe(201);
      const id = used.body.item.id as string;
      expect(used.body.item).toMatchObject({ type: "article", series: seriesName, tags: ["devlog"], contentVersion: 1 });
      const publishing = await call(`/api/content/${id}/publishing`, { token: claude });
      expect(publishing.body.targets[0].caption).toMatchObject({ text: "New devlog", hashtags: ["devlog"], aiLabel: true });

      // A plan is a date, not an approval: the target stays planned and the item cannot be scheduled.
      const at = new Date(Date.now() + 3 * 86_400_000).toISOString();
      const plan = await call(`/api/content/${id}/targets/${key}/plan`, { method: "PUT", token: claude, json: { plannedAt: at } });
      expect(plan.status).toBe(200);
      expect(plan.body).toMatchObject({ publishState: "planned", plannedAt: at });
      expect((await call(`/api/content/${id}/targets/nope/plan`, { method: "PUT", token: claude, json: { plannedAt: at } })).status).toBe(400);
      expect((await call(`/api/content/${id}/stage`, { token: claude, json: { to: "scheduled" } })).status).toBe(409);

      const day = at.slice(0, 10);
      const cal = await call(`/api/content/calendar?from=${day}&to=${day}`, { token: claude });
      expect(cal.status).toBe(200);
      expect(cal.body.entries).toEqual(expect.arrayContaining([expect.objectContaining({ kind: "planned", itemId: id, platformAccount: key })]));
      expect((await call("/api/content/calendar?from=2027-01-01&to=2027-12-31", { token: claude })).status).toBe(400);

      const detail = await call(`/api/content/series/${encodeURIComponent(seriesName.toLowerCase())}`, { token: claude });
      expect(detail.body.series.itemCount).toBe(1);
      expect(detail.body.items[0].id).toBe(id);
      const renamed = await call(`/api/content/series/${series.body.id}`, { method: "PATCH", token: claude, json: { name: `${seriesName} v2` } });
      expect(renamed.body.name).toBe(`${seriesName} v2`);
      expect((await call(`/api/content/${id}`, { token: claude })).body.item.series).toBe(`${seriesName} v2`);

      const campaign = await call("/api/content/campaigns", { token: claude, json: { name: `Launch ${suffix}`, startsOn: "2027-02-01", endsOn: "2027-02-28" } });
      expect(campaign.status).toBe(201);
      const withItem = await call(`/api/content/campaigns/${campaign.body.id}/items`, { method: "PUT", token: claude, json: { add: [id] } });
      expect(withItem.body.campaign.progress).toMatchObject({ total: 1, done: 0, percent: 0 });
      expect(withItem.body.items[0].id).toBe(id);
      expect((await call(`/api/content/campaigns/${campaign.body.id}/items`, { method: "PUT", token: claude, json: { add: ["CNT-999999"] } })).status).toBe(400);
      expect((await call(`/api/content/campaigns/${campaign.body.id}`, { method: "PATCH", token: claude, json: { endsOn: "2027-01-01" } })).status).toBe(400);

      const events = (await call(`/api/content/${id}`, { token: claude })).body.events as { action: string }[];
      expect(events.map((e) => e.action)).toEqual(expect.arrayContaining(["from_template", "planned", "campaign_added"]));

      await call(`/api/content/campaigns/${campaign.body.id}`, { method: "PATCH", token: claude, json: { archived: true } });
      await call(`/api/content/templates/${tpl.body.id}`, { method: "PATCH", token: claude, json: { archived: true } });
      expect((await call(`/api/content/templates/${tpl.body.id}/use`, { token: claude, json: { title: "x" } })).status).toBe(409);
      await call(`/api/content/series/${series.body.id}`, { method: "PATCH", token: claude, json: { archived: true } });
      await call(`/api/content/${id}/archive`, { token: claude, json: {} });
    } finally {
      await client.end();
    }
  });
});
