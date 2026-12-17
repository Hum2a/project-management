/**
 * Pure parsers for the perf read paths (PRJ-609/610/614): which /api/meta
 * sections to load, /api/pending pagination, and whether a narrative read
 * may call Workers AI. Worker + web share these so UI, API and docs agree.
 */

export const META_SECTIONS = [
  "agents",
  "identities",
  "projects",
  "milestones",
  "states",
  "labels",
  "teams",
  "assignees",
  "cycles",
  "estimates",
  "sources",
  "scopes",
] as const;
export type MetaSection = (typeof META_SECTIONS)[number];

/** Named subsets the shell/pickers use; `shell` is the bootstrap payload. */
export const META_PRESETS: Record<string, readonly MetaSection[]> = {
  shell: ["agents", "scopes"],
  pickers: ["agents", "projects"],
  filters: ["agents", "identities", "projects", "states", "labels", "teams", "assignees", "cycles", "estimates", "sources", "scopes"],
  all: META_SECTIONS,
};

export type MetaIncludeResult =
  | { ok: true; sections: MetaSection[] }
  | { ok: false; error: string };

/**
 * `?include=` absent/empty = every section (backwards compatible).
 * Otherwise a comma list of section names and/or preset names.
 */
export function parseMetaInclude(raw: string | null | undefined): MetaIncludeResult {
  if (raw == null || raw.trim() === "") return { ok: true, sections: [...META_SECTIONS] };
  const wanted = new Set<MetaSection>();
  for (const part of raw.split(",").map((value) => value.trim().toLowerCase()).filter(Boolean)) {
    const preset = META_PRESETS[part];
    if (preset) {
      for (const section of preset) wanted.add(section);
    } else if ((META_SECTIONS as readonly string[]).includes(part)) {
      wanted.add(part as MetaSection);
    } else {
      return {
        ok: false,
        error: `include must be a comma list of ${META_SECTIONS.join(", ")} or a preset (${Object.keys(META_PRESETS).join(", ")}); got "${part}"`,
      };
    }
  }
  if (wanted.size === 0) return { ok: true, sections: [...META_SECTIONS] };
  return { ok: true, sections: META_SECTIONS.filter((section) => wanted.has(section)) };
}

export interface PendingPage {
  limit: number;
  offset: number;
  includeBody: boolean;
}

/** /api/pending: default 50, max 200; bodies only on explicit request. */
export function parsePendingPage(query: Record<string, string | undefined>): PendingPage {
  const limitRaw = Number(query.limit);
  const offsetRaw = Number(query.offset);
  const include = (query.include ?? "").split(",").map((value) => value.trim().toLowerCase());
  return {
    limit: Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(200, Math.floor(limitRaw)) : 50,
    offset: Number.isFinite(offsetRaw) && offsetRaw > 0 ? Math.floor(offsetRaw) : 0,
    includeBody: include.includes("body"),
  };
}

export type NarrativeMode = "cache-only" | "refresh";

/**
 * Normal page GETs never call Workers AI (PRJ-609): they serve the cached
 * narrative or `narrative: null, narrativePending: true`. Only an explicit
 * `?refresh=1` may generate.
 */
export function narrativeMode(refresh: boolean): NarrativeMode {
  return refresh ? "refresh" : "cache-only";
}
