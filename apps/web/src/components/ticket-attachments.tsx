import { useRef, useState } from "react";
import { Download, FileText } from "@/components/animate-ui";
import { ClipboardCopy, Paperclip, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { ATTACHMENT_ACCEPT, ATTACHMENT_LIMITS, isImageContentType } from "@pm/core";
import { useWriteAuth } from "@/components/write-auth-context";
import { Button } from "@/components/ui/button";
import { ApiError, api } from "@/lib/api";
import { formatBytes, uploadAttachment } from "@/lib/attachments";
import { writeAuthError } from "@/lib/agent-auth";
import { useRefresh } from "@/lib/refresh";
import type { TicketFileAttachment } from "@/lib/types";

/**
 * Uploaded file attachments (PRJ-631): thumbnails for images, file cards
 * for text/logs/diffs, download + copy-markdown, delete when signed in.
 * Link attachments keep rendering as plain links in the issue view.
 */
export function AttachmentCards({
  files,
  compact = false,
}: {
  files: TicketFileAttachment[];
  compact?: boolean;
}) {
  const { signedIn, headers } = useWriteAuth();
  const { refresh } = useRefresh();
  const [busyId, setBusyId] = useState<string | null>(null);
  if (files.length === 0) return null;

  async function remove(file: TicketFileAttachment) {
    setBusyId(file.id);
    try {
      await api(`/api/attachments/${encodeURIComponent(file.id)}`, {
        method: "DELETE",
        headers: headers(),
      });
      toast.success(`Deleted ${file.filename}`);
      refresh();
    } catch (caught) {
      toast.error(caught instanceof ApiError ? writeAuthError(caught.status, caught.message) : "Delete failed.");
    } finally {
      setBusyId(null);
    }
  }

  async function copyMarkdown(file: TicketFileAttachment) {
    try {
      await navigator.clipboard.writeText(file.markdown);
      toast.success("Markdown copied");
    } catch {
      toast.error("Copy failed — your browser blocked clipboard access.");
    }
  }

  return (
    <ul className="flex flex-col gap-2" data-testid="attachment-cards">
      {files.map((file) => (
        <li
          key={file.id}
          className="flex min-w-0 items-center gap-2.5 rounded-lg border bg-muted/20 p-2"
        >
          {isImageContentType(file.contentType) ? (
            <a href={file.url} target="_blank" rel="noreferrer" className="shrink-0">
              <img
                src={file.url}
                alt={file.filename}
                loading="lazy"
                className={`${compact ? "size-10" : "size-14"} rounded-md border object-cover`}
              />
            </a>
          ) : (
            <span className="flex size-10 shrink-0 items-center justify-center rounded-md border bg-muted/40">
              <FileText className="size-4 text-muted-foreground" />
            </span>
          )}
          <span className="min-w-0 flex-1">
            <a
              href={file.url}
              target="_blank"
              rel="noreferrer"
              className="block truncate text-xs font-medium hover:underline"
            >
              {file.filename}
            </a>
            <span className="block text-[11px] text-muted-foreground tabular-nums">
              {formatBytes(file.sizeBytes)}
              {file.uploaderAgent ? ` · ${file.uploaderAgent}` : ""}
              {file.commentId ? " · on a comment" : ""}
            </span>
          </span>
          <span className="flex shrink-0 items-center gap-1">
            <Button size="sm" variant="ghost" className="min-h-11 min-w-11" asChild>
              <a href={file.downloadUrl} aria-label={`Download ${file.filename}`}>
                <Download className="size-3.5" />
              </a>
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="min-h-11 min-w-11"
              aria-label={`Copy markdown for ${file.filename}`}
              onClick={() => void copyMarkdown(file)}
            >
              <ClipboardCopy className="size-3.5" />
            </Button>
            {signedIn ? (
              <Button
                size="sm"
                variant="ghost"
                className="min-h-11 min-w-11"
                aria-label={`Delete ${file.filename}`}
                disabled={busyId === file.id}
                onClick={() => void remove(file)}
              >
                <Trash2 className="size-3.5" />
              </Button>
            ) : null}
          </span>
        </li>
      ))}
    </ul>
  );
}

/**
 * Paperclip upload button. With `onFiles` it stages files for a composer
 * (comment flow uploads after the comment exists); without, it uploads
 * straight to the ticket.
 */
export function AttachButton({
  ticketKey,
  onFiles,
  label = "Attach file",
}: {
  ticketKey: string;
  onFiles?: (files: File[]) => void;
  label?: string;
}) {
  const { signedIn, headers, openSignIn } = useWriteAuth();
  const { refresh } = useRefresh();
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);

  async function chosen(list: FileList | null) {
    const files = list ? [...list] : [];
    if (inputRef.current) inputRef.current.value = "";
    if (files.length === 0) return;
    if (!signedIn) {
      openSignIn();
      return;
    }
    if (onFiles) {
      onFiles(files);
      return;
    }
    setBusy(true);
    try {
      for (const file of files) {
        const created = await uploadAttachment(ticketKey, file, headers());
        toast.success(`Attached ${created.filename}`);
      }
      refresh();
    } catch (caught) {
      toast.error(caught instanceof ApiError ? writeAuthError(caught.status, caught.message) : "Upload failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <input
        ref={inputRef}
        type="file"
        accept={ATTACHMENT_ACCEPT}
        multiple
        className="hidden"
        aria-label="Choose attachment files"
        onChange={(event) => void chosen(event.target.files)}
      />
      <Button
        type="button"
        size="sm"
        variant="outline"
        className="min-h-11"
        disabled={busy}
        title={`Images, text, markdown, JSON, logs and diffs — max ${ATTACHMENT_LIMITS.maxBytes / (1024 * 1024)} MB, ${ATTACHMENT_LIMITS.maxPerTicket} per ticket`}
        onClick={() => (signedIn ? inputRef.current?.click() : openSignIn())}
      >
        <Paperclip className="size-3.5" />
        {busy ? "Uploading…" : label}
      </Button>
    </>
  );
}
