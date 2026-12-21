import { API_ENDPOINTS, hashBoardToken } from "@pm/core";
import pg from "pg";
import { describe, expect, it } from "vitest";
import worker from "../src/index.ts";
import { assetRow, parseLibraryQuery } from "../src/content-library.ts";

const databaseUrl = process.env.DATABASE_URL ?? "";
const enabled = databaseUrl.startsWith("postgres") && !databaseUrl.includes("neon.tech");

let ip = 0;
async function call(path: string, init: RequestInit & { token?: string; json?: unknown; form?: FormData } = {}) {
  ip += 1;
  const headers: Record<string, string> = { "cf-connecting-ip": `198.51.100.${(ip % 250) + 1}` };
  if (init.token) headers.authorization = `Bearer ${init.token}`;
  if (init.json !== undefined) headers["content-type"] = "application/json";
  const body = init.form ?? (init.json !== undefined ? JSON.stringify(init.json) : undefined);
  const method = init.method ?? (body !== undefined ? "POST" : "GET");
  const request = new Request(`http://pm.test${path}`, { method, headers, body });
  const response = await worker.fetch(request, { DATABASE_URL: databaseUrl, ADMIN_TOKEN: "test-admin", ASSETS: { fetch: () => Promise.resolve(new Response("asset")) } } as never, {} as ExecutionContext);
  const raw = new Uint8Array(await response.arrayBuffer());
  const text = new TextDecoder().decode(raw);
  // biome-ignore lint/suspicious/noExplicitAny: test reads arbitrary JSON shapes
  let parsed: any = null;
  try { parsed = text ? JSON.parse(text) : null; } catch { parsed = text; }
  return { status: response.status, body: parsed, raw, headers: response.headers };
}

describe("content library (pure)", () => {
  it("every library route is catalogued", () => {
    const paths = API_ENDPOINTS.filter((e) => e.tag === "Content").map((e) => `${e.method} ${e.path}`);
    for (const key of ["GET /api/content/library", "POST /api/content/library", "POST /api/content/library/upload", "GET /api/content/library/:id",
      "GET /api/content/library/:id/file", "PATCH /api/content/library/:id", "POST /api/content/tags/rename", "PUT /api/content/collections/:id/assets"]) {
      expect(paths).toContain(key);
    }
  });
  it("parses library queries strictly", () => {
    const q = (values: Record<string, string>) => parseLibraryQuery((key) => values[key]);
    expect(q({})).toMatchObject({ limit: 60, archived: "hide", currentOnly: false });
    expect(q({ kind: "hologram" })).toMatchObject({ error: expect.stringContaining("kind") });
    expect(q({ archived: "maybe" })).toMatchObject({ error: expect.stringContaining("archived") });
    expect(q({ limit: "9999", current: "1" })).toMatchObject({ limit: 200, currentOnly: true });
  });
  it("row mapper flags unverified video frame rate and keeps links as links", () => {
    const video = assetRow({ id: "ASSET-1", number: 1, title: "Duel", kind: "video", storage: "postgres", size_bytes: 10, media: { fpsClaimed: 60 }, family_id: "ASSET-1" });
    expect(video.qaFlags[0]).toMatch(/claimed as 60 fps but not checked/);
    expect(video.fileUrl).toBe("/api/content/library/ASSET-1/file");
    const link = assetRow({ id: "ASSET-2", number: 2, title: "Drive cut", kind: "video", storage: "link", url: "https://drive.google.com/x", link_host: "drive.google.com", family_id: "ASSET-2" });
    expect(link.fileUrl).toBeNull();
    expect(link.downloadUrl).toBe("https://drive.google.com/x");
    expect(link.source).toBe("Google Drive");
  });
  it("imports need a token", async () => {
    expect((await call("/api/content/library", { json: { url: "https://example.com/a.mp4" } })).status).toBe(401);
  });
});

describe.skipIf(!enabled)("content library against Postgres (PRJ-1837)", () => {
  const claude = `test-library-claude-${crypto.randomUUID()}`;
  const suffix = crypto.randomUUID().slice(0, 8);

  it("imports files and links without metadata, versions, collections, tags, and links items both ways", async () => {
    const client = new pg.Client({ connectionString: databaseUrl });
    await client.connect();
    try {
      await client.query("DELETE FROM agent_board_tokens WHERE id = 'test:library:claude'");
      await client.query("INSERT INTO agent_board_tokens (id, agent, token_hash) VALUES ($1, 'claude', $2)", ["test:library:claude", await hashBoardToken(claude)]);
    } finally {
      await client.end();
    }

    // A link with no metadata at all: title from the path, kind from the extension.
    const link = await call("/api/content/library", { token: claude, json: { url: `https://drive.google.com/files/moonlit_duel-${suffix}.mp4` } });
    expect(link.status).toBe(201);
    expect(link.body.asset).toMatchObject({ storage: "link", kind: "video", source: "Google Drive", title: `moonlit duel ${suffix}` });
    expect(link.body.asset.qaFlags).toContain("Frame rate not checked on the actual file");
    expect((await call("/api/content/library", { token: claude, json: { url: "http://example.com/a.mp4" } })).status).toBe(400);
    expect((await call("/api/content/library", { token: claude, json: { url: "https://127.0.0.1/a.mp4" } })).status).toBe(400);

    // A small file as base64, with a character and a tag; served back byte for byte.
    const bytes = new TextEncoder().encode(`turnaround ${suffix}`);
    const file = await call("/api/content/library", { token: claude, json: {
      filename: `Water_hero turnaround ${suffix}.png`, contentType: "image/png", dataBase64: btoa(String.fromCharCode(...bytes)),
      characters: ["Water hero"], tags: [`kling-${suffix}`], role: "character-sheet",
    } });
    expect(file.status).toBe(201);
    expect(file.body.asset).toMatchObject({ storage: "postgres", kind: "image", role: "character-sheet", sizeBytes: bytes.length });
    const id = file.body.asset.id as string;
    const served = await call(`/api/content/library/${id}/file`, { token: claude });
    expect(served.status).toBe(200);
    expect(new TextDecoder().decode(served.raw)).toBe(`turnaround ${suffix}`);
    expect(served.headers.get("content-security-policy")).toContain("sandbox");
    // Re-importing the same bytes is allowed but reported.
    const again = await call("/api/content/library", { token: claude, json: { filename: "copy.png", contentType: "image/png", dataBase64: btoa(String.fromCharCode(...bytes)) } });
    expect(again.status).toBe(201);
    expect(again.body.duplicates).toContain(id);

    // Multipart upload, as the UI sends it.
    const form = new FormData();
    form.set("file", new File([new TextEncoder().encode("frames")], `take-${suffix}.mp4`, { type: "video/mp4" }));
    form.set("meta", JSON.stringify({ familyId: link.body.asset.id, media: { fpsClaimed: 60, width: 1080, height: 1920 } }));
    const take = await call("/api/content/library/upload", { token: claude, form });
    expect(take.status).toBe(201);
    expect(take.body.asset).toMatchObject({ role: "take", familyId: link.body.asset.id, isCurrent: true });

    // Versions: the new take is current, the link is not; final is a toggle.
    const linkDetail = await call(`/api/content/library/${link.body.asset.id}`, { token: claude });
    expect(linkDetail.body.asset.isCurrent).toBe(false);
    expect(linkDetail.body.versions.map((v: { id: string }) => v.id)).toEqual([link.body.asset.id, take.body.asset.id]);
    expect((await call(`/api/content/library/${link.body.asset.id}/current`, { token: claude, json: {} })).body.asset.isCurrent).toBe(true);
    expect((await call(`/api/content/library/${take.body.asset.id}/final`, { token: claude, json: {} })).body.asset.isFinal).toBe(true);

    // Recording a measured frame rate needs the method, and flags a mismatch.
    expect((await call(`/api/content/library/${take.body.asset.id}`, { method: "PATCH", token: claude, json: { media: { fpsMeasured: 10 } } })).status).toBe(400);
    const measured = await call(`/api/content/library/${take.body.asset.id}`, { method: "PATCH", token: claude, json: { media: { fpsMeasured: 10, fpsMethod: "ffprobe" } } });
    expect(measured.status).toBe(200);
    expect(measured.body.asset.qaFlags).toEqual(expect.arrayContaining(["Measured 10 fps: will look laggy", "Claimed 60 fps but measured 10 fps"]));
    expect(measured.body.asset.media.fpsCheckedBy).toBe("claude");
    // Optimistic edits and immutable files.
    expect((await call(`/api/content/library/${id}`, { method: "PATCH", token: claude, json: { title: "x", expectedVersion: 99 } })).status).toBe(409);
    expect((await call(`/api/content/library/${id}`, { method: "PATCH", token: claude, json: { url: "https://example.com/b.png" } })).status).toBe(400);

    // Two-way link with a content item.
    const item = await call("/api/content", { token: claude, json: { title: `Library link ${suffix}`, type: "animation" } });
    expect(item.status).toBe(201);
    const linked = await call(`/api/content/library/${id}`, { method: "PATCH", token: claude, json: { itemId: item.body.item.id } });
    expect(linked.body.item).toMatchObject({ id: item.body.item.id });
    const itemDetail = await call(`/api/content/${item.body.item.id}`, { token: claude });
    expect(itemDetail.body.assets.map((a: { id: string }) => a.id)).toContain(id);

    // Collections and search.
    const collection = await call("/api/content/collections", { token: claude, json: { name: `Water hero refs ${suffix}` } });
    expect(collection.status).toBe(201);
    expect((await call(`/api/content/collections/${collection.body.id}/assets`, { method: "PUT", token: claude, json: { assets: [id, "ASSET-999999"] } })).status).toBe(400);
    expect((await call(`/api/content/collections/${collection.body.id}/assets`, { method: "PUT", token: claude, json: { assets: [id] } })).status).toBe(200);
    // Add and remove in place, as the asset page does.
    const added = await call(`/api/content/collections/${collection.body.id}/assets`, { method: "PUT", token: claude, json: { add: [take.body.asset.id] } });
    expect(added.body.assets).toEqual([id, take.body.asset.id]);
    const removed = await call(`/api/content/collections/${collection.body.id}/assets`, { method: "PUT", token: claude, json: { remove: [take.body.asset.id] } });
    expect(removed.body.assets).toEqual([id]);
    expect((await call(`/api/content/collections/${collection.body.id}/assets`, { method: "PUT", token: claude, json: { assets: [id], add: [id] } })).status).toBe(400);
    const inCollection = await call(`/api/content/library?collection=${collection.body.id}`, { token: claude });
    expect(inCollection.body.assets.map((a: { id: string }) => a.id)).toEqual([id]);
    const byCharacter = await call(`/api/content/library?character=water%20hero&q=${suffix}`, { token: claude });
    expect(byCharacter.body.assets.map((a: { id: string }) => a.id)).toContain(id);
    expect(byCharacter.body.facets.storage.mode).toBe("postgres");

    // Tag rename reaches assets and items.
    const renamed = await call("/api/content/tags/rename", { token: claude, json: { from: `KLING-${suffix}`, to: `kling 2-${suffix}` } });
    expect(renamed.body.assets).toBeGreaterThanOrEqual(1);
    expect((await call(`/api/content/library/${id}`, { token: claude })).body.asset.tags).toEqual([`kling 2-${suffix}`]);

    // Archive hides it from the default list; history records every step with the surface.
    await call(`/api/content/library/${id}/archive`, { token: claude, json: {} });
    const hidden = await call(`/api/content/library?q=${suffix}`, { token: claude });
    expect(hidden.body.assets.map((a: { id: string }) => a.id)).not.toContain(id);
    const history = await call(`/api/content/library/${id}`, { token: claude });
    expect(history.body.events.map((e: { action: string }) => e.action)).toEqual(expect.arrayContaining(["asset_imported", "asset_edited", "asset_archive"]));
    expect(history.body.events.every((e: { via: string }) => e.via === "api")).toBe(true);
  });
});
