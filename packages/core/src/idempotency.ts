/**
 * Opt-in write safety for agents (PRJ-628): `Idempotency-Key` on write
 * POSTs and optimistic concurrency (`If-Match` / `expectedUpdatedAt`) on
 * ticket PATCH. Pure parsing/comparison helpers live here so the worker and
 * tests share one definition; storage lives in the worker.
 */

export const IDEMPOTENCY_KEY_MAX = 200;

/** A usable Idempotency-Key header value, or null when absent/invalid. */
export function parseIdempotencyKey(value: string | null | undefined): string | null {
  if (value == null) return null;
  const key = value.trim();
  if (!key || key.length > IDEMPOTENCY_KEY_MAX) return null;
  // Printable ASCII without spaces: keys are client-generated ids/uuids.
  if (!/^[\x21-\x7e]+$/.test(key)) return null;
  return key;
}

/**
 * Parse an `If-Match` precondition carrying a ticket's `updatedAt`.
 * Accepts the bare ISO timestamp, a quoted ETag form (`"2026-…Z"`), a weak
 * validator (`W/"…"`), or `*` (any current version). Returns the normalised
 * ISO instant, `"*"` for the wildcard, or null when unparseable.
 */
export function parseIfMatchUpdatedAt(value: string | null | undefined): string | null {
  if (value == null) return null;
  let raw = value.trim();
  if (!raw) return null;
  if (raw === "*") return "*";
  if (raw.startsWith("W/")) raw = raw.slice(2).trim();
  if (raw.startsWith('"') && raw.endsWith('"') && raw.length >= 2) raw = raw.slice(1, -1);
  const at = Date.parse(raw);
  if (!Number.isFinite(at)) return null;
  return new Date(at).toISOString();
}

/** Normalise an `expectedUpdatedAt` body value the same way. */
export function parseExpectedUpdatedAt(value: unknown): string | null {
  if (typeof value !== "string") return null;
  return parseIfMatchUpdatedAt(value);
}

/**
 * Does a precondition (`*` or an ISO instant) match the ticket's current
 * `updatedAt`? Instants compare by value, so equivalent offsets match.
 */
export function updatedAtMatches(expected: string, current: string | null): boolean {
  if (expected === "*") return current != null;
  if (!current) return false;
  const expectedAt = Date.parse(expected);
  const currentAt = Date.parse(current);
  return Number.isFinite(expectedAt) && Number.isFinite(currentAt) && expectedAt === currentAt;
}
