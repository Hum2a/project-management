/**
 * Character sheets and reference packs (PRJ-1838, epic PRJ-1834).
 *
 * A character is a named sheet (description, personality, voice, palette,
 * relationships, rights) with library assets in reference slots. The
 * reference pack is the one manifest a person or agent hands to a generator:
 * only current, not-archived references, with every open flag, so a pack can
 * never quietly carry an old take or an unchecked franchise asset.
 */
import { canonicalAgentKey } from "./agents.ts";
import { IP_RISK_LEVELS, RIGHTS_ORIGINS, RIGHTS_STATUSES } from "./content.ts";
import { cleanList } from "./content-library.ts";

type Parse<T> = { ok: true; value: T } | { ok: false; error: string };

export const CHARACTER_LIMITS = { nameMax: 80, textMax: 4000, paletteMax: 24, relationshipsMax: 40, referencesMax: 120, labelMax: 60 } as const;

/** Where a reference sits on the sheet. Expressions, poses and outfits carry their own label. */
export const REFERENCE_SLOTS = ["turnaround-front", "turnaround-three-quarter", "turnaround-side", "turnaround-back", "expression", "pose", "outfit", "palette", "other"] as const;
export type ReferenceSlot = (typeof REFERENCE_SLOTS)[number];
export const SLOT_LABEL: Record<ReferenceSlot, string> = {
  "turnaround-front": "Front", "turnaround-three-quarter": "Three-quarter", "turnaround-side": "Side", "turnaround-back": "Back",
  expression: "Expression", pose: "Pose", outfit: "Outfit", palette: "Palette", other: "Other",
};
export const TURNAROUND_SLOTS = REFERENCE_SLOTS.filter((s) => s.startsWith("turnaround-"));

export const RELATIONSHIP_KINDS = ["friend", "rival", "family", "partner", "mentor", "student", "enemy", "teammate", "other"] as const;

export interface PaletteColour { name: string; hex: string }
export interface Relationship { character: string; kind: (typeof RELATIONSHIP_KINDS)[number]; note: string | null }
export interface CharacterDraft {
  name?: string; aliases?: string[]; series?: string | null; description?: string | null; personality?: string | null; voice?: string | null;
  palette?: PaletteColour[]; relationships?: Relationship[]; rightsOrigin?: string; rightsStatus?: string; ipRisk?: string;
  franchises?: string[]; owner?: string | null; notes?: string | null;
}
export interface ReferenceInput { assetId: string; slot: ReferenceSlot; label: string | null; primary: boolean }

const KNOWN = new Set(["name", "aliases", "series", "description", "personality", "voice", "palette", "relationships", "rightsOrigin", "rightsStatus", "ipRisk",
  "franchises", "owner", "notes", "expectedVersion"]);

function text(raw: Record<string, unknown>, key: string, max: number): Parse<string | null | undefined> {
  if (!(key in raw)) return { ok: true, value: undefined };
  const value = raw[key];
  if (value === null) return { ok: true, value: null };
  if (typeof value !== "string") return { ok: false, error: `${key} must be text` };
  if (value.length > max) return { ok: false, error: `${key} is too long (max ${max})` };
  return { ok: true, value: value.trim() || null };
}

export const normaliseHex = (value: string): string | null => {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value.trim());
  if (!m) return null;
  const hex = m[1]!.length === 3 ? [...m[1]!].map((c) => c + c).join("") : m[1]!;
  return `#${hex.toLowerCase()}`;
};

/** Parses a character create (name required) or edit (everything optional). Unknown fields are refused. */
export function parseCharacterDraft(input: unknown, mode: "create" | "edit"): Parse<CharacterDraft> {
  if (!input || typeof input !== "object" || Array.isArray(input)) return { ok: false, error: "body must be an object" };
  const raw = input as Record<string, unknown>;
  const unknown = Object.keys(raw).filter((k) => !KNOWN.has(k));
  if (unknown.length) return { ok: false, error: `unknown field(s): ${unknown.join(", ")}` };
  const draft: CharacterDraft = {};
  if ("name" in raw || mode === "create") {
    if (typeof raw.name !== "string" || !raw.name.trim()) return { ok: false, error: "name is required" };
    const name = raw.name.trim().replace(/\s+/g, " ");
    if (name.length > CHARACTER_LIMITS.nameMax) return { ok: false, error: `name is too long (max ${CHARACTER_LIMITS.nameMax})` };
    draft.name = name;
  }
  for (const [key, max] of [["series", 120], ["description", CHARACTER_LIMITS.textMax], ["personality", CHARACTER_LIMITS.textMax], ["voice", CHARACTER_LIMITS.textMax],
    ["owner", 80], ["notes", CHARACTER_LIMITS.textMax]] as const) {
    const parsed = text(raw, key, max);
    if (!parsed.ok) return parsed;
    if (parsed.value !== undefined) draft[key] = parsed.value;
  }
  if (draft.owner) draft.owner = canonicalAgentKey(draft.owner) ?? draft.owner.toLowerCase();
  for (const key of ["aliases", "franchises"] as const) {
    if (!(key in raw)) continue;
    const parsed = cleanList(raw[key], key);
    if (!parsed.ok) return parsed;
    draft[key] = parsed.value;
  }
  if (draft.aliases && draft.name) draft.aliases = draft.aliases.filter((a) => a.toLowerCase() !== draft.name!.toLowerCase());
  for (const [key, values] of [["rightsOrigin", RIGHTS_ORIGINS], ["rightsStatus", RIGHTS_STATUSES], ["ipRisk", IP_RISK_LEVELS]] as const) {
    if (!(key in raw)) continue;
    if (!(values as readonly unknown[]).includes(raw[key])) return { ok: false, error: `${key} must be one of ${values.join(", ")}` };
    draft[key] = raw[key] as string;
  }
  if ("palette" in raw) {
    if (!Array.isArray(raw.palette) || raw.palette.length > CHARACTER_LIMITS.paletteMax) return { ok: false, error: `palette must be a list of up to ${CHARACTER_LIMITS.paletteMax} colours` };
    const palette: PaletteColour[] = [];
    for (const entry of raw.palette) {
      const e = entry as Record<string, unknown>;
      const hex = typeof e?.hex === "string" ? normaliseHex(e.hex) : null;
      if (!hex) return { ok: false, error: "each palette colour needs a hex like #1a2b3c" };
      const name = typeof e.name === "string" ? e.name.trim().slice(0, CHARACTER_LIMITS.labelMax) : "";
      palette.push({ name: name || hex, hex });
    }
    draft.palette = palette;
  }
  if ("relationships" in raw) {
    if (!Array.isArray(raw.relationships) || raw.relationships.length > CHARACTER_LIMITS.relationshipsMax) return { ok: false, error: `relationships must be a list of up to ${CHARACTER_LIMITS.relationshipsMax}` };
    const out: Relationship[] = [];
    for (const entry of raw.relationships) {
      const e = entry as Record<string, unknown>;
      const character = typeof e?.character === "string" ? e.character.trim().slice(0, CHARACTER_LIMITS.nameMax) : "";
      if (!character) return { ok: false, error: "each relationship needs a character" };
      const kind = (e.kind ?? "other") as Relationship["kind"];
      if (!RELATIONSHIP_KINDS.includes(kind)) return { ok: false, error: `relationship kind must be one of ${RELATIONSHIP_KINDS.join(", ")}` };
      out.push({ character, kind, note: typeof e.note === "string" && e.note.trim() ? e.note.trim().slice(0, 400) : null });
    }
    draft.relationships = out;
  }
  const origin = draft.rightsOrigin;
  if (origin === "fan-inspired" && draft.ipRisk === "none") return { ok: false, error: "fan-inspired characters cannot be IP risk none" };
  return { ok: true, value: draft };
}

/** Parses the full ordered list of references. One primary at most; the same asset may fill several slots. */
export function parseReferences(input: unknown): Parse<ReferenceInput[]> {
  const list = (input as { references?: unknown })?.references;
  if (!Array.isArray(list) || list.length > CHARACTER_LIMITS.referencesMax) return { ok: false, error: `references must be a list of up to ${CHARACTER_LIMITS.referencesMax}` };
  const out: ReferenceInput[] = [];
  for (const entry of list) {
    const e = entry as Record<string, unknown>;
    if (typeof e?.assetId !== "string" || !/^asset-\d+$/i.test(e.assetId.trim())) return { ok: false, error: "each reference needs an assetId like ASSET-12" };
    const slot = (e.slot ?? "other") as ReferenceSlot;
    if (!REFERENCE_SLOTS.includes(slot)) return { ok: false, error: `slot must be one of ${REFERENCE_SLOTS.join(", ")}` };
    const label = typeof e.label === "string" && e.label.trim() ? e.label.trim().slice(0, CHARACTER_LIMITS.labelMax) : null;
    if (["expression", "pose", "outfit"].includes(slot) && !label) return { ok: false, error: `${SLOT_LABEL[slot].toLowerCase()} references need a label (for example "angry")` };
    const assetId = e.assetId.trim().toUpperCase();
    if (out.some((r) => r.assetId === assetId && r.slot === slot && r.label === label)) continue;
    out.push({ assetId, slot, label, primary: e.primary === true });
  }
  if (out.filter((r) => r.primary).length > 1) return { ok: false, error: "only one reference can be the primary image" };
  if (TURNAROUND_SLOTS.some((slot) => out.filter((r) => r.slot === slot).length > 1)) return { ok: false, error: "each turnaround view takes one reference" };
  return { ok: true, value: out };
}

/** Warnings that stay on the sheet until resolved. */
export function characterFlags(c: { rightsOrigin: string; rightsStatus: string; ipRisk: string; franchises: string[] }, references: { slot: string }[]): string[] {
  const flags: string[] = [];
  if (c.rightsOrigin === "fan-inspired" || c.franchises.length) flags.push(`Draws on ${c.franchises.join(", ") || "an existing franchise"}: needs a human rights decision before use. Never use ripped or downloaded franchise art.`);
  if (c.ipRisk === "high") flags.push("High IP risk");
  if (c.rightsStatus === "blocked") flags.push("Rights blocked: do not use");
  const missing = TURNAROUND_SLOTS.filter((slot) => !references.some((r) => r.slot === slot));
  if (missing.length && missing.length < TURNAROUND_SLOTS.length) flags.push(`Turnaround missing: ${missing.map((s) => SLOT_LABEL[s].toLowerCase()).join(", ")}`);
  if (!references.length) flags.push("No reference images yet");
  return flags;
}

export interface PackAsset {
  id: string; title: string; kind: string; isCurrent: boolean; archivedAt: string | null; fileUrl: string | null; url: string | null;
  contentType: string | null; qaFlags: string[]; ipFlags: string[];
}
export interface PackCharacter {
  id: string; name: string; aliases: string[]; series: string | null; description: string | null; personality: string | null; voice: string | null;
  palette: PaletteColour[]; relationships: Relationship[]; flags: string[];
}

/**
 * The reference pack. Absolute file links when an origin is given, so the
 * manifest can be pasted anywhere. Skipped references say why.
 */
export function buildReferencePack(character: PackCharacter, references: (ReferenceInput & { asset: PackAsset | null })[], origin?: string) {
  const abs = (path: string | null) => (path && origin ? `${origin.replace(/\/$/, "")}${path}` : path);
  const included: { slot: ReferenceSlot; label: string | null; primary: boolean; assetId: string; title: string; kind: string; file: string | null; contentType: string | null; flags: string[] }[] = [];
  const skipped: { assetId: string; slot: ReferenceSlot; reason: string }[] = [];
  for (const ref of references) {
    const a = ref.asset;
    if (!a) { skipped.push({ assetId: ref.assetId, slot: ref.slot, reason: "asset no longer exists" }); continue; }
    if (a.archivedAt) { skipped.push({ assetId: a.id, slot: ref.slot, reason: "archived" }); continue; }
    if (!a.isCurrent) { skipped.push({ assetId: a.id, slot: ref.slot, reason: "not the current version: make the newest take current or update the sheet" }); continue; }
    included.push({ slot: ref.slot, label: ref.label, primary: ref.primary, assetId: a.id, title: a.title, kind: a.kind, file: abs(a.fileUrl) ?? a.url, contentType: a.contentType,
      flags: [...a.qaFlags, ...a.ipFlags] });
  }
  const flags = [...character.flags, ...included.flatMap((r) => r.flags.map((f) => `${r.assetId}: ${f}`))];
  return {
    character: { id: character.id, name: character.name, aliases: character.aliases, series: character.series, description: character.description,
      personality: character.personality, voice: character.voice, palette: character.palette, relationships: character.relationships },
    references: included, skipped, flags,
    ready: flags.length === 0 && skipped.length === 0 && included.length > 0,
  };
}

/** Plain text of the pack, for pasting into a prompt. */
export function referencePackText(pack: ReturnType<typeof buildReferencePack>): string {
  const c = pack.character;
  const lines = [`Character: ${c.name}${c.aliases.length ? ` (also ${c.aliases.join(", ")})` : ""}${c.series ? ` · ${c.series}` : ""}`];
  if (c.description) lines.push(`Look: ${c.description}`);
  if (c.personality) lines.push(`Personality: ${c.personality}`);
  if (c.voice) lines.push(`Voice: ${c.voice}`);
  if (c.palette.length) lines.push(`Palette: ${c.palette.map((p) => `${p.name} ${p.hex}`).join(", ")}`);
  if (c.relationships.length) lines.push(`Relationships: ${c.relationships.map((r) => `${r.kind} of ${r.character}${r.note ? ` (${r.note})` : ""}`).join("; ")}`);
  if (pack.references.length) {
    lines.push("References:");
    for (const r of pack.references) lines.push(`- ${SLOT_LABEL[r.slot]}${r.label ? ` (${r.label})` : ""}${r.primary ? " [primary]" : ""}: ${r.title} ${r.file ?? ""}`.trimEnd());
  }
  if (pack.flags.length) lines.push(`Check first: ${pack.flags.join("; ")}`);
  return lines.join("\n");
}
