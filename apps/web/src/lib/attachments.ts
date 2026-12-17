import { ATTACHMENT_LIMITS, ATTACHMENT_TYPES, attachmentExtension } from "@pm/core";
import { ApiError } from "@/lib/api";
import type { TicketFileAttachment } from "@/lib/types";

/** Client-side mirror of the server rules (PRJ-631) for instant feedback. */
export function attachmentProblem(file: { name: string; size: number }): string | null {
  if (file.size === 0) return "That file is empty.";
  if (file.size > ATTACHMENT_LIMITS.maxBytes) {
    return `Too large — attachments are capped at ${ATTACHMENT_LIMITS.maxBytes / (1024 * 1024)} MB.`;
  }
  const extension = attachmentExtension(file.name);
  if (!ATTACHMENT_TYPES[extension]) {
    return `Unsupported type .${extension || "(none)"} — use png, jpg, webp, gif, txt, log, md, json, diff or patch.`;
  }
  return null;
}

export function formatBytes(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Upload one file as multipart. Auth headers come from useWriteAuth;
 * content-type must be left to the browser so the boundary is set.
 */
export async function uploadAttachment(
  ticketKey: string,
  file: File,
  headers: HeadersInit,
  commentId?: string,
): Promise<TicketFileAttachment> {
  const problem = attachmentProblem(file);
  if (problem) throw new ApiError(400, problem);
  const form = new FormData();
  form.set("file", file);
  if (commentId) form.set("commentId", commentId);
  const auth = new Headers(headers);
  auth.delete("content-type");
  const response = await fetch(`/api/tickets/${encodeURIComponent(ticketKey)}/attachments`, {
    method: "POST",
    headers: auth,
    body: form,
  });
  const body = (await response.json().catch(() => ({}))) as { error?: string };
  if (!response.ok) throw new ApiError(response.status, body.error ?? response.statusText);
  return body as TicketFileAttachment;
}
