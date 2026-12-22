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

describe("caption rules, generation gate and public videos (pure)", () => {
  it("every route is catalogued", () => {
    const paths = API_ENDPOINTS.filter((e) => e.tag === "Content").map((e) => `${e.method} ${e.path}`);
    for (const key of ["POST /api/content/:id/generation-approval", "GET /api/public/content/videos"]) expect(paths).toContain(key);
  });
  it("approving generation needs a token", async () => {
    expect((await call("/api/content/CNT-1/generation-approval", { json: {} })).status).toBe(401);
  });
});

describe.skipIf(!enabled)("caption rules, generation gate and public videos against Postgres (PRJ-1849)", () => {
  const turtwig = `test-rules-turtwig-${crypto.randomUUID()}`;
  const suffix = crypto.randomUUID().slice(0, 8);

  it("gates animation generation on a person, checks captions against account rules, lists posts publicly", async () => {
    const client = new pg.Client({ connectionString: databaseUrl });
    await client.connect();
    try {
      await client.query("DELETE FROM agent_board_tokens WHERE id = 'test:rules:turtwig'");
      await client.query("INSERT INTO agent_board_tokens (id, agent, token_hash) VALUES ($1, 'turtwig', $2)", ["test:rules:turtwig", await hashBoardToken(turtwig)]);
      const account = await call("/api/content/platform-accounts", { token: turtwig, json: { platform: "youtube", handle: `moon${suffix}`, connection: "manual",
        rules: { forbiddenWords: ["Humza", "Stef"], keywordFirst: true, hashtagCount: 5, fanDisclaimer: "Fan-made, not affiliated" } } });
      expect(account.status).toBe(201);
      const key = account.body.key as string;
      const created = await call("/api/content", { token: turtwig, json: { title: `Humza duel ${suffix}`, type: "animation", series: `Versus ${suffix}`, targets: [key] } });
      const id = created.body.item.id as string;

      // Generation waits for a person: agents can neither skip it nor approve it.
      await call(`/api/content/${id}/stage`, { token: turtwig, json: { to: "script" } });
      const gated = await call(`/api/content/${id}/stage`, { token: turtwig, json: { to: "production" } });
      expect(gated.status).toBe(409);
      expect(gated.body.error).toContain("Approve generation");
      const refused = await call(`/api/content/${id}/generation-approval`, { token: turtwig, json: { budgetPence: 500 } });
      expect(refused.status).toBe(403);
      // A person's confirmation (recorded directly here: the browser session is covered by the web tests).
      await client.query(`INSERT INTO content_events (id, account_id, item_id, actor, via, action, after)
        SELECT gen_random_uuid()::text, account_id, id, 'humza', 'ui', 'generation_approved', jsonb_build_object('contentVersion', content_version) FROM content_items WHERE id = $1`, [id]);
      expect((await call(`/api/content/${id}/stage`, { token: turtwig, json: { to: "production" } })).status).toBe(200);

      // Captions are checked against the account's rules.
      await call(`/api/content/${id}/captions/${key}`, { method: "PUT", token: turtwig, json: { title: "Duel", text: "🔥 made by Humza", hashtags: ["a"], aiLabel: true } });
      const view = await call(`/api/content/${id}/publishing`);
      const problems = view.body.targets.find((t: { platformAccount: string }) => t.platformAccount === key).problems as string[];
      expect(problems.join(" | ")).toContain("Keep these out of public text: Humza");
      expect(problems.join(" | ")).toContain("Start the caption with a keyword");
      expect(problems.join(" | ")).toContain("exactly 5 hashtags");
      expect(problems.join(" | ")).toContain("Fan-made, not affiliated");

      // Public videos list recorded posts only, with embed links and names removed.
      expect((await call(`/api/public/content/videos?account=moon${suffix}`)).body.count).toBe(0);
      await client.query(`INSERT INTO content_publications (account_id, id, number, item_id, platform_account, item_version, approval_id, post_url, posted_by, via)
        SELECT account_id, $2, 900000 + floor(random() * 99999)::int, id, $3, 1, 'APR-TEST', 'https://youtu.be/dQw4w9WgXcQ', 'humza', 'ui' FROM content_items WHERE id = $1`,
        [id, `PUB-R${suffix.toUpperCase()}`, key]);
      const listed = await call(`/api/public/content/videos?account=moon${suffix}`);
      expect(listed.status).toBe(200);
      expect(listed.body.count).toBe(1);
      expect(listed.body.videos[0]).toMatchObject({ id, title: `duel ${suffix}`, series: `Versus ${suffix}` });
      expect(listed.body.videos[0].posts[0]).toMatchObject({ platform: "youtube", embedUrl: "https://www.youtube.com/embed/dQw4w9WgXcQ" });
    } finally {
      await client.query("DELETE FROM agent_board_tokens WHERE id = 'test:rules:turtwig'");
      await client.end();
    }
  });
});
