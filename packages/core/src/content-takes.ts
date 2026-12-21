/**
 * Takes compare and the animation archive (PRJ-1839, epic PRJ-1834).
 *
 * A family of library assets holds the takes of one shot. People mark each
 * take keep, maybe or reject (rejecting never deletes) and choose a winner
 * with a reason, which becomes the current version. Final assets form the
 * archive, and each archive entry keeps the story: prompt, takes tried,
 * what was chosen and why.
 */
import type { AssetMedia } from "./content-library.ts";

type Parse<T> = { ok: true; value: T } | { ok: false; error: string };

export const TAKE_VERDICTS = ["keep", "maybe", "reject"] as const;
export type TakeVerdict = (typeof TAKE_VERDICTS)[number];
export const VERDICT_LABEL: Record<TakeVerdict, string> = { keep: "Keep", maybe: "Maybe", reject: "Reject" };
export const TAKE_LIMITS = { noteMax: 2000, reasonMin: 3, reasonMax: 2000, compareMax: 6 } as const;

const asRecord = (input: unknown): Record<string, unknown> | null =>
  input && typeof input === "object" && !Array.isArray(input) ? input as Record<string, unknown> : null;

export function parseTakeReview(input: unknown): Parse<{ verdict: TakeVerdict | null; note: string | null }> {
  const body = asRecord(input);
  if (!body) return { ok: false, error: "send a JSON object with verdict and/or note" };
  for (const key of Object.keys(body)) if (key !== "verdict" && key !== "note") return { ok: false, error: `unknown field ${key}` };
  if (!("verdict" in body) && !("note" in body)) return { ok: false, error: "send verdict (keep, maybe, reject or null) and/or note" };
  const verdict = body.verdict ?? null;
  if (verdict !== null && !TAKE_VERDICTS.includes(verdict as TakeVerdict)) return { ok: false, error: "verdict must be keep, maybe, reject or null" };
  if (body.note != null && typeof body.note !== "string") return { ok: false, error: "note must be text" };
  const note = typeof body.note === "string" ? body.note.trim() || null : null;
  if (note && note.length > TAKE_LIMITS.noteMax) return { ok: false, error: `note is at most ${TAKE_LIMITS.noteMax} characters` };
  return { ok: true, value: { verdict: verdict as TakeVerdict | null, note } };
}

export function parseTakeChoice(input: unknown): Parse<{ reason: string; final: boolean }> {
  const body = asRecord(input);
  if (!body) return { ok: false, error: "send a JSON object with reason" };
  for (const key of Object.keys(body)) if (key !== "reason" && key !== "final") return { ok: false, error: `unknown field ${key}` };
  const reason = typeof body.reason === "string" ? body.reason.trim() : "";
  if (reason.length < TAKE_LIMITS.reasonMin) return { ok: false, error: "say why this take wins, so the archive keeps the story" };
  if (reason.length > TAKE_LIMITS.reasonMax) return { ok: false, error: `reason is at most ${TAKE_LIMITS.reasonMax} characters` };
  if (body.final !== undefined && typeof body.final !== "boolean") return { ok: false, error: "final must be true or false" };
  return { ok: true, value: { reason, final: body.final === true } };
}

export interface CompareTake {
  id: string; kind: string; sizeBytes: number | null; media: AssetMedia; provider: string | null; model: string | null; costPence: number | null; qaFlags: string[];
}
export interface CompareRow { label: string; values: string[]; differs: boolean }

const seconds = (s: number | null | undefined) => (s == null ? "—" : s >= 60 ? `${Math.floor(s / 60)}m ${Math.round(s % 60)}s` : `${Math.round(s * 10) / 10}s`);
const megabytes = (b: number | null) => (b == null ? "—" : b >= 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
const fps = (m: AssetMedia) => (m.fpsMeasured != null ? `${m.fpsMeasured} fps (measured)` : m.fpsClaimed ? `${m.fpsClaimed} fps (claimed, not checked)` : "Not checked");

/** The facts that matter when choosing between takes, with the rows that differ marked. */
export function compareTakes(takes: CompareTake[]): CompareRow[] {
  const row = (label: string, pick: (t: CompareTake) => string): CompareRow => {
    const values = takes.map(pick);
    return { label, values, differs: new Set(values).size > 1 };
  };
  return [
    row("Length", (t) => seconds(t.media.durationSeconds)),
    row("Size on screen", (t) => (t.media.width && t.media.height ? `${t.media.width}×${t.media.height}` : "—")),
    row("Frame rate", (t) => fps(t.media)),
    row("File size", (t) => megabytes(t.sizeBytes)),
    row("Made with", (t) => [t.provider, t.model].filter(Boolean).join(" · ") || "—"),
    row("Cost", (t) => (t.costPence == null ? "—" : `£${(t.costPence / 100).toFixed(2)}`)),
    row("Things to check", (t) => (t.qaFlags.length ? `${t.qaFlags.length}: ${t.qaFlags.join("; ")}` : "None")),
  ];
}

export interface ArchiveQuery { year: number | null; series: string | null; character: string | null; q: string | null; limit: number; offset: number }

export function parseArchiveQuery(get: (key: string) => string | undefined): ArchiveQuery | { error: string } {
  const clean = (v: string | undefined) => (v?.trim() ? v.trim().slice(0, 200) : null);
  const yearText = clean(get("year"));
  if (yearText && !/^\d{4}$/.test(yearText)) return { error: "year must be four digits, like 2026" };
  const limit = Number(get("limit") ?? 60);
  const offset = Number(get("offset") ?? 0);
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) return { error: "limit must be 1 to 200" };
  if (!Number.isInteger(offset) || offset < 0) return { error: "offset must be 0 or more" };
  return { year: yearText ? Number(yearText) : null, series: clean(get("series")), character: clean(get("character")), q: clean(get("q")), limit, offset };
}

/** One line per take for the archive story, oldest first. */
export function takeStory(takes: { id: string; title: string; verdict: TakeVerdict | null; note: string | null; chosen: boolean }[]): string[] {
  return takes.map((t) => {
    const verdict = t.chosen ? "chosen" : t.verdict ? VERDICT_LABEL[t.verdict].toLowerCase() : "not reviewed";
    return `${t.id} ${t.title}: ${verdict}${t.note ? ` (${t.note})` : ""}`;
  });
}
