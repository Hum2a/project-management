/**
 * Chunked uploads for agents (PRJ-1848, epic PRJ-1834).
 *
 * An MCP call cannot carry a file, so an agent starts an upload over MCP,
 * sends the bytes in parts straight to the Worker with a single-use upload
 * link, then finishes over MCP. Parts are 5 MiB (the smallest part R2 takes,
 * except the last), so a 98 MB video is 20 parts and any part can be sent
 * again after a dropped connection. The SHA-256 the agent declares is
 * checked against the stored file before an asset is made, and a file the
 * library already holds is reported as a duplicate, never stored twice.
 */
import { parseAssetDraft, type AssetDraft } from "./content-library.ts";
import { REFERENCE_SLOTS, type ReferenceSlot } from "./content-characters.ts";

export const UPLOAD_LIMITS = {
  partBytes: 5 * 1024 * 1024,
  /** Largest file the chunked route takes. R2's free tier holds 10 GB in all. */
  maxBytes: 500 * 1024 * 1024,
  manifestMax: 50,
  /** How long an upload link works. A manifest run again issues fresh links. */
  linkHours: 24,
} as const;

type Parse<T> = { ok: true; value: T } | { ok: false; error: string };

export interface CharacterSheetLink { character: string; slot: ReferenceSlot; label: string }
export interface UploadInit {
  filename: string;
  contentType: string;
  sizeBytes: number;
  sha256: string;
  collection: string | null;
  characterSheet: CharacterSheetLink | null;
  allowDuplicate: boolean;
  draft: AssetDraft;
}

const SHA256 = /^[0-9a-f]{64}$/;
const UPLOAD_ONLY = new Set(["filename", "contentType", "sizeBytes", "sha256", "collection", "characterSheet", "allowDuplicate",
  "width", "height", "durationSeconds", "fps", "fpsMeasured", "fpsClaimed", "fpsMethod"]);

/** How many parts a file of this size is sent in. */
export function partCount(sizeBytes: number): number {
  return Math.max(1, Math.ceil(sizeBytes / UPLOAD_LIMITS.partBytes));
}

/** The exact size part n (1-based) must be: every part is full size except the last. */
export function partSize(sizeBytes: number, part: number): number | null {
  const count = partCount(sizeBytes);
  if (!Number.isInteger(part) || part < 1 || part > count) return null;
  return part < count ? UPLOAD_LIMITS.partBytes : sizeBytes - (count - 1) * UPLOAD_LIMITS.partBytes;
}

const MEDIA_ALIASES: Record<string, string> = { width: "width", height: "height", durationSeconds: "durationSeconds", fps: "fpsMeasured", fpsMeasured: "fpsMeasured", fpsClaimed: "fpsClaimed", fpsMethod: "fpsMethod" };

/**
 * One file to upload: its size, SHA-256 and name, plus the same metadata a
 * library import takes. Width, height, duration and fps may sit at the top
 * level, as a manifest lists them; "fps" means measured on the actual file.
 */
export function parseUploadInit(input: unknown): Parse<UploadInit> {
  if (!input || typeof input !== "object" || Array.isArray(input)) return { ok: false, error: "each file must be an object" };
  const raw = input as Record<string, unknown>;
  const filename = typeof raw.filename === "string" ? raw.filename.trim().replace(/[\\/]/g, "_").slice(0, 200) : "";
  if (!filename) return { ok: false, error: "filename is required" };
  const sizeBytes = raw.sizeBytes;
  if (typeof sizeBytes !== "number" || !Number.isInteger(sizeBytes) || sizeBytes < 1) return { ok: false, error: `${filename}: sizeBytes must be the file's size in bytes` };
  if (sizeBytes > UPLOAD_LIMITS.maxBytes) return { ok: false, error: `${filename}: files can be at most ${UPLOAD_LIMITS.maxBytes / 1024 / 1024} MB` };
  const sha256 = typeof raw.sha256 === "string" ? raw.sha256.trim().toLowerCase() : "";
  if (!SHA256.test(sha256)) return { ok: false, error: `${filename}: sha256 must be the file's SHA-256 as 64 hex characters` };
  const contentType = typeof raw.contentType === "string" && /^[\w.+-]+\/[\w.+-]+$/.test(raw.contentType.trim()) ? raw.contentType.trim().toLowerCase() : contentTypeOf(filename);

  let characterSheet: CharacterSheetLink | null = null;
  if (raw.characterSheet != null) {
    const sheet = raw.characterSheet as Record<string, unknown>;
    if (typeof sheet !== "object" || typeof sheet.character !== "string" || !sheet.character.trim()) return { ok: false, error: `${filename}: characterSheet needs a character, like CHAR-2` };
    const slot = (sheet.slot ?? "other") as ReferenceSlot;
    if (!REFERENCE_SLOTS.includes(slot)) return { ok: false, error: `${filename}: characterSheet.slot must be one of ${REFERENCE_SLOTS.join(", ")}` };
    const label = typeof sheet.label === "string" ? sheet.label.trim().slice(0, 60) : (slot === "other" ? "Character sheet" : "");
    characterSheet = { character: sheet.character.trim(), slot, label };
  }

  const media: Record<string, unknown> = raw.media && typeof raw.media === "object" && !Array.isArray(raw.media) ? { ...(raw.media as Record<string, unknown>) } : {};
  for (const [key, target] of Object.entries(MEDIA_ALIASES)) if (raw[key] != null) media[target] = raw[key];
  const meta: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw)) if (!UPLOAD_ONLY.has(key) && key !== "media") meta[key] = value;
  if (Object.keys(media).length) meta.media = media;
  if (characterSheet && meta.role === undefined) meta.role = "character-sheet";
  const draft = parseAssetDraft(meta);
  if (!draft.ok) return { ok: false, error: `${filename}: ${draft.error}` };
  const collection = typeof raw.collection === "string" && raw.collection.trim() ? raw.collection.trim() : null;
  return { ok: true, value: { filename, contentType, sizeBytes, sha256, collection, characterSheet, allowDuplicate: raw.allowDuplicate === true, draft: draft.value } };
}

/**
 * A manifest: up to 50 files. The whole manifest is refused if any entry is
 * malformed, so nothing half-starts. A file listed twice is started once.
 */
export function parseManifest(input: unknown): Parse<{ files: UploadInit[]; repeated: string[] }> {
  const list = Array.isArray(input) ? input : (input as { files?: unknown } | null)?.files;
  if (!Array.isArray(list) || !list.length) return { ok: false, error: "files must be a list of files to upload" };
  if (list.length > UPLOAD_LIMITS.manifestMax) return { ok: false, error: `a manifest can list at most ${UPLOAD_LIMITS.manifestMax} files; send the rest in another` };
  const files: UploadInit[] = [];
  const repeated: string[] = [];
  for (const entry of list) {
    const parsed = parseUploadInit(entry);
    if (!parsed.ok) return parsed;
    if (files.some((f) => f.sha256 === parsed.value.sha256)) repeated.push(parsed.value.filename);
    else files.push(parsed.value);
  }
  return { ok: true, value: { files, repeated } };
}

const TYPES: Record<string, string> = {
  mp4: "video/mp4", mov: "video/quicktime", webm: "video/webm", m4v: "video/x-m4v", mkv: "video/x-matroska",
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif",
  mp3: "audio/mpeg", wav: "audio/wav", m4a: "audio/mp4", pdf: "application/pdf", json: "application/json", txt: "text/plain",
};
export function contentTypeOf(filename: string): string {
  return TYPES[filename.split(".").pop()?.toLowerCase() ?? ""] ?? "application/octet-stream";
}
