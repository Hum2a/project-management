import { archiveDue, archiveLine, archiveObjectKey, expiredArchiveKeys } from "@pm/core";
import { getSql, type Sql } from "./db.ts";
import type { Env } from "./env.ts";

/**
 * Archive export (PRJ-721/745/746).
 *
 * Explicit allow-list of account-scoped data tables. Auth, account,
 * token and idempotency tables are never exported: the old
 * information_schema sweep dumped session tokens, verification values,
 * OAuth identities and every account's members into the backup. A table
 * that is in neither list fails the export (and the coverage test), so a
 * new migration must make a deliberate choice.
 */
export const ARCHIVE_TABLES = [
  "agent_board_posts", "agent_board_reactions", "agent_board_reads",
  "agent_ping_breakers", "agent_pings", "ai_usage", "attachments",
  "blocker_ping_state", "category_audit", "category_projects", "comments",
  "content_approvals", "content_assets", "content_campaign_items", "content_campaigns", "content_captions", "content_character_references", "content_characters", "content_checks", "content_take_choices", "content_take_reviews", "content_collection_assets", "content_collections", "content_costs", "content_events", "content_items", "content_metrics", "content_platform_accounts", "content_prompt_versions", "content_prompts", "content_providers", "content_publications", "content_rights_records", "content_series", "content_templates", "content_targets", "content_ticket_links", "content_uploads",
  "cycles", "digest_sends", "digest_summaries", "documents",
  "github_pending_issues", "github_pull_requests", "health_check_results", "issue_events",
  "issue_relations", "issues", "labels", "milestones", "native_tickets",
  "notification_preferences", "notification_rules", "notifications",
  "preferences", "project_agent_restrictions", "project_categories", "project_restriction_denials", "project_updates", "projects",
  "reconcile_state", "reconciliations", "repo_ci_checks", "repo_commit_days",
  "repo_project_map", "saved_views", "sources", "sync_runs", "sync_state",
  "teams", "ticket_attachments", "ticket_links", "users",
  "weekly_digest_sends", "weekly_digests",
] as const;

export const ARCHIVE_EXCLUDED_TABLES = [
  // Sign-in and account identity: secrets and other accounts' members.
  "accounts", "account_audit", "account_counters", "account_invitations", "account_members",
  "account_suspensions", "auth_identity", "auth_rate", "auth_session",
  "auth_user", "auth_verification",
  // Private-space control-plane metadata: do not expose memberships, source
  // classification or agent grants through a legacy account-wide export.
  // Scoped export/restore is a later #202 rollout gate.
  "account_spaces", "space_memberships", "space_project_assignments", "space_service_principals", "space_service_grants", "space_service_credentials",
  // Dedicated official verifier is outside public schema; exclude explicitly
  // along with its immutable private scope binding.
  "pm_space_plugin.apikey", "space_plugin_bindings",
  // Credentials and replay state, never part of a data backup.
  "agent_board_tokens", "mcp_credentials", "idempotency_keys", "account_connections",
  // Credential Vault tables have their own passphrase-encrypted export (pm-vault-export-v1).
  "vault_systems", "secrets", "secret_values", "secret_versions", "secret_grants", "secret_audit_log",
  // Outbound webhook subscriptions hold signing secrets; delivery logs hold raw payloads.
  "outbound_webhooks", "outbound_webhook_deliveries",
  // Raw provider payloads (sensitive, ~85 MB): replay window is retention,
  // not the archive. ai_cache is a cache. schema_migrations is runner state.
  "webhook_receipts", "ai_cache", "ai_site_usage", "schema_migrations",
] as const;

export function assertArchiveCoverage(tables: readonly string[]): void {
  const known = new Set<string>([...ARCHIVE_TABLES, ...ARCHIVE_EXCLUDED_TABLES]);
  const unknown = tables.filter((table) => !known.has(table));
  if (unknown.length > 0) {
    throw new Error(
      `archive export: table(s) neither allowed nor excluded: ${unknown.join(", ")} — add them to ARCHIVE_TABLES or ARCHIVE_EXCLUDED_TABLES in apps/worker/src/archive.ts`,
    );
  }
}

function base64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

function hexBytes(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i += 1) bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}

function cell(value: unknown): unknown {
  if (value instanceof Date) return value.toISOString();
  // bytea arrives as Buffer/Uint8Array; encode explicitly so restore can
  // tell bytes from a JSON object. Attachment bytes page separately below.
  if (value instanceof Uint8Array) return { $bytes: base64(value) };
  return value;
}

function normalize(row: Record<string, unknown>): Record<string, unknown> {
  const next: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) next[key] = cell(value);
  return next;
}

const PAGE = 500;

/**
 * Stream the archive as JSONL, paging through each table so memory stays
 * bounded by one page (PRJ-746). Attachment metadata pages normally;
 * attachment bytes are fetched one row at a time as
 * `ticket_attachment_data` lines so a 5 MB file never joins a page.
 */
export async function* exportArchiveLines(
  sql: Sql,
  pageSize = PAGE,
): AsyncGenerator<string> {
  const present = await sql`SELECT table_name FROM information_schema.tables
    WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`;
  assertArchiveCoverage(present.map((row) => String(row.table_name)));
  const presentSet = new Set(present.map((row) => String(row.table_name)));

  for (const table of ARCHIVE_TABLES) {
    if (!presentSet.has(table)) continue;
    // File bytes stay out of the JSONL export; metadata and checksums are kept.
    const columns = table === "ticket_attachments"
      ? "id, issue_id, ticket_number, comment_id, filename, content_type, size_bytes, sha256, object_key, uploader_agent, uploader_login, created_at, deleted_at, account_id"
      : table === "content_assets"
        ? "id, account_id, number, title, kind, role, storage, filename, content_type, size_bytes, sha256, object_key, url, link_host, description, tags, characters, franchises, series, item_id, family_id, is_current, is_final, provider, model, prompt, cost_pence, rights_origin, rights_status, ip_risk, ai_generated, owner, media, notes, version, created_by, created_at, updated_at, archived_at"
        : table === "issue_events"
          // raw is a second copy of payload on almost every row; send it only when it differs.
          ? "id, issue_id, event_type, occurred_at, actor_id, actor_name, source, external_id, payload, source_id, source_kind, account_id, CASE WHEN raw IS DISTINCT FROM payload THEN raw END AS raw"
          : "*";
    for (let offset = 0; ; offset += pageSize) {
      const rows = await sql.query(
        `SELECT ${columns} FROM ${table} ORDER BY ctid LIMIT $1 OFFSET $2`,
        [pageSize, offset],
      );
      for (const row of rows) {
        const record = normalize(row);
        // An absent raw means "same as payload"; restore-archive.ts puts it back.
        if (table === "issue_events" && record.raw == null) delete record.raw;
        yield `${archiveLine(table, record)}\n`;
      }
      if (rows.length < pageSize) break;
    }
    if (table === "ticket_attachments") {
      const ids = await sql`SELECT id FROM ticket_attachments WHERE data IS NOT NULL ORDER BY id`;
      for (const { id } of ids) {
        const rows = await sql.query(
          `SELECT encode(data, 'hex') AS data_hex FROM ticket_attachments WHERE id = $1`,
          [String(id)],
        );
        const hex = String(rows[0]?.data_hex ?? "");
        yield `${archiveLine("ticket_attachment_data", {
          id: String(id),
          dataBase64: base64(hexBytes(hex)),
        })}\n`;
      }
    }
  }
}

export function exportArchiveStream(sql: Sql): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  const lines = exportArchiveLines(sql);
  return new ReadableStream({
    async pull(controller) {
      const next = await lines.next();
      if (next.done) controller.close();
      else controller.enqueue(encoder.encode(next.value));
    },
    async cancel() {
      await lines.return(undefined);
    },
  });
}

/** Whole-archive string; kept for tests and small callers. Prefer the stream. */
export async function exportArchive(sql: Sql): Promise<string> {
  let body = "";
  for await (const line of exportArchiveLines(sql)) body += line;
  return body;
}

/** R2 rejects a multipart upload unless every part but the last is the same size (error 10048). */
export const ARCHIVE_PART_BYTES = 8 * 1024 * 1024;

/** Regroup text lines into byte chunks of exactly `size`, with a shorter last one. */
export async function* fixedSizeParts(lines: AsyncIterable<string>, size = ARCHIVE_PART_BYTES): AsyncGenerator<Uint8Array> {
  const encoder = new TextEncoder();
  let part = new Uint8Array(size);
  let used = 0;
  let sent = false;
  for await (const line of lines) {
    let bytes = encoder.encode(line);
    while (bytes.length > 0) {
      const take = Math.min(bytes.length, size - used);
      part.set(bytes.subarray(0, take), used);
      used += take;
      bytes = bytes.subarray(take);
      if (used === size) {
        yield part;
        sent = true;
        part = new Uint8Array(size);
        used = 0;
      }
    }
  }
  if (used > 0 || !sent) yield part.subarray(0, used);
}

/**
 * Weekly copy to R2 (PRJ-745), checked on every nightly cron. Multipart
 * upload in 8 MiB parts keeps memory bounded however large the archive
 * grows. No-op until the ARCHIVE bucket is bound; the caller alerts on failure.
 */
export async function writeNightlyArchive(env: Env, now = new Date()): Promise<"written" | "recent" | "unbound"> {
  if (!env.ARCHIVE || !env.DATABASE_URL) return "unbound";
  const existing = await env.ARCHIVE.list({ prefix: "archive/" });
  if (!archiveDue(existing.objects.map((object) => ({ key: object.key, uploadedAt: object.uploaded.toISOString() })), now)) return "recent";
  const key = archiveObjectKey(now.toISOString().slice(0, 10));
  const upload = await env.ARCHIVE.createMultipartUpload(key, {
    httpMetadata: { contentType: "application/x-ndjson" },
  });
  const parts: R2UploadedPart[] = [];
  try {
    for await (const part of fixedSizeParts(exportArchiveLines(getSql(env.DATABASE_URL)))) {
      parts.push(await upload.uploadPart(parts.length + 1, part));
    }
    await upload.complete(parts);
  } catch (error) {
    await upload.abort().catch(() => undefined);
    throw error;
  }
  const listed = await env.ARCHIVE.list({ prefix: "archive/" });
  const stale = expiredArchiveKeys(
    listed.objects.map((object) => ({ key: object.key, uploadedAt: object.uploaded.toISOString() })),
    now,
  );
  if (stale.length > 0) await env.ARCHIVE.delete(stale);
  return "written";
}
