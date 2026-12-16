/**
 * Unblocking a native ticket: drop one blocker (or all of them) from its
 * blocked-by list. Shared by `POST /api/tickets/:key/unblock` and the web's
 * Unblock buttons so both match refs the same way.
 */

export type UnblockPlan =
  | { ok: true; keep: string[]; removed: string[] }
  | { ok: false; status: 400 | 404; error: string };

/** Case-insensitive; `ADE-5` also matches a namespaced `linear:ADE-5`. */
export function sameTicketRef(a: string, b: string): boolean {
  const left = a.trim().toLowerCase();
  const right = b.trim().toLowerCase();
  if (left === right) return true;
  const bare = (ref: string) => ref.slice(ref.indexOf(":") + 1);
  return bare(left) === bare(right) && (!left.includes(":") || !right.includes(":"));
}

export function parseUnblockBody(body: unknown): { ok: true; blocker: string | null } | { ok: false; error: string } {
  if (body == null || typeof body !== "object" || Array.isArray(body)) return { ok: false, error: "body must be an object" };
  const record = body as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (key !== "blocker") return { ok: false, error: `unknown field ${key}` };
  }
  const blocker = record.blocker;
  if (blocker == null) return { ok: true, blocker: null };
  if (typeof blocker !== "string" || !blocker.trim() || blocker.length > 200) return { ok: false, error: "blocker must be a ticket ref" };
  return { ok: true, blocker: blocker.trim() };
}

/** `blocker` null clears every blocker; naming one it doesn't have is a 404. */
export function planUnblock(current: readonly string[], blocker: string | null): UnblockPlan {
  if (blocker == null) return { ok: true, keep: [], removed: [...current] };
  const removed = current.filter((ref) => sameTicketRef(ref, blocker));
  if (removed.length === 0) return { ok: false, status: 404, error: `not blocked by ${blocker}` };
  return { ok: true, keep: current.filter((ref) => !sameTicketRef(ref, blocker)), removed };
}
