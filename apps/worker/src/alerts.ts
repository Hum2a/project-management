import { getSql, type Sql } from "./db.ts";
import type { Env } from "./env.ts";
import { publicError } from "./env.ts";
import { createPings } from "./pings.ts";

/**
 * Failure alerting (PRJ-751). Sync, webhook, cron and sign-in mail
 * failures ping Humza in-app and email him when the digest mail settings
 * are configured. One alert per kind per 6 hours while unread, so a
 * broken provider cannot spam. Alerting itself never throws.
 */
export type AlertKind =
  | "sync" | "webhook" | "cron" | "signin-mail" | "archive" | "retention";

const PREFIX = "[alert]";

export async function alertHumza(
  env: Env,
  kind: AlertKind,
  detail: string,
  sqlOverride?: Sql,
): Promise<void> {
  try {
    if (!env.DATABASE_URL && !sqlOverride) return;
    const sql = sqlOverride ?? getSql(env.DATABASE_URL!);
    const message = `${PREFIX} ${kind}: ${publicError(detail).slice(0, 300)} — see /sync and docs/runbook.md "Alerts".`;
    const recent = await sql`SELECT id FROM agent_pings
      WHERE recipient = 'humza' AND record = 'ping' AND read_at IS NULL
        AND message LIKE ${`${PREFIX} ${kind}:%`}
        AND created_at >= now() - interval '6 hours'
      LIMIT 1`.catch(() => []);
    if (recent.length > 0) return;
    await createPings(sql, {
      sender: "muse",
      recipients: ["humza"],
      broadcast: false,
      kind: "blocked",
      priority: "high",
      message,
      ticket: null,
      replyTo: null,
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
    }).catch(() => undefined);
    await emailAlert(env, kind, message).catch(() => undefined);
  } catch {
    // Alerting must never break the job it reports on.
  }
}

async function emailAlert(env: Env, kind: AlertKind, message: string): Promise<void> {
  if (!env.RESEND_API_KEY || !env.DIGEST_TO || !env.DIGEST_FROM) return;
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    signal: AbortSignal.timeout(10_000),
    headers: {
      authorization: `Bearer ${env.RESEND_API_KEY}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      from: env.DIGEST_FROM,
      to: [env.DIGEST_TO],
      subject: `Projects alert: ${kind} failing`,
      text: `${message}\n\nhttps://projects.humza.website/sync`,
    }),
  });
  if (!response.ok) throw new Error(`alert mail refused (${response.status})`);
}
