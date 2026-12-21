/**
 * Content library on the web (PRJ-1837): types mirroring the API, the list
 * query, browser-side media reading and the one-file-per-request upload.
 * The browser reads duration and size only; frame rate is never measured
 * here, so nothing in the UI can call a file 60 fps without a real check.
 */
import { ApiError } from "@/lib/api";
import { apiCache } from "@/lib/api-cache";

export interface AssetMedia {
  durationSeconds?: number; width?: number; height?: number;
  fpsClaimed?: number; fpsMeasured?: number; fpsMethod?: string; fpsCheckedBy?: string;
}

export interface ContentAsset {
  id: string; number: number; title: string; kind: string; role: string; storage: "r2" | "postgres" | "link";
  filename: string | null; contentType: string | null; sizeBytes: number | null; sha256: string | null;
  url: string | null; source: string | null; fileUrl: string | null; downloadUrl: string | null;
  description: string | null; tags: string[]; characters: string[]; franchises: string[]; series: string | null;
  itemId: string | null; familyId: string; isCurrent: boolean; isFinal: boolean;
  provider: string | null; model: string | null; prompt: string | null; costPence: number | null;
  rightsOrigin: string; rightsStatus: string; ipRisk: string; aiGenerated: boolean | null; owner: string | null;
  media: AssetMedia; qaFlags: string[]; ipFlags: string[]; notes: string | null;
  version: number; createdBy: string; createdAt: string | null; updatedAt: string | null; archivedAt: string | null;
}

export interface Facet { name: string; count: number }
export interface ContentCollection { id: string; name: string; description: string | null; count: number }
export interface LibraryStorage { mode: "r2" | "postgres"; maxFileBytes: number; postgresUsedBytes: number; postgresQuotaBytes: number; totalAssets: number; note: string }
export interface ContentLibrary {
  assets: ContentAsset[]; total: number; limit: number; offset: number;
  facets: { tags: Facet[]; characters: Facet[]; kinds: Facet[]; collections: ContentCollection[]; storage: LibraryStorage };
}
export interface ContentAssetDetail {
  asset: ContentAsset;
  versions: { id: string; title: string; isCurrent: boolean; isFinal: boolean; createdAt: string | null; qaFlags: string[] }[];
  collections: { id: string; name: string }[];
  item: { id: string; title: string; stage: string; type: string } | null;
  events: { id: string; actor: string; via: string; action: string; after: unknown; note: string | null; at: string | null }[];
}
export interface ContentAssetImport { asset: ContentAsset; duplicates: string[] }

export const KIND_LABEL: Record<string, string> = { video: "Video", image: "Image", audio: "Audio", document: "Document", other: "Other" };
export const ROLE_OPTIONS = [
  ["other", "Not set"], ["final", "Final export"], ["draft", "Draft"], ["take", "Take or version"], ["reference", "Reference"],
  ["character-sheet", "Character sheet"], ["poster", "Poster or thumbnail"], ["source", "Source or project file"],
] as const;
export const roleLabel = (role: string) => ROLE_OPTIONS.find(([key]) => key === role)?.[1] ?? role;

export interface LibraryFilters {
  q?: string; kind?: string; tag?: string; character?: string; collection?: string; current?: boolean; archived?: string; item?: string;
}

/** Query string (no "?") for the library list; empty filters are left out. */
export function libraryQuery(filters: LibraryFilters): string {
  const params = new URLSearchParams();
  for (const key of ["q", "kind", "tag", "character", "collection", "item"] as const) {
    const value = filters[key]?.trim();
    if (value) params.set(key, value);
  }
  if (filters.current) params.set("current", "1");
  if (filters.archived && filters.archived !== "hide") params.set("archived", filters.archived);
  params.set("limit", "120");
  return params.toString();
}

export function formatDuration(seconds: number | undefined): string | null {
  if (seconds == null || !Number.isFinite(seconds)) return null;
  const whole = Math.round(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

export function formatSize(bytes: number | null): string | null {
  if (bytes == null) return null;
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Short media line for a card: "0:05 · 1080×1920 · 4.2 MB". */
export function mediaLine(asset: Pick<ContentAsset, "media" | "sizeBytes">): string {
  const parts = [formatDuration(asset.media.durationSeconds),
    asset.media.width && asset.media.height ? `${asset.media.width}×${asset.media.height}` : null,
    asset.media.fpsMeasured != null ? `${asset.media.fpsMeasured} fps measured` : null,
    formatSize(asset.sizeBytes)];
  return parts.filter(Boolean).join(" · ");
}

/** Why a file cannot be uploaded here, before sending it; null when it can. */
export function uploadProblem(file: { name: string; size: number }, storage: Pick<LibraryStorage, "maxFileBytes" | "mode"> | null): string | null {
  if (file.size === 0) return "That file is empty.";
  const max = storage?.maxFileBytes ?? 5 * 1024 * 1024;
  if (file.size > max) {
    return storage?.mode === "r2"
      ? `Over ${formatSize(max)}: import it as a link instead.`
      : `Over ${formatSize(max)}. File storage for big files is not set up yet, so import it as a link (Drive, YouTube, R2) instead.`;
  }
  return null;
}

/** Files from a drop, walking folders (one level of nesting or more). Hidden files are skipped. */
export async function filesFromDrop(items: DataTransferItemList | null, fallback: FileList | null): Promise<File[]> {
  const entries = items ? [...items].map((item) => item.webkitGetAsEntry?.()).filter((e): e is FileSystemEntry => Boolean(e)) : [];
  if (!entries.length) return [...(fallback ?? [])].filter((f) => !f.name.startsWith("."));
  const files: File[] = [];
  async function walk(entry: FileSystemEntry, depth: number): Promise<void> {
    if (entry.name.startsWith(".") || files.length >= 500) return;
    if (entry.isFile) {
      files.push(await new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject)));
    } else if (entry.isDirectory && depth < 6) {
      const reader = (entry as FileSystemDirectoryEntry).createReader();
      for (;;) {
        const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
        if (!batch.length) break;
        for (const child of batch) await walk(child, depth + 1);
      }
    }
  }
  for (const entry of entries) await walk(entry, 0);
  return files;
}

/** Duration and size read by the browser itself, for video, audio and images. Never frame rate. */
export function readMedia(file: File): Promise<AssetMedia> {
  const type = file.type;
  if (typeof document === "undefined" || !/^(video|audio|image)\//.test(type)) return Promise.resolve({});
  const url = URL.createObjectURL(file);
  return new Promise<AssetMedia>((resolve) => {
    const done = (media: AssetMedia) => { URL.revokeObjectURL(url); resolve(media); };
    const timer = setTimeout(() => done({}), 4000);
    if (type.startsWith("image/")) {
      const img = new Image();
      img.onload = () => { clearTimeout(timer); done({ width: img.naturalWidth, height: img.naturalHeight }); };
      img.onerror = () => { clearTimeout(timer); done({}); };
      img.src = url;
      return;
    }
    const el = document.createElement(type.startsWith("video/") ? "video" : "audio");
    el.preload = "metadata";
    el.onloadedmetadata = () => {
      clearTimeout(timer);
      const media: AssetMedia = Number.isFinite(el.duration) ? { durationSeconds: Math.round(el.duration * 100) / 100 } : {};
      if (el instanceof HTMLVideoElement && el.videoWidth) Object.assign(media, { width: el.videoWidth, height: el.videoHeight });
      done(media);
    };
    el.onerror = () => { clearTimeout(timer); done({}); };
    el.src = url;
  });
}

/** One multipart upload. Auth headers come from agentOrAdminHeaders; the browser sets the boundary. */
export async function uploadAsset(file: File, meta: Record<string, unknown>, headers: HeadersInit): Promise<ContentAssetImport> {
  const form = new FormData();
  form.set("file", file);
  form.set("meta", JSON.stringify(meta));
  const auth = new Headers(headers);
  auth.delete("content-type");
  const response = await fetch("/api/content/library/upload", { method: "POST", headers: auth, body: form });
  const body = (await response.json().catch(() => ({}))) as { error?: string };
  if (!response.ok) throw new ApiError(response.status, body.error ?? response.statusText);
  apiCache.invalidateAll();
  return body as ContentAssetImport;
}

/** Plain-English history lines. */
export function describeAssetEvent(action: string): string {
  return ({
    asset_imported: "Imported", asset_version: "Added as a new version", asset_edited: "Edited details", asset_current: "Made current",
    asset_final: "Marked final", asset_unfinal: "Unmarked final", asset_archive: "Archived", asset_restore: "Restored",
  } as Record<string, string>)[action] ?? action.replaceAll("_", " ");
}
