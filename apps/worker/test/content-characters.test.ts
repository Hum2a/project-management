import { API_ENDPOINTS, hashBoardToken } from "@pm/core";
import pg from "pg";
import { describe, expect, it } from "vitest";
import worker from "../src/index.ts";
import { characterRow } from "../src/content-characters.ts";

const databaseUrl = process.env.DATABASE_URL ?? "";
const enabled = databaseUrl.startsWith("postgres") && !databaseUrl.includes("neon.tech");

let ip = 0;
async function call(path: string, init: { method?: string; token?: string; json?: unknown } = {}) {
  ip += 1;
  const headers: Record<string, string> = { "cf-connecting-ip": `192.0.2.${(ip % 250) + 1}` };
  if (init.token) headers.authorization = `Bearer ${init.token}`;
  if (init.json !== undefined) headers["content-type"] = "application/json";
  const request = new Request(`http://pm.test${path}`, { method: init.method ?? (init.json !== undefined ? "POST" : "GET"), headers, body: init.json !== undefined ? JSON.stringify(init.json) : undefined });
  const response = await worker.fetch(request, { DATABASE_URL: databaseUrl, ADMIN_TOKEN: "test-admin", SITE_ORIGIN: "https://projects.test", ASSETS: { fetch: () => Promise.resolve(new Response("asset")) } } as never, {} as ExecutionContext);
  const text = await response.text();
  // biome-ignore lint/suspicious/noExplicitAny: test reads arbitrary JSON shapes
  let body: any = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = text; }
  return { status: response.status, body };
}

describe("character sheets (pure)", () => {
  it("every character route is catalogued", () => {
    const paths = API_ENDPOINTS.filter((e) => e.tag === "Content").map((e) => `${e.method} ${e.path}`);
    for (const key of ["GET /api/content/characters", "POST /api/content/characters", "GET /api/content/characters/:id", "PATCH /api/content/characters/:id",
      "PUT /api/content/characters/:id/references", "GET /api/content/characters/:id/pack"]) expect(paths).toContain(key);
  });
  it("maps rows with JSON palette and relationships", () => {
    const c = characterRow({ id: "CHAR-1", number: 1, name: "Water hero", palette: '[{"name":"Sea","hex":"#11aabb"}]', relationships: null, aliases: ["Aqua"] });
    expect(c.palette).toEqual([{ name: "Sea", hex: "#11aabb" }]);
    expect(c.relationships).toEqual([]);
    expect(c.version).toBe(1);
  });
  it("writes need a token", async () => {
    expect((await call("/api/content/characters", { json: { name: "x" } })).status).toBe(401);
  });
});

describe.skipIf(!enabled)("character sheets against Postgres (PRJ-1838)", () => {
  const claude = `test-characters-claude-${crypto.randomUUID()}`;
  const suffix = crypto.randomUUID().slice(0, 8);

  it("creates a sheet, fills reference slots, builds a pack, renames everywhere, and archives", async () => {
    const client = new pg.Client({ connectionString: databaseUrl });
    await client.connect();
    try {
      await client.query("DELETE FROM agent_board_tokens WHERE id = 'test:characters:claude'");
      await client.query("INSERT INTO agent_board_tokens (id, agent, token_hash) VALUES ($1, 'claude', $2)", ["test:characters:claude", await hashBoardToken(claude)]);
    } finally {
      await client.end();
    }
    const name = `Water hero ${suffix}`;
    const created = await call("/api/content/characters", { token: claude, json: { name, aliases: [`Aqua ${suffix}`], palette: [{ name: "Sea", hex: "1ab" }], rightsOrigin: "original" } });
    expect(created.status).toBe(201);
    const id = created.body.character.id as string;
    expect(created.body.character.palette).toEqual([{ name: "Sea", hex: "#11aabb" }]);
    expect(created.body.flags).toEqual(["No reference images yet"]);
    expect((await call("/api/content/characters", { token: claude, json: { name: name.toUpperCase() } })).status).toBe(409);
    expect((await call("/api/content/characters", { token: claude, json: { name: `Fan ${suffix}`, rightsOrigin: "fan-inspired", ipRisk: "none" } })).status).toBe(400);

    // Library files to reference: a link, a small file, and an older take.
    const front = await call("/api/content/library", { token: claude, json: { url: `https://drive.google.com/front-${suffix}.png` } });
    const angry = await call("/api/content/library", { token: claude, json: { filename: `angry-${suffix}.png`, contentType: "image/png", dataBase64: btoa("angry") } });
    const newer = await call("/api/content/library", { token: claude, json: { url: `https://drive.google.com/angry-v2-${suffix}.png`, familyId: angry.body.asset.id } });
    expect(newer.status).toBe(201);
    // An item that features the character by alias.
    const item = await call("/api/content", { token: claude, json: { title: `Feature ${suffix}`, type: "animation", characters: [`Aqua ${suffix}`] } });
    expect(item.status).toBe(201);

    expect((await call(`/api/content/characters/${id}/references`, { method: "PUT", token: claude, json: { references: [{ assetId: angry.body.asset.id, slot: "expression" }] } })).status).toBe(400);
    expect((await call(`/api/content/characters/${id}/references`, { method: "PUT", token: claude, json: { references: [{ assetId: "ASSET-99999999" }] } })).status).toBe(400);
    const refs = await call(`/api/content/characters/${id}/references`, { method: "PUT", token: claude, json: { references: [
      { assetId: front.body.asset.id, slot: "turnaround-front", primary: true },
      { assetId: angry.body.asset.id, slot: "expression", label: "angry" },
    ] } });
    expect(refs.status).toBe(200);
    expect(refs.body.references.map((r: { slot: string }) => r.slot)).toEqual(["turnaround-front", "expression"]);
    expect(refs.body.flags).toContain("Turnaround missing: three-quarter, side, back");
    // Referencing tags the file, so the library and the sheet find it.
    expect(refs.body.featured.map((a: { id: string }) => a.id)).toEqual(expect.arrayContaining([front.body.asset.id, angry.body.asset.id]));
    expect(refs.body.items.map((i: { id: string }) => i.id)).toContain(item.body.item.id);

    // The pack leaves out the older take and says why; links are absolute.
    const pack = await call(`/api/content/characters/${id}/pack`, { token: claude });
    expect(pack.status).toBe(200);
    expect(pack.body.references.map((r: { assetId: string }) => r.assetId)).toEqual([front.body.asset.id]);
    expect(pack.body.skipped).toEqual([{ assetId: angry.body.asset.id, slot: "expression", reason: expect.stringContaining("not the current version") }]);
    expect(pack.body.ready).toBe(false);
    expect(pack.body.text).toContain(`Character: ${name}`);
    // Lookup by exact name works for agents.
    expect((await call(`/api/content/characters/${encodeURIComponent(name)}`, { token: claude })).body.character.id).toBe(id);

    // Optimistic edits; rename reaches files and items.
    expect((await call(`/api/content/characters/${id}`, { method: "PATCH", token: claude, json: { personality: "Calm" } })).status).toBe(400);
    expect((await call(`/api/content/characters/${id}`, { method: "PATCH", token: claude, json: { personality: "Calm", expectedVersion: 99 } })).status).toBe(409);
    const renamed = await call(`/api/content/characters/${id}`, { method: "PATCH", token: claude, json: { name: `Tide hero ${suffix}`, expectedVersion: 1 } });
    expect(renamed.status).toBe(200);
    expect(renamed.body.character).toMatchObject({ name: `Tide hero ${suffix}`, version: 2 });
    const file = await call(`/api/content/library/${front.body.asset.id}`, { token: claude });
    expect(file.body.asset.characters).toEqual([`Tide hero ${suffix}`]);
    expect(renamed.body.events[0]).toMatchObject({ action: "character_edited", note: expect.stringContaining(`Renamed from ${name}`) });

    // Archive hides it; restore works; the list and history carry it.
    expect((await call(`/api/content/characters/${id}/archive`, { token: claude, json: {} })).status).toBe(200);
    const live = await call(`/api/content/characters?q=${suffix}`, { token: claude });
    expect(live.body.characters.map((c: { id: string }) => c.id)).not.toContain(id);
    expect((await call(`/api/content/characters/${id}/restore`, { token: claude, json: {} })).status).toBe(200);
    const listed = await call(`/api/content/characters?q=tide`, { token: claude });
    const row = listed.body.characters.find((c: { id: string }) => c.id === id);
    expect(row).toMatchObject({ referenceCount: 2, cover: { assetId: angry.body.asset.id } });
    const history = await call(`/api/content/characters/${id}`, { token: claude });
    expect(history.body.events.map((e: { action: string }) => e.action)).toEqual(expect.arrayContaining(["character_created", "character_references", "character_edited", "character_archived", "character_restored"]));
  });
});
