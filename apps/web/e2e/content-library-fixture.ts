import type { Route } from "@playwright/test";

/**
 * Canned content library API (PRJ-1837) for e2e: import by link or upload,
 * versions, final/current, collections and asset links on items. Stateful
 * per page, like the content fixture it sits beside.
 */
const now = "2026-12-21T12:00:00.000Z";
// 1×1 transparent PNG, so image previews render without network.
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64");

type Asset = Record<string, unknown> & { id: string; familyId: string; title: string; kind: string; isCurrent: boolean; isFinal: boolean; version: number; archivedAt: string | null };
export interface LibraryState { assets: Asset[]; collections: { id: string; name: string; description: string | null; assets: string[] }[]; events: Record<string, unknown>[]; next: number }

function asset(n: number, over: Record<string, unknown> = {}): Asset {
  const id = `ASSET-${n}`;
  return {
    id, number: n, title: `File ${n}`, kind: "image", role: "other", storage: "postgres", filename: `file-${n}.png`, contentType: "image/png", sizeBytes: 68,
    sha256: null, url: null, source: "Library", fileUrl: `/api/content/library/${id}/file`, downloadUrl: `/api/content/library/${id}/file?download=1`,
    description: null, tags: [], characters: [], franchises: [], series: null, itemId: null, familyId: id, isCurrent: true, isFinal: false,
    provider: null, model: null, prompt: null, costPence: null, rightsOrigin: "unknown", rightsStatus: "unknown", ipRisk: "unknown", aiGenerated: null, owner: null,
    media: {}, qaFlags: [], ipFlags: [], notes: null, version: 1, createdBy: "claude", createdAt: now, updatedAt: now, archivedAt: null, ...over,
  };
}

export function newLibraryState(): LibraryState {
  return {
    assets: [
      asset(1, { title: "Water hero turnaround", role: "character-sheet", characters: ["Water hero"], tags: ["kling"], itemId: "CNT-1" }),
      asset(2, { title: "Moonlit duel take 1", kind: "video", contentType: "video/mp4", filename: "duel-1.mp4", role: "take", itemId: "CNT-1", isCurrent: false,
        media: { durationSeconds: 5, width: 1080, height: 1920, fpsClaimed: 60 }, qaFlags: ["Frame rate claimed as 60 fps but not checked on the actual file"] }),
      asset(3, { title: "Moonlit duel take 2", kind: "video", contentType: "video/mp4", filename: "duel-2.mp4", role: "take", itemId: "CNT-1", familyId: "ASSET-2",
        media: { durationSeconds: 5, width: 1080, height: 1920 }, qaFlags: ["Frame rate not checked on the actual file"] }),
      asset(4, { title: "Drive cut", kind: "video", storage: "link", url: "https://drive.google.com/file/d/abc/view", source: "Google Drive", fileUrl: null,
        downloadUrl: "https://drive.google.com/file/d/abc/view", contentType: null, filename: null, sizeBytes: null, qaFlags: ["Frame rate not checked on the actual file"] }),
    ],
    collections: [{ id: "COL-1", name: "Water hero refs", description: null, assets: ["ASSET-1"] }],
    events: [{ id: "a1", assetId: "ASSET-1", actor: "claude", via: "mcp", action: "asset_imported", after: null, note: null, at: now }],
    next: 5,
  };
}

const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
const titleFrom = (name: string) => name.replace(/^.*[\\/]/, "").replace(/\.[a-z0-9]{1,5}$/i, "").replace(/[_-]+/g, " ").trim() || "Untitled";

export function itemAssets(state: LibraryState, itemId: string) {
  return state.assets.filter((a) => a.itemId === itemId && !a.archivedAt)
    .map((a) => ({ id: a.id, title: a.title, kind: a.kind, storage: a.storage, isCurrent: a.isCurrent, isFinal: a.isFinal, createdAt: a.createdAt }));
}

function detail(state: LibraryState, a: Asset) {
  return {
    asset: a,
    versions: state.assets.filter((v) => v.familyId === a.familyId).map((v) => ({ id: v.id, title: v.title, isCurrent: v.isCurrent, isFinal: v.isFinal, createdAt: v.createdAt, qaFlags: v.qaFlags })),
    collections: state.collections.filter((c) => c.assets.includes(a.id)).map((c) => ({ id: c.id, name: c.name })),
    item: a.itemId ? { id: String(a.itemId), title: "Moonlit ruins duel", stage: "production", type: "animation" } : null,
    events: state.events.filter((e) => e.assetId === a.id),
  };
}

function add(state: LibraryState, meta: Record<string, unknown>, file: { filename: string; contentType: string } | null, url: string | null) {
  const n = state.next++;
  const familyId = typeof meta.familyId === "string" ? String(state.assets.find((a) => a.id === meta.familyId)?.familyId ?? meta.familyId) : `ASSET-${n}`;
  if (meta.familyId) for (const a of state.assets) if (a.familyId === familyId) a.isCurrent = false;
  const kind = file ? (file.contentType.split("/")[0] === "image" ? "image" : file.contentType.startsWith("video") ? "video" : "other") : "video";
  const created = asset(n, {
    title: meta.title ?? titleFrom(file?.filename ?? url ?? "link"), kind, familyId, role: meta.familyId ? "take" : "other", itemId: meta.itemId ?? null,
    media: meta.media ?? {}, qaFlags: kind === "video" ? ["Frame rate not checked on the actual file"] : [],
    ...(file ? { filename: file.filename, contentType: file.contentType } : { storage: "link", url, source: "Link", fileUrl: null, downloadUrl: url, filename: null, contentType: null, sizeBytes: null }),
  });
  state.assets.unshift(created);
  if (typeof meta.collection === "string") state.collections.find((c) => c.id === meta.collection)?.assets.push(created.id);
  state.events.unshift({ id: `a${state.events.length + 1}`, assetId: created.id, actor: "claude", via: "ui", action: meta.familyId ? "asset_version" : "asset_imported", after: null, note: null, at: now });
  return { asset: created, duplicates: [] };
}

export function fulfillLibrary(route: Route, path: string, state: LibraryState): Promise<void> | null {
  const method = route.request().method();
  const body = () => JSON.parse(route.request().postData() ?? "{}") as Record<string, unknown>;
  const facets = () => ({
    tags: [{ name: "kling", count: 1 }], characters: [{ name: "Water hero", count: 1 }], kinds: [{ name: "video", count: 3 }, { name: "image", count: 1 }],
    collections: state.collections.map((c) => ({ id: c.id, name: c.name, description: c.description, count: c.assets.length })),
    storage: { mode: "postgres", maxFileBytes: 5 * 1024 * 1024, postgresUsedBytes: 204, postgresQuotaBytes: 250 * 1024 * 1024, totalAssets: state.assets.length,
      note: "No R2 bucket is bound: files up to 5 MB are kept in the database; import anything larger as a link." },
  });

  if (path === "/api/content/library" && method === "GET") {
    const p = new URL(route.request().url()).searchParams;
    const q = p.get("q")?.toLowerCase();
    const archived = p.get("archived") ?? "hide";
    const list = state.assets.filter((a) =>
      (archived === "include" || (archived === "only" ? a.archivedAt : !a.archivedAt))
      && (!q || a.title.toLowerCase().includes(q))
      && (!p.get("kind") || a.kind === p.get("kind"))
      && (!p.get("character") || (a.characters as string[]).some((c) => c.toLowerCase() === p.get("character")!.toLowerCase()))
      && (!p.get("item") || a.itemId === p.get("item"))
      && (!p.get("collection") || state.collections.find((c) => c.id === p.get("collection"))?.assets.includes(a.id))
      && (p.get("current") !== "1" || a.isCurrent));
    return json(route, { assets: list, total: list.length, limit: 120, offset: 0, facets: facets() });
  }
  if (path === "/api/content/library" && method === "POST") {
    const b = body();
    if (typeof b.url !== "string" || !b.url.startsWith("https://")) return json(route, { error: "url must be an https link. Send a file or an https link." }, 400);
    return json(route, add(state, b, null, b.url), 201);
  }
  if (path === "/api/content/library/upload" && method === "POST") {
    const raw = route.request().postDataBuffer()?.toString("latin1") ?? "";
    const filename = /filename="([^"]*)"/.exec(raw)?.[1] ?? "upload";
    const contentType = /name="file"[^\r\n]*\r\nContent-Type: ([^\r\n]+)/i.exec(raw)?.[1] ?? "application/octet-stream";
    const metaRaw = /name="meta"\r\n\r\n([\s\S]*?)\r\n--/.exec(raw)?.[1];
    return json(route, add(state, metaRaw ? JSON.parse(metaRaw) : {}, { filename, contentType }, null), 201);
  }
  if (path === "/api/content/collections" && method === "GET") return json(route, { collections: facets().collections });
  if (path === "/api/content/collections" && method === "POST") {
    const created = { id: `COL-${state.collections.length + 1}`, name: String(body().name), description: null, assets: [] as string[] };
    state.collections.push(created);
    return json(route, { id: created.id, name: created.name, description: null, count: 0 }, 201);
  }
  const col = path.match(/^\/api\/content\/collections\/([^/]+)\/assets$/);
  if (col && method === "PUT") {
    const c = state.collections.find((x) => x.id === col[1]) ?? (col[1] === ":id" ? state.collections[0] : undefined);
    if (!c) return json(route, { error: "not found" }, 404);
    const b = body() as { assets?: string[]; add?: string[]; remove?: string[] };
    if (b.assets) c.assets = [...b.assets];
    for (const id of b.add ?? []) if (!c.assets.includes(id)) c.assets.push(id);
    c.assets = c.assets.filter((id) => !(b.remove ?? []).includes(id));
    return json(route, { id: c.id, name: c.name, assets: c.assets });
  }
  if (path === "/api/content/tags/rename" && method === "POST") return json(route, { ...body(), assets: 0, items: 0 });

  const m = path.match(/^\/api\/content\/library\/([^/]+)(?:\/(file|current|final|archive|restore))?$/);
  if (!m) return null;
  const a = state.assets.find((x) => x.id === m[1]) ?? (m[1] === ":id" ? state.assets[0] : undefined);
  if (!a) return json(route, { error: "not found" }, 404);
  if (m[2] === "file") return a.kind === "image" ? route.fulfill({ status: 200, contentType: "image/png", body: PNG }) : route.fulfill({ status: 404, body: "" });
  const log = (action: string, extra: Record<string, unknown> = {}) => state.events.unshift({ id: `a${state.events.length + 1}`, assetId: a.id, actor: "claude", via: "ui", action, after: null, note: null, at: now, ...extra });
  if (!m[2] && method === "GET") return json(route, detail(state, a));
  if (!m[2] && method === "PATCH") {
    const { expectedVersion, media, ...changes } = body();
    if (expectedVersion !== undefined && expectedVersion !== a.version) return json(route, { error: "someone else changed this asset; reload and try again" }, 409);
    Object.assign(a, changes, { version: a.version + 1, updatedAt: new Date().toISOString() });
    if (media) {
      a.media = { ...(a.media as object), ...(media as object) };
      const m2 = a.media as { fpsMeasured?: number; fpsClaimed?: number };
      a.qaFlags = m2.fpsMeasured == null ? a.qaFlags : [
        ...(m2.fpsMeasured < 24 ? [`Measured ${m2.fpsMeasured} fps: will look laggy`] : []),
        ...(m2.fpsClaimed && Math.abs(m2.fpsClaimed - m2.fpsMeasured) > 1 ? [`Claimed ${m2.fpsClaimed} fps but measured ${m2.fpsMeasured} fps`] : []),
      ];
    }
    log("asset_edited");
    return json(route, detail(state, a));
  }
  const touch = () => { a.updatedAt = new Date().toISOString(); };
  if (m[2] === "current") { for (const v of state.assets) if (v.familyId === a.familyId) v.isCurrent = v.id === a.id; touch(); log("asset_current"); return json(route, detail(state, a)); }
  if (m[2] === "final") { const was = a.isFinal; for (const v of state.assets) if (v.familyId === a.familyId) v.isFinal = v.id === a.id && !was; touch(); log(was ? "asset_unfinal" : "asset_final"); return json(route, detail(state, a)); }
  if (m[2] === "archive" || m[2] === "restore") { a.archivedAt = m[2] === "archive" ? now : null; touch(); log(`asset_${m[2]}`); return json(route, detail(state, a)); }
  return json(route, { error: "not found" }, 404);
}
