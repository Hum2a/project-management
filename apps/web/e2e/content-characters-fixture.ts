import type { Route } from "@playwright/test";
import type { LibraryState } from "./content-library-fixture";

/**
 * Canned character sheets API (PRJ-1838) for e2e: sheets, reference slots,
 * the reference pack, rename and archive. Stateful per page; references point
 * at the library fixture's assets.
 */
const now = "2026-12-21T12:00:00.000Z";
type Ref = { assetId: string; slot: string; label: string | null; primary: boolean };
type Character = Record<string, unknown> & { id: string; name: string; version: number; archivedAt: string | null; refs: Ref[]; palette: { name: string; hex: string }[] };
export interface CharacterState { characters: Character[]; events: Record<string, unknown>[]; next: number }

const SLOT_LABEL: Record<string, string> = {
  "turnaround-front": "Front", "turnaround-three-quarter": "Three-quarter", "turnaround-side": "Side", "turnaround-back": "Back",
  expression: "Expression", pose: "Pose", outfit: "Outfit", palette: "Palette", other: "Other",
};
const TURNAROUND = ["turnaround-front", "turnaround-three-quarter", "turnaround-side", "turnaround-back"];

export function newCharacterState(): CharacterState {
  return {
    characters: [{
      id: "CHAR-1", number: 1, name: "Water hero", aliases: ["Aqua"], series: "Anime duels", description: "Blue coat, silver hair", personality: "Calm, protective",
      voice: null, palette: [{ name: "Sea", hex: "#11aabb" }, { name: "Silver", hex: "#c0c0c0" }], relationships: [{ character: "Shadow beast", kind: "rival", note: null }],
      rightsOrigin: "original", rightsStatus: "cleared", ipRisk: "none", franchises: [], owner: "humza", notes: null, version: 1, createdBy: "humza",
      createdAt: now, updatedAt: now, archivedAt: null,
      refs: [{ assetId: "ASSET-1", slot: "turnaround-front", label: null, primary: true }],
    }],
    events: [{ id: "c1", characterId: "CHAR-1", actor: "humza", via: "ui", action: "character_created", after: null, note: null, at: now }],
    next: 2,
  };
}

const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
const publicChar = ({ refs: _r, ...c }: Character) => c;

function flags(c: Character) {
  const out: string[] = [];
  if (c.rightsOrigin === "fan-inspired") out.push("Fan-inspired: needs an IP decision before publishing");
  if (!c.refs.length) out.push("No reference images yet");
  else {
    const missing = TURNAROUND.filter((s) => !c.refs.some((r) => r.slot === s)).map((s) => SLOT_LABEL[s]!.toLowerCase());
    if (missing.length) out.push(`Turnaround missing: ${missing.join(", ")}`);
  }
  return out;
}

export function fulfillCharacters(route: Route, path: string, state: CharacterState, library: LibraryState): Promise<void> | null {
  if (!path.startsWith("/api/content/characters")) return null;
  const method = route.request().method();
  const body = () => JSON.parse(route.request().postData() ?? "{}") as Record<string, unknown>;
  const names = (c: Character) => [c.name, ...(c.aliases as string[])].map((n) => n.toLowerCase());
  const detail = (c: Character) => ({
    character: publicChar(c), flags: flags(c),
    references: c.refs.flatMap((r) => { const asset = library.assets.find((a) => a.id === r.assetId); return asset ? [{ ...r, slotLabel: SLOT_LABEL[r.slot], asset }] : []; }),
    featured: library.assets.filter((a) => !a.archivedAt && (a.characters as string[]).some((n) => names(c).includes(n.toLowerCase()))),
    items: [{ id: "CNT-1", title: "Moonlit ruins duel", type: "animation", stage: "production" }],
    events: state.events.filter((e) => e.characterId === c.id),
  });
  const log = (c: Character, action: string, note: string | null = null) =>
    state.events.unshift({ id: `c${state.events.length + 1}`, characterId: c.id, actor: "claude", via: "ui", action, after: null, note, at: now });

  if (path === "/api/content/characters" && method === "GET") {
    const p = new URL(route.request().url()).searchParams;
    const q = p.get("q")?.toLowerCase();
    const list = state.characters.filter((c) => (p.get("archived") === "include" || !c.archivedAt) && (!q || names(c).some((n) => n.includes(q))));
    return json(route, { characters: list.map((c) => ({ ...publicChar(c), referenceCount: c.refs.length, flags: flags(c),
      cover: c.refs[0] ? { assetId: c.refs[0].assetId, kind: "image", fileUrl: `/api/content/library/${c.refs[0].assetId}/file` } : null })) });
  }
  if (path === "/api/content/characters" && method === "POST") {
    const b = body();
    const name = String(b.name ?? "").trim();
    if (!name) return json(route, { error: "name is required" }, 400);
    if (state.characters.some((c) => !c.archivedAt && c.name.toLowerCase() === name.toLowerCase())) return json(route, { error: `${name} already has a sheet` }, 409);
    const n = state.next++;
    const c: Character = { ...publicChar(state.characters[0]!), id: `CHAR-${n}`, number: n, name, aliases: [], series: (b.series as string) ?? null, description: null,
      personality: null, palette: [], relationships: [], rightsOrigin: "unknown", rightsStatus: "unknown", ipRisk: "unknown", version: 1, archivedAt: null, refs: [] };
    state.characters.push(c);
    log(c, "character_created");
    return json(route, detail(c), 201);
  }
  const m = path.match(/^\/api\/content\/characters\/([^/]+)(?:\/(references|pack|archive|restore))?$/);
  if (!m) return json(route, { error: "not found" }, 404);
  const ref = decodeURIComponent(m[1]!);
  // The contract test probes the literal ":id" path.
  const c = state.characters.find((x) => x.id === ref.toUpperCase() || x.name.toLowerCase() === ref.toLowerCase()) ?? (ref === ":id" ? state.characters[0] : undefined);
  if (!c) return json(route, { error: "not found" }, 404);
  const action = m[2];
  if (!action && method === "GET") return json(route, detail(c));
  if (!action && method === "PATCH") {
    const { expectedVersion, ...rest } = body();
    if (expectedVersion !== c.version) return json(route, { error: "someone else changed this sheet; reload and try again" }, 409);
    const old = c.name;
    Object.assign(c, rest, { version: c.version + 1 });
    if (rest.name && rest.name !== old) {
      for (const a of library.assets) a.characters = (a.characters as string[]).map((n) => (n.toLowerCase() === old.toLowerCase() ? String(rest.name) : n));
      log(c, "character_edited", `Renamed from ${old}`);
    } else log(c, "character_edited");
    return json(route, detail(c));
  }
  if (action === "references" && method === "PUT") {
    const refs = (body().references as Ref[] | undefined) ?? [];
    const unknown = refs.filter((r) => !library.assets.some((a) => a.id === r.assetId));
    if (unknown.length) return json(route, { error: `unknown asset(s): ${unknown.map((r) => r.assetId).join(", ")}` }, 400);
    c.refs = refs.map((r) => ({ assetId: r.assetId, slot: r.slot ?? "other", label: r.label ?? null, primary: Boolean(r.primary) }));
    for (const r of c.refs) { const a = library.assets.find((x) => x.id === r.assetId)!; if (!(a.characters as string[]).includes(c.name)) a.characters = [...(a.characters as string[]), c.name]; }
    log(c, "character_references");
    return json(route, detail(c));
  }
  if (action === "pack" && method === "GET") {
    const live = c.refs.map((r) => ({ r, a: library.assets.find((x) => x.id === r.assetId) }));
    const references = live.filter(({ a }) => a && a.isCurrent && !a.archivedAt)
      .map(({ r, a }) => ({ slot: r.slot, label: r.label, primary: r.primary, assetId: r.assetId, title: a!.title, kind: a!.kind, file: `https://projects.test${a!.fileUrl}`, contentType: a!.contentType, flags: [] }));
    const skipped = live.filter(({ a }) => !a || !a.isCurrent || a.archivedAt).map(({ r }) => ({ assetId: r.assetId, slot: r.slot, reason: "not the current version" }));
    const f = flags(c);
    return json(route, { character: publicChar(c), references, skipped, flags: f, ready: references.length > 0 && !skipped.length && !f.length,
      text: `Character: ${c.name}\nReferences:\n${references.map((r) => `- ${SLOT_LABEL[r.slot]}: ${r.title} ${r.file}`).join("\n")}` });
  }
  if ((action === "archive" || action === "restore") && method === "POST") {
    c.archivedAt = action === "archive" ? now : null;
    c.version += 1;
    log(c, action === "archive" ? "character_archived" : "character_restored");
    return json(route, detail(c));
  }
  return json(route, { error: "not found" }, 404);
}
