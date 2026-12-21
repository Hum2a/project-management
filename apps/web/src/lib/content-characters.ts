/**
 * Character sheets on the web (PRJ-1838): types mirroring the API and the
 * helpers the sheet page uses to build edits and reference lists.
 */
import type { ContentAsset } from "@/lib/content-library";

export interface PaletteColour { name: string; hex: string }
export interface Relationship { character: string; kind: string; note: string | null }
export interface ContentCharacter {
  id: string; number: number; name: string; aliases: string[]; series: string | null; description: string | null; personality: string | null; voice: string | null;
  palette: PaletteColour[]; relationships: Relationship[]; rightsOrigin: string; rightsStatus: string; ipRisk: string; franchises: string[];
  owner: string | null; notes: string | null; version: number; createdBy: string; createdAt: string | null; updatedAt: string | null; archivedAt: string | null;
}
export interface CharacterSummary extends ContentCharacter {
  referenceCount: number; cover: { assetId: string; kind: string; fileUrl: string } | null; flags: string[];
}
export interface CharacterReference { slot: string; slotLabel: string; label: string | null; primary: boolean; asset: ContentAsset }
export interface ContentCharacterDetail {
  character: ContentCharacter; flags: string[]; references: CharacterReference[]; featured: ContentAsset[];
  items: { id: string; title: string; type: string; stage: string }[];
  events: { id: string; actor: string; via: string; action: string; after: unknown; note: string | null; at: string | null }[];
}
export interface ReferencePack {
  references: { slot: string; label: string | null; primary: boolean; assetId: string; title: string; file: string | null }[];
  skipped: { assetId: string; slot: string; reason: string }[]; flags: string[]; ready: boolean; text: string;
}

export const SLOT_OPTIONS = [
  ["turnaround-front", "Turnaround: front"], ["turnaround-three-quarter", "Turnaround: three-quarter"], ["turnaround-side", "Turnaround: side"],
  ["turnaround-back", "Turnaround: back"], ["expression", "Expression"], ["pose", "Pose"], ["outfit", "Outfit"], ["palette", "Palette"], ["other", "Other"],
] as const;
export const TURNAROUND = ["turnaround-front", "turnaround-three-quarter", "turnaround-side", "turnaround-back"] as const;
export const NEEDS_LABEL = new Set(["expression", "pose", "outfit"]);
export const RELATIONSHIP_KINDS = ["friend", "rival", "family", "partner", "mentor", "student", "enemy", "teammate", "other"] as const;

export interface DraftReference { assetId: string; slot: string; label: string; primary: boolean; title: string }

/** The editable list a sheet starts from. */
export const toDraft = (refs: CharacterReference[]): DraftReference[] =>
  refs.map((r) => ({ assetId: r.asset.id, slot: r.slot, label: r.label ?? "", primary: r.primary, title: r.asset.title }));

/** What the page would send, or why it cannot yet. Mirrors the server rules for instant feedback. */
export function referencesBody(draft: DraftReference[]): { body: { references: { assetId: string; slot: string; label?: string; primary?: boolean }[] } | null; error: string | null } {
  for (const r of draft) if (NEEDS_LABEL.has(r.slot) && !r.label.trim()) return { body: null, error: `Give the ${r.slot} on ${r.assetId} a label, for example "angry".` };
  for (const slot of TURNAROUND) if (draft.filter((r) => r.slot === slot).length > 1) return { body: null, error: "Each turnaround view takes one image." };
  if (draft.filter((r) => r.primary).length > 1) return { body: null, error: "Only one image can be the main one." };
  return { body: { references: draft.map((r) => ({ assetId: r.assetId, slot: r.slot, ...(r.label.trim() ? { label: r.label.trim() } : {}), ...(r.primary ? { primary: true } : {}) })) }, error: null };
}

export const move = <T,>(list: T[], index: number, by: -1 | 1): T[] => {
  const to = index + by;
  if (to < 0 || to >= list.length) return list;
  const next = [...list];
  [next[index], next[to]] = [next[to]!, next[index]!];
  return next;
};

const splitList = (value: string) => value.split(",").map((v) => v.trim()).filter(Boolean);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** The PATCH body: changed fields only, plus expectedVersion. */
export function characterEditBody(c: ContentCharacter, form: FormData, palette: PaletteColour[], relationships: Relationship[]): Record<string, unknown> | null {
  const body: Record<string, unknown> = {};
  for (const key of ["name", "series", "description", "personality", "voice", "notes", "rightsOrigin", "rightsStatus", "ipRisk"] as const) {
    if (!form.has(key)) continue;
    const value = String(form.get(key) ?? "").trim();
    if (value !== (c[key] ?? "")) body[key] = value === "" && key !== "name" ? null : value;
  }
  for (const key of ["aliases", "franchises"] as const) {
    if (!form.has(key)) continue;
    const value = splitList(String(form.get(key) ?? ""));
    if (!same(value, c[key])) body[key] = value;
  }
  const cleanPalette = palette.filter((p) => p.hex).map((p) => ({ name: p.name.trim() || p.hex, hex: p.hex.toLowerCase() }));
  if (!same(cleanPalette, c.palette)) body.palette = cleanPalette;
  const cleanRelationships = relationships.filter((r) => r.character.trim()).map((r) => ({ character: r.character.trim(), kind: r.kind, note: r.note?.trim() || null }));
  if (!same(cleanRelationships, c.relationships)) body.relationships = cleanRelationships;
  return Object.keys(body).length ? { ...body, expectedVersion: c.version } : null;
}

export function describeCharacterEvent(action: string): string {
  return ({ character_created: "Created the sheet", character_edited: "Edited the sheet", character_references: "Changed the reference images",
    character_archived: "Archived", character_restored: "Restored" } as Record<string, string>)[action] ?? action.replaceAll("_", " ");
}
