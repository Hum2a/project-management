import { API_ENDPOINTS, hashBoardToken } from "@pm/core";
import pg from "pg";
import { describe, expect, it } from "vitest";
import { UPLOAD_PART_PATHS } from "../src/content-uploads.ts";
import worker from "../src/index.ts";

const databaseUrl = process.env.DATABASE_URL ?? "";
const enabled = databaseUrl.startsWith("postgres") && !databaseUrl.includes("neon.tech");
const MB = 1024 * 1024;

/** In-memory R2 with multipart uploads: enough of the binding for the upload routes. */
function fakeBucket() {
  const objects = new Map<string, Uint8Array>();
  const uploads = new Map<string, { key: string; parts: Map<number, Uint8Array> }>();
  const join = (chunks: Uint8Array[]) => { const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0)); let at = 0; for (const c of chunks) { out.set(c, at); at += c.length; } return out; };
  const body = (bytes: Uint8Array) => ({ size: bytes.length, body: new Blob([bytes]).stream(), arrayBuffer: async () => bytes.slice().buffer });
  const multipart = (key: string, uploadId: string) => ({
    uploadId,
    uploadPart: async (n: number, data: Uint8Array) => { uploads.get(uploadId)!.parts.set(n, new Uint8Array(data)); return { partNumber: n, etag: `etag-${n}-${data.length}` }; },
    complete: async (parts: { partNumber: number }[]) => {
      const upload = uploads.get(uploadId);
      if (!upload) throw new Error("no such upload");
      objects.set(key, join(parts.map((p) => upload.parts.get(p.partNumber)!)));
      uploads.delete(uploadId);
    },
    abort: async () => { uploads.delete(uploadId); },
  });
  return {
    objects,
    createMultipartUpload: async (key: string) => { const id = crypto.randomUUID(); uploads.set(id, { key, parts: new Map() }); return multipart(key, id); },
    resumeMultipartUpload: (key: string, id: string) => multipart(key, id),
    head: async (key: string) => (objects.has(key) ? { size: objects.get(key)!.length } : null),
    get: async (key: string) => (objects.has(key) ? body(objects.get(key)!) : null),
    put: async (key: string, data: Uint8Array) => { objects.set(key, new Uint8Array(data)); },
    delete: async (key: string) => { objects.delete(key); },
    list: async () => ({ objects: [] }),
  };
}

const bucket = fakeBucket();
let ip = 0;
async function call(path: string, init: { method?: string; token?: string; json?: unknown; bytes?: Uint8Array } = {}) {
  ip += 1;
  const headers: Record<string, string> = { "cf-connecting-ip": `192.0.2.${(ip % 250) + 1}` };
  if (init.token) headers.authorization = `Bearer ${init.token}`;
  if (init.json !== undefined) headers["content-type"] = "application/json";
  const requestBody = init.bytes ?? (init.json !== undefined ? JSON.stringify(init.json) : undefined);
  const request = new Request(`http://pm.test${path}`, { method: init.method ?? (requestBody !== undefined ? "POST" : "GET"), headers, body: requestBody as BodyInit | undefined });
  const response = await worker.fetch(request, { DATABASE_URL: databaseUrl, ADMIN_TOKEN: "test-admin", ARCHIVE: bucket, ASSETS: { fetch: () => Promise.resolve(new Response("asset")) } } as never, {} as ExecutionContext);
  const text = await response.text();
  // biome-ignore lint/suspicious/noExplicitAny: test reads arbitrary JSON shapes
  let body: any = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = text; }
  return { status: response.status, body };
}

async function sha(bytes: Uint8Array) {
  return [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].map((b) => b.toString(16).padStart(2, "0")).join("");
}
// Each run writes its own bytes, so a second run against the same database (coverage) starts fresh.
const runId = new TextEncoder().encode(crypto.randomUUID());
const fileOf = (size: number, seed: number) => { const bytes = Uint8Array.from({ length: size }, (_, i) => (i * 31 + seed) % 251); bytes.set(runId.slice(0, Math.min(runId.length, size)), 0); return bytes; };
const pathOf = (url: string) => new URL(url).pathname;

describe("agent uploads (pure)", () => {
  it("every upload route is catalogued", () => {
    const paths = API_ENDPOINTS.filter((e) => e.tag === "Content").map((e) => `${e.method} ${e.path}`);
    for (const key of ["POST /api/content/library/uploads", "POST /api/content/library/manifest", "GET /api/content/library/uploads/:id",
      "POST /api/content/library/uploads/:id/complete", "POST /api/content/library/uploads/:id/cancel", "PUT /api/content/uploads/:token/parts/:part"]) expect(paths).toContain(key);
  });
  it("only part links skip sign-in", () => {
    expect(UPLOAD_PART_PATHS.test("/api/content/uploads/abcdefghijklmnopqrstuvwxyz012345/parts/3")).toBe(true);
    expect(UPLOAD_PART_PATHS.test("/api/content/uploads/short/parts/3")).toBe(false);
    expect(UPLOAD_PART_PATHS.test("/api/content/library/uploads/UPL-1/complete")).toBe(false);
  });
  it("starting an upload needs a token", async () => {
    expect((await call("/api/content/library/uploads", { json: { filename: "a.png", sizeBytes: 1, sha256: "a".repeat(64) } })).status).toBe(401);
  });
});

describe.skipIf(!enabled)("agent uploads against Postgres (PRJ-1848)", () => {
  const turtwig = `test-uploads-turtwig-${crypto.randomUUID()}`;
  const suffix = crypto.randomUUID().slice(0, 8);

  it("manifest, parts, finish, character sheet, duplicates and a mismatch", async () => {
    const client = new pg.Client({ connectionString: databaseUrl });
    await client.connect();
    try {
      await client.query("DELETE FROM agent_board_tokens WHERE id = 'test:uploads:turtwig'");
      await client.query("INSERT INTO agent_board_tokens (id, agent, token_hash) VALUES ($1, 'turtwig', $2)", ["test:uploads:turtwig", await hashBoardToken(turtwig)]);
      const character = (await call("/api/content/characters", { token: turtwig, json: { name: `Uploader ${suffix}` } })).body.character.id as string;

      // A small file already in the library.
      const small = fileOf(2000, 7);
      const existing = await call("/api/content/library", { token: turtwig, json: { filename: `small-${suffix}.png`, contentType: "image/png", dataBase64: Buffer.from(small).toString("base64") } });
      expect(existing.status).toBe(201);

      const big = fileOf(5 * MB + 1234, 3);
      const bigSha = await sha(big);
      const manifest = { files: [
        { filename: `sheet-${suffix}.png`, sizeBytes: big.length, sha256: bigSha, rightsOrigin: "original", characterSheet: { character } },
        { filename: `small-again-${suffix}.png`, sizeBytes: small.length, sha256: await sha(small), characterSheet: { character } },
        { filename: `sheet-copy-${suffix}.png`, sizeBytes: big.length, sha256: bigSha },
      ] };
      const started = await call("/api/content/library/manifest", { token: turtwig, json: manifest });
      expect(started.status).toBe(200);
      expect(started.body.summary).toEqual({ started: 1, resumed: 0, duplicate: 1, error: 0 });
      expect(started.body.repeated).toEqual([`sheet-copy-${suffix}.png`]);
      const dup = started.body.results.find((r: { status: string }) => r.status === "duplicate");
      expect(dup.assetId).toBe(existing.body.asset.id);
      expect(dup.characterSheet.added).toBe(true);
      const up = started.body.results.find((r: { status: string }) => r.status === "started");
      expect(up.parts).toHaveLength(2);
      expect(up.parts.map((p: { bytes: number }) => p.bytes)).toEqual([5 * MB, 1234]);

      // A wrong size and a bad link are refused; the first part goes in.
      expect((await call(pathOf(up.parts[0].url), { method: "PUT", bytes: big.slice(0, 100) })).status).toBe(400);
      expect((await call("/api/content/uploads/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/parts/1", { method: "PUT", bytes: big.slice(0, 100) })).status).toBe(404);
      const first = await call(pathOf(up.parts[0].url), { method: "PUT", bytes: big.slice(0, 5 * MB) });
      expect(first.body).toMatchObject({ part: 1, received: 1, of: 2 });

      // Finishing early lists what is missing; running the manifest again resumes with a fresh link for part 2 only.
      const early = await call(`/api/content/library/uploads/${up.uploadId}/complete`, { token: turtwig, json: {} });
      expect(early.status).toBe(409);
      expect(early.body.upload.missing).toEqual([2]);
      const again = await call("/api/content/library/manifest", { token: turtwig, json: manifest });
      const resumed = again.body.results.find((r: { status: string }) => r.status === "resumed");
      expect(resumed.uploadId).toBe(up.uploadId);
      expect(resumed.parts.map((p: { part: number }) => p.part)).toEqual([2]);
      expect((await call(pathOf(up.parts[1].url), { method: "PUT", bytes: big.slice(5 * MB) })).status).toBe(404);
      expect((await call(pathOf(resumed.parts[0].url), { method: "PUT", bytes: big.slice(5 * MB) })).body.received).toBe(2);

      const done = await call(`/api/content/library/uploads/${up.uploadId}/complete`, { token: turtwig, json: {} });
      expect(done.status).toBe(201);
      expect(done.body.asset).toMatchObject({ id: up.assetId, storage: "r2", sha256: bigSha, sizeBytes: big.length, role: "character-sheet", rightsOrigin: "original" });
      expect(done.body.asset.characters).toContain(`Uploader ${suffix}`);
      expect(done.body.characterSheet).toMatchObject({ character, added: true });
      expect(bucket.objects.get(`content-library/${up.assetId}`)?.length).toBe(big.length);
      expect((await call(`/api/content/library/uploads/${up.uploadId}/complete`, { token: turtwig, json: {} })).status).toBe(200);
      const sheet = (await call(`/api/content/characters/${character}`)).body;
      expect(JSON.stringify(sheet)).toContain(up.assetId);

      // Run again: both files are duplicates now, and nothing new is stored.
      const third = await call("/api/content/library/manifest", { token: turtwig, json: manifest });
      expect(third.body.summary).toEqual({ started: 0, resumed: 0, duplicate: 2, error: 0 });

      // A file that does not match its SHA-256 is refused and the parts discarded.
      const liar = fileOf(900, 11);
      const wrong = await call("/api/content/library/uploads", { token: turtwig, json: { filename: `liar-${suffix}.txt`, sizeBytes: liar.length, sha256: "b".repeat(64) } });
      expect(wrong.status).toBe(201);
      await call(pathOf(wrong.body.parts[0].url), { method: "PUT", bytes: liar });
      const refused = await call(`/api/content/library/uploads/${wrong.body.uploadId}/complete`, { token: turtwig, json: {} });
      expect(refused.status).toBe(409);
      expect(refused.body.error).toContain("SHA-256");
      expect((await call(`/api/content/library/uploads/${wrong.body.uploadId}`)).body.upload.status).toBe("cancelled");
      expect((await call(`/api/content/library/${wrong.body.assetId}`)).status).toBe(404);
    } finally {
      // Later suites share this database without R2: leave no R2-stored assets behind.
      await client.query("DELETE FROM content_assets WHERE storage = 'r2' AND filename LIKE $1", [`%${suffix}%`]);
      await client.query("DELETE FROM content_uploads WHERE filename LIKE $1", [`%${suffix}%`]);
      await client.query("DELETE FROM agent_board_tokens WHERE id = 'test:uploads:turtwig'");
      await client.end();
    }
  });
});
