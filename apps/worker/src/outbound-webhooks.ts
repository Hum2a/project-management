/**
 * Outbound webhooks delivery engine and CRUD store (PRJ-602).
 *
 * - Per-account subscriptions and delivery logs (RLS-scoped via `sql`).
 * - HMAC-SHA256 signed deliveries (`X-Projects-Signature: sha256=<hex>`).
 * - SSRF-protected HTTPS targets (`redirect: "error"` + private/metadata IP block).
 * - Loop prevention (`X-Projects-Origin: projects-outbound-webhook`).
 * - Per-subscriber per-minute rate limiting + exponential backoff retry queue.
 */
import {
  OUTBOUND_WEBHOOK_TEST_EVENT,
  WEBHOOK_LIMITS,
  buildWebhookHeaders,
  buildWebhookPayload,
  generateWebhookSecret,
  hashWebhookSecret,
  isWebhookOriginated,
  nextRetryDelayMs,
  shouldRetryWebhookStatus,
  signWebhookPayload,
  validateWebhookUrl,
  webhookMatchesEvent,
  type OutboundWebhookCreateDraft,
  type OutboundWebhookEvent,
  type OutboundWebhookPatchDraft,
} from "@pm/core";
import { currentAccount, withAccount } from "./account-scope.ts";
import { getSql, nullableNum, num, text, type Sql } from "./db.ts";
import { publicError, type Env } from "./env.ts";

export interface OutboundWebhookJson {
  id: string;
  url: string;
  events: string[];
  enabled: boolean;
  createdBy: string | null;
  rateLimitPerMin: number;
  createdAt: string;
  updatedAt: string;
  lastDeliveredAt: string | null;
  lastStatus: number | null;
  failureCount: number;
}

export interface OutboundWebhookDeliveryJson {
  id: string;
  webhookId: string;
  eventType: string;
  eventId: string;
  status: "pending" | "delivered" | "retrying" | "failed" | "rate_limited";
  httpStatus: number | null;
  attempt: number;
  maxAttempts: number;
  nextRetryAt: string | null;
  error: string | null;
  createdAt: string;
  deliveredAt: string | null;
}

interface WebhookRecord {
  id: string;
  url: string;
  events: string[];
  secret: string;
  enabled: boolean;
  createdBy: string | null;
  rateLimitPerMin: number;
  createdAt: string;
  updatedAt: string;
  lastDeliveredAt: string | null;
  lastStatus: number | null;
  failureCount: number;
}

export class OutboundWebhookError extends Error {
  status: 400 | 404 | 409;
  constructor(status: 400 | 404 | 409, message: string) {
    super(message);
    this.status = status;
  }
}

function asStringArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === "string");
  if (typeof value === "string" && value.startsWith("{") && value.endsWith("}")) {
    const inner = value.slice(1, -1).trim();
    if (!inner) return [];
    return inner.split(",").map((item) => item.replace(/^"|"$/g, ""));
  }
  return [];
}

function mapWebhook(row: Record<string, unknown>): OutboundWebhookJson {
  return {
    id: String(row.id),
    url: String(row.url),
    events: asStringArray(row.events),
    enabled: row.enabled === true,
    createdBy: text(row.created_by),
    rateLimitPerMin: num(row.rate_limit_per_min) || WEBHOOK_LIMITS.defaultRateLimitPerMin,
    createdAt: text(row.created_at) ?? new Date().toISOString(),
    updatedAt: text(row.updated_at) ?? new Date().toISOString(),
    lastDeliveredAt: text(row.last_delivered_at),
    lastStatus: nullableNum(row.last_status),
    failureCount: num(row.failure_count),
  };
}

function mapWebhookInternal(row: Record<string, unknown>): WebhookRecord {
  return {
    ...mapWebhook(row),
    secret: String(row.secret ?? ""),
  };
}

function mapDelivery(row: Record<string, unknown>): OutboundWebhookDeliveryJson {
  const status = String(row.status ?? "pending") as OutboundWebhookDeliveryJson["status"];
  return {
    id: String(row.id),
    webhookId: String(row.webhook_id),
    eventType: String(row.event_type),
    eventId: String(row.event_id),
    status,
    httpStatus: nullableNum(row.http_status),
    attempt: num(row.attempt),
    maxAttempts: num(row.max_attempts) || WEBHOOK_LIMITS.maxAttempts,
    nextRetryAt: text(row.next_retry_at),
    error: text(row.error),
    createdAt: text(row.created_at) ?? new Date().toISOString(),
    deliveredAt: text(row.delivered_at),
  };
}

function missingRelation(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return message.includes("42P01") || /does not exist/i.test(message);
}

function makeId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`;
}

// ---- CRUD ------------------------------------------------------------------

export async function listOutboundWebhooks(sql: Sql): Promise<{ webhooks: OutboundWebhookJson[] }> {
  const rows = await sql`
    SELECT id, url, events, enabled, created_by, rate_limit_per_min,
           created_at, updated_at, last_delivered_at, last_status, failure_count
    FROM outbound_webhooks
    ORDER BY created_at DESC, id DESC
  `;
  return { webhooks: rows.map((row) => mapWebhook(row as Record<string, unknown>)) };
}

export async function getOutboundWebhook(sql: Sql, id: string): Promise<OutboundWebhookJson | null> {
  const rows = await sql`
    SELECT id, url, events, enabled, created_by, rate_limit_per_min,
           created_at, updated_at, last_delivered_at, last_status, failure_count
    FROM outbound_webhooks
    WHERE id = ${id}
    LIMIT 1
  `;
  return rows[0] ? mapWebhook(rows[0] as Record<string, unknown>) : null;
}

export async function createOutboundWebhook(
  sql: Sql,
  draft: OutboundWebhookCreateDraft,
  createdBy: string | null,
): Promise<{ webhook: OutboundWebhookJson; secret: string }> {
  const countRows = await sql`SELECT count(*)::int AS count FROM outbound_webhooks`;
  const existing = num((countRows[0] as Record<string, unknown> | undefined)?.count);
  if (existing >= WEBHOOK_LIMITS.maxPerAccount) {
    throw new OutboundWebhookError(409, `maximum of ${WEBHOOK_LIMITS.maxPerAccount} outbound webhooks per account reached`);
  }
  const id = makeId("whk");
  const secret = draft.secret ?? generateWebhookSecret();
  const secretHash = await hashWebhookSecret(secret);
  const rows = await sql`
    INSERT INTO outbound_webhooks (
      id, url, events, secret, secret_hash, enabled, created_by, rate_limit_per_min
    )
    VALUES (
      ${id}, ${draft.url}, ${draft.events}, ${secret}, ${secretHash},
      ${draft.enabled}, ${createdBy}, ${draft.rateLimitPerMin}
    )
    RETURNING id, url, events, enabled, created_by, rate_limit_per_min,
              created_at, updated_at, last_delivered_at, last_status, failure_count
  `;
  return {
    webhook: mapWebhook(rows[0] as Record<string, unknown>),
    secret,
  };
}

export async function updateOutboundWebhook(
  sql: Sql,
  id: string,
  patch: OutboundWebhookPatchDraft,
): Promise<{ webhook: OutboundWebhookJson; secret?: string } | null> {
  const existingRows = await sql`
    SELECT id, url, events, secret, enabled, created_by, rate_limit_per_min,
           created_at, updated_at, last_delivered_at, last_status, failure_count
    FROM outbound_webhooks
    WHERE id = ${id}
    LIMIT 1
  `;
  if (!existingRows[0]) return null;
  const current = mapWebhookInternal(existingRows[0] as Record<string, unknown>);

  const nextUrl = patch.url ?? current.url;
  const nextEvents = patch.events ?? current.events;
  const nextEnabled = patch.enabled ?? current.enabled;
  const nextRateLimit = patch.rateLimitPerMin ?? current.rateLimitPerMin;

  let rotatedSecret: string | undefined;
  let nextSecret = current.secret;
  let nextSecretHash: string | null = null;
  if (patch.rotateSecret === true) {
    rotatedSecret = generateWebhookSecret();
    nextSecret = rotatedSecret;
    nextSecretHash = await hashWebhookSecret(rotatedSecret);
  }

  const rows = nextSecretHash
    ? await sql`
        UPDATE outbound_webhooks
        SET url = ${nextUrl},
            events = ${nextEvents},
            enabled = ${nextEnabled},
            rate_limit_per_min = ${nextRateLimit},
            secret = ${nextSecret},
            secret_hash = ${nextSecretHash},
            updated_at = now()
        WHERE id = ${id}
        RETURNING id, url, events, enabled, created_by, rate_limit_per_min,
                  created_at, updated_at, last_delivered_at, last_status, failure_count
      `
    : await sql`
        UPDATE outbound_webhooks
        SET url = ${nextUrl},
            events = ${nextEvents},
            enabled = ${nextEnabled},
            rate_limit_per_min = ${nextRateLimit},
            updated_at = now()
        WHERE id = ${id}
        RETURNING id, url, events, enabled, created_by, rate_limit_per_min,
                  created_at, updated_at, last_delivered_at, last_status, failure_count
      `;
  const webhook = mapWebhook(rows[0] as Record<string, unknown>);
  return rotatedSecret ? { webhook, secret: rotatedSecret } : { webhook };
}

export async function deleteOutboundWebhook(sql: Sql, id: string): Promise<boolean> {
  const rows = await sql`DELETE FROM outbound_webhooks WHERE id = ${id} RETURNING id`;
  if (rows.length === 0) return false;
  await sql`DELETE FROM outbound_webhook_deliveries WHERE webhook_id = ${id}`.catch(() => undefined);
  return true;
}

export async function listWebhookDeliveries(
  sql: Sql,
  webhookId: string,
  page: { limit: number; offset: number },
): Promise<{
  webhookId: string;
  deliveries: OutboundWebhookDeliveryJson[];
  total: number;
  limit: number;
  offset: number;
} | null> {
  const hook = await getOutboundWebhook(sql, webhookId);
  if (!hook) return null;
  const [rows, counts] = await Promise.all([
    sql`
      SELECT id, webhook_id, event_type, event_id, status, http_status,
             attempt, max_attempts, next_retry_at, error, created_at, delivered_at
      FROM outbound_webhook_deliveries
      WHERE webhook_id = ${webhookId}
      ORDER BY created_at DESC, id DESC
      LIMIT ${page.limit} OFFSET ${page.offset}
    `,
    sql`
      SELECT count(*)::int AS total
      FROM outbound_webhook_deliveries
      WHERE webhook_id = ${webhookId}
    `,
  ]);
  return {
    webhookId,
    deliveries: rows.map((row) => mapDelivery(row as Record<string, unknown>)),
    total: num((counts[0] as Record<string, unknown> | undefined)?.total),
    limit: page.limit,
    offset: page.offset,
  };
}

// ---- Delivery & retry engine -----------------------------------------------

async function isSubscriberRateLimited(sql: Sql, webhookId: string, limitPerMin: number): Promise<boolean> {
  const rows = await sql`
    SELECT count(*)::int AS count
    FROM outbound_webhook_deliveries
    WHERE webhook_id = ${webhookId}
      AND status <> 'rate_limited'
      AND created_at >= now() - interval '1 minute'
  `;
  return num((rows[0] as Record<string, unknown> | undefined)?.count) >= limitPerMin;
}

export interface DeliveryAttemptInput {
  id: string;
  webhookId: string;
  eventType: string;
  eventId: string;
  payload: unknown;
  attempt: number;
  maxAttempts: number;
}

export async function deliverWebhookAttempt(
  sql: Sql,
  hook: Pick<WebhookRecord, "id" | "url" | "secret">,
  delivery: DeliveryAttemptInput,
  fetchFn: typeof fetch = fetch,
  now: () => number = () => Date.now(),
): Promise<OutboundWebhookDeliveryJson> {
  const attempt = delivery.attempt + 1;
  const nowMs = now();
  const timestamp = new Date(nowMs).toISOString();

  // Defense-in-depth SSRF check on delivery (in case DB row was tampered).
  const urlCheck = validateWebhookUrl(hook.url);
  if (!urlCheck.ok) {
    const error = `blocked target URL: ${urlCheck.error}`.slice(0, WEBHOOK_LIMITS.maxErrorLength);
    const updated = await sql`
      UPDATE outbound_webhook_deliveries
      SET status = 'failed', attempt = ${attempt}, http_status = NULL,
          next_retry_at = NULL, error = ${error}
      WHERE id = ${delivery.id}
      RETURNING id, webhook_id, event_type, event_id, status, http_status,
                attempt, max_attempts, next_retry_at, error, created_at, delivered_at
    `;
    await sql`
      UPDATE outbound_webhooks
      SET failure_count = failure_count + 1, updated_at = now()
      WHERE id = ${hook.id}
    `.catch(() => undefined);
    return mapDelivery(updated[0] as Record<string, unknown>);
  }

  const payloadString = typeof delivery.payload === "string"
    ? delivery.payload
    : JSON.stringify(delivery.payload);
  const signature = await signWebhookPayload(payloadString, hook.secret, timestamp);
  const headers = buildWebhookHeaders({
    eventType: delivery.eventType,
    deliveryId: delivery.id,
    timestamp,
    signature,
  });

  let httpStatus: number | null = null;
  let errorMessage: string | null = null;

  try {
    const response = await fetchFn(urlCheck.url, {
      method: "POST",
      headers,
      body: payloadString,
      redirect: "error",
      signal: AbortSignal.timeout(WEBHOOK_LIMITS.timeoutMs),
    });
    httpStatus = response.status;
    if (response.ok) {
      const updated = await sql`
        UPDATE outbound_webhook_deliveries
        SET status = 'delivered', http_status = ${httpStatus}, attempt = ${attempt},
            next_retry_at = NULL, error = NULL, delivered_at = now()
        WHERE id = ${delivery.id}
        RETURNING id, webhook_id, event_type, event_id, status, http_status,
                  attempt, max_attempts, next_retry_at, error, created_at, delivered_at
      `;
      await sql`
        UPDATE outbound_webhooks
        SET last_delivered_at = now(), last_status = ${httpStatus},
            failure_count = 0, updated_at = now()
        WHERE id = ${hook.id}
      `.catch(() => undefined);
      return mapDelivery(updated[0] as Record<string, unknown>);
    }
    const bodySnippet = await response.text().catch(() => "");
    errorMessage = `HTTP ${httpStatus}${bodySnippet ? `: ${bodySnippet.trim().slice(0, 200)}` : ""}`
      .slice(0, WEBHOOK_LIMITS.maxErrorLength);
  } catch (caught) {
    errorMessage = publicError(caught).slice(0, WEBHOOK_LIMITS.maxErrorLength);
  }

  const retryable = shouldRetryWebhookStatus(httpStatus);
  const delayMs = retryable ? nextRetryDelayMs(attempt, delivery.maxAttempts) : null;
  const nextStatus = delayMs !== null ? "retrying" : "failed";
  const nextRetryAt = delayMs !== null ? new Date(nowMs + delayMs).toISOString() : null;

  const updated = await sql`
    UPDATE outbound_webhook_deliveries
    SET status = ${nextStatus}, http_status = ${httpStatus}, attempt = ${attempt},
        next_retry_at = ${nextRetryAt}::timestamptz, error = ${errorMessage}
    WHERE id = ${delivery.id}
    RETURNING id, webhook_id, event_type, event_id, status, http_status,
              attempt, max_attempts, next_retry_at, error, created_at, delivered_at
  `;
  await sql`
    UPDATE outbound_webhooks
    SET last_status = ${httpStatus}, failure_count = failure_count + 1, updated_at = now()
    WHERE id = ${hook.id}
  `.catch(() => undefined);
  return mapDelivery(updated[0] as Record<string, unknown>);
}

export async function sendTestWebhook(
  sql: Sql,
  webhookId: string,
  fetchFn: typeof fetch = fetch,
  now: () => number = () => Date.now(),
): Promise<{ webhookId: string; delivery: OutboundWebhookDeliveryJson } | null> {
  const rows = await sql`
    SELECT id, url, events, secret, enabled, created_by, rate_limit_per_min,
           created_at, updated_at, last_delivered_at, last_status, failure_count
    FROM outbound_webhooks
    WHERE id = ${webhookId}
    LIMIT 1
  `;
  if (!rows[0]) return null;
  const hook = mapWebhookInternal(rows[0] as Record<string, unknown>);
  const deliveryId = makeId("whd");
  const eventId = makeId("evt");
  const timestamp = new Date(now()).toISOString();
  const payload = buildWebhookPayload({
    eventType: OUTBOUND_WEBHOOK_TEST_EVENT,
    eventId,
    deliveryId,
    timestamp,
    data: { webhookId: hook.id, message: "Test delivery from Projects outbound webhooks" },
  });

  await sql`
    INSERT INTO outbound_webhook_deliveries (
      id, webhook_id, event_type, event_id, payload, status, attempt, max_attempts
    )
    VALUES (
      ${deliveryId}, ${hook.id}, ${OUTBOUND_WEBHOOK_TEST_EVENT}, ${eventId},
      ${JSON.stringify(payload)}::jsonb, 'pending', 0, 1
    )
  `;

  const delivery = await deliverWebhookAttempt(
    sql,
    hook,
    {
      id: deliveryId,
      webhookId: hook.id,
      eventType: OUTBOUND_WEBHOOK_TEST_EVENT,
      eventId,
      payload,
      attempt: 0,
      maxAttempts: 1,
    },
    fetchFn,
    now,
  );
  return { webhookId: hook.id, delivery };
}

export interface DispatchResult {
  skipped?: "webhook-origin" | "table-missing";
  matched: number;
  delivered: number;
  retrying: number;
  failed: number;
  rateLimited: number;
}

export async function dispatchOutboundEvent(
  sql: Sql,
  input: {
    eventType: OutboundWebhookEvent;
    eventId: string;
    data: unknown;
    requestHeaders?: Headers | Record<string, string | null | undefined> | null;
    fetchFn?: typeof fetch;
    now?: () => number;
  },
): Promise<DispatchResult> {
  if (isWebhookOriginated(input.requestHeaders)) {
    return { skipped: "webhook-origin", matched: 0, delivered: 0, retrying: 0, failed: 0, rateLimited: 0 };
  }

  let rows: Record<string, unknown>[];
  try {
    rows = (await sql`
      SELECT id, url, events, secret, enabled, created_by, rate_limit_per_min,
             created_at, updated_at, last_delivered_at, last_status, failure_count
      FROM outbound_webhooks
      WHERE enabled = true
    `) as Record<string, unknown>[];
  } catch (error) {
    if (missingRelation(error)) {
      return { skipped: "table-missing", matched: 0, delivered: 0, retrying: 0, failed: 0, rateLimited: 0 };
    }
    throw error;
  }

  const hooks = rows
    .map(mapWebhookInternal)
    .filter((hook) => webhookMatchesEvent(hook.events, input.eventType));

  const result: DispatchResult = {
    matched: hooks.length,
    delivered: 0,
    retrying: 0,
    failed: 0,
    rateLimited: 0,
  };
  if (hooks.length === 0) return result;

  const now = input.now ?? (() => Date.now());
  const fetchFn = input.fetchFn ?? fetch;

  for (const hook of hooks) {
    const deliveryId = makeId("whd");
    const timestamp = new Date(now()).toISOString();
    const payload = buildWebhookPayload({
      eventType: input.eventType,
      eventId: input.eventId,
      deliveryId,
      timestamp,
      data: input.data,
    });

    if (await isSubscriberRateLimited(sql, hook.id, hook.rateLimitPerMin)) {
      await sql`
        INSERT INTO outbound_webhook_deliveries (
          id, webhook_id, event_type, event_id, payload, status, attempt, max_attempts, error
        )
        VALUES (
          ${deliveryId}, ${hook.id}, ${input.eventType}, ${input.eventId},
          ${JSON.stringify(payload)}::jsonb, 'rate_limited', 0, ${WEBHOOK_LIMITS.maxAttempts},
          'per-subscriber rate limit exceeded'
        )
      `;
      result.rateLimited += 1;
      continue;
    }

    await sql`
      INSERT INTO outbound_webhook_deliveries (
        id, webhook_id, event_type, event_id, payload, status, attempt, max_attempts
      )
      VALUES (
        ${deliveryId}, ${hook.id}, ${input.eventType}, ${input.eventId},
        ${JSON.stringify(payload)}::jsonb, 'pending', 0, ${WEBHOOK_LIMITS.maxAttempts}
      )
    `;

    const outcome = await deliverWebhookAttempt(
      sql,
      hook,
      {
        id: deliveryId,
        webhookId: hook.id,
        eventType: input.eventType,
        eventId: input.eventId,
        payload,
        attempt: 0,
        maxAttempts: WEBHOOK_LIMITS.maxAttempts,
      },
      fetchFn,
      now,
    );
    if (outcome.status === "delivered") result.delivered += 1;
    else if (outcome.status === "retrying") result.retrying += 1;
    else result.failed += 1;
  }

  return result;
}

/**
 * Non-blocking helper for route handlers: schedules outbound webhook dispatch
 * via `executionCtx.waitUntil` inside the caller's account scope.
 */
export function scheduleOutboundEvent(
  c: { req: { raw: Request }; env: Env; executionCtx?: { waitUntil(promise: Promise<unknown>): void } },
  event: { eventType: OutboundWebhookEvent; eventId: string; data: unknown },
): void {
  if (isWebhookOriginated(c.req.raw.headers)) return;
  const dbUrl = c.env.DATABASE_URL;
  if (!dbUrl) return;
  let account: string;
  try {
    account = currentAccount();
  } catch {
    return;
  }
  const task = withAccount(account, () =>
    dispatchOutboundEvent(getSql(dbUrl), {
      ...event,
      requestHeaders: c.req.raw.headers,
    }),
  ).catch((error) => {
    console.error("outbound webhook dispatch failed", publicError(error));
  });
  let ctx: { waitUntil(promise: Promise<unknown>): void } | undefined;
  try {
    ctx = c.executionCtx;
  } catch {
    // Standalone Hono in unit tests has no ExecutionContext.
  }
  if (ctx?.waitUntil) ctx.waitUntil(task);
}

/**
 * Scheduled retry sweep: picks up due `pending`/`retrying` deliveries whose
 * `next_retry_at <= now()` for enabled webhooks and attempts redelivery.
 */
export async function sweepWebhookRetries(
  sql: Sql,
  options: { limit?: number; fetchFn?: typeof fetch; now?: () => number } = {},
): Promise<{ processed: number; delivered: number; retrying: number; failed: number; deferred: number }> {
  const limit = Math.max(1, Math.min(options.limit ?? 50, 200));
  const now = options.now ?? (() => Date.now());
  const fetchFn = options.fetchFn ?? fetch;

  let rows: Record<string, unknown>[];
  try {
    rows = (await sql`
      SELECT d.id, d.webhook_id, d.event_type, d.event_id, d.payload,
             d.attempt, d.max_attempts,
             w.url, w.secret, w.rate_limit_per_min
      FROM outbound_webhook_deliveries d
      JOIN outbound_webhooks w ON w.id = d.webhook_id
      WHERE d.status IN ('pending', 'retrying')
        AND d.next_retry_at IS NOT NULL
        AND d.next_retry_at <= now()
        AND d.attempt < d.max_attempts
        AND w.enabled = true
      ORDER BY d.next_retry_at ASC
      LIMIT ${limit}
    `) as Record<string, unknown>[];
  } catch (error) {
    if (missingRelation(error)) {
      return { processed: 0, delivered: 0, retrying: 0, failed: 0, deferred: 0 };
    }
    throw error;
  }

  let processed = 0;
  let delivered = 0;
  let retrying = 0;
  let failed = 0;
  let deferred = 0;

  for (const row of rows) {
    processed += 1;
    const webhookId = String(row.webhook_id);
    const rateLimit = num(row.rate_limit_per_min) || WEBHOOK_LIMITS.defaultRateLimitPerMin;

    if (await isSubscriberRateLimited(sql, webhookId, rateLimit)) {
      const deferUntil = new Date(now() + 60_000).toISOString();
      await sql`
        UPDATE outbound_webhook_deliveries
        SET next_retry_at = ${deferUntil}::timestamptz
        WHERE id = ${String(row.id)}
      `;
      deferred += 1;
      continue;
    }

    const outcome = await deliverWebhookAttempt(
      sql,
      { id: webhookId, url: String(row.url), secret: String(row.secret) },
      {
        id: String(row.id),
        webhookId,
        eventType: String(row.event_type),
        eventId: String(row.event_id),
        payload: row.payload,
        attempt: num(row.attempt),
        maxAttempts: num(row.max_attempts) || WEBHOOK_LIMITS.maxAttempts,
      },
      fetchFn,
      now,
    );
    if (outcome.status === "delivered") delivered += 1;
    else if (outcome.status === "retrying") retrying += 1;
    else failed += 1;
  }

  return { processed, delivered, retrying, failed, deferred };
}
