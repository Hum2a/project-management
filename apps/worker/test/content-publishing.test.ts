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


describe("publishing (pure)", () => {
  it("every publishing route is catalogued", () => {
    const paths = API_ENDPOINTS.filter((e) => e.tag === "Content").map((e) => `${e.method} ${e.path}`);
    for (const key of ["GET /api/content/:id/publishing", "PUT /api/content/:id/captions/:account", "GET /api/content/:id/package/:account", "POST /api/content/:id/publish"]) expect(paths).toContain(key);
  });
  it("recording a post needs a token", async () => {
    expect((await call("/api/content/CNT-1/publish", { json: { platformAccount: "x", postUrl: "https://x.com/a" } })).status).toBe(401);
  });
});

describe.skipIf(!enabled)("publishing against Postgres (PRJ-1841)", () => {
  const claude = `test-publishing-claude-${crypto.randomUUID()}`;
  const suffix = crypto.randomUUID().slice(0, 8);

  it("captions make approvals stale; a post is recorded once, only with a live approval and a link on that platform", async () => {
    const client = new pg.Client({ connectionString: databaseUrl });
    await client.connect();
    try {
      await client.query("DELETE FROM agent_board_tokens WHERE id = 'test:publishing:claude'");
      await client.query("INSERT INTO agent_board_tokens (id, agent, token_hash) VALUES ($1, 'claude', $2)", ["test:publishing:claude", await hashBoardToken(claude)]);

      const account = await call("/api/content/platform-accounts", { token: claude, json: { platform: "x", handle: `devlog${suffix}`, connection: "manual" } });
      expect(account.status).toBe(201);
      const key = account.body.key as string;
      const created = await call("/api/content", { token: claude, json: { title: `Thread ${suffix}`, type: "article", rightsOrigin: "original", targets: [key] } });
      const id = created.body.item.id as string;

      // No caption yet: the package says not to post.
      const empty = await call(`/api/content/${id}/package/${key}`, { token: claude });
      expect(empty.body.ready).toBe(false);
      expect(empty.body.text).toContain("NOT APPROVED: do not post.");

      // A caption bumps the content version; limits are reported, not refused.
      const long = await call(`/api/content/${id}/captions/${key}`, { method: "PUT", token: claude, json: { text: "a".repeat(300), hashtags: ["devlog"] } });
      expect(long.status).toBe(200);
      expect(long.body.targets[0].problems[0]).toContain("280 characters");
      const saved = await call(`/api/content/${id}/captions/${key}`, { method: "PUT", token: claude, json: { text: `Devlog ${suffix}`, hashtags: ["devlog"], aiLabel: true } });
      expect(saved.body.targets[0]).toMatchObject({ problems: [], caption: { fullText: `Devlog ${suffix}\n\n#devlog` } });
      const version = saved.body.item.contentVersion as number;
      expect(version).toBe(3);
      expect((await call(`/api/content/${id}/captions/nope`, { method: "PUT", token: claude, json: { text: "x" } })).status).toBe(400);

      // Not approved yet: recording a post is refused.
      const view = (await call(`/api/content/${id}/approvals`, { token: claude })).body;
      for (const list of ["review", "rights"] as const) {
        for (const line of view.checklist[list] as { label: string }[]) await call(`/api/content/${id}/checks`, { method: "PUT", token: claude, json: { list, label: line.label, checked: true } });
      }
      await call(`/api/content/${id}/stage`, { token: claude, json: { to: "approval" } });
      const item = (await call(`/api/content/${id}`, { token: claude })).body.item;
      await call(`/api/content/${id}`, { method: "PATCH", token: claude, json: { rightsStatus: "cleared", expectedVersion: item.version } });
      const early = await call(`/api/content/${id}/publish`, { token: claude, json: { platformAccount: key, postUrl: "https://x.com/devlog/status/1" } });
      expect(early.status).toBe(409);
      expect(early.body.error).toContain("approval");

      await client.query(`INSERT INTO content_approvals (account_id, id, number, item_id, item_version, platform_account, decision, decided_by, via)
        SELECT account_id, $2, 800000 + floor(random() * 99999)::int, id, $3, $4, 'approved', 'humza', 'ui' FROM content_items WHERE id = $1`, [id, `APR-P${suffix.toUpperCase()}`, version, key]);
      expect((await call(`/api/content/${id}/package/${key}`, { token: claude })).body).toMatchObject({ ready: true, problems: [] });

      // The link must be https on the platform's own site.
      expect((await call(`/api/content/${id}/publish`, { token: claude, json: { platformAccount: key, postUrl: "https://example.com/devlog" } })).status).toBe(400);
      expect((await call(`/api/content/${id}/publish`, { token: claude, json: { platformAccount: key, postUrl: "http://x.com/devlog/status/1" } })).status).toBe(400);

      const posted = await call(`/api/content/${id}/publish`, { token: claude, json: { platformAccount: key, postUrl: "https://x.com/devlog/status/1#top" } });
      expect(posted.status).toBe(201);
      expect(posted.body.publication).toMatchObject({ postUrl: "https://x.com/devlog/status/1", itemVersion: version, approvalId: `APR-P${suffix.toUpperCase()}` });
      expect(posted.body.view.item.stage).toBe("published");
      expect(posted.body.view.targets[0]).toMatchObject({ publishState: "published", postUrl: "https://x.com/devlog/status/1" });

      // Retries never double-count; a different link for the same version is refused.
      const again = await call(`/api/content/${id}/publish`, { token: claude, json: { platformAccount: key, postUrl: "https://x.com/devlog/status/1" } });
      expect(again.status).toBe(200);
      expect(again.body).toMatchObject({ duplicate: true, publication: { id: posted.body.publication.id } });
      expect((await call(`/api/content/${id}/publish`, { token: claude, json: { platformAccount: key, postUrl: "https://x.com/devlog/status/2" } })).status).toBe(409);
      const { rows } = await client.query("SELECT count(*)::int AS n FROM content_publications WHERE item_id = $1", [id]);
      expect(rows[0].n).toBe(1);
      const events = (await call(`/api/content/${id}`, { token: claude })).body.events as { action: string }[];
      expect(events.map((e) => e.action)).toEqual(expect.arrayContaining(["caption_saved", "published"]));
      await call(`/api/content/${id}/archive`, { token: claude, json: {} });
    } finally {
      await client.end();
    }
  });
});
