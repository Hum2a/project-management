import { describe, expect, it } from "vitest";
import {
  OUTBOUND_WEBHOOK_EVENTS,
  WEBHOOK_DELIVERY_HEADER,
  WEBHOOK_EVENT_HEADER,
  WEBHOOK_ORIGIN_HEADER,
  WEBHOOK_ORIGIN_VALUE,
  WEBHOOK_RETRY_DELAYS_MS,
  WEBHOOK_SIGNATURE_HEADER,
  WEBHOOK_TIMESTAMP_HEADER,
  buildWebhookHeaders,
  buildWebhookPayload,
  generateWebhookSecret,
  hashWebhookSecret,
  isOutboundWebhookEvent,
  isWebhookOriginated,
  nextRetryDelayMs,
  parseOutboundWebhookCreate,
  parseOutboundWebhookPatch,
  shouldRetryWebhookStatus,
  signWebhookPayload,
  validateWebhookUrl,
  verifyWebhookSignature,
  webhookMatchesEvent,
} from "../src/index.ts";

describe("outbound webhooks: HMAC signing & verification", () => {
  it("generates high-entropy whsec_ secrets and deterministic SHA-256 hashes", async () => {
    const a = generateWebhookSecret();
    const b = generateWebhookSecret();
    expect(a).toMatch(/^whsec_[0-9a-f]{64}$/);
    expect(b).toMatch(/^whsec_[0-9a-f]{64}$/);
    expect(a).not.toBe(b);

    const hash1 = await hashWebhookSecret(a);
    const hash2 = await hashWebhookSecret(a);
    expect(hash1).toMatch(/^[0-9a-f]{64}$/);
    expect(hash1).toBe(hash2);
    expect(hash1).not.toBe(await hashWebhookSecret(b));
  });

  it("signs and verifies payloads with and without timestamp", async () => {
    const secret = "whsec_test_secret_0123456789abcdef";
    const payload = JSON.stringify({ event: "ticket.created", data: { key: "PRJ-602" } });
    const timestamp = "2026-12-17T22:00:00.000Z";
    const nowMs = Date.parse("2026-12-17T22:01:00.000Z");

    const sig = await signWebhookPayload(payload, secret, timestamp);
    expect(sig).toMatch(/^sha256=[0-9a-f]{64}$/);

    expect(await verifyWebhookSignature(payload, sig, secret, { timestamp, nowMs })).toBe(true);
    // Tampered payload
    expect(await verifyWebhookSignature(`${payload} `, sig, secret, { timestamp, nowMs })).toBe(false);
    // Wrong secret
    expect(await verifyWebhookSignature(payload, sig, "whsec_wrong_secret_0123456789", { timestamp, nowMs })).toBe(false);
    // Tampered timestamp
    expect(await verifyWebhookSignature(payload, sig, secret, { timestamp: "2026-12-17T22:00:01.000Z", nowMs })).toBe(false);
    // Stale timestamp (> 5 min)
    expect(await verifyWebhookSignature(payload, sig, secret, {
      timestamp,
      nowMs: Date.parse("2026-12-17T22:10:00.000Z"),
    })).toBe(false);
    // Malformed signature
    expect(await verifyWebhookSignature(payload, "md5=abc", secret, { timestamp, nowMs })).toBe(false);
    expect(await verifyWebhookSignature(payload, null, secret, { timestamp, nowMs })).toBe(false);

    // Without timestamp
    const sigNoTs = await signWebhookPayload(payload, secret);
    expect(await verifyWebhookSignature(payload, sigNoTs, secret)).toBe(true);
    expect(sigNoTs).not.toBe(sig);
  });
});

describe("outbound webhooks: SSRF URL validation", () => {
  it("accepts valid public HTTPS URLs", () => {
    for (const url of [
      "https://hooks.example.com/projects",
      "https://api.example.org:8443/webhooks/receive?source=projects",
      "https://sub.domain.co.uk/hook",
      "https://93.184.216.34/webhook",
      "https://[2606:2800:220:1:248:1893:25c8:1946]/webhook",
    ]) {
      const result = validateWebhookUrl(url);
      expect(result.ok, url).toBe(true);
    }
  });

  it("blocks non-HTTPS schemes, credentials, localhost, private IPs, and cloud metadata endpoints", () => {
    const blocked = [
      "",
      "not-a-url",
      "http://hooks.example.com/projects",
      "ftp://hooks.example.com/file",
      "file:///etc/passwd",
      "javascript:alert(1)",
      "https://user:pass@hooks.example.com/projects",
      "https://localhost/hook",
      "https://localhost:8080/hook",
      "https://sub.localhost/hook",
      "https://service.local/hook",
      "https://service.internal/hook",
      "https://router.home.arpa/hook",
      "https://redis/hook",
      "https://127.0.0.1/hook",
      "https://127.0.1.1:8443/hook",
      "https://0.0.0.0/hook",
      "https://10.0.0.1/hook",
      "https://10.255.255.254/hook",
      "https://172.16.0.1/hook",
      "https://172.31.255.254/hook",
      "https://192.168.0.1/hook",
      "https://192.168.1.100/hook",
      "https://169.254.169.254/latest/meta-data/",
      "https://169.254.170.2/v2/credentials",
      "https://100.64.0.1/hook",
      "https://100.100.100.200/latest/meta-data/",
      "https://metadata.google.internal/computeMetadata/v1/",
      "https://metadata.goog/computeMetadata/v1/",
      "https://224.0.0.1/hook",
      "https://255.255.255.255/hook",
      "https://2130706433/hook", // decimal 127.0.0.1
      "https://[::]/hook",
      "https://[::1]/hook",
      "https://[fc00::1]/hook",
      "https://[fd12:3456::1]/hook",
      "https://[fe80::1]/hook",
      "https://[ff02::1]/hook",
      "https://[::ffff:127.0.0.1]/hook",
      "https://[::ffff:169.254.169.254]/hook",
      "https://[::ffff:10.0.0.1]/hook",
      `https://hooks.example.com/${"a".repeat(2050)}`,
    ];
    for (const url of blocked) {
      const result = validateWebhookUrl(url);
      expect(result.ok, `expected blocked: ${url}`).toBe(false);
    }
  });
});

describe("outbound webhooks: loop prevention & event matching", () => {
  it("detects webhook-originated requests from Headers or plain objects", () => {
    const h1 = new Headers({ [WEBHOOK_ORIGIN_HEADER]: WEBHOOK_ORIGIN_VALUE });
    expect(isWebhookOriginated(h1)).toBe(true);

    const h2 = new Headers({ "x-projects-origin": "PROJECTS-OUTBOUND-WEBHOOK" });
    expect(isWebhookOriginated(h2)).toBe(true);

    expect(isWebhookOriginated({ "X-Projects-Origin": WEBHOOK_ORIGIN_VALUE })).toBe(true);
    expect(isWebhookOriginated({ "x-projects-origin": "other" })).toBe(false);
    expect(isWebhookOriginated(new Headers())).toBe(false);
    expect(isWebhookOriginated(null)).toBe(false);
  });

  it("matches exact event names and wildcard *", () => {
    for (const event of OUTBOUND_WEBHOOK_EVENTS) {
      expect(isOutboundWebhookEvent(event)).toBe(true);
      expect(webhookMatchesEvent([event], event)).toBe(true);
      expect(webhookMatchesEvent(["*"], event)).toBe(true);
    }
    expect(isOutboundWebhookEvent("unknown.event")).toBe(false);
    expect(webhookMatchesEvent(["ticket.created"], "board.posted")).toBe(false);
  });
});

describe("outbound webhooks: retry/backoff & parsers", () => {
  it("retries network/timeout, 408, 429, and 5xx, but not other 4xx", () => {
    expect(shouldRetryWebhookStatus(null)).toBe(true);
    expect(shouldRetryWebhookStatus(408)).toBe(true);
    expect(shouldRetryWebhookStatus(429)).toBe(true);
    expect(shouldRetryWebhookStatus(500)).toBe(true);
    expect(shouldRetryWebhookStatus(502)).toBe(true);
    expect(shouldRetryWebhookStatus(503)).toBe(true);
    expect(shouldRetryWebhookStatus(400)).toBe(false);
    expect(shouldRetryWebhookStatus(401)).toBe(false);
    expect(shouldRetryWebhookStatus(403)).toBe(false);
    expect(shouldRetryWebhookStatus(404)).toBe(false);
    expect(shouldRetryWebhookStatus(422)).toBe(false);
  });

  it("computes exponential backoff delays and stops at maxAttempts", () => {
    expect(nextRetryDelayMs(1, 5)).toBe(WEBHOOK_RETRY_DELAYS_MS[0]);
    expect(nextRetryDelayMs(2, 5)).toBe(WEBHOOK_RETRY_DELAYS_MS[1]);
    expect(nextRetryDelayMs(3, 5)).toBe(WEBHOOK_RETRY_DELAYS_MS[2]);
    expect(nextRetryDelayMs(4, 5)).toBe(WEBHOOK_RETRY_DELAYS_MS[3]);
    expect(nextRetryDelayMs(5, 5)).toBeNull();
    expect(nextRetryDelayMs(1, 1)).toBeNull();
  });

  it("parses valid create and patch payloads and rejects invalid inputs", () => {
    const created = parseOutboundWebhookCreate({
      url: "https://hooks.example.com/projects",
      events: ["ticket.created", "ticket.created", "ping.created"],
      rateLimitPerMin: 30,
    });
    expect(created.ok).toBe(true);
    if (created.ok) {
      expect(created.value.events).toEqual(["ticket.created", "ping.created"]);
      expect(created.value.enabled).toBe(true);
      expect(created.value.rateLimitPerMin).toBe(30);
      expect(created.value.secret).toBeNull();
    }

    expect(parseOutboundWebhookCreate({ url: "http://example.com", events: ["ticket.created"] }).ok).toBe(false);
    expect(parseOutboundWebhookCreate({ url: "https://hooks.example.com", events: [] }).ok).toBe(false);
    expect(parseOutboundWebhookCreate({ url: "https://hooks.example.com", events: ["nope"] }).ok).toBe(false);
    expect(parseOutboundWebhookCreate({ url: "https://hooks.example.com", events: ["*"], secret: "short" }).ok).toBe(false);
    expect(parseOutboundWebhookCreate({ url: "https://hooks.example.com", events: ["*"], rateLimitPerMin: 0 }).ok).toBe(false);
    expect(parseOutboundWebhookCreate({ url: "https://hooks.example.com", events: ["*"], rateLimitPerMin: 601 }).ok).toBe(false);

    expect(parseOutboundWebhookPatch({}).ok).toBe(false);
    const patched = parseOutboundWebhookPatch({ enabled: false, rotateSecret: true });
    expect(patched.ok).toBe(true);
    if (patched.ok) {
      expect(patched.value).toEqual({ enabled: false, rotateSecret: true });
    }
  });

  it("builds standard payloads and signed headers with loop-prevention origin", () => {
    const payload = buildWebhookPayload({
      eventType: "ticket.created",
      eventId: "PRJ-602",
      deliveryId: "whd_123",
      timestamp: "2026-12-17T22:00:00.000Z",
      data: { key: "PRJ-602" },
    });
    expect(payload.origin).toBe(WEBHOOK_ORIGIN_VALUE);
    expect(payload.deliveryId).toBe("whd_123");

    const headers = buildWebhookHeaders({
      eventType: "ticket.created",
      deliveryId: "whd_123",
      timestamp: "2026-12-17T22:00:00.000Z",
      signature: "sha256=deadbeef",
    });
    expect(headers[WEBHOOK_EVENT_HEADER]).toBe("ticket.created");
    expect(headers[WEBHOOK_DELIVERY_HEADER]).toBe("whd_123");
    expect(headers[WEBHOOK_TIMESTAMP_HEADER]).toBe("2026-12-17T22:00:00.000Z");
    expect(headers[WEBHOOK_SIGNATURE_HEADER]).toBe("sha256=deadbeef");
    expect(headers[WEBHOOK_ORIGIN_HEADER]).toBe(WEBHOOK_ORIGIN_VALUE);
  });
});
