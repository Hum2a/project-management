import {
  DIGEST_CLAIM_STALE_MS,
  DIGEST_FAILED,
  DIGEST_SENDING,
  DIGEST_SENT,
  assembleDigest,
  digestRecipients,
  digestSkipReason,
  londonCalendarDate,
  londonDayBounds,
  londonTrailingStart,
  renderDigestHtml,
  renderDigestText,
  shouldSendDigestCron,
  type DigestCommentInput,
  type DigestEventInput,
  type DigestIssueRef,
  type DigestModel,
  type DigestStartedCandidate,
} from "@pm/core";
import { getSql, num, text, type Sql } from "./db.ts";
import { withAiSummary } from "./digest-summary.ts";
import type { Env } from "./env.ts";
import { publicError } from "./env.ts";

const RESEND_URL = "https://api.resend.com/emails";

export interface DigestPreview {
  date: string;
  subject: string;
  html: string;
  text: string;
}

export type DigestSendResult =
  | { ok: true; skipped: false; date: string; id: string; subject: string }
  | { ok: true; skipped: true; date: string; reason: string }
  | { ok: false; skipped: false; date: string; error: string; httpStatus: 502 | 503 };

function issueFrom(row: Record<string, unknown>, id: string): DigestIssueRef {
  return {
    id,
    identifier: text(row.identifier),
    title: text(row.title),
    url: text(row.url),
    projectName: text(row.project_name),
    agentKey: text(row.agent_key),
  };
}

function payloadFrom(value: unknown): unknown {
  if (typeof value === "string") {
    try {
      return JSON.parse(value) as unknown;
    } catch {
      return {};
    }
  }
  return value ?? {};
}

async function loadDigest(sql: Sql, date: string): Promise<DigestModel> {
  const { start, end } = londonDayBounds(date);
  const priorStart = londonTrailingStart(date, 7);
  const [completedRows, createdRows, eventRows, startedRows, commentRows, openRows, baselineRows, pullsTodayRows, pullsWeekRows, callRows] = await Promise.all([
    sql`SELECT i.id, i.identifier, i.title, i.url, i.agent_key, p.name AS project_name
      FROM issues i
      LEFT JOIN projects p ON p.id = i.project_id
      WHERE i.deleted_at IS NULL
        AND i.completed_at >= ${start}::timestamptz
        AND i.completed_at < ${end}::timestamptz`,
    sql`SELECT i.id, i.identifier, i.title, i.url, i.agent_key, p.name AS project_name
      FROM issues i
      LEFT JOIN projects p ON p.id = i.project_id
      WHERE i.deleted_at IS NULL
        AND i.created_at >= ${start}::timestamptz
        AND i.created_at < ${end}::timestamptz`,
    sql`SELECT e.id::text AS id, e.event_type, e.occurred_at, e.payload,
        i.id AS issue_id, i.identifier, i.title, i.url, i.agent_key, p.name AS project_name
      FROM issue_events e
      LEFT JOIN issues i ON i.id = e.issue_id
      LEFT JOIN projects p ON p.id = i.project_id
      WHERE e.occurred_at >= ${start}::timestamptz
        AND e.occurred_at < ${end}::timestamptz`,
    sql`SELECT i.id, i.identifier, i.title, i.url, i.agent_key, i.state_type, i.state_name, p.name AS project_name
      FROM issues i
      LEFT JOIN projects p ON p.id = i.project_id
      WHERE i.deleted_at IS NULL
        AND i.started_at >= ${start}::timestamptz
        AND i.started_at < ${end}::timestamptz`,
    sql`SELECT c.id, c.body, c.user_name, c.created_at,
        i.id AS issue_id, i.identifier, i.title, i.url, i.agent_key, p.name AS project_name
      FROM comments c
      LEFT JOIN issues i ON i.id = c.issue_id
      LEFT JOIN projects p ON p.id = i.project_id
      WHERE c.deleted_at IS NULL
        AND c.created_at >= ${start}::timestamptz
        AND c.created_at < ${end}::timestamptz`,
    sql`SELECT i.agent_key, count(*)::int AS count
      FROM issues i
      WHERE i.deleted_at IS NULL
        AND i.archived_at IS NULL
        AND i.state_type = 'started'
        AND coalesce(i.state_name, '') NOT ILIKE '%review%'
      GROUP BY i.agent_key`,
    sql`SELECT
        count(*) FILTER (WHERE completed_at >= ${priorStart}::timestamptz AND completed_at < ${start}::timestamptz)::int AS done,
        count(*) FILTER (WHERE created_at >= ${priorStart}::timestamptz AND created_at < ${start}::timestamptz)::int AS opened
      FROM issues
      WHERE deleted_at IS NULL`,
    sql`SELECT count(DISTINCT i.id)::int AS count
      FROM issues i
      JOIN attachments a ON a.issue_id = i.id AND a.deleted_at IS NULL
      WHERE i.deleted_at IS NULL
        AND i.completed_at >= ${start}::timestamptz
        AND i.completed_at < ${end}::timestamptz
        AND a.url ~* 'github\\.com/.+/pull/[0-9]+'`,
    sql`SELECT count(DISTINCT i.id)::int AS count
      FROM issues i
      JOIN attachments a ON a.issue_id = i.id AND a.deleted_at IS NULL
      WHERE i.deleted_at IS NULL
        AND i.completed_at >= ${priorStart}::timestamptz
        AND i.completed_at < ${start}::timestamptz
        AND a.url ~* 'github\\.com/.+/pull/[0-9]+'`,
    sql`SELECT i.id, i.identifier, i.title, i.url, i.agent_key, p.name AS project_name,
        (i.agent_key = 'humza') AS yours
      FROM issues i
      LEFT JOIN projects p ON p.id = i.project_id
      WHERE i.deleted_at IS NULL
        AND i.archived_at IS NULL
        AND coalesce(i.state_type, '') NOT IN ('completed', 'canceled')
        AND (
          i.agent_key = 'humza'
          OR coalesce(i.labels::text, '') ILIKE '%decision%'
        )
      ORDER BY i.updated_at DESC NULLS LAST
      LIMIT 12`,
  ]);

  const events: DigestEventInput[] = eventRows.map((row) => ({
    id: text(row.id) ?? "",
    eventType: text(row.event_type) ?? "",
    occurredAt: text(row.occurred_at) ?? "",
    payload: payloadFrom(row.payload),
    issue: issueFrom(row, text(row.issue_id) ?? `missing:${text(row.id) ?? ""}`),
  }));
  const startedCandidates: DigestStartedCandidate[] = startedRows.map((row) => ({
    ...issueFrom(row, text(row.id) ?? ""),
    stateType: text(row.state_type),
    stateName: text(row.state_name),
  }));
  const comments: DigestCommentInput[] = commentRows.map((row) => ({
    id: text(row.id) ?? "",
    issue: issueFrom(row, text(row.issue_id) ?? `missing:${text(row.id) ?? ""}`),
    userName: text(row.user_name),
    body: text(row.body),
    createdAt: text(row.created_at) ?? "",
  }));

  const baseline = baselineRows[0] ?? {};
  const pullsMerged = num(pullsTodayRows[0]?.count);
  return assembleDigest({
    date,
    completed: completedRows.map((row) => issueFrom(row, text(row.id) ?? "")),
    created: createdRows.map((row) => issueFrom(row, text(row.id) ?? "")),
    events,
    startedCandidates,
    comments,
    openInProgress: openRows.map((row) => ({ agentKey: text(row.agent_key), count: num(row.count) })),
    pullsMerged,
    baseline: {
      done: num(baseline.done) / 7,
      opened: num(baseline.opened) / 7,
      pullsMerged: num(pullsWeekRows[0]?.count) / 7,
    },
    needsCall: callRows.map((row) => ({
      issue: issueFrom(row, text(row.id) ?? ""),
      reason: row.yours === true ? "Assigned to you" : "Flagged for decision",
    })),
  });
}

async function prepareDigest(env: Env, date: string): Promise<DigestModel> {
  if (!env.DATABASE_URL) throw new Error("database is not configured");
  const sql = getSql(env.DATABASE_URL);
  return withAiSummary(env, sql, await loadDigest(sql, date));
}

export async function previewDigest(env: Env, date: string): Promise<DigestPreview> {
  const model = await prepareDigest(env, date);
  return { date, subject: model.subject, html: renderDigestHtml(model), text: renderDigestText(model) };
}

/**
 * Insert or take over the day's row before calling Resend. The WHERE clause
 * matches canClaimDigestSend: success is never claimed again unless force is
 * true, a failure can be retried, and a sending row can be taken over only
 * after DIGEST_CLAIM_STALE_MS.
 */
async function claimDigest(sql: Sql, date: string, force: boolean): Promise<boolean> {
  const rows = await sql`INSERT INTO digest_sends (date, status, sent_at)
    VALUES (${date}::date, ${DIGEST_SENDING}, now())
    ON CONFLICT (account_id, date) DO UPDATE
      SET status = ${DIGEST_SENDING}, sent_at = now()
      WHERE ${force}::boolean
        OR digest_sends.status = ${DIGEST_FAILED}
        OR (
          digest_sends.status = ${DIGEST_SENDING}
          AND digest_sends.sent_at < now() - (${DIGEST_CLAIM_STALE_MS}::int * interval '1 millisecond')
        )
    RETURNING date::text AS date`;
  return rows.length > 0;
}

async function markDigest(sql: Sql, date: string, status: string, resendEmailId: string | null): Promise<void> {
  await sql`UPDATE digest_sends
    SET status = ${status}, resend_email_id = ${resendEmailId}, sent_at = now()
    WHERE date = ${date}::date`;
}

export async function postResend(apiKey: string, message: { from: string; to: string[]; subject: string; html: string; text: string }): Promise<
  { ok: true; id: string } | { ok: false; error: string }
> {
  const response = await fetch(RESEND_URL, {
    method: "POST", signal: AbortSignal.timeout(10_000),
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: message.from,
      to: message.to,
      subject: message.subject,
      html: message.html,
      text: message.text,
    }),
  });
  const raw = await response.text();
  if (!response.ok) {
    return { ok: false, error: `Resend responded with ${response.status}: ${raw.slice(0, 300)}` };
  }
  let id: string | null = null;
  try {
    const parsed = JSON.parse(raw) as { id?: unknown };
    id = typeof parsed.id === "string" && parsed.id.length > 0 ? parsed.id : null;
  } catch {
    id = null;
  }
  if (!id) return { ok: false, error: "Resend responded without an email id" };
  return { ok: true, id };
}

/** Reads Resend's delivery event before a send is reported as successful. */
export async function confirmResend(apiKey: string, id: string): Promise<{ ok: boolean; status: string }> {
  const response = await fetch(`${RESEND_URL}/${encodeURIComponent(id)}`, {
    headers: { Authorization: `Bearer ${apiKey}` }, signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) return { ok: false, status: `http_${response.status}` };
  let status = "unknown";
  try {
    const parsed = (await response.json()) as { last_event?: unknown };
    if (typeof parsed.last_event === "string" && parsed.last_event) status = parsed.last_event;
  } catch {
    return { ok: false, status: "unreadable" };
  }
  const failed = status === "bounced" || status === "complained" || status === "failed" || status === "suppressed";
  return { ok: !failed, status };
}

export async function sendDigest(env: Env, options: { date: string; force: boolean }): Promise<DigestSendResult> {
  const { date, force } = options;
  const reason = digestSkipReason(env);
  if (reason) return { ok: true, skipped: true, date, reason };
  const apiKey = env.RESEND_API_KEY?.trim();
  const to = env.DIGEST_TO?.trim();
  const from = env.DIGEST_FROM?.trim();
  if (!apiKey || !to || !from) return { ok: true, skipped: true, date, reason: "digest is not configured" };
  const recipients = digestRecipients(to);
  if (recipients.length === 0) return { ok: true, skipped: true, date, reason: "DIGEST_TO is not set" };
  if (!env.DATABASE_URL) return { ok: false, skipped: false, date, error: "database is not configured", httpStatus: 503 };
  const sql = getSql(env.DATABASE_URL);
  const model = await prepareDigest(env, date);
  // Claim before Resend. The WHERE clause matches canClaimDigestSend, so a
  // second cron loses the insert and never sends.
  const claimed = await claimDigest(sql, date, force);
  if (!claimed) return { ok: true, skipped: true, date, reason: "already claimed" };
  try {
    const sent = await postResend(apiKey, {
      from,
      to: recipients,
      subject: model.subject,
      html: renderDigestHtml(model),
      text: renderDigestText(model),
    });
    if (!sent.ok) {
      await markDigest(sql, date, DIGEST_FAILED, null);
      return { ok: false, skipped: false, date, error: publicError(sent.error), httpStatus: 502 };
    }
    try {
      await markDigest(sql, date, DIGEST_SENT, sent.id);
    } catch (error) {
      console.error("digest sent but status update failed", publicError(error));
    }
    return { ok: true, skipped: false, date, id: sent.id, subject: model.subject };
  } catch (error) {
    try {
      await markDigest(sql, date, DIGEST_FAILED, null);
    } catch (markError) {
      console.error("digest failure was not recorded", publicError(markError));
    }
    return { ok: false, skipped: false, date, error: publicError(error), httpStatus: 502 };
  }
}

export async function runDigestCron(cron: string, env: Env, now = new Date()): Promise<void> {
  if (!shouldSendDigestCron(now)) return;
  const date = londonCalendarDate(now);
  const result = await sendDigest(env, { date, force: false });
  if (result.skipped) console.log(`digest skipped (${date}, ${cron}): ${result.reason}`);
  else if (result.ok) console.log(`digest sent (${date}, ${cron}): ${result.id}`);
  else console.error(`digest failed (${date}, ${cron}): ${result.error}`);
}
