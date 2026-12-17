import { describe, expect, it } from "vitest";
import {
  WEBHOOK_DELIVERY_HEADER,
  WEBHOOK_EVENT_HEADER,
  WEBHOOK_ORIGIN_HEADER,
  WEBHOOK_ORIGIN_VALUE,
  WEBHOOK_RETRY_DELAYS_MS,
  WEBHOOK_SIGNATURE_HEADER,
  WEBHOOK_TIMESTAMP_HEADER,
  verifyWebhookSignature,
} from "@pm/core";
import { OWNER_ACCOUNT, currentAccount, withAccount } from "../src/account-scope.ts";
import type { Sql } from "../src/db.ts";
import worker from "../src/index.ts";
import {
  OutboundWebhookError,
  createOutboundWebhook,
  deleteOutboundWebhook,
  dispatchOutboundEvent,
  getOutboundWebhook,
  listOutboundWebhooks,
  listWebhookDeliveries,
  sendTestWebhook,
  sweepWebhookRetries,
  updateOutboundWebhook,
} from "../src/outbound-webhooks.ts";

const ACCOUNT_A = OWNER_ACCOUNT;
const ACCOUNT_B = "00000000-0000-4000-8000-000000000002";

interface WebhookRow {
  account_id: string;
  id: string;
  url: string;
  events: string[];
  secret: string;
  secret_hash: string;
  enabled: boolean;
  created_by: string | null;
  rate_limit_per_min: number;
  created_at: string;
  updated_at: string;
  last_delivered_at: string | null;
  last_status: number | null;
  failure_count: number;
}

interface DeliveryRow {
  account_id: string;
  id: string;
  webhook_id: string;
  event_type: string;
  event_id: string;
  payload: unknown;
  status: string;
  http_status: number | null;
  attempt: number;
  max_attempts: number;
  next_retry_at: string | null;
  error: string | null;
  created_at: string;
  delivered_at: string | null;
}

/**
 * In-memory account-isolated fake Sql implementing the queries in
 * `apps/worker/src/outbound-webhooks.ts` (enforcing RLS via `currentAccount()`).
 */
function createFakeWebhookSql(now: () => number = () => Date.now()) {
  const webhooks: WebhookRow[] = [];
  const deliveries: DeliveryRow[] = [];

  const exec = async (strings: TemplateStringsArray, ...values: unknown[]): Promise<Record<string, unknown>[]> => {
    const account = currentAccount();
    const sqlText = strings.join("?").replace(/\s+/g, " ").trim();

    if (sqlText.startsWith("SELECT count(*)::int AS count FROM outbound_webhooks")) {
      return [{ count: webhooks.filter((w) => w.account_id === account).length }];
    }

    if (sqlText.startsWith("INSERT INTO outbound_webhooks")) {
      const [id, url, events, secret, secretHash, enabled, createdBy, rateLimitPerMin] = values;
      const ts = new Date(now()).toISOString();
      const row: WebhookRow = {
        account_id: account,
        id: String(id),
        url: String(url),
        events: [...(events as string[])],
        secret: String(secret),
        secret_hash: String(secretHash),
        enabled: Boolean(enabled),
        created_by: (createdBy as string | null) ?? null,
        rate_limit_per_min: Number(rateLimitPerMin),
        created_at: ts,
        updated_at: ts,
        last_delivered_at: null,
        last_status: null,
        failure_count: 0,
      };
      webhooks.push(row);
      return [{ ...row }];
    }

    if (sqlText.includes("FROM outbound_webhooks") && sqlText.includes("WHERE id = ?")) {
      const id = String(values[0]);
      const found = webhooks.find((w) => w.account_id === account && w.id === id);
      return found ? [{ ...found }] : [];
    }

    if (sqlText.includes("FROM outbound_webhooks") && sqlText.includes("WHERE enabled = true")) {
      return webhooks.filter((w) => w.account_id === account && w.enabled).map((w) => ({ ...w }));
    }

    if (sqlText.includes("FROM outbound_webhooks") && sqlText.includes("ORDER BY created_at DESC")) {
      return webhooks
        .filter((w) => w.account_id === account)
        .sort((a, b) => b.created_at.localeCompare(a.created_at))
        .map((w) => ({ ...w }));
    }

    if (sqlText.startsWith("UPDATE outbound_webhooks SET url =")) {
      const hasSecret = sqlText.includes("secret = ?");
      const id = String(values[values.length - 1]);
      const row = webhooks.find((w) => w.account_id === account && w.id === id);
      if (!row) return [];
      row.url = String(values[0]);
      row.events = [...(values[1] as string[])];
      row.enabled = Boolean(values[2]);
      row.rate_limit_per_min = Number(values[3]);
      if (hasSecret) {
        row.secret = String(values[4]);
        row.secret_hash = String(values[5]);
      }
      row.updated_at = new Date(now()).toISOString();
      return [{ ...row }];
    }

    if (sqlText.startsWith("UPDATE outbound_webhooks SET last_delivered_at = now()")) {
      const [lastStatus, id] = values;
      const row = webhooks.find((w) => w.account_id === account && w.id === String(id));
      if (row) {
        row.last_delivered_at = new Date(now()).toISOString();
        row.last_status = lastStatus as number | null;
        row.failure_count = 0;
        row.updated_at = new Date(now()).toISOString();
      }
      return [];
    }

    if (sqlText.startsWith("UPDATE outbound_webhooks SET last_status =")) {
      const [lastStatus, id] = values;
      const row = webhooks.find((w) => w.account_id === account && w.id === String(id));
      if (row) {
        row.last_status = lastStatus as number | null;
        row.failure_count += 1;
        row.updated_at = new Date(now()).toISOString();
      }
      return [];
    }

    if (sqlText.startsWith("UPDATE outbound_webhooks SET failure_count = failure_count + 1")) {
      const id = String(values[0]);
      const row = webhooks.find((w) => w.account_id === account && w.id === id);
      if (row) {
        row.failure_count += 1;
        row.updated_at = new Date(now()).toISOString();
      }
      return [];
    }

    if (sqlText.startsWith("DELETE FROM outbound_webhooks WHERE id =")) {
      const id = String(values[0]);
      const idx = webhooks.findIndex((w) => w.account_id === account && w.id === id);
      if (idx === -1) return [];
      webhooks.splice(idx, 1);
      return [{ id }];
    }

    if (sqlText.startsWith("DELETE FROM outbound_webhook_deliveries WHERE webhook_id =")) {
      const webhookId = String(values[0]);
      for (let i = deliveries.length - 1; i >= 0; i -= 1) {
        if (deliveries[i]!.account_id === account && deliveries[i]!.webhook_id === webhookId) {
          deliveries.splice(i, 1);
        }
      }
      return [];
    }

    if (sqlText.startsWith("SELECT count(*)::int AS count FROM outbound_webhook_deliveries")) {
      const webhookId = String(values[0]);
      const cutoff = now() - 60_000;
      const count = deliveries.filter(
        (d) => d.account_id === account && d.webhook_id === webhookId && d.status !== "rate_limited" && Date.parse(d.created_at) >= cutoff,
      ).length;
      return [{ count }];
    }

    if (sqlText.startsWith("SELECT count(*)::int AS total FROM outbound_webhook_deliveries")) {
      const webhookId = String(values[0]);
      return [{ total: deliveries.filter((d) => d.account_id === account && d.webhook_id === webhookId).length }];
    }

    if (sqlText.includes("FROM outbound_webhook_deliveries WHERE webhook_id = ?")) {
      const [webhookId, limit, offset] = values;
      return deliveries
        .filter((d) => d.account_id === account && d.webhook_id === String(webhookId))
        .sort((a, b) => b.created_at.localeCompare(a.created_at))
        .slice(Number(offset), Number(offset) + Number(limit))
        .map((d) => ({ ...d }));
    }

    if (sqlText.includes("FROM outbound_webhook_deliveries d JOIN outbound_webhooks w")) {
      const limit = Number(values[0]);
      const nowMs = now();
      return deliveries
        .filter((d) => {
          if (d.account_id !== account) return false;
          if (d.status !== "pending" && d.status !== "retrying") return false;
          if (!d.next_retry_at || Date.parse(d.next_retry_at) > nowMs) return false;
          if (d.attempt >= d.max_attempts) return false;
          const hook = webhooks.find((w) => w.account_id === account && w.id === d.webhook_id);
          return Boolean(hook?.enabled);
        })
        .sort((a, b) => (a.next_retry_at ?? "").localeCompare(b.next_retry_at ?? ""))
        .slice(0, limit)
        .map((d) => {
          const hook = webhooks.find((w) => w.account_id === account && w.id === d.webhook_id)!;
          return {
            ...d,
            url: hook.url,
            secret: hook.secret,
            rate_limit_per_min: hook.rate_limit_per_min,
          };
        });
    }

    if (sqlText.startsWith("INSERT INTO outbound_webhook_deliveries")) {
      const isRateLimited = sqlText.includes("'rate_limited'");
      const [id, webhookId, eventType, eventId, payloadJson, maxAttempts] = values;
      const row: DeliveryRow = {
        account_id: account,
        id: String(id),
        webhook_id: String(webhookId),
        event_type: String(eventType),
        event_id: String(eventId),
        payload: JSON.parse(String(payloadJson)),
        status: isRateLimited ? "rate_limited" : "pending",
        http_status: null,
        attempt: 0,
        max_attempts: Number(maxAttempts ?? 1),
        next_retry_at: null,
        error: isRateLimited ? "per-subscriber rate limit exceeded" : null,
        created_at: new Date(now()).toISOString(),
        delivered_at: null,
      };
      deliveries.push(row);
      return [{ ...row }];
    }

    if (sqlText.startsWith("UPDATE outbound_webhook_deliveries SET status = 'delivered'")) {
      const [httpStatus, attempt, id] = values;
      const row = deliveries.find((d) => d.account_id === account && d.id === String(id));
      if (!row) return [];
      row.status = "delivered";
      row.http_status = httpStatus as number;
      row.attempt = Number(attempt);
      row.next_retry_at = null;
      row.error = null;
      row.delivered_at = new Date(now()).toISOString();
      return [{ ...row }];
    }

    if (sqlText.startsWith("UPDATE outbound_webhook_deliveries SET status = 'failed'")) {
      const [attempt, error, id] = values;
      const row = deliveries.find((d) => d.account_id === account && d.id === String(id));
      if (!row) return [];
      row.status = "failed";
      row.attempt = Number(attempt);
      row.http_status = null;
      row.next_retry_at = null;
      row.error = String(error);
      return [{ ...row }];
    }

    if (sqlText.startsWith("UPDATE outbound_webhook_deliveries SET status = ?")) {
      const [status, httpStatus, attempt, nextRetryAt, error, id] = values;
      const row = deliveries.find((d) => d.account_id === account && d.id === String(id));
      if (!row) return [];
      row.status = String(status);
      row.http_status = httpStatus as number | null;
      row.attempt = Number(attempt);
      row.next_retry_at = (nextRetryAt as string | null) ?? null;
      row.error = (error as string | null) ?? null;
      return [{ ...row }];
    }

    if (sqlText.startsWith("UPDATE outbound_webhook_deliveries SET next_retry_at =")) {
      const [nextRetryAt, id] = values;
      const row = deliveries.find((d) => d.account_id === account && d.id === String(id));
      if (row) row.next_retry_at = String(nextRetryAt);
      return [];
    }

    throw new Error(`Unhandled fake SQL query: ${sqlText}`);
  };

  return { sql: exec as unknown as Sql, webhooks, deliveries };
}

describe("outbound webhooks: delivery engine, signing, rate limits, retries & isolation", () => {
  it("creates, lists without exposing secrets, rotates secret, and isolates accounts", async () => {
    const { sql } = createFakeWebhookSql();

    const createdA = await withAccount(ACCOUNT_A, () =>
      createOutboundWebhook(sql, {
        url: "https://hooks.example.com/a",
        events: ["ticket.created"],
        secret: null,
        enabled: true,
        rateLimitPerMin: 60,
      }, "muse"),
    );
    expect(createdA.secret).toMatch(/^whsec_[0-9a-f]{64}$/);
    expect(createdA.webhook.url).toBe("https://hooks.example.com/a");
    expect((createdA.webhook as unknown as Record<string, unknown>).secret).toBeUndefined();

    // Account B cannot see or mutate Account A's webhook
    const listB = await withAccount(ACCOUNT_B, () => listOutboundWebhooks(sql));
    expect(listB.webhooks).toEqual([]);
    expect(await withAccount(ACCOUNT_B, () => getOutboundWebhook(sql, createdA.webhook.id))).toBeNull();
    expect(await withAccount(ACCOUNT_B, () => deleteOutboundWebhook(sql, createdA.webhook.id))).toBe(false);

    // Rotate secret in Account A
    const rotated = await withAccount(ACCOUNT_A, () =>
      updateOutboundWebhook(sql, createdA.webhook.id, { rotateSecret: true, enabled: false }),
    );
    expect(rotated?.webhook.enabled).toBe(false);
    expect(rotated?.secret).toMatch(/^whsec_[0-9a-f]{64}$/);
    expect(rotated?.secret).not.toBe(createdA.secret);
  });

  it("delivers signed HMAC-SHA256 webhooks with loop-prevention headers and verifies signature", async () => {
    const clock = Date.parse("2026-12-17T22:30:00.000Z");
    const { sql } = createFakeWebhookSql(() => clock);
    const created = await withAccount(ACCOUNT_A, () =>
      createOutboundWebhook(sql, {
        url: "https://hooks.example.com/events",
        events: ["ticket.created", "board.posted"],
        secret: null,
        enabled: true,
        rateLimitPerMin: 60,
      }, "muse"),
    );

    const calls: { url: string; init: RequestInit }[] = [];
    const mockFetch: typeof fetch = async (input, init) => {
      calls.push({ url: String(input), init: init ?? {} });
      return new Response("ok", { status: 200 });
    };

    const result = await withAccount(ACCOUNT_A, () =>
      dispatchOutboundEvent(sql, {
        eventType: "ticket.created",
        eventId: "PRJ-602",
        data: { key: "PRJ-602", title: "Outbound webhooks" },
        fetchFn: mockFetch,
        now: () => clock,
      }),
    );
    expect(result).toEqual({ matched: 1, delivered: 1, retrying: 0, failed: 0, rateLimited: 0 });
    expect(calls).toHaveLength(1);

    const sent = calls[0]!;
    expect(sent.url).toBe("https://hooks.example.com/events");
    expect(sent.init.redirect).toBe("error");
    const headers = sent.init.headers as Record<string, string>;
    expect(headers[WEBHOOK_EVENT_HEADER]).toBe("ticket.created");
    expect(headers[WEBHOOK_ORIGIN_HEADER]).toBe(WEBHOOK_ORIGIN_VALUE);
    expect(headers[WEBHOOK_DELIVERY_HEADER]).toMatch(/^whd_/);

    const rawBody = String(sent.init.body);
    const verified = await verifyWebhookSignature(rawBody, headers[WEBHOOK_SIGNATURE_HEADER], created.secret, {
      timestamp: headers[WEBHOOK_TIMESTAMP_HEADER],
      nowMs: clock,
    });
    expect(verified).toBe(true);

    const parsed = JSON.parse(rawBody) as { event: string; deliveryId: string; origin: string; data: { key: string } };
    expect(parsed.event).toBe("ticket.created");
    expect(parsed.deliveryId).toBe(headers[WEBHOOK_DELIVERY_HEADER]);
    expect(parsed.origin).toBe(WEBHOOK_ORIGIN_VALUE);
    expect(parsed.data.key).toBe("PRJ-602");
  });

  it("prevents loops when request carries X-Projects-Origin: projects-outbound-webhook", async () => {
    const { sql } = createFakeWebhookSql();
    await withAccount(ACCOUNT_A, () =>
      createOutboundWebhook(sql, {
        url: "https://hooks.example.com/events",
        events: ["*"],
        secret: null,
        enabled: true,
        rateLimitPerMin: 60,
      }, "muse"),
    );

    let called = 0;
    const mockFetch: typeof fetch = async () => {
      called += 1;
      return new Response("ok", { status: 200 });
    };

    const result = await withAccount(ACCOUNT_A, () =>
      dispatchOutboundEvent(sql, {
        eventType: "ticket.updated",
        eventId: "PRJ-602",
        data: { key: "PRJ-602" },
        requestHeaders: new Headers({ [WEBHOOK_ORIGIN_HEADER]: WEBHOOK_ORIGIN_VALUE }),
        fetchFn: mockFetch,
      }),
    );
    expect(result.skipped).toBe("webhook-origin");
    expect(called).toBe(0);
  });

  it("enforces per-subscriber per-minute rate limits", async () => {
    const clock = Date.parse("2026-12-17T22:30:00.000Z");
    const { sql } = createFakeWebhookSql(() => clock);
    const created = await withAccount(ACCOUNT_A, () =>
      createOutboundWebhook(sql, {
        url: "https://hooks.example.com/limited",
        events: ["board.posted"],
        secret: null,
        enabled: true,
        rateLimitPerMin: 2,
      }, "muse"),
    );

    let fetchCount = 0;
    const mockFetch: typeof fetch = async () => {
      fetchCount += 1;
      return new Response("ok", { status: 200 });
    };

    for (let i = 0; i < 2; i += 1) {
      const res = await withAccount(ACCOUNT_A, () =>
        dispatchOutboundEvent(sql, {
          eventType: "board.posted",
          eventId: `post-${i}`,
          data: { id: `post-${i}` },
          fetchFn: mockFetch,
          now: () => clock,
        }),
      );
      expect(res.delivered).toBe(1);
    }

    const third = await withAccount(ACCOUNT_A, () =>
      dispatchOutboundEvent(sql, {
        eventType: "board.posted",
        eventId: "post-2",
        data: { id: "post-2" },
        fetchFn: mockFetch,
        now: () => clock,
      }),
    );
    expect(third.rateLimited).toBe(1);
    expect(fetchCount).toBe(2);

    const log = await withAccount(ACCOUNT_A, () => listWebhookDeliveries(sql, created.webhook.id, { limit: 10, offset: 0 }));
    expect(log?.total).toBe(3);
    expect(log?.deliveries.some((d) => d.status === "rate_limited")).toBe(true);
  });

  it("schedules exponential backoff on 5xx and delivers on retry sweep, while 4xx fails immediately", async () => {
    let clock = Date.parse("2026-12-17T22:30:00.000Z");
    const { sql } = createFakeWebhookSql(() => clock);
    const created = await withAccount(ACCOUNT_A, () =>
      createOutboundWebhook(sql, {
        url: "https://hooks.example.com/flaky",
        events: ["ping.created", "ticket.commented"],
        secret: null,
        enabled: true,
        rateLimitPerMin: 60,
      }, "muse"),
    );

    // 503 triggers retry scheduling
    const failOnce: typeof fetch = async () => new Response("unavailable", { status: 503 });
    const first = await withAccount(ACCOUNT_A, () =>
      dispatchOutboundEvent(sql, {
        eventType: "ping.created",
        eventId: "ping-1",
        data: { id: "ping-1" },
        fetchFn: failOnce,
        now: () => clock,
      }),
    );
    expect(first.retrying).toBe(1);

    const beforeDue = await withAccount(ACCOUNT_A, () =>
      sweepWebhookRetries(sql, { fetchFn: async () => new Response("ok", { status: 200 }), now: () => clock + 5_000 }),
    );
    expect(beforeDue.processed).toBe(0);

    // Advance past first backoff delay (30s)
    clock += WEBHOOK_RETRY_DELAYS_MS[0] + 1_000;
    const afterDue = await withAccount(ACCOUNT_A, () =>
      sweepWebhookRetries(sql, { fetchFn: async () => new Response("ok", { status: 200 }), now: () => clock }),
    );
    expect(afterDue).toEqual({ processed: 1, delivered: 1, retrying: 0, failed: 0, deferred: 0 });

    const hookAfter = await withAccount(ACCOUNT_A, () => getOutboundWebhook(sql, created.webhook.id));
    expect(hookAfter?.failureCount).toBe(0);
    expect(hookAfter?.lastStatus).toBe(200);

    // 400 fails immediately without retry
    const badReq: typeof fetch = async () => new Response("bad payload", { status: 400 });
    const fourHundred = await withAccount(ACCOUNT_A, () =>
      dispatchOutboundEvent(sql, {
        eventType: "ticket.commented",
        eventId: "cmt-1",
        data: { id: "cmt-1" },
        fetchFn: badReq,
        now: () => clock,
      }),
    );
    expect(fourHundred.failed).toBe(1);
    expect(fourHundred.retrying).toBe(0);
  });

  it("supports test delivery and enforces per-account webhook limit", async () => {
    const { sql } = createFakeWebhookSql();
    const created = await withAccount(ACCOUNT_A, () =>
      createOutboundWebhook(sql, {
        url: "https://hooks.example.com/test",
        events: ["ticket.created"],
        secret: null,
        enabled: true,
        rateLimitPerMin: 60,
      }, "muse"),
    );

    const testResult = await withAccount(ACCOUNT_A, () =>
      sendTestWebhook(sql, created.webhook.id, async () => new Response(null, { status: 204 })),
    );
    expect(testResult?.delivery.eventType).toBe("webhook.test");
    expect(testResult?.delivery.status).toBe("delivered");
    expect(testResult?.delivery.httpStatus).toBe(204);

    // Fill up to 25 webhooks then expect 409
    for (let i = 1; i < 25; i += 1) {
      await withAccount(ACCOUNT_A, () =>
        createOutboundWebhook(sql, {
          url: `https://hooks.example.com/h${i}`,
          events: ["ticket.created"],
          secret: null,
          enabled: true,
          rateLimitPerMin: 60,
        }, "muse"),
      );
    }
    await expect(
      withAccount(ACCOUNT_A, () =>
        createOutboundWebhook(sql, {
          url: "https://hooks.example.com/overflow",
          events: ["ticket.created"],
          secret: null,
          enabled: true,
          rateLimitPerMin: 60,
        }, "muse"),
      ),
    ).rejects.toBeInstanceOf(OutboundWebhookError);
  });
});

describe("outbound webhooks: HTTP route auth, SSRF validation & CORS", () => {
  async function call(path: string, init: RequestInit = {}) {
    const request = new Request(`http://pm.test${path}`, init);
    return worker.fetch(request, {
      DATABASE_URL: "",
      ADMIN_TOKEN: "test-admin",
      ASSETS: { fetch: async () => new Response("asset") },
    } as never);
  }

  it("requires auth on all outbound webhook endpoints", async () => {
    const routes: [string, string][] = [
      ["GET", "/api/webhooks/outbound"],
      ["POST", "/api/webhooks/outbound"],
      ["PATCH", "/api/webhooks/outbound/whk_1"],
      ["DELETE", "/api/webhooks/outbound/whk_1"],
      ["GET", "/api/webhooks/outbound/whk_1/deliveries"],
      ["POST", "/api/webhooks/outbound/whk_1/test"],
    ];
    for (const [method, path] of routes) {
      const res = await call(path, {
        method,
        headers: { "content-type": "application/json", "cf-connecting-ip": "198.51.100.81" },
        ...(method === "POST" || method === "PATCH" ? { body: "{}" } : {}),
      });
      expect(res.status, `${method} ${path}`).toBe(401);
    }
  });

  it("rejects SSRF targets and invalid payloads with 400 before touching DB", async () => {
    const headers = {
      authorization: "Bearer test-admin",
      "content-type": "application/json",
      "cf-connecting-ip": "198.51.100.82",
    };
    const ssrfLocal = await call("/api/webhooks/outbound", {
      method: "POST",
      headers,
      body: JSON.stringify({ url: "https://localhost/hook", events: ["ticket.created"] }),
    });
    expect(ssrfLocal.status).toBe(400);

    const ssrfMeta = await call("/api/webhooks/outbound", {
      method: "POST",
      headers,
      body: JSON.stringify({ url: "https://169.254.169.254/latest/meta-data/", events: ["ticket.created"] }),
    });
    expect(ssrfMeta.status).toBe(400);

    const valid = await call("/api/webhooks/outbound", {
      method: "POST",
      headers,
      body: JSON.stringify({ url: "https://hooks.example.com/projects", events: ["ticket.created"] }),
    });
    // Auth + validation passed; only missing test DB stops it (503).
    expect(valid.status).toBe(503);
  });

  it("allows X-Projects-Origin header in CORS preflight", async () => {
    const preflight = await call("/api/webhooks/outbound", {
      method: "OPTIONS",
      headers: { origin: "https://example.com", "access-control-request-method": "POST" },
    });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("access-control-allow-headers")).toContain("X-Projects-Origin");
  });
});
