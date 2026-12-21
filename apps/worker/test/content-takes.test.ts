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

describe("takes and archive (pure)", () => {
  it("every take and archive route is catalogued", () => {
    const paths = API_ENDPOINTS.filter((e) => e.tag === "Content").map((e) => `${e.method} ${e.path}`);
    for (const key of ["GET /api/content/library/:id/takes", "POST /api/content/library/:id/review", "POST /api/content/library/:id/choose",
      "GET /api/content/archive", "GET /api/content/archive/:id"]) expect(paths).toContain(key);
  });
  it("reviews need a token", async () => {
    expect((await call("/api/content/library/ASSET-1/review", { json: { verdict: "keep" } })).status).toBe(401);
  });
});

describe.skipIf(!enabled)("takes and archive against Postgres (PRJ-1839)", () => {
  const claude = `test-takes-claude-${crypto.randomUUID()}`;
  const suffix = crypto.randomUUID().slice(0, 8);

  it("reviews takes, chooses a winner with a reason, and builds the archive entry", async () => {
    const client = new pg.Client({ connectionString: databaseUrl });
    await client.connect();
    try {
      await client.query("DELETE FROM agent_board_tokens WHERE id = 'test:takes:claude'");
      await client.query("INSERT INTO agent_board_tokens (id, agent, token_hash) VALUES ($1, 'claude', $2)", ["test:takes:claude", await hashBoardToken(claude)]);
    } finally {
      await client.end();
    }
    const series = `Duels ${suffix}`;
    const first = await call("/api/content/library", { token: claude, json: { url: `https://drive.google.com/take1-${suffix}.mp4`, kind: "video", series, characters: [`Hero ${suffix}`],
      prompt: `moonlit duel ${suffix}`, media: { durationSeconds: 5, fpsClaimed: 60 } } });
    expect(first.status).toBe(201);
    const familyId = first.body.asset.id as string;
    const second = await call("/api/content/library", { token: claude, json: { url: `https://drive.google.com/take2-${suffix}.mp4`, kind: "video", series, characters: [`Hero ${suffix}`],
      familyId, media: { durationSeconds: 5, fpsMeasured: 60, fpsMethod: "ffprobe" } } });
    const takeTwo = second.body.asset.id as string;

    const takes = await call(`/api/content/library/${familyId}/takes`, { token: claude });
    expect(takes.status).toBe(200);
    expect(takes.body.takes.map((t: { asset: { id: string } }) => t.asset.id)).toEqual([familyId, takeTwo]);
    expect(takes.body.compare.find((r: { label: string }) => r.label === "Frame rate")).toMatchObject({ differs: true });
    expect(takes.body.choice).toBeNull();

    // Reviews: validated, merged, audited; rejecting keeps the file.
    expect((await call(`/api/content/library/${familyId}/review`, { token: claude, json: { verdict: "great" } })).status).toBe(400);
    const rejected = await call(`/api/content/library/${familyId}/review`, { token: claude, json: { verdict: "reject", note: "laggy turn" } });
    expect(rejected.body.takes[0].review).toMatchObject({ verdict: "reject", note: "laggy turn", reviewedBy: "claude" });
    const noteOnly = await call(`/api/content/library/${familyId}/review`, { token: claude, json: { note: "laggy on the turn" } });
    expect(noteOnly.body.takes[0].review).toMatchObject({ verdict: "reject", note: "laggy on the turn" });
    expect((await call(`/api/content/library/${familyId}`, { token: claude })).body.asset.archivedAt).toBeNull();

    // Not final yet: no archive entry, with a reason.
    const early = await call(`/api/content/archive/${takeTwo}`, { token: claude });
    expect(early.status).toBe(404);
    expect(early.body.error).toContain("mark a take final first");

    // Choosing needs a reason; it makes the take current and final.
    expect((await call(`/api/content/library/${familyId}/choose`, { token: claude, json: {} })).status).toBe(400);
    const chosen = await call(`/api/content/library/${takeTwo}/choose`, { token: claude, json: { reason: "Measured 60 fps, smooth turn", final: true } });
    expect(chosen.status).toBe(200);
    expect(chosen.body.choice).toMatchObject({ assetId: takeTwo, reason: "Measured 60 fps, smooth turn", chosenBy: "claude" });
    const winner = chosen.body.takes.find((t: { asset: { id: string } }) => t.asset.id === takeTwo);
    expect(winner).toMatchObject({ chosen: true, review: { verdict: "keep" }, asset: { isCurrent: true, isFinal: true } });
    expect(chosen.body.takes[0].asset).toMatchObject({ isCurrent: false, isFinal: false });

    // Archive list and entry.
    const year = new Date().getUTCFullYear();
    const list = await call(`/api/content/archive?series=${encodeURIComponent(series)}&year=${year}`, { token: claude });
    expect(list.status).toBe(200);
    expect(list.body.entries).toEqual([expect.objectContaining({ takesTried: 2, chosenReason: "Measured 60 fps, smooth turn", asset: expect.objectContaining({ id: takeTwo }) })]);
    expect(list.body.facets.series).toEqual(expect.arrayContaining([{ name: series, count: 1 }]));
    expect((await call(`/api/content/archive?q=${suffix}`, { token: claude })).body.total).toBeGreaterThanOrEqual(1);
    expect((await call(`/api/content/archive?year=26`, { token: claude })).status).toBe(400);
    const entry = await call(`/api/content/archive/${takeTwo}`, { token: claude });
    expect(entry.status).toBe(200);
    expect(entry.body.story).toEqual([expect.stringContaining("reject (laggy on the turn)"), expect.stringContaining(": chosen")]);
    expect(entry.body.events.map((e: { action: string }) => e.action)).toEqual(expect.arrayContaining(["take_reviewed", "take_chosen"]));

    // An archived take cannot be chosen.
    await call(`/api/content/library/${familyId}/archive`, { token: claude, json: {} });
    expect((await call(`/api/content/library/${familyId}/choose`, { token: claude, json: { reason: "second thoughts" } })).status).toBe(409);
  });
});
