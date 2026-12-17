/**
 * Pure outbound webhook domain logic (PRJ-602):
 * - Event types and matching
 * - SSRF-safe target URL validation (HTTPS only, blocks private/loopback/metadata hosts)
 * - HMAC-SHA256 signing & constant-time verification via Web Crypto API
 * - Loop-prevention origin header detection
 * - Retry / exponential backoff policy
 * - Create / patch request body validation
 */
import { timingSafeEqualString } from "./access.ts";

export const OUTBOUND_WEBHOOK_EVENTS = [
  "ticket.created",
  "ticket.updated",
  "ticket.commented",
  "board.posted",
  "ping.created",
] as const;

export type OutboundWebhookEvent = (typeof OUTBOUND_WEBHOOK_EVENTS)[number];
export const OUTBOUND_WEBHOOK_WILDCARD = "*" as const;
export const OUTBOUND_WEBHOOK_TEST_EVENT = "webhook.test" as const;

export const WEBHOOK_SIGNATURE_HEADER = "X-Projects-Signature";
export const WEBHOOK_EVENT_HEADER = "X-Projects-Event";
export const WEBHOOK_DELIVERY_HEADER = "X-Projects-Delivery";
export const WEBHOOK_TIMESTAMP_HEADER = "X-Projects-Timestamp";
export const WEBHOOK_ORIGIN_HEADER = "X-Projects-Origin";
export const WEBHOOK_ORIGIN_VALUE = "projects-outbound-webhook";

export const WEBHOOK_LIMITS = {
  maxPerAccount: 25,
  maxAttempts: 5,
  defaultRateLimitPerMin: 60,
  minRateLimitPerMin: 1,
  maxRateLimitPerMin: 600,
  timeoutMs: 10_000,
  maxUrlLength: 2048,
  minSecretLength: 16,
  maxSecretLength: 256,
  maxErrorLength: 400,
  defaultSignatureMaxAgeMs: 5 * 60 * 1000,
} as const;

/** Exponential backoff delays (ms) after failed attempts 1..4: 30s, 2m, 10m, 30m. */
export const WEBHOOK_RETRY_DELAYS_MS = [30_000, 120_000, 600_000, 1_800_000] as const;

const EVENT_SET = new Set<string>(OUTBOUND_WEBHOOK_EVENTS);

export function isOutboundWebhookEvent(value: unknown): value is OutboundWebhookEvent {
  return typeof value === "string" && EVENT_SET.has(value);
}

export function webhookMatchesEvent(subscribed: readonly string[], eventType: string): boolean {
  return subscribed.includes(OUTBOUND_WEBHOOK_WILDCARD) || subscribed.includes(eventType);
}

/**
 * Detect whether an inbound HTTP request originated from an outbound webhook
 * consumer. Used to prevent re-triggering outbound webhooks or cascading pings.
 */
export function isWebhookOriginated(
  headers: Headers | Record<string, string | null | undefined> | null | undefined,
): boolean {
  if (!headers) return false;
  let value: string | null | undefined;
  if (typeof (headers as Headers).get === "function") {
    value = (headers as Headers).get(WEBHOOK_ORIGIN_HEADER);
  } else {
    for (const [key, entry] of Object.entries(headers)) {
      if (key.toLowerCase() === WEBHOOK_ORIGIN_HEADER.toLowerCase()) {
        value = entry;
        break;
      }
    }
  }
  if (typeof value !== "string") return false;
  return value.trim().toLowerCase() === WEBHOOK_ORIGIN_VALUE;
}

// ---- SSRF URL validation ---------------------------------------------------

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "localhost.localdomain",
  "ip6-localhost",
  "ip6-loopback",
  "metadata",
  "metadata.google.internal",
  "metadata.goog",
  "instance-data",
  "169.254.169.254",
  "169.254.170.2",
  "100.100.100.200",
]);

const BLOCKED_SUFFIXES = [
  ".localhost",
  ".local",
  ".internal",
  ".home.arpa",
  ".localdomain",
];

function parseIpv4(host: string): [number, number, number, number] | null {
  const parts = host.split(".");
  if (parts.length !== 4) return null;
  const nums: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (!Number.isInteger(n) || n < 0 || n > 255) return null;
    nums.push(n);
  }
  return [nums[0]!, nums[1]!, nums[2]!, nums[3]!];
}

function isBlockedIpv4(ip: [number, number, number, number]): boolean {
  const [a, b, c] = ip;
  if (a === 0) return true; // 0.0.0.0/8 unspecified
  if (a === 10) return true; // 10.0.0.0/8 private
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT / Alibaba metadata
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 private
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24 IETF protocol
  if (a === 192 && b === 0 && c === 2) return true; // 192.0.2.0/24 TEST-NET-1
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 private
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 benchmark
  if (a === 198 && b === 51 && c === 100) return true; // 198.51.100.0/24 TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // 203.0.113.0/24 TEST-NET-3
  if (a >= 224) return true; // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved/broadcast
  return false;
}

function expandIpv6(raw: string): number[] | null {
  let input = raw.toLowerCase();
  const zoneIdx = input.indexOf("%");
  if (zoneIdx !== -1) input = input.slice(0, zoneIdx);
  // Handle IPv4 tail in IPv6 (e.g. ::ffff:127.0.0.1)
  const lastColon = input.lastIndexOf(":");
  if (lastColon !== -1 && input.slice(lastColon + 1).includes(".")) {
    const v4 = parseIpv4(input.slice(lastColon + 1));
    if (!v4) return null;
    const hi = ((v4[0] << 8) | v4[1]).toString(16);
    const lo = ((v4[2] << 8) | v4[3]).toString(16);
    input = `${input.slice(0, lastColon + 1)}${hi}:${lo}`;
  }
  const halves = input.split("::");
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(":") : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const missing = 8 - (left.length + right.length);
  if (halves.length === 1 && missing !== 0) return null;
  if (halves.length === 2 && missing < 0) return null;
  const groups = [...left, ...Array<string>(Math.max(0, missing)).fill("0"), ...right];
  if (groups.length !== 8) return null;
  const values: number[] = [];
  for (const group of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(group)) return null;
    values.push(parseInt(group, 16));
  }
  return values;
}

function isBlockedIpv6(host: string): boolean {
  const groups = expandIpv6(host);
  if (!groups) return true; // unparseable IPv6 literal — reject conservatively
  const isZeroPrefix = groups.slice(0, 7).every((g) => g === 0);
  if (isZeroPrefix && (groups[7] === 0 || groups[7] === 1)) return true; // :: and ::1
  const first = groups[0]!;
  if ((first & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
  if ((first & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((first & 0xff00) === 0xff00) return true; // ff00::/8 multicast
  if (first === 0x2001 && groups[1] === 0x0db8) return true; // 2001:db8::/32 docs
  // IPv4-mapped IPv6 (::ffff:0:0/96) or IPv4-compatible (::/96)
  const isMapped = groups.slice(0, 5).every((g) => g === 0) && groups[5] === 0xffff;
  const isCompat = groups.slice(0, 6).every((g) => g === 0);
  if (isMapped || isCompat) {
    const g6 = groups[6]!;
    const g7 = groups[7]!;
    const v4: [number, number, number, number] = [g6 >> 8, g6 & 0xff, g7 >> 8, g7 & 0xff];
    if (isBlockedIpv4(v4)) return true;
  }
  // 6to4 (2002::/16) embeds IPv4 in groups[1..2]
  if (first === 0x2002) {
    const g1 = groups[1]!;
    const g2 = groups[2]!;
    const v4: [number, number, number, number] = [g1 >> 8, g1 & 0xff, g2 >> 8, g2 & 0xff];
    if (isBlockedIpv4(v4)) return true;
  }
  return false;
}

export function validateWebhookUrl(raw: unknown): { ok: true; url: string } | { ok: false; error: string } {
  if (typeof raw !== "string") return { ok: false, error: "url must be a string" };
  const trimmed = raw.trim();
  if (!trimmed) return { ok: false, error: "url is required" };
  if (trimmed.length > WEBHOOK_LIMITS.maxUrlLength) {
    return { ok: false, error: `url must be at most ${WEBHOOK_LIMITS.maxUrlLength} characters` };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: "url must be a valid HTTPS URL" };
  }
  if (parsed.protocol !== "https:") {
    return { ok: false, error: "url must use https://" };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: "url must not include credentials" };
  }
  const rawHost = parsed.hostname.toLowerCase().replace(/\.+$/, "");
  if (!rawHost) return { ok: false, error: "url must include a hostname" };

  // Strip IPv6 brackets if present
  const isIpv6 = rawHost.startsWith("[") && rawHost.endsWith("]");
  const host = isIpv6 ? rawHost.slice(1, -1) : rawHost;

  if (BLOCKED_HOSTNAMES.has(host) || BLOCKED_SUFFIXES.some((suffix) => host.endsWith(suffix))) {
    return { ok: false, error: "url host is not allowed (private or local address)" };
  }
  if (isIpv6 || host.includes(":")) {
    if (isBlockedIpv6(host)) {
      return { ok: false, error: "url host is not allowed (private or reserved IPv6 address)" };
    }
    return { ok: true, url: parsed.toString() };
  }
  // Numeric-only single-label host (e.g. decimal IP) or single-label internal hostname
  if (!host.includes(".")) {
    return { ok: false, error: "url must use a public domain name or IP" };
  }
  const ipv4 = parseIpv4(host);
  if (ipv4) {
    if (isBlockedIpv4(ipv4)) {
      return { ok: false, error: "url host is not allowed (private, loopback, or metadata IP)" };
    }
    return { ok: true, url: parsed.toString() };
  }
  // Reject numeric TLD (e.g. weird hex/octal IPv4 encodings that bypassed normalization)
  const labels = host.split(".");
  const tld = labels[labels.length - 1] ?? "";
  if (/^\d+$/.test(tld) || /^0x[0-9a-f]+$/i.test(tld)) {
    return { ok: false, error: "url host is not allowed" };
  }
  return { ok: true, url: parsed.toString() };
}

// ---- HMAC-SHA256 signing & verification ------------------------------------

function toHex(bytes: Uint8Array): string {
  let out = "";
  for (const byte of bytes) out += byte.toString(16).padStart(2, "0");
  return out;
}

export function generateWebhookSecret(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return `whsec_${toHex(bytes)}`;
}

export async function hashWebhookSecret(secret: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret));
  return toHex(new Uint8Array(digest));
}

/**
 * Compute `sha256=<hex>` HMAC-SHA256 signature using Web Crypto API.
 * When `timestamp` is provided, signs `${timestamp}.${payload}` to bind
 * the timestamp against replay attacks; otherwise signs `payload`.
 */
export async function signWebhookPayload(
  payload: string,
  secret: string,
  timestamp?: string,
): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const message = timestamp ? `${timestamp}.${payload}` : payload;
  const mac = await crypto.subtle.sign("HMAC", key, encoder.encode(message));
  return `sha256=${toHex(new Uint8Array(mac))}`;
}

export async function verifyWebhookSignature(
  payload: string,
  signature: string | null | undefined,
  secret: string,
  options: { timestamp?: string; nowMs?: number; maxAgeMs?: number } = {},
): Promise<boolean> {
  if (!signature || !secret) return false;
  if (!/^sha256=[0-9a-f]{64}$/i.test(signature)) return false;
  if (options.timestamp !== undefined) {
    const parsedTs = Date.parse(options.timestamp);
    if (!Number.isFinite(parsedTs)) return false;
    const nowMs = options.nowMs ?? Date.now();
    const maxAgeMs = options.maxAgeMs ?? WEBHOOK_LIMITS.defaultSignatureMaxAgeMs;
    if (Math.abs(nowMs - parsedTs) > maxAgeMs) return false;
  }
  const expected = await signWebhookPayload(payload, secret, options.timestamp);
  return timingSafeEqualString(signature.toLowerCase(), expected.toLowerCase());
}

// ---- Retry / backoff policy ------------------------------------------------

export function shouldRetryWebhookStatus(httpStatus: number | null): boolean {
  if (httpStatus === null) return true; // network error / timeout
  if (httpStatus === 408 || httpStatus === 429) return true;
  return httpStatus >= 500;
}

/**
 * Delay in milliseconds before the next retry after `attempt` failed (1-based).
 * Returns `null` when attempts are exhausted.
 */
export function nextRetryDelayMs(attempt: number, maxAttempts: number = WEBHOOK_LIMITS.maxAttempts): number | null {
  if (attempt < 1 || attempt >= maxAttempts) return null;
  const index = Math.min(attempt - 1, WEBHOOK_RETRY_DELAYS_MS.length - 1);
  return WEBHOOK_RETRY_DELAYS_MS[index] ?? null;
}

// ---- Payload & header builders ---------------------------------------------

export interface OutboundWebhookPayload {
  event: string;
  eventId: string;
  deliveryId: string;
  timestamp: string;
  origin: typeof WEBHOOK_ORIGIN_VALUE;
  data: unknown;
}

export function buildWebhookPayload(input: {
  eventType: string;
  eventId: string;
  deliveryId: string;
  timestamp: string;
  data: unknown;
}): OutboundWebhookPayload {
  return {
    event: input.eventType,
    eventId: input.eventId,
    deliveryId: input.deliveryId,
    timestamp: input.timestamp,
    origin: WEBHOOK_ORIGIN_VALUE,
    data: input.data,
  };
}

export function buildWebhookHeaders(input: {
  eventType: string;
  deliveryId: string;
  timestamp: string;
  signature: string;
}): Record<string, string> {
  return {
    "content-type": "application/json",
    "user-agent": "Projects-Webhooks/1.0",
    [WEBHOOK_EVENT_HEADER]: input.eventType,
    [WEBHOOK_DELIVERY_HEADER]: input.deliveryId,
    [WEBHOOK_TIMESTAMP_HEADER]: input.timestamp,
    [WEBHOOK_SIGNATURE_HEADER]: input.signature,
    [WEBHOOK_ORIGIN_HEADER]: WEBHOOK_ORIGIN_VALUE,
  };
}

// ---- Request body parsers --------------------------------------------------

export interface OutboundWebhookCreateDraft {
  url: string;
  events: string[];
  secret: string | null;
  enabled: boolean;
  rateLimitPerMin: number;
}

export interface OutboundWebhookPatchDraft {
  url?: string;
  events?: string[];
  enabled?: boolean;
  rateLimitPerMin?: number;
  rotateSecret?: boolean;
}

function parseEventsList(raw: unknown): { ok: true; events: string[] } | { ok: false; error: string } {
  if (!Array.isArray(raw) || raw.length === 0) {
    return {
      ok: false,
      error: `events must be a non-empty array of event names (${OUTBOUND_WEBHOOK_EVENTS.join(", ")} or *)`,
    };
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") {
      return { ok: false, error: "each event must be a string" };
    }
    const trimmed = item.trim();
    if (trimmed !== OUTBOUND_WEBHOOK_WILDCARD && !isOutboundWebhookEvent(trimmed)) {
      return {
        ok: false,
        error: `unknown event "${trimmed}" (valid: ${OUTBOUND_WEBHOOK_EVENTS.join(", ")}, *)`,
      };
    }
    if (!seen.has(trimmed)) {
      seen.add(trimmed);
      out.push(trimmed);
    }
  }
  return { ok: true, events: out };
}

function parseRateLimit(raw: unknown): { ok: true; value: number } | { ok: false; error: string } {
  if (typeof raw !== "number" || !Number.isInteger(raw)) {
    return { ok: false, error: "rateLimitPerMin must be an integer" };
  }
  if (raw < WEBHOOK_LIMITS.minRateLimitPerMin || raw > WEBHOOK_LIMITS.maxRateLimitPerMin) {
    return {
      ok: false,
      error: `rateLimitPerMin must be between ${WEBHOOK_LIMITS.minRateLimitPerMin} and ${WEBHOOK_LIMITS.maxRateLimitPerMin}`,
    };
  }
  return { ok: true, value: raw };
}

export function parseOutboundWebhookCreate(
  body: unknown,
): { ok: true; value: OutboundWebhookCreateDraft } | { ok: false; status: 400; error: string } {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, status: 400, error: "request body must be a JSON object" };
  }
  const record = body as Record<string, unknown>;
  const url = validateWebhookUrl(record.url);
  if (!url.ok) return { ok: false, status: 400, error: url.error };

  const events = parseEventsList(record.events);
  if (!events.ok) return { ok: false, status: 400, error: events.error };

  let secret: string | null = null;
  if (record.secret !== undefined && record.secret !== null) {
    if (typeof record.secret !== "string") {
      return { ok: false, status: 400, error: "secret must be a string" };
    }
    const trimmed = record.secret.trim();
    if (trimmed.length < WEBHOOK_LIMITS.minSecretLength || trimmed.length > WEBHOOK_LIMITS.maxSecretLength) {
      return {
        ok: false,
        status: 400,
        error: `secret must be between ${WEBHOOK_LIMITS.minSecretLength} and ${WEBHOOK_LIMITS.maxSecretLength} characters`,
      };
    }
    secret = trimmed;
  }

  let enabled = true;
  if (record.enabled !== undefined) {
    if (typeof record.enabled !== "boolean") {
      return { ok: false, status: 400, error: "enabled must be a boolean" };
    }
    enabled = record.enabled;
  }

  let rateLimitPerMin: number = WEBHOOK_LIMITS.defaultRateLimitPerMin;
  if (record.rateLimitPerMin !== undefined) {
    const parsed = parseRateLimit(record.rateLimitPerMin);
    if (!parsed.ok) return { ok: false, status: 400, error: parsed.error };
    rateLimitPerMin = parsed.value;
  }

  return {
    ok: true,
    value: { url: url.url, events: events.events, secret, enabled, rateLimitPerMin },
  };
}

export function parseOutboundWebhookPatch(
  body: unknown,
): { ok: true; value: OutboundWebhookPatchDraft } | { ok: false; status: 400; error: string } {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, status: 400, error: "request body must be a JSON object" };
  }
  const record = body as Record<string, unknown>;
  const draft: OutboundWebhookPatchDraft = {};
  let changed = false;

  if (record.url !== undefined) {
    const url = validateWebhookUrl(record.url);
    if (!url.ok) return { ok: false, status: 400, error: url.error };
    draft.url = url.url;
    changed = true;
  }
  if (record.events !== undefined) {
    const events = parseEventsList(record.events);
    if (!events.ok) return { ok: false, status: 400, error: events.error };
    draft.events = events.events;
    changed = true;
  }
  if (record.enabled !== undefined) {
    if (typeof record.enabled !== "boolean") {
      return { ok: false, status: 400, error: "enabled must be a boolean" };
    }
    draft.enabled = record.enabled;
    changed = true;
  }
  if (record.rateLimitPerMin !== undefined) {
    const parsed = parseRateLimit(record.rateLimitPerMin);
    if (!parsed.ok) return { ok: false, status: 400, error: parsed.error };
    draft.rateLimitPerMin = parsed.value;
    changed = true;
  }
  if (record.rotateSecret !== undefined) {
    if (typeof record.rotateSecret !== "boolean") {
      return { ok: false, status: 400, error: "rotateSecret must be a boolean" };
    }
    draft.rotateSecret = record.rotateSecret;
    changed = true;
  }
  if (!changed) {
    return { ok: false, status: 400, error: "at least one field (url, events, enabled, rateLimitPerMin, rotateSecret) is required" };
  }
  return { ok: true, value: draft };
}
