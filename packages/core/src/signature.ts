import { asRecord, num } from "./json.ts";

/** Linear asks receivers to reject timestamps more than a minute off. */
export const DEFAULT_WEBHOOK_SKEW_MS = 60_000;

export async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  return [...new Uint8Array(signature)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Compare two hex digests without short-circuiting on the first mismatch. */
export function timingSafeEqualHex(left: string, right: string): boolean {
  if (left.length !== right.length) return false;
  let diff = 0;
  for (let index = 0; index < left.length; index += 1) {
    diff |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return diff === 0;
}

export function normalizeSignatureHeader(header: string): string {
  const trimmed = header.trim();
  const withoutPrefix = trimmed.toLowerCase().startsWith("sha256=")
    ? trimmed.slice("sha256=".length)
    : trimmed;
  return withoutPrefix.trim().toLowerCase();
}

/**
 * Verify Linear-Signature: HMAC-SHA256 of the raw request body, hex-encoded.
 * The secret is the LINEAR_WEBHOOK_SECRET value configured on the webhook.
 */
/**
 * GitHub `X-Hub-Signature-256` is `sha256=` plus the hex HMAC of the raw body.
 * An empty secret never verifies, so the route stays off until the secret is set.
 */
export async function verifyGithubSignature(
  rawBody: string,
  header: string | null,
  secret: string,
): Promise<boolean> {
  if (!header || !secret) return false;
  const presented = normalizeSignatureHeader(header);
  if (!/^[0-9a-f]{64}$/.test(presented)) return false;
  const expected = await hmacSha256Hex(secret, rawBody);
  return timingSafeEqualHex(expected, presented);
}

export async function verifyLinearSignature(
  rawBody: string,
  header: string | null,
  secret: string,
): Promise<boolean> {
  if (!header || !secret) return false;
  const presented = normalizeSignatureHeader(header);
  if (!/^[0-9a-f]{64}$/.test(presented)) return false;
  const expected = await hmacSha256Hex(secret, rawBody);
  return timingSafeEqualHex(expected, presented);
}

/** webhookTimestamp is unix milliseconds. Values that look like seconds are scaled. */
export function readWebhookTimestamp(body: unknown): number | null {
  const record = asRecord(body);
  if (!record) return null;
  const value = num(record.webhookTimestamp);
  if (value == null) return null;
  return value < 1e12 ? Math.round(value * 1000) : Math.round(value);
}

export function assertFreshTimestamp(
  timestampMs: number | null,
  now: number,
  maxSkewMs = DEFAULT_WEBHOOK_SKEW_MS,
): boolean {
  if (timestampMs == null || !Number.isFinite(now)) return false;
  return Math.abs(now - timestampMs) <= maxSkewMs;
}
