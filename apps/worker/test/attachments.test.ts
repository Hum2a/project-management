import { describe, expect, it } from "vitest";
import { API_ENDPOINTS } from "@pm/core";
import type { Sql } from "../src/db.ts";
import {
  AttachmentError,
  createTicketAttachment,
  deleteAttachment,
  listTicketAttachments,
  readAttachment,
} from "../src/attachments.ts";
import { AGENT_GUIDE_MD, LLMS_TXT } from "../src/api-docs.ts";

/**
 * PRJ-631 worker side with a fake Sql (same style as decision.test.ts):
 * proves the storage shape, count limit, comment scoping and delete
 * audit without a database. Live round-trip is verified after deploy.
 */

const auth = { agent: "muse", login: "Hum2a", via: "github", admin: false } as never;
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9, 9]);

function fakeSql(options: { count?: number; comment?: boolean } = {}) {
  const statements: { text: string; params: unknown[] }[] = [];
  const sql = Object.assign(async () => [], {
    query: async (text: string, params: unknown[] = []) => {
      statements.push({ text, params });
      if (text.includes("FROM native_tickets")) return [{ issue_id: "projects:PRJ-631" }];
      if (text.includes("FROM comments")) return options.comment ? [{ id: params[0] }] : [];
      if (text.includes("count(*)")) return [{ total: options.count ?? 0 }];
      if (text.includes("INSERT INTO ticket_attachments")) {
        return [{
          id: params[0], issue_id: params[1], ticket_number: params[2], comment_id: params[3],
          filename: params[4], content_type: params[5], size_bytes: params[6], sha256: params[7],
          object_key: params[9], uploader_agent: params[10], uploader_login: params[11], created_at: "2026-12-16T21:00:00Z",
        }];
      }
      if (text.includes("encode(data, 'hex')")) {
        return [{
          filename: "shot.png", content_type: "image/png", size_bytes: PNG.length,
          sha256: "abc", data_hex: [...PNG].map((b) => b.toString(16).padStart(2, "0")).join(""),
        }];
      }
      if (text.includes("DELETE FROM ticket_attachments")) {
        return [{ issue_id: "projects:PRJ-631", ticket_number: 631, filename: "shot.png" }];
      }
      if (text.includes("FROM ticket_attachments")) return [];
      return [];
    },
    transaction: async (queries: Promise<unknown>[]) => Promise.all(queries),
    unsafe: (value: string) => value,
  });
  return { sql: sql as unknown as Sql, statements };
}

describe("ticket attachments (PRJ-631)", () => {
  it("stores bytes as bytea hex with sha256 and returns urls/markdown", async () => {
    const { sql, statements } = fakeSql();
    const created = await createTicketAttachment(sql, 631,
      { filename: "../shot.png", contentType: "image/png", bytes: PNG }, auth);
    expect(created).toMatchObject({
      ticketKey: "PRJ-631", filename: "shot.png", contentType: "image/png",
      sizeBytes: PNG.length, commentId: null, uploaderAgent: "muse",
    });
    expect(created.url).toContain("/api/attachments/projects%3Aattachment%3A");
    expect(created.markdown).toContain("![shot.png](");
    const insert = statements.find((s) => s.text.includes("INSERT INTO ticket_attachments"));
    expect(insert?.text).toContain("decode($9, 'hex')");
    expect(String(insert?.params[8])).toMatch(/^[0-9a-f]+$/);
    expect(String(created.sha256)).toMatch(/^[0-9a-f]{64}$/);
  });

  it("enforces the per-ticket count limit and comment scoping", async () => {
    const full = fakeSql({ count: 10 });
    await expect(createTicketAttachment(full.sql, 631,
      { filename: "a.txt", contentType: "text/plain", bytes: new TextEncoder().encode("x") }, auth))
      .rejects.toMatchObject({ status: 409 });
    const noComment = fakeSql({ comment: false });
    await expect(createTicketAttachment(noComment.sql, 631,
      { filename: "a.txt", contentType: "text/plain", commentId: "projects:comment:nope", bytes: new TextEncoder().encode("x") }, auth))
      .rejects.toBeInstanceOf(AttachmentError);
    const withComment = fakeSql({ comment: true });
    const created = await createTicketAttachment(withComment.sql, 631,
      { filename: "a.txt", contentType: "text/plain", commentId: "projects:comment:1", bytes: new TextEncoder().encode("x") }, auth);
    expect(created.commentId).toBe("projects:comment:1");
  });

  it("rejects bad types before touching the database", async () => {
    const { sql, statements } = fakeSql();
    await expect(createTicketAttachment(sql, 631,
      { filename: "evil.html", contentType: "text/html", bytes: new TextEncoder().encode("<script>") }, auth))
      .rejects.toMatchObject({ status: 415 });
    expect(statements).toHaveLength(0);
  });

  it("lists, reads back bytes and deletes with an audit event", async () => {
    const { sql, statements } = fakeSql();
    const listed = await listTicketAttachments(sql, 631);
    expect(listed.key).toBe("PRJ-631");
    expect(listed.limits.maxPerTicket).toBe(10);
    const read = await readAttachment(sql, "projects:attachment:abc");
    expect(read?.bytes).toEqual(PNG);
    expect(await readAttachment(sql, "../../etc/passwd")).toBeNull();
    const deleted = await deleteAttachment(sql, "projects:attachment:abc", auth);
    expect(deleted).toMatchObject({ ticketKey: "PRJ-631", deleted: true });
    expect(statements.some((s) => s.text.includes("attachment_deleted"))).toBe(true);
  });

  it("catalog and agent docs cover the attachment endpoints", () => {
    const paths = API_ENDPOINTS.map((e) => `${e.method} ${e.path}`);
    for (const path of [
      "GET /api/tickets/:key/attachments",
      "POST /api/tickets/:key/attachments",
      "GET /api/attachments/:id",
      "DELETE /api/attachments/:id",
    ]) expect(paths).toContain(path);
    expect(AGENT_GUIDE_MD).toContain("/api/tickets/:key/attachments");
    expect(LLMS_TXT).toContain("attachments");
  });
});
