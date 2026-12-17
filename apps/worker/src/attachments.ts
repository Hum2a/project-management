import {
  ATTACHMENT_LIMITS,
  attachmentMarkdown,
  validateAttachment,
  type TicketAttachmentJson,
} from "@pm/core";
import type { AgentAuth } from "./agent-auth.ts";
import { nullableNum, text, type Sql } from "./db.ts";

/**
 * Ticket/comment file attachments (PRJ-631, PRJ-747).
 *
 * When the ARCHIVE R2 bucket is bound, new uploads go to R2 under
 * `attachments/<id>` and the row keeps only metadata + object_key;
 * without a bucket they fall back to Postgres bytea so uploads keep
 * working. Reads serve either store behind the same API, and delete /
 * purge remove the object as well as the row.
 * External-link rows in `attachments` (projects:link:*) are untouched.
 */

export class AttachmentError extends Error {
  status: 400 | 404 | 409 | 413 | 415 | 500;
  constructor(status: AttachmentError["status"], message: string) {
    super(message);
    this.status = status;
  }
}

const COLUMNS = `id, issue_id, ticket_number, comment_id, filename, content_type,
  size_bytes, sha256, uploader_agent, uploader_login, created_at`;

export function attachmentJson(row: Record<string, unknown>): TicketAttachmentJson {
  const id = String(row.id);
  const filename = text(row.filename) ?? "attachment";
  const contentType = text(row.content_type) ?? "application/octet-stream";
  const url = `/api/attachments/${encodeURIComponent(id)}`;
  return {
    id,
    ticketKey: `PRJ-${nullableNum(row.ticket_number) ?? 0}`,
    commentId: text(row.comment_id),
    filename,
    contentType,
    sizeBytes: nullableNum(row.size_bytes) ?? 0,
    sha256: text(row.sha256),
    url,
    downloadUrl: `${url}?download=1`,
    markdown: attachmentMarkdown(filename, url, contentType),
    uploaderAgent: text(row.uploader_agent),
    uploaderLogin: text(row.uploader_login),
    createdAt: text(row.created_at),
  };
}

async function ticketIssueId(sql: Sql, number: number): Promise<string> {
  const rows = await sql.query(
    `SELECT n.issue_id FROM native_tickets n JOIN issues i ON i.id = n.issue_id
     WHERE n.number = $1 AND i.deleted_at IS NULL`,
    [number],
  );
  if (!rows[0]) throw new AttachmentError(404, "not found");
  return String(rows[0].issue_id);
}

export async function listTicketAttachments(
  sql: Sql,
  number: number,
): Promise<{ key: string; attachments: TicketAttachmentJson[]; limits: typeof ATTACHMENT_LIMITS }> {
  const issueId = await ticketIssueId(sql, number);
  const rows = await sql.query(
    `SELECT ${COLUMNS} FROM ticket_attachments
     WHERE issue_id = $1 AND deleted_at IS NULL ORDER BY created_at ASC, id ASC`,
    [issueId],
  );
  return { key: `PRJ-${number}`, attachments: rows.map(attachmentJson), limits: ATTACHMENT_LIMITS };
}

/** File attachments for one issue row (issue detail / ticket detail). */
export async function attachmentsForIssue(sql: Sql, issueId: string): Promise<TicketAttachmentJson[]> {
  const rows = await sql.query(
    `SELECT ${COLUMNS} FROM ticket_attachments
     WHERE issue_id = $1 AND deleted_at IS NULL ORDER BY created_at ASC, id ASC`,
    [issueId],
  );
  return rows.map(attachmentJson);
}

function toHex(bytes: Uint8Array): string {
  let hex = "";
  for (const byte of bytes) hex += byte.toString(16).padStart(2, "0");
  return hex;
}

function fromHex(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2);
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  }
  return bytes;
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
  return toHex(new Uint8Array(digest));
}

export interface AttachmentUpload {
  filename: unknown;
  contentType: unknown;
  commentId?: unknown;
  bytes: Uint8Array;
}

export async function createTicketAttachment(
  sql: Sql,
  number: number,
  upload: AttachmentUpload,
  auth: AgentAuth,
  bucket?: R2Bucket,
): Promise<TicketAttachmentJson> {
  const validated = validateAttachment(upload.filename, upload.contentType, upload.bytes);
  if (!validated.ok) throw new AttachmentError(validated.status as AttachmentError["status"], validated.error);
  const issueId = await ticketIssueId(sql, number);

  let commentId: string | null = null;
  if (upload.commentId != null && upload.commentId !== "") {
    if (typeof upload.commentId !== "string" || upload.commentId.length > 200) {
      throw new AttachmentError(400, "commentId must be a comment id on this ticket");
    }
    const comments = await sql.query(
      `SELECT id FROM comments WHERE id = $1 AND issue_id = $2 AND deleted_at IS NULL`,
      [upload.commentId, issueId],
    );
    if (!comments[0]) throw new AttachmentError(404, "comment not found on this ticket");
    commentId = upload.commentId;
  }

  const counts = await sql.query(
    `SELECT count(*)::int AS total FROM ticket_attachments
     WHERE issue_id = $1 AND deleted_at IS NULL`,
    [issueId],
  );
  if ((nullableNum(counts[0]?.total) ?? 0) >= ATTACHMENT_LIMITS.maxPerTicket) {
    throw new AttachmentError(
      409,
      `ticket already has ${ATTACHMENT_LIMITS.maxPerTicket} attachments (the per-ticket limit); delete one first`,
    );
  }

  const id = `projects:attachment:${crypto.randomUUID()}`;
  const sha256 = await sha256Hex(upload.bytes);
  const objectKey = bucket ? `attachments/${id}` : null;
  if (bucket && objectKey) {
    await bucket.put(objectKey, upload.bytes, {
      httpMetadata: { contentType: validated.contentType },
    });
  }
  let rows;
  try {
    rows = await sql.query(
      `INSERT INTO ticket_attachments
         (id, issue_id, ticket_number, comment_id, filename, content_type,
          size_bytes, sha256, data, object_key, uploader_agent, uploader_login)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, CASE WHEN $9 IS NULL THEN NULL ELSE decode($9, 'hex') END, $10, $11, $12)
       RETURNING ${COLUMNS}`,
      [
        id, issueId, number, commentId, validated.filename, validated.contentType,
        validated.sizeBytes, sha256,
        objectKey ? null : toHex(upload.bytes),
        objectKey, auth.agent, auth.login,
      ],
    );
  } catch (error) {
    if (bucket && objectKey) await bucket.delete(objectKey).catch(() => undefined);
    throw error;
  }
  if (!rows[0]) throw new AttachmentError(500, "attachment was not stored");
  return attachmentJson(rows[0]);
}

export interface AttachmentDownload {
  filename: string;
  contentType: string;
  sizeBytes: number;
  sha256: string | null;
  bytes: Uint8Array;
}

export async function readAttachment(
  sql: Sql,
  id: string,
  bucket?: R2Bucket,
): Promise<AttachmentDownload | null> {
  if (!id.startsWith("projects:attachment:") || id.length > 200) return null;
  const rows = await sql.query(
    `SELECT filename, content_type, size_bytes, sha256, object_key, encode(data, 'hex') AS data_hex
     FROM ticket_attachments WHERE id = $1 AND deleted_at IS NULL`,
    [id],
  );
  const row = rows[0];
  if (!row) return null;
  const objectKey = text(row.object_key);
  let bytes: Uint8Array;
  if (objectKey && bucket) {
    const object = await bucket.get(objectKey);
    if (!object) return null;
    bytes = new Uint8Array(await object.arrayBuffer());
  } else {
    bytes = fromHex(String(row.data_hex ?? ""));
  }
  return {
    filename: text(row.filename) ?? "attachment",
    contentType: text(row.content_type) ?? "application/octet-stream",
    sizeBytes: nullableNum(row.size_bytes) ?? 0,
    sha256: text(row.sha256),
    bytes,
  };
}

/** Backfill one bytea row into R2 and verify by size + sha256 (PRJ-747). */
export async function migrateAttachmentToR2(
  sql: Sql,
  bucket: R2Bucket,
  id: string,
): Promise<boolean> {
  const rows = await sql.query(
    `SELECT size_bytes, sha256, encode(data, 'hex') AS data_hex
     FROM ticket_attachments WHERE id = $1 AND data IS NOT NULL AND object_key IS NULL`,
    [id],
  );
  const row = rows[0];
  if (!row) return false;
  const bytes = fromHex(String(row.data_hex ?? ""));
  if (bytes.byteLength !== (nullableNum(row.size_bytes) ?? -1)) return false;
  if (text(row.sha256) && (await sha256Hex(bytes)) !== text(row.sha256)) return false;
  const objectKey = `attachments/${id}`;
  await bucket.put(objectKey, bytes);
  const stored = await bucket.head(objectKey);
  if (!stored || stored.size !== bytes.byteLength) return false;
  await sql.query(
    `UPDATE ticket_attachments SET object_key = $2, data = NULL WHERE id = $1`,
    [id, objectKey],
  );
  return true;
}

/**
 * Delete = hard-remove the row and its bytes (no soft-delete limbo for
 * files: a leaked screenshot must actually go). Any agent may delete,
 * matching flat comment moderation (PRJ-204); the audit event on the
 * ticket records who did it.
 */
export async function deleteAttachment(
  sql: Sql,
  id: string,
  auth: AgentAuth,
  bucket?: R2Bucket,
): Promise<{ id: string; ticketKey: string; deleted: true }> {
  if (!id.startsWith("projects:attachment:") || id.length > 200) {
    throw new AttachmentError(404, "not found");
  }
  const rows = await sql.query(
    `DELETE FROM ticket_attachments WHERE id = $1 AND deleted_at IS NULL
     RETURNING issue_id, ticket_number, filename, object_key`,
    [id],
  );
  const row = rows[0];
  if (!row) throw new AttachmentError(404, "not found");
  const objectKey = text(row.object_key);
  if (objectKey && bucket) await bucket.delete(objectKey).catch(() => undefined);
  const at = new Date().toISOString();
  const payload = JSON.stringify({
    actorAgent: auth.agent, actorLogin: auth.login, authVia: auth.via,
    attachmentId: id, filename: text(row.filename),
  });
  await sql.query(
    `INSERT INTO issue_events (issue_id, event_type, occurred_at, actor_id, actor_name, source, external_id, payload, source_id, source_kind, raw)
     VALUES ($1, 'attachment_deleted', $2::timestamptz, $3, $4, 'projects', $5, $6::jsonb, 'projects', 'projects', $6::jsonb)
     ON CONFLICT (source, external_id) DO NOTHING`,
    [String(row.issue_id), at, `projects:agent:${auth.agent}`, auth.agent,
      `projects:event:${crypto.randomUUID()}`, payload],
  ).catch(() => undefined);
  return { id, ticketKey: `PRJ-${nullableNum(row.ticket_number) ?? 0}`, deleted: true };
}
