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


describe("approvals (pure)", () => {
  it("every approval and rights route is catalogued", () => {
    const paths = API_ENDPOINTS.filter((e) => e.tag === "Content").map((e) => `${e.method} ${e.path}`);
    for (const key of ["GET /api/content/approvals", "GET /api/content/:id/approvals", "POST /api/content/:id/approvals", "POST /api/content/:id/approvals/:approval/revoke",
      "PUT /api/content/:id/checks", "GET /api/content/rights", "POST /api/content/rights", "POST /api/content/rights/:id/revoke"]) expect(paths).toContain(key);
  });
  it("decisions need a token", async () => {
    expect((await call("/api/content/CNT-1/approvals", { json: { decision: "approved" } })).status).toBe(401);
  });
});

describe.skipIf(!enabled)("approvals against Postgres (PRJ-1840)", () => {
  const claude = `test-approvals-claude-${crypto.randomUUID()}`;
  const suffix = crypto.randomUUID().slice(0, 8);

  it("agents cannot approve; checklists, approvals and IP decisions gate scheduling and publishing; edits make them stale", async () => {
    const client = new pg.Client({ connectionString: databaseUrl });
    await client.connect();
    try {
      await client.query("DELETE FROM agent_board_tokens WHERE id = 'test:approvals:claude'");
      await client.query("INSERT INTO agent_board_tokens (id, agent, token_hash) VALUES ($1, 'claude', $2)", ["test:approvals:claude", await hashBoardToken(claude)]);

      const account = await call("/api/content/platform-accounts", { token: claude, json: { platform: "website", handle: `blog-${suffix}`, connection: "manual" } });
      expect(account.status).toBe(201);
      const key = account.body.key as string;
      const created = await call("/api/content", { token: claude, json: { title: `Devlog ${suffix}`, type: "article", rightsOrigin: "original", targets: [key] } });
      expect(created.status).toBe(201);
      const id = created.body.item.id as string;
      const contentVersion = created.body.item.contentVersion as number;
      expect(contentVersion).toBe(1);

      const first = await call(`/api/content/${id}/approvals`, { token: claude });
      expect(first.status).toBe(200);
      expect(first.body.blockers).toEqual(expect.arrayContaining(["Move the item to Waiting for approval first", "Mark the rights cleared first"]));
      expect(first.body.approvals).toMatchObject({ ready: false, missing: [key] });
      expect(first.body.canSchedule).toBe(false);

      // Agents never approve, and the refusal is audited.
      const refused = await call(`/api/content/${id}/approvals`, { token: claude, json: { platformAccount: key, decision: "approved", expectedVersion: contentVersion } });
      expect(refused.status).toBe(403);
      expect(refused.body.error).toContain("Only a person");
      expect((await call(`/api/content/${id}`, { token: claude })).body.events.find((e: { action: string }) => e.action === "approval_refused")).toBeTruthy();

      // Checklists, for this content version.
      expect((await call(`/api/content/${id}/checks`, { method: "PUT", token: claude, json: { list: "review", label: "Not a line", checked: true } })).status).toBe(400);
      let view = first.body;
      for (const list of ["review", "rights"] as const) {
        for (const line of view.checklist[list] as { label: string }[]) {
          const ticked = await call(`/api/content/${id}/checks`, { method: "PUT", token: claude, json: { list, label: line.label, checked: true } });
          expect(ticked.status).toBe(200);
          view = ticked.body;
        }
      }
      expect(view.checklist).toMatchObject({ complete: true, missing: [] });

      // Waiting for approval, rights cleared (not a content change), but scheduling still needs an approval.
      expect((await call(`/api/content/${id}/stage`, { token: claude, json: { to: "approval" } })).body.item.stage).toBe("approval");
      const item = (await call(`/api/content/${id}`, { token: claude })).body.item;
      const cleared = await call(`/api/content/${id}`, { method: "PATCH", token: claude, json: { rightsStatus: "cleared", expectedVersion: item.version } });
      expect(cleared.body.item.contentVersion).toBe(contentVersion);
      const notYet = await call(`/api/content/${id}/stage`, { token: claude, json: { to: "scheduled" } });
      expect(notYet.status).toBe(409);
      expect(notYet.body.missing).toEqual([key]);
      expect((await call(`/api/content/${id}/approvals`, { token: claude })).body.blockers).toEqual([]);
      expect((await call("/api/content/approvals", { token: claude })).body.items.find((i: { id: string }) => i.id === id)).toMatchObject({ missing: [key], ready: false });

      // A person's approval (recorded directly here: the browser session is covered by the web tests).
      await client.query(`INSERT INTO content_approvals (account_id, id, number, item_id, item_version, platform_account, decision, decided_by, via)
        SELECT account_id, $2, 900000 + floor(random() * 99999)::int, id, $3, $4, 'approved', 'humza', 'ui' FROM content_items WHERE id = $1`, [id, `APR-T${suffix.toUpperCase()}`, contentVersion, key]);
      const ready = await call(`/api/content/${id}/approvals`, { token: claude });
      expect(ready.body).toMatchObject({ canSchedule: true, approvals: { ready: true, missing: [] } });
      const check = await call(`/api/content/${id}/publish-check`, { token: claude, json: { platformAccount: key } });
      expect(check.body).toMatchObject({ allowed: true, approvalId: `APR-T${suffix.toUpperCase()}` });

      // A real content edit makes the approval and the ticks stale.
      const latest = (await call(`/api/content/${id}`, { token: claude })).body.item;
      const edited = await call(`/api/content/${id}`, { method: "PATCH", token: claude, json: { title: `Devlog ${suffix} v2`, expectedVersion: latest.version } });
      expect(edited.body.item.contentVersion).toBe(contentVersion + 1);
      const stale = await call(`/api/content/${id}/approvals`, { token: claude });
      expect(stale.body.approvals.targets[0]).toMatchObject({ status: "stale" });
      expect(stale.body.checklist.complete).toBe(false);
      expect((await call(`/api/content/${id}/stage`, { token: claude, json: { to: "scheduled" } })).status).toBe(409);
      expect((await call(`/api/content/${id}/publish-check`, { token: claude, json: { platformAccount: key } })).body.blocks.map((b: { rule: string }) => b.rule)).toContain("approval-required");

      // Anyone may withdraw an approval, with a reason.
      expect((await call(`/api/content/${id}/approvals/APR-T${suffix.toUpperCase()}/revoke`, { token: claude, json: {} })).status).toBe(400);
      const revoked = await call(`/api/content/${id}/approvals/APR-T${suffix.toUpperCase()}/revoke`, { token: claude, json: { reason: "Title changed after approval" } });
      expect(revoked.status).toBe(200);
      expect(revoked.body.approval.revokedAt).toBeTruthy();

      // Rights records: IP decisions are a person's; other records are anyone's.
      expect((await call("/api/content/rights", { token: claude, json: { kind: "ip-decision", decision: "allow", terms: "Homage only", itemId: id } })).status).toBe(403);
      const licence = await call("/api/content/rights", { token: claude, json: { kind: "licence", holder: "Pixabay", terms: "Free to use", evidenceUrl: "https://pixabay.com/x", itemId: id } });
      expect(licence.status).toBe(201);
      expect((await call(`/api/content/rights?item=${id}`, { token: claude })).body.records.map((r: { id: string }) => r.id)).toContain(licence.body.id);
      const gone = await call(`/api/content/rights/${licence.body.id}/revoke`, { token: claude, json: { reason: "Wrong file" } });
      expect(gone.body.revokedAt).toBeTruthy();
      await call(`/api/content/${id}/archive`, { token: claude, json: {} });
    } finally {
      await client.end();
    }
  });
});
