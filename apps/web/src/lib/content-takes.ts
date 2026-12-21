/**
 * Takes compare and finished work on the web (PRJ-1839): types mirroring the
 * API and the small helpers the pages share.
 */
import type { ContentAsset } from "@/lib/content-library";

export type Verdict = "keep" | "maybe" | "reject";
export interface TakeReview { verdict: Verdict | null; note: string | null; reviewedBy: string; reviewedAt: string | null }
export interface TakeChoice { assetId: string; reason: string; chosenBy: string; chosenAt: string | null }
export interface CompareRow { label: string; values: string[]; differs: boolean }
export interface Take { asset: ContentAsset; review: TakeReview | null; chosen: boolean }
export interface ContentTakes { familyId: string; takes: Take[]; choice: TakeChoice | null; compare: CompareRow[] }
export interface ArchiveItem { id: string; title: string; type: string; stage: string }
export interface ArchiveSummary { asset: ContentAsset; takesTried: number; chosenReason: string | null; item: ArchiveItem | null }
export interface ContentArchive {
  entries: ArchiveSummary[]; total: number; limit: number; offset: number;
  facets: { years: { year: number; count: number }[]; series: { name: string; count: number }[]; characters: { name: string; count: number }[] };
}
export interface ArchiveEntry extends ContentTakes {
  asset: ContentAsset; item: ArchiveItem | null; characters: { id: string; name: string }[]; story: string[];
  events: { id: string; assetId: string; actor: string; via: string; action: string; note: string | null; at: string | null }[];
}

export const VERDICTS: { value: Verdict; label: string }[] = [{ value: "keep", label: "Keep" }, { value: "maybe", label: "Maybe" }, { value: "reject", label: "Reject" }];
export const verdictLabel = (v: Verdict | null | undefined) => VERDICTS.find((x) => x.value === v)?.label ?? "Not reviewed";

/** Which takes the compare view shows first: live, not rejected, newest last, at most `max`. */
export function defaultShown(takes: Take[], max = 4): string[] {
  const live = takes.filter((t) => !t.asset.archivedAt);
  const preferred = live.filter((t) => t.review?.verdict !== "reject");
  return (preferred.length >= 2 ? preferred : live).slice(-max).map((t) => t.asset.id);
}

export function archiveQuery(params: URLSearchParams): string {
  const out = new URLSearchParams();
  for (const key of ["year", "series", "character", "q"]) { const v = params.get(key); if (v) out.set(key, v); }
  return out.toString();
}

export function describeTakeEvent(action: string): string {
  return ({ take_reviewed: "Reviewed a take", take_chosen: "Chose the winning take", asset_imported: "Imported", asset_current: "Made current",
    asset_final: "Marked final", asset_unfinal: "Unmarked final", asset_archive: "Archived", asset_restore: "Restored", asset_edited: "Edited" } as Record<string, string>)[action]
    ?? action.replaceAll("_", " ");
}
