import { API_ENDPOINTS, hashBoardToken } from "@pm/core";
import pg from "pg";
import { describe, expect, it } from "vitest";
import worker from "../src/index.ts";
import { accountRow, itemRow, parseContentListQuery, viaOf } from "../src/content.ts";

const databaseUrl = process.env.DATABASE_URL ?? "";
const enabled = databaseUrl.startsWith("postgres") && !databaseUrl.includes("neon.tech");

let ip = 0;
async function call(path: string, init: RequestInit & { token?: string; json?: unknown } = {}) {
  ip += 1;
  const headers: Record<string, string> = { "cf-connecting-ip": `203.0.113.${(ip % 250) + 1}` };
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

describe("content routes (pure)", () => {
  it("every content route is catalogued", () => {
    const paths = API_ENDPOINTS.filter((e) => e.tag === "Content").map((e) => `${e.method} ${e.path}`);
    for (const key of ["GET /api/content/types", "GET /api/content", "POST /api/content", "POST /api/content/:id/stage", "POST /api/content/:id/publish-check", "PATCH /api/content/platform-accounts/:key"]) {
      expect(paths).toContain(key);
    }
  });
  it("maps the surface a write came through", () => {
    expect(viaOf({ via: "session" })).toBe("ui");
    expect(viaOf({ via: "mcp" })).toBe("mcp");
    expect(viaOf({ via: "board-token" })).toBe("api");
    expect(viaOf({ via: "github" })).toBe("api");
  });
  it("parses list queries strictly", () => {
    const q = (values: Record<string, string>) => parseContentListQuery((key) => values[key]);
    expect(q({})).toMatchObject({ limit: 50, offset: 0, archived: "hide" });
    expect(q({ limit: "500" })).toEqual({ error: "limit must be 1 to 200" });
    expect(q({ stage: "nowhere" })).toMatchObject({ error: expect.stringContaining("stage") });
    expect(q({ type: "hologram" })).toMatchObject({ error: expect.stringContaining("type") });
    expect(q({ archived: "maybe" })).toMatchObject({ error: expect.stringContaining("archived") });
  });
  it("row mappers keep unknown values honest and show the system rule on the account", () => {
    const item = itemRow({ id: "CNT-1", number: 1, title: "t", type: "reel", stage: "edit", rights_origin: "fan-inspired", franchises: ["Pokémon"], ip_risk: "unknown", ai_generated: null, metadata: "{}" });
    expect(item.aiGenerated).toBeNull();
    expect(item.nextStage).toBe("caption");
    expect(item.ipFlags.length).toBeGreaterThan(0);
    const account = accountRow({ key: "instagram-bounceyballer", platform: "instagram", handle: "bounceyballer", rules: {} });
    expect(account.systemRules.map((r) => r.id)).toEqual(["turtwig-bounce-instagram"]);
    expect(accountRow({ key: "k", platform: "instagram", handle: "humza.exe", rules: {} }).systemRules).toEqual([]);
  });
  it("writes need a token", async () => {
    expect((await call("/api/content", { json: { title: "x", type: "reel" } })).status).toBe(401);
  });
});

describe.skipIf(!enabled)("content management against Postgres (PRJ-1835)", () => {
  const grok = `test-content-grok-${crypto.randomUUID()}`;
  const muse = `test-content-muse-${crypto.randomUUID()}`;
  const suffix = crypto.randomUUID().slice(0, 8);
  const handle = "bounceyballer";
  const otherHandle = `humza-${suffix}`;

  it("runs the whole pipeline, enforces the approval gate and the Turtwig block, and audits it", async () => {
    const client = new pg.Client({ connectionString: databaseUrl });
    await client.connect();
    try {
      await client.query("DELETE FROM agent_board_tokens WHERE id LIKE 'test:content:%'");
      await client.query("INSERT INTO agent_board_tokens (id, agent, token_hash) VALUES ($1, 'grok', $2), ($3, 'muse', $4)",
        ["test:content:grok", await hashBoardToken(grok), "test:content:muse", await hashBoardToken(muse)]);
      await client.query("DELETE FROM content_targets WHERE platform_account IN ('instagram-bounceyballer', $1)", [`instagram-${otherHandle}`]);
      await client.query("DELETE FROM content_platform_accounts WHERE key IN ('instagram-bounceyballer', $1)", [`instagram-${otherHandle}`]);
    } finally {
      await client.end();
    }

    const types = await call("/api/content/types", { token: grok });
    expect(types.status).toBe(200);
    expect(types.body.systemRules[0].id).toBe("turtwig-bounce-instagram");

    // Platform accounts: credential references are names only.
    expect((await call("/api/content/platform-accounts", { token: grok, json: { platform: "instagram", handle: "@bounceyballer", credentialRef: "igqv-not-a-name" } })).status).toBe(400);
    const bounce = await call("/api/content/platform-accounts", { token: grok, json: { platform: "instagram", handle: "@bounceyballer", label: "Bounce Reels", connection: "manual" } });
    expect(bounce.status).toBe(201);
    expect(bounce.body.key).toBe("instagram-bounceyballer");
    expect(bounce.body.systemRules.map((r: { id: string }) => r.id)).toEqual(["turtwig-bounce-instagram"]);
    expect((await call("/api/content/platform-accounts", { token: grok, json: { platform: "instagram", handle } })).status).toBe(409);
    const other = await call("/api/content/platform-accounts", { token: grok, json: { platform: "instagram", handle: otherHandle } });
    expect(other.status).toBe(201);
    const patchedAccount = await call(`/api/content/platform-accounts/${other.body.key}`, { method: "PATCH", token: grok, json: { rules: { maxPostsPerDay: 2 } } });
    expect(patchedAccount.body.rules.maxPostsPerDay).toBe(2);
    expect((await call(`/api/content/platform-accounts/${other.body.key}`, { method: "PATCH", token: grok, json: { handle: "x" } })).status).toBe(400);

    // Create a Bounce Reel owned by Turtwig: allowed to plan, warned on the target.
    expect((await call("/api/content", { token: grok, json: { title: "x", type: "reel", targets: ["nope"] } })).status).toBe(400);
    const created = await call("/api/content", { token: grok, json: { title: `Bounce ${suffix}`, type: "reel", series: "Bounce Reels", owner: "turtwig", targets: ["instagram-bounceyballer"], tags: [suffix] } });
    expect(created.status).toBe(201);
    const id = created.body.item.id as string;
    expect(id).toMatch(/^CNT-\d+$/);
    expect(created.body.item.owner).toBe("muse");
    expect(created.body.targets[0].warnings[0]).toMatch(/never upload Bounce Reels/);
    expect(created.body.events[0]).toMatchObject({ actor: "grok", via: "api", action: "created" });

    // Stages: forward, gate, required fields, back needs a reason, blocked needs a blocker.
    expect((await call(`/api/content/${id}/stage`, { token: grok, json: { to: "edit" } })).body.item.stage).toBe("edit");
    expect((await call(`/api/content/${id}/stage`, { token: grok, json: { to: "approval" } })).status).toBe(409);
    expect((await call(`/api/content/${id}/stage`, { token: grok, json: { to: "published" } })).status).toBe(409);
    expect((await call(`/api/content/${id}/stage`, { token: grok, json: { to: "production" } })).status).toBe(400);
    const blocked = await call(`/api/content/${id}/stage`, { token: grok, json: { to: "blocked", blocker: { kind: "asset", note: "export is 10 fps", ref: "PRJ-1835" } } });
    expect(blocked.body.item).toMatchObject({ stage: "blocked", resumeStage: "edit", nextStage: "edit", blocker: { kind: "asset" } });

    // Optimistic edits.
    const version = blocked.body.item.version as number;
    expect((await call(`/api/content/${id}`, { method: "PATCH", token: grok, json: { summary: "no version" } })).status).toBe(400);
    expect((await call(`/api/content/${id}`, { method: "PATCH", token: grok, json: { summary: "stale", expectedVersion: version - 1 } })).status).toBe(409);
    const patched = await call(`/api/content/${id}`, { method: "PATCH", token: grok, json: { metadata: { durationSeconds: 12, fps: 60 }, expectedVersion: version } });
    expect(patched.status).toBe(200);
    expect(patched.body.item.version).toBe(version + 1);
    expect(patched.body.events[0]).toMatchObject({ action: "edited", after: { metadata: { fps: 60 } } });
    expect((await call(`/api/content/${id}/stage`, { token: grok, json: { to: "edit" } })).body.item.stage).toBe("edit");
    expect((await call(`/api/content/${id}/stage`, { token: grok, json: { to: "approval" } })).body.item.stage).toBe("approval");

    // Publish check: Turtwig is stopped by the system rule; everyone is stopped by the approval gate.
    const museCheck = await call(`/api/content/${id}/publish-check`, { token: muse, json: { platformAccount: "instagram-bounceyballer" } });
    expect(museCheck.body).toMatchObject({ allowed: false, systemRuleHit: "turtwig-bounce-instagram", actor: "muse" });
    const grokCheck = await call(`/api/content/${id}/publish-check`, { token: grok, json: { platformAccount: "instagram-bounceyballer" } });
    expect(grokCheck.body.allowed).toBe(false);
    expect(grokCheck.body.blocks.map((b: { rule: string }) => b.rule)).toEqual(["approval-required"]);
    const audited = await call(`/api/content/${id}`, { token: grok });
    expect(audited.body.events.find((e: { action: string }) => e.action === "rule_blocked")).toMatchObject({ actor: "muse", note: expect.stringContaining("turtwig-bounce-instagram") });

    // Targets, links, duplicate, archive and restore.
    expect((await call(`/api/content/${id}/targets`, { method: "PUT", token: grok, json: { accounts: [other.body.key] } })).body.targets.map((t: { platformAccount: string }) => t.platformAccount)).toEqual([other.body.key]);
    expect((await call(`/api/content/${id}/links`, { token: grok, json: { ticket: "not a ticket" } })).status).toBe(400);
    const linked = await call(`/api/content/${id}/links`, { token: grok, json: { ticket: "PRJ-1835" } });
    expect(linked.status).toBe(201);
    expect(linked.body.links[0]).toMatchObject({ ticket: "PRJ-1835", url: "https://projects.humza.website/issues/PRJ-1835" });
    expect((await call(`/api/content/${id}/links/PRJ-1835`, { method: "DELETE", token: grok })).body.links).toEqual([]);
    const copy = await call(`/api/content/${id}/duplicate`, { token: grok, json: {} });
    expect(copy.status).toBe(201);
    expect(copy.body.item).toMatchObject({ stage: "idea", rightsStatus: "unchecked" });
    expect((await call(`/api/content/${id}/archive`, { token: grok, json: {} })).body.item.archivedAt).toBeTruthy();
    const hidden = await call(`/api/content?tag=${suffix}`, { token: grok });
    expect(hidden.body.items.map((i: { id: string }) => i.id)).toEqual([copy.body.item.id]);
    expect((await call(`/api/content?tag=${suffix}&archived=only`, { token: grok })).body.items.map((i: { id: string }) => i.id)).toEqual([id]);
    expect((await call(`/api/content/${id}/restore`, { token: grok, json: {} })).body.item.archivedAt).toBeNull();
    expect((await call(`/api/content?q=${encodeURIComponent(`Bounce ${suffix}`)}`, { token: grok })).body.total).toBe(2);

    const summary = await call("/api/content/summary", { token: grok });
    expect(summary.status).toBe(200);
    expect(summary.body.scheduledThisWeek).toBeNull();
    expect(summary.body.byStage.approval).toBeGreaterThanOrEqual(1);
    expect((await call("/api/content/CNT-999999", { token: grok })).status).toBe(404);
  });

  it("runs every content health check against Postgres without errors", async () => {
    const token = `test-content-health-${crypto.randomUUID()}`;
    const client = new pg.Client({ connectionString: databaseUrl });
    await client.connect();
    try {
      await client.query("DELETE FROM agent_board_tokens WHERE id = 'test:content:health'");
      await client.query("INSERT INTO agent_board_tokens (id, agent, token_hash) VALUES ($1, 'grok', $2)", ["test:content:health", await hashBoardToken(token)]);
    } finally {
      await client.end();
    }
    const checked = new Set<string>();
    for (const checkId of ["content-schema", "content-pipeline", "content-planning", "content-platform-accounts", "content-budgets", "content-storage"]) {
      const run = await call("/api/health-checks/run", { token, json: { checkId } });
      expect(run.status, checkId).toBe(200);
      expect(run.body.persisted, checkId).toBe(true);
      const check = run.body.checks[0];
      expect(check.id, checkId).toBe(checkId);
      expect(check.error, checkId).toBeNull();
      expect(["green", "amber", "red"], checkId).toContain(check.status);
      if (checkId === "content-schema") expect(check.status, checkId).toBe("green");
      checked.add(check.id);
    }
    expect([...checked]).toHaveLength(6);
  });
});
