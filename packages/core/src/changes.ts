/**
 * Incremental changes feed (PRJ-630): query parsing, the opaque
 * (changedAt, id) cursor, action classification and page assembly.
 *
 * Pure logic only — the Worker runs one UNION query over tickets, issues,
 * comments, board posts and pings and hands the rows to `pageChanges`.
 * Ordering is deterministic: changedAt ascending, then change id ascending,
 * so polling with the returned `nextCursor` never repeats or skips a row
 * whose (changedAt, id) sorts after the cursor. A record edited again gets
 * a new changedAt and legitimately reappears as a fresh `updated` item.
 */

export const CHANGE_TYPES = ["tickets", "issues", "comments", "board", "pings"] as const;
export type ChangeType = (typeof CHANGE_TYPES)[number];

export type ChangeAction = "created" | "updated" | "deleted";

export interface ChangeCursor {
  /** ISO timestamp of the last change already seen. */
  at: string;
  /** Change id tie-breaker at that timestamp ("" = start of the instant). */
  id: string;
}

export interface ChangesQuery {
  cursor: ChangeCursor;
  /** True when the caller supplied `since` (vs the 24h default window). */
  explicitSince: boolean;
  types: ChangeType[];
  agent: string | null;
  project: string | null;
  limit: number;
}

export type ChangesQueryResult =
  | { ok: true; value: ChangesQuery }
  | { ok: false; status: 400; error: string };

export const CHANGES_LIMITS = { defaultLimit: 50, maxLimit: 200, pollAfterSeconds: 60 } as const;

/** One compact change item: enough to decide whether to fetch the record. */
export interface ChangeItem {
  /** Stable change id, `<type>:<entityId>`; the cursor tie-breaker. */
  id: string;
  type: ChangeType;
  action: ChangeAction;
  entityId: string;
  /** Human key where one exists (PRJ-630, MUD-12, owner/repo#7), else null. */
  key: string | null;
  title: string | null;
  /** Current status/state (ticket status, issue state, ping read state...). */
  status: string | null;
  /** Owning/author/recipient agent key, per type. */
  agent: string | null;
  projectId: string | null;
  changedAt: string;
  createdAt: string | null;
  updatedAt: string | null;
  deletedAt: string | null;
  /** Web/source URL when the record has one. */
  url: string | null;
  /** API path to fetch the full record, when one exists. */
  fetch: string | null;
  /** Small type-specific extras (comment snippet, ping kind, ...). */
  extra: Record<string, unknown>;
}

function toBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

function fromBase64Url(value: string): string | null {
  try {
    const binary = atob(value.replaceAll("-", "+").replaceAll("_", "/"));
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}

export function encodeChangeCursor(cursor: ChangeCursor): string {
  return toBase64Url(JSON.stringify({ v: 1, at: cursor.at, id: cursor.id }));
}

/** Decode an opaque cursor; null when it is not one of ours. */
export function decodeChangeCursor(value: string): ChangeCursor | null {
  const text = fromBase64Url(value.trim());
  if (!text) return null;
  try {
    const parsed = JSON.parse(text) as { v?: unknown; at?: unknown; id?: unknown };
    if (parsed.v !== 1 || typeof parsed.at !== "string" || typeof parsed.id !== "string") return null;
    if (Number.isNaN(Date.parse(parsed.at))) return null;
    return { at: new Date(parsed.at).toISOString(), id: parsed.id };
  } catch {
    return null;
  }
}

/**
 * Parse `?since=&types=&agent=&project=&limit=`.
 * `since` is an opaque cursor from a previous response, or any ISO
 * timestamp (changes at or after that instant). Omitted means the last
 * 24 hours. `now` is injectable for tests.
 */
export function parseChangesQuery(
  input: { since?: string | null; types?: string | null; agent?: string | null; project?: string | null; limit?: string | null },
  now: Date = new Date(),
): ChangesQueryResult {
  let cursor: ChangeCursor;
  let explicitSince = true;
  const since = input.since?.trim() ?? "";
  if (!since) {
    explicitSince = false;
    // Default window: roughly the last 24h, floored to the hour so repeat
    // polls within the hour produce an identical body (stable ETag -> 304).
    const hourStart = Math.floor(now.getTime() / 3_600_000) * 3_600_000;
    cursor = { at: new Date(hourStart - 23 * 60 * 60 * 1000).toISOString(), id: "" };
  } else {
    const decoded = decodeChangeCursor(since);
    if (decoded) {
      cursor = decoded;
    } else if (!Number.isNaN(Date.parse(since))) {
      cursor = { at: new Date(since).toISOString(), id: "" };
    } else {
      return { ok: false, status: 400, error: "since must be an ISO timestamp or a cursor from a previous response" };
    }
  }

  let types: ChangeType[] = [...CHANGE_TYPES];
  const typesRaw = input.types?.trim() ?? "";
  if (typesRaw) {
    const requested = typesRaw.split(",").map((part) => part.trim().toLowerCase()).filter(Boolean);
    const unknown = requested.filter((part) => !(CHANGE_TYPES as readonly string[]).includes(part));
    if (unknown.length) {
      return { ok: false, status: 400, error: `unknown types: ${unknown.join(", ")} (valid: ${CHANGE_TYPES.join(", ")})` };
    }
    types = CHANGE_TYPES.filter((type) => requested.includes(type));
    if (!types.length) return { ok: false, status: 400, error: "types must name at least one change type" };
  }

  let limit: number = CHANGES_LIMITS.defaultLimit;
  const limitRaw = input.limit?.trim() ?? "";
  if (limitRaw) {
    const parsed = Number(limitRaw);
    if (!Number.isInteger(parsed) || parsed < 1) {
      return { ok: false, status: 400, error: "limit must be a positive integer" };
    }
    limit = Math.min(CHANGES_LIMITS.maxLimit, parsed);
  }

  const agent = input.agent?.trim().toLowerCase() || null;
  const project = input.project?.trim() || null;
  return { ok: true, value: { cursor, explicitSince, types, agent, project, limit } };
}

/**
 * What happened at `changedAt`: a soft delete landing then wins, then a
 * creation with no later edit, otherwise an update (status changes are
 * updates carrying the new `status`).
 */
export function classifyChange(input: {
  createdAt: string | null;
  updatedAt: string | null;
  deletedAt: string | null;
  changedAt: string;
}): ChangeAction {
  const changed = Date.parse(input.changedAt);
  const deleted = input.deletedAt ? Date.parse(input.deletedAt) : Number.NaN;
  if (!Number.isNaN(deleted) && deleted >= changed) return "deleted";
  const created = input.createdAt ? Date.parse(input.createdAt) : Number.NaN;
  const updated = input.updatedAt ? Date.parse(input.updatedAt) : Number.NaN;
  if (!Number.isNaN(created) && created >= changed && (Number.isNaN(updated) || updated <= created)) {
    return "created";
  }
  return "updated";
}

export interface ChangesPage {
  changes: ChangeItem[];
  nextCursor: string;
  hasMore: boolean;
}

/**
 * Sort deterministically, drop duplicate ids (keeping the latest), cut the
 * page and derive the next cursor. `fallback` is the incoming cursor, echoed
 * back when the page is empty so polling can continue from the same place.
 * Callers may pass limit+1 rows; the extra row only sets `hasMore`.
 */
export function pageChanges(items: readonly ChangeItem[], limit: number, fallback: ChangeCursor): ChangesPage {
  const byId = new Map<string, ChangeItem>();
  for (const item of items) {
    const existing = byId.get(item.id);
    if (!existing || item.changedAt >= existing.changedAt) byId.set(item.id, item);
  }
  const sorted = [...byId.values()].sort((a, b) =>
    a.changedAt === b.changedAt ? (a.id < b.id ? -1 : a.id > b.id ? 1 : 0) : a.changedAt < b.changedAt ? -1 : 1,
  );
  const hasMore = sorted.length > limit;
  const changes = sorted.slice(0, limit);
  const last = changes[changes.length - 1];
  return {
    changes,
    hasMore,
    nextCursor: encodeChangeCursor(last ? { at: last.changedAt, id: last.id } : fallback),
  };
}
