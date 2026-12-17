/**
 * Ticket/comment file attachments (PRJ-631).
 *
 * Storage decision: bytes live in Postgres (`ticket_attachments.data`
 * bytea) because no R2 bucket exists yet and creating Cloudflare
 * resources is infra (Mudkip's lane). That makes uploads work live with
 * zero new infra; the caps below keep the database honest (Neon free
 * tier storage is finite, so 5 MB/file and 10 files/ticket is a real
 * ceiling, not a suggestion). When an R2 bucket exists, swap the bytea
 * column for an object key behind the same API — see docs/runbook.md.
 *
 * Safety rules enforced here (shared by worker + web + tests):
 * - Allow-list only: png/jpeg/webp/gif images and text/markdown/json/
 *   log/diff/patch text. No executables, no HTML/SVG/script, ever.
 * - Extension, declared MIME and magic bytes must agree for images;
 *   text files must be valid UTF-8 with no NUL bytes.
 * - Filenames are reduced to a safe basename (no path traversal).
 * - Downloads are `attachment` except safe images, which may inline;
 *   everything is served with nosniff by the worker.
 */

export const ATTACHMENT_LIMITS = {
  /** Per-file ceiling. Honest for Postgres bytea on the free tier. */
  maxBytes: 5 * 1024 * 1024,
  /** Live (non-deleted) files per ticket, comments included. */
  maxPerTicket: 10,
  /** Base64 JSON body ceiling for one upload (~5 MB file + overhead). */
  payloadBytes: 7_200_000,
  filenameMax: 120,
} as const;

/** Extension -> the only content type we will store/serve for it. */
export const ATTACHMENT_TYPES: Readonly<Record<string, string>> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  txt: "text/plain",
  log: "text/plain",
  md: "text/markdown",
  markdown: "text/markdown",
  json: "application/json",
  diff: "text/plain",
  patch: "text/plain",
};

export const ATTACHMENT_ACCEPT = Object.keys(ATTACHMENT_TYPES)
  .map((ext) => `.${ext}`)
  .join(",");

export function isImageContentType(contentType: string | null | undefined): boolean {
  return contentType === "image/png" || contentType === "image/jpeg"
    || contentType === "image/webp" || contentType === "image/gif";
}

/** Reduce any client-supplied name to a safe basename, or null. */
export function safeAttachmentFilename(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  // Basename only: strip both separators so ../ and C:\ cannot traverse.
  const base = raw.split(/[\\/]/).pop() ?? "";
  const cleaned = base
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/^\.+/, "")
    .trim()
    .slice(0, ATTACHMENT_LIMITS.filenameMax);
  if (!cleaned || cleaned === "." || cleaned === "..") return null;
  return cleaned;
}

export function attachmentExtension(filename: string): string {
  const dot = filename.lastIndexOf(".");
  return dot > 0 ? filename.slice(dot + 1).toLowerCase() : "";
}

function startsWith(bytes: Uint8Array, signature: readonly number[]): boolean {
  return signature.every((byte, index) => bytes[index] === byte);
}

function ascii(bytes: Uint8Array, from: number, length: number): string {
  return String.fromCharCode(...bytes.slice(from, from + length));
}

/** Sniff the real type from magic bytes; null when unrecognised. */
export function sniffAttachmentType(bytes: Uint8Array): string | null {
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (ascii(bytes, 0, 4) === "GIF8") return "image/gif";
  if (ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 4) === "WEBP") return "image/webp";
  return null;
}

function isValidText(bytes: Uint8Array): boolean {
  if (bytes.includes(0)) return false;
  try {
    new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(bytes);
    return true;
  } catch {
    return false;
  }
}

export type AttachmentValidation =
  | { ok: true; filename: string; contentType: string; sizeBytes: number }
  | { ok: false; status: number; error: string };

/**
 * Validate one upload. `declaredType` is advisory only: the stored type
 * always comes from the allow-list, and images must sniff as claimed.
 */
export function validateAttachment(
  rawFilename: unknown,
  declaredType: unknown,
  bytes: Uint8Array,
): AttachmentValidation {
  const filename = safeAttachmentFilename(rawFilename);
  if (!filename) return { ok: false, status: 400, error: "filename is required" };
  if (bytes.length === 0) return { ok: false, status: 400, error: "file is empty" };
  if (bytes.length > ATTACHMENT_LIMITS.maxBytes) {
    return {
      ok: false,
      status: 413,
      error: `file is too large (max ${ATTACHMENT_LIMITS.maxBytes / (1024 * 1024)} MB)`,
    };
  }
  const extension = attachmentExtension(filename);
  const contentType = ATTACHMENT_TYPES[extension];
  if (!contentType) {
    return {
      ok: false,
      status: 415,
      error: `unsupported file type .${extension || "(none)"} — allowed: ${Object.keys(ATTACHMENT_TYPES).join(", ")}`,
    };
  }
  const declared = typeof declaredType === "string"
    ? declaredType.split(";")[0]!.trim().toLowerCase()
    : "";
  // Browsers send odd types for .log/.diff; only police a declared type
  // when it claims to be something dangerous or a different image.
  if (declared && declared !== contentType && declared !== "application/octet-stream") {
    const textAliases = ["text/plain", "text/markdown", "text/x-diff", "text/x-log", "application/json"];
    if (!(textAliases.includes(declared) && !isImageContentType(contentType))) {
      return { ok: false, status: 415, error: `content type ${declared} does not match .${extension}` };
    }
  }
  if (isImageContentType(contentType)) {
    const sniffed = sniffAttachmentType(bytes);
    if (sniffed !== contentType) {
      return { ok: false, status: 415, error: `file contents are not a valid ${extension} image` };
    }
  } else {
    if (sniffAttachmentType(bytes)) {
      return { ok: false, status: 415, error: "file contents look like an image but the extension says text" };
    }
    if (!isValidText(bytes)) {
      return { ok: false, status: 415, error: "text attachments must be valid UTF-8 with no NUL bytes" };
    }
    if (extension === "json") {
      try {
        JSON.parse(new TextDecoder().decode(bytes));
      } catch {
        return { ok: false, status: 400, error: "file is not valid JSON" };
      }
    }
  }
  return { ok: true, filename, contentType, sizeBytes: bytes.length };
}

/** Decode a base64 upload body field; null when malformed/oversized. */
export function decodeBase64Attachment(raw: unknown): Uint8Array | null {
  if (typeof raw !== "string" || !raw) return null;
  const cleaned = raw.replace(/^data:[^;,]*;base64,/, "").replace(/\s+/g, "");
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(cleaned) || cleaned.length % 4 === 1) return null;
  // Reject before allocating anything huge.
  if (cleaned.length > Math.ceil(ATTACHMENT_LIMITS.maxBytes / 3) * 4 + 4) return null;
  try {
    const binary = atob(cleaned);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return bytes;
  } catch {
    return null;
  }
}

export function encodeBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }
  return btoa(binary);
}

/**
 * Safe Content-Disposition. Only allow-listed images may render inline
 * (thumbnails/preview); text/json always download, so an uploaded file
 * can never execute as HTML/script on this origin.
 */
export function attachmentDisposition(
  filename: string,
  contentType: string,
  inline: boolean,
): string {
  const safe = safeAttachmentFilename(filename) ?? "attachment";
  const asciiName = safe.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  const disposition = inline && isImageContentType(contentType) ? "inline" : "attachment";
  return `${disposition}; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(safe)}`;
}

/** Markdown snippet for copy-paste into a ticket/comment. */
export function attachmentMarkdown(filename: string, url: string, contentType: string): string {
  const label = (safeAttachmentFilename(filename) ?? "attachment").replace(/[[\]]/g, "");
  return isImageContentType(contentType) ? `![${label}](${url})` : `[${label}](${url})`;
}

export interface TicketAttachmentJson {
  id: string;
  ticketKey: string;
  commentId: string | null;
  filename: string;
  contentType: string;
  sizeBytes: number;
  sha256: string | null;
  url: string;
  downloadUrl: string;
  markdown: string;
  uploaderAgent: string | null;
  uploaderLogin: string | null;
  createdAt: string | null;
}
