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


describe("analytics (pure)", () => {
  it("every analytics route is catalogued", () => {
    const paths = API_ENDPOINTS.filter((e) => e.tag === "Content").map((e) => `${e.method} ${e.path}`);
    for (const key of ["GET /api/content/analytics", "GET /api/content/:id/analytics", "PUT /api/content/:id/metrics/:account"]) expect(paths).toContain(key);
  });
  it("writes need a token", async () => {
    expect((await call("/api/content/CNT-1/metrics/x", { method: "PUT", json: { views: 1 } })).status).toBe(401);
  });
});

describe.skipIf(!enabled)("analytics against Postgres (PRJ-1847)", () => {
  const claude = `test-analytics-claude-${crypto.randomUUID()}`;
  const suffix = crypto.randomUUID().slice(0, 8);

  it("numbers only for a recorded post, one snapshot a day, overview and needs-numbers", async () => {
    const client = new pg.Client({ connectionString: databaseUrl });
    await client.connect();
    try {
      await client.query("DELETE FROM agent_board_tokens WHERE id = 'test:analytics:claude'");
      await client.query("INSERT INTO agent_board_tokens (id, agent, token_hash) VALUES ($1, 'claude', $2)", ["test:analytics:claude", await hashBoardToken(claude)]);
      const account = await call("/api/content/platform-accounts", { token: claude, json: { platform: "x", handle: `stats${suffix}`, connection: "manual" } });
      const key = account.body.key as string;
      const mk = async (title: string) => (await call("/api/content", { token: claude, json: { title, type: "article", series: `Stats ${suffix}`, targets: [key] } })).body.item.id as string;
      const a = await mk(`Measured ${suffix}`);
      const b = await mk(`Unmeasured ${suffix}`);

      // Not posted yet: numbers are refused.
      const early = await call(`/api/content/${a}/metrics/${key}`, { method: "PUT", token: claude, json: { views: 10 } });
      expect(early.status).toBe(409);
      expect(early.body.error).toContain("record the post first");

      // The posts themselves (recorded directly here; the approval and publish flow is covered in content-publishing.test.ts).
      for (const [i, id] of [a, b].entries()) {
        await client.query(`INSERT INTO content_publications (account_id, id, number, item_id, platform_account, item_version, approval_id, post_url, posted_by, via)
          SELECT account_id, $2, 900000 + floor(random() * 99999)::int, id, $3, 1, 'APR-TEST', $4, 'humza', 'ui' FROM content_items WHERE id = $1`,
          [id, `PUB-A${i}${suffix.toUpperCase()}`, key, `https://x.com/stats/status/${i + 1}`]);
      }

      expect((await call(`/api/content/${a}/metrics/${key}`, { method: "PUT", token: claude, json: {} })).status).toBe(400);
      const first = await call(`/api/content/${a}/metrics/${key}`, { method: "PUT", token: claude, json: { views: 100, likes: 5, capturedOn: "2026-01-02" } });
      expect(first.status).toBe(200);
      expect(first.body).toMatchObject({ views: 100, engagementRate: 5 });
      await call(`/api/content/${a}/metrics/${key}`, { method: "PUT", token: claude, json: { views: 200, likes: 10 } });
      const replaced = await call(`/api/content/${a}/metrics/${key}`, { method: "PUT", token: claude, json: { views: 250, likes: 20, comments: 5 } });
      expect(replaced.body).toMatchObject({ views: 250, engagementRate: 10 });

      const detail = await call(`/api/content/${a}/analytics`);
      expect(detail.body.platforms[0].history).toHaveLength(2);
      expect(detail.body.platforms[0].latest).toMatchObject({ views: 250, likes: 20 });
      expect(detail.body.totals).toMatchObject({ posts: 1, views: 250 });

      const overview = await call("/api/content/analytics");
      expect(overview.status).toBe(200);
      expect(overview.body.top.map((t: { itemId: string }) => t.itemId)).toContain(a);
      expect(overview.body.needsNumbers.map((t: { itemId: string }) => t.itemId)).toContain(b);
      expect(overview.body.bySeries.find((g: { label: string }) => g.label === `Stats ${suffix}`).totals).toMatchObject({ posts: 1, views: 250 });
      expect((await call("/api/content/analytics?from=2027-02-02&to=2027-02-01")).status).toBe(400);

      const events = (await call(`/api/content/${a}`, { token: claude })).body.events as { action: string }[];
      expect(events.filter((e) => e.action === "metrics_recorded")).toHaveLength(3);
      for (const id of [a, b]) await call(`/api/content/${id}/archive`, { token: claude, json: {} });
    } finally {
      await client.end();
    }
  });
});
