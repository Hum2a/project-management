/**
 * Content library (PRJ-1837, epic PRJ-1834): existing animations, images,
 * audio, documents and character-sheet files, browsable and searchable.
 *
 * House rules encoded here:
 * - Import never blocks on metadata: a file or an https link is enough, and
 *   the title defaults to the filename.
 * - Video QA produces flags, never rejections. Frame rate stays "not verified"
 *   until someone checks the actual file and records what they measured.
 * - Rights and IP stay visible; fan-inspired assets can never be IP risk none.
 */
import { canonicalAgentKey } from "./agents.ts";
import { IP_RISK_LEVELS, RIGHTS_ORIGINS, RIGHTS_STATUSES, type IpRisk, type RightsOrigin, type RightsStatus } from "./content.ts";

export const ASSET_KINDS = ["video", "image", "audio", "document", "other"] as const;
export type AssetKind = (typeof ASSET_KINDS)[number];
export const ASSET_ROLES = ["final", "draft", "take", "reference", "character-sheet", "poster", "source", "other"] as const;
export type AssetRole = (typeof ASSET_ROLES)[number];
export const ASSET_STORAGES = ["r2", "postgres", "link"] as const;
export type AssetStorage = (typeof ASSET_STORAGES)[number];

export const LIBRARY_LIMITS = {
  /** Largest file kept in Postgres when no R2 bucket is bound (free tier). */
  postgresMaxBytes: 5 * 1024 * 1024,
  /** Total library bytes kept in Postgres before uploads must become links. */
  postgresQuotaBytes: 250 * 1024 * 1024,
  /** Largest single upload the Worker accepts into R2 (Workers free request cap is 100 MB). */
  r2MaxBytes: 95 * 1024 * 1024,
  titleMax: 200,
  notesMax: 4000,
  promptMax: 8000,
  listMax: 40,
  itemMax: 80,
} as const;

const CONTENT_TYPE_KIND: [RegExp, AssetKind][] = [
  [/^video\//, "video"], [/^image\//, "image"], [/^audio\//, "audio"],
  [/^(application\/pdf|text\/|application\/(json|msword|vnd\.))/, "document"],
];
const EXTENSION_KIND: Record<string, AssetKind> = {
  mp4: "video", mov: "video", webm: "video", mkv: "video", m4v: "video", gif: "image",
  png: "image", jpg: "image", jpeg: "image", webp: "image", avif: "image", svg: "image",
  mp3: "audio", wav: "audio", m4a: "audio", ogg: "audio", flac: "audio",
  pdf: "document", md: "document", txt: "document", json: "document", psd: "other", zip: "other",
};

/** Kind from a MIME type, falling back to the file extension. Never throws. */
export function assetKindOf(contentType: string | null | undefined, filename?: string | null): AssetKind {
  const type = (contentType ?? "").toLowerCase();
  for (const [pattern, kind] of CONTENT_TYPE_KIND) if (pattern.test(type)) return kind;
  const ext = (filename ?? "").toLowerCase().split(".").pop() ?? "";
  return EXTENSION_KIND[ext] ?? "other";
}

/** "Moonlit_ruins-duel v3.mp4" → "Moonlit ruins duel v3". */
export function titleFromFilename(filename: string): string {
  const base = filename.replace(/^.*[\\/]/, "").replace(/\.[a-z0-9]{1,5}$/i, "");
  const clean = base.replace(/[_]+/g, " ").replace(/\s*-\s*/g, " ").replace(/\s+/g, " ").trim();
  return (clean || "Untitled").slice(0, LIBRARY_LIMITS.titleMax);
}

const PRIVATE_HOST = /^(localhost|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|\[?::1\]?|0\.0\.0\.0)/i;
/** Library links must be public https addresses; no credentials in the URL. */
export function checkAssetUrl(raw: unknown): { ok: true; url: string; host: string } | { ok: false; error: string } {
  if (typeof raw !== "string" || !raw.trim()) return { ok: false, error: "url is required" };
  let url: URL;
  try { url = new URL(raw.trim()); } catch { return { ok: false, error: "url must be a full https address" }; }
  if (url.protocol !== "https:") return { ok: false, error: "url must start with https://" };
  if (url.username || url.password) return { ok: false, error: "url must not contain a username or password" };
  if (PRIVATE_HOST.test(url.hostname)) return { ok: false, error: "url must be a public address" };
  if (url.href.length > 2000) return { ok: false, error: "url is too long" };
  return { ok: true, url: url.href, host: url.hostname.replace(/^www\./, "") };
}

/** Where a link lives, in plain words, for the gallery badge. */
export function linkSource(host: string): string {
  if (/(^|\.)drive\.google\.com$|(^|\.)docs\.google\.com$/.test(host)) return "Google Drive";
  if (/(^|\.)youtube\.com$|^youtu\.be$/.test(host)) return "YouTube";
  if (/(^|\.)instagram\.com$/.test(host)) return "Instagram";
  if (/(^|\.)tiktok\.com$/.test(host)) return "TikTok";
  if (/(^|\.)dropbox\.com$/.test(host)) return "Dropbox";
  if (/\.r2\.dev$|r2\.cloudflarestorage\.com$/.test(host)) return "Cloudflare R2";
  if (/(^|\.)github(usercontent)?\.com$/.test(host)) return "GitHub";
  return host;
}

export interface AssetMedia {
  durationSeconds?: number | null;
  width?: number | null;
  height?: number | null;
  /** Frames per second as measured on the actual file, with how and by whom. */
  fpsMeasured?: number | null;
  fpsCheckedBy?: string | null;
  fpsMethod?: string | null;
  /** What the maker claims (prompt settings, export dialog). Never trusted alone. */
  fpsClaimed?: number | null;
}

/**
 * QA flags for an asset. Flags, never rejections: the library keeps every
 * file. A claim of 60 fps without a measurement on the actual file is
 * flagged, because a laggy ~10 fps reel was once called smooth.
 */
export function assetQaFlags(kind: AssetKind, media: AssetMedia, sizeBytes: number | null): string[] {
  const flags: string[] = [];
  if (kind === "video") {
    if (media.fpsMeasured == null) flags.push(media.fpsClaimed ? `Frame rate claimed as ${media.fpsClaimed} fps but not checked on the actual file` : "Frame rate not checked on the actual file");
    else {
      if (media.fpsMeasured < 24) flags.push(`Measured ${media.fpsMeasured} fps: will look laggy`);
      if (media.fpsClaimed && Math.abs(media.fpsClaimed - media.fpsMeasured) > 1) flags.push(`Claimed ${media.fpsClaimed} fps but measured ${media.fpsMeasured} fps`);
    }
    if (media.height != null && media.width != null && Math.min(media.width, media.height) < 720) flags.push(`Low resolution (${media.width}×${media.height})`);
    if (media.durationSeconds != null && media.durationSeconds < 1) flags.push("Shorter than a second");
  }
  if (kind === "image" && media.width != null && media.height != null && Math.max(media.width, media.height) < 512) flags.push(`Small image (${media.width}×${media.height})`);
  if (sizeBytes === 0) flags.push("Empty file");
  return flags;
}

export interface AssetDraft {
  title?: string;
  kind?: AssetKind;
  role?: AssetRole;
  description?: string | null;
  tags?: string[];
  characters?: string[];
  series?: string | null;
  itemId?: string | null;
  familyId?: string | null;
  provider?: string | null;
  model?: string | null;
  prompt?: string | null;
  costPence?: number | null;
  rightsOrigin?: RightsOrigin;
  rightsStatus?: RightsStatus;
  ipRisk?: IpRisk;
  franchises?: string[];
  aiGenerated?: boolean | null;
  owner?: string | null;
  media?: AssetMedia;
  notes?: string | null;
}

type Parse<T> = { ok: true; value: T } | { ok: false; error: string };
const KNOWN = new Set(["title", "kind", "role", "description", "tags", "characters", "series", "itemId", "familyId", "provider", "model", "prompt",
  "costPence", "rightsOrigin", "rightsStatus", "ipRisk", "franchises", "aiGenerated", "owner", "media", "notes",
  // Import-only fields, read by the Worker, ignored here.
  "url", "filename", "contentType", "dataBase64", "expectedVersion", "collection"]);
const MEDIA_KEYS = ["durationSeconds", "width", "height", "fpsMeasured", "fpsClaimed"] as const;

export function cleanList(value: unknown, field: string): Parse<string[]> {
  if (!Array.isArray(value)) return { ok: false, error: `${field} must be a list of text` };
  if (value.length > LIBRARY_LIMITS.listMax) return { ok: false, error: `${field} can hold at most ${LIBRARY_LIMITS.listMax} entries` };
  const out: string[] = [];
  for (const entry of value) {
    if (typeof entry !== "string") return { ok: false, error: `${field} must be a list of text` };
    const clean = entry.trim().replace(/\s+/g, " ").slice(0, LIBRARY_LIMITS.itemMax);
    if (clean && !out.some((v) => v.toLowerCase() === clean.toLowerCase())) out.push(clean);
  }
  return { ok: true, value: out };
}

function optText(raw: Record<string, unknown>, key: string, max: number): Parse<string | null | undefined> {
  if (!(key in raw)) return { ok: true, value: undefined };
  const value = raw[key];
  if (value === null) return { ok: true, value: null };
  if (typeof value !== "string") return { ok: false, error: `${key} must be text` };
  if (value.length > max) return { ok: false, error: `${key} is too long (max ${max})` };
  return { ok: true, value: value.trim() || null };
}

function oneOf<T extends string>(raw: Record<string, unknown>, key: string, values: readonly T[]): Parse<T | undefined> {
  if (!(key in raw)) return { ok: true, value: undefined };
  return values.includes(raw[key] as T) ? { ok: true, value: raw[key] as T } : { ok: false, error: `${key} must be one of ${values.join(", ")}` };
}

/** Parses asset metadata for import (everything optional) or an edit. */
export function parseAssetDraft(input: unknown): Parse<AssetDraft> {
  if (!input || typeof input !== "object" || Array.isArray(input)) return { ok: false, error: "body must be an object" };
  const raw = input as Record<string, unknown>;
  const unknown = Object.keys(raw).filter((k) => !KNOWN.has(k));
  if (unknown.length) return { ok: false, error: `unknown field(s): ${unknown.join(", ")}` };
  const draft: AssetDraft = {};
  if ("title" in raw) {
    if (typeof raw.title !== "string" || !raw.title.trim()) return { ok: false, error: "title must be text" };
    draft.title = raw.title.trim().slice(0, LIBRARY_LIMITS.titleMax);
  }
  for (const [key, values] of [["kind", ASSET_KINDS], ["role", ASSET_ROLES], ["rightsOrigin", RIGHTS_ORIGINS], ["rightsStatus", RIGHTS_STATUSES], ["ipRisk", IP_RISK_LEVELS]] as const) {
    const parsed = oneOf(raw, key, values as readonly string[]);
    if (!parsed.ok) return parsed;
    if (parsed.value !== undefined) (draft as Record<string, unknown>)[key] = parsed.value;
  }
  for (const [key, max] of [["description", LIBRARY_LIMITS.notesMax], ["series", 120], ["itemId", 80], ["familyId", 80], ["provider", 80], ["model", 120],
    ["prompt", LIBRARY_LIMITS.promptMax], ["notes", LIBRARY_LIMITS.notesMax], ["owner", 80]] as const) {
    const parsed = optText(raw, key, max);
    if (!parsed.ok) return parsed;
    if (parsed.value !== undefined) (draft as Record<string, unknown>)[key] = parsed.value;
  }
  if (draft.owner) draft.owner = canonicalAgentKey(draft.owner) ?? draft.owner.toLowerCase();
  for (const key of ["tags", "characters", "franchises"] as const) {
    if (!(key in raw)) continue;
    const parsed = cleanList(raw[key], key);
    if (!parsed.ok) return parsed;
    draft[key] = parsed.value;
  }
  if ("costPence" in raw) {
    const cost = raw.costPence;
    if (cost !== null && (!Number.isInteger(cost) || (cost as number) < 0 || (cost as number) > 10_000_000)) return { ok: false, error: "costPence must be a whole number of pence or null" };
    draft.costPence = cost as number | null;
  }
  if ("aiGenerated" in raw) {
    if (raw.aiGenerated !== null && typeof raw.aiGenerated !== "boolean") return { ok: false, error: "aiGenerated must be true, false or null" };
    draft.aiGenerated = raw.aiGenerated as boolean | null;
  }
  if ("media" in raw) {
    const media = raw.media;
    if (!media || typeof media !== "object" || Array.isArray(media)) return { ok: false, error: "media must be an object" };
    const m = media as Record<string, unknown>;
    const extra = Object.keys(m).filter((k) => !(MEDIA_KEYS as readonly string[]).includes(k) && k !== "fpsMethod" && k !== "fpsCheckedBy");
    if (extra.length) return { ok: false, error: `unknown media field(s): ${extra.join(", ")}` };
    const out: AssetMedia = {};
    for (const key of MEDIA_KEYS) {
      if (!(key in m)) continue;
      const v = m[key];
      if (v !== null && (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > 100_000)) return { ok: false, error: `media.${key} must be a positive number or null` };
      out[key] = v === null ? null : Math.round((v as number) * 1000) / 1000;
    }
    if ("fpsMethod" in m) {
      if (m.fpsMethod !== null && (typeof m.fpsMethod !== "string" || m.fpsMethod.length > 200)) return { ok: false, error: "media.fpsMethod must be short text" };
      out.fpsMethod = (m.fpsMethod as string | null) ?? null;
    }
    if (out.fpsMeasured != null && !out.fpsMethod) return { ok: false, error: "media.fpsMethod is needed with fpsMeasured: say how it was checked on the actual file (for example ffprobe)" };
    draft.media = out;
  }
  if (draft.rightsOrigin === "fan-inspired" && draft.ipRisk === "none") return { ok: false, error: "fan-inspired assets cannot be IP risk none; choose low, medium or high" };
  return { ok: true, value: draft };
}

/** Rights and IP warnings for an asset. Computed on read, never stored. */
export function assetIpFlags(asset: { rightsOrigin: string; rightsStatus: string; ipRisk: string; franchises: string[] }): string[] {
  const flags: string[] = [];
  if (asset.rightsOrigin === "fan-inspired" || asset.franchises.length) flags.push(`Draws on ${asset.franchises.join(", ") || "an existing franchise"}: needs a human rights decision before it is used`);
  if (asset.ipRisk === "high") flags.push("High IP risk");
  if (asset.rightsStatus === "blocked") flags.push("Rights blocked: do not use");
  if (asset.rightsOrigin === "unknown") flags.push("Origin not recorded");
  return flags;
}

/** Normalises a tag for rename/merge comparisons. */
export const tagKey = (tag: string): string => tag.trim().replace(/\s+/g, " ").toLowerCase();

/** Renames or merges tags in a list, keeping order and dropping duplicates. */
export function renameTag(tags: string[], from: string, to: string): string[] {
  const out: string[] = [];
  for (const tag of tags) {
    const next = tagKey(tag) === tagKey(from) ? to.trim() : tag;
    if (next && !out.some((t) => tagKey(t) === tagKey(next))) out.push(next);
  }
  return out;
}

/** Where a new upload is stored, honestly, before any bytes move. */
export function chooseStorage(sizeBytes: number, opts: { r2: boolean; postgresUsedBytes: number }):
  { ok: true; storage: AssetStorage } | { ok: false; status: 413; error: string } {
  if (opts.r2) {
    return sizeBytes <= LIBRARY_LIMITS.r2MaxBytes ? { ok: true, storage: "r2" }
      : { ok: false, status: 413, error: `file is larger than ${Math.round(LIBRARY_LIMITS.r2MaxBytes / 1048576)} MB; import it as a link instead` };
  }
  if (sizeBytes > LIBRARY_LIMITS.postgresMaxBytes) {
    return { ok: false, status: 413, error: "file storage is not set up for files over 5 MB yet; import it as a link (Drive, R2, YouTube) instead" };
  }
  if (opts.postgresUsedBytes + sizeBytes > LIBRARY_LIMITS.postgresQuotaBytes) {
    return { ok: false, status: 413, error: "the library's small-file space is full; import it as a link instead" };
  }
  return { ok: true, storage: "postgres" };
}
