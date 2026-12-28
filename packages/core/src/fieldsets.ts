/**
 * Sparse fieldsets for list endpoints (PRJ-632).
 *
 * `?view=compact` returns a small default-safe field set per item (no
 * body/description/raw, no relation bundles); `?fields=key,title,status`
 * returns exactly the named fields and wins over the compact set when both
 * are given. Neither parameter means the historical full response, byte for
 * byte. Unknown fields and unknown views are a helpful 400 listing the
 * valid names, never a silent ignore.
 *
 * `updatedSince` / `updatedBefore` (tickets + issues) bound `updated_at`:
 * since is inclusive (`>=`), before is exclusive (`<`), so adjacent polling
 * windows `[since, before)` never overlap or gap. Rows with no `updated_at`
 * never match a bounded window. Deleted/archived visibility is unchanged:
 * a deleted row only appears in a window when the caller also asks for it
 * (`deleted=all|only` on tickets, `deleted=show` on issues).
 */

export interface FieldsetSpec {
  /** Every field a list item can carry, in response order. */
  valid: readonly string[];
  /** The `view=compact` subset: identity, state, owner, freshness. */
  compact: readonly string[];
  /** Friendly names accepted in `fields=` and resolved to the real field. */
  aliases?: Readonly<Record<string, string>>;
}

export interface ParsedFieldset {
  /** Null = no shaping (historical full response). */
  fields: string[] | null;
  view: "full" | "compact";
}

export type FieldsetResult =
  | { ok: true; value: ParsedFieldset }
  | { ok: false; status: 400; error: string };

export const TICKET_FIELDSET: FieldsetSpec = {
  valid: [
    "key", "number", "id", "title", "body", "agent", "creatorAgent", "creatorLogin",
    "authVia", "category", "type", "project", "repo", "status", "priority", "priorityLabel", "blocked",
    "blockedBy", "blocks", "labels", "dueDate", "estimate", "difficulty", "estimatedHours", "actualHours", "complexity", "tShirtSize", "uncertainty", "effortNotes", "parent", "children",
    "related", "duplicateOf", "duplicates", "links", "watchers", "archivedAt",
    "deletedAt", "url", "origin", "originRepo", "originNumber", "originUrl",
    "originId", "originIdentifier", "createdAt", "updatedAt", "completedAt",
  ],
  compact: [
    "key", "title", "agent", "status", "priority", "blocked", "project", "repo",
    "labels", "origin", "originRepo", "originNumber", "originIdentifier",
    "createdAt", "updatedAt", "url",
  ],
};

export const ISSUE_FIELDSET: FieldsetSpec = {
  valid: [
    "id", "identifier", "displayId", "sourceKind", "sourceId", "kind", "scopeKey",
    "title", "type", "stateName", "stateType", "priority", "estimate", "agentKey",
    "projectId", "projectName", "milestoneName", "assigneeName", "createdAt",
    "completedAt", "archivedAt", "deletedAt", "url", "blocked", "startedAt",
    "updatedAt", "pickedUpAt", "mergedAt", "draft", "reviewState", "ciStatus",
  ],
  compact: [
    "identifier", "displayId", "title", "stateName", "stateType", "priority",
    "agentKey", "projectName", "blocked", "sourceKind", "kind", "updatedAt", "url",
  ],
  aliases: { key: "identifier", agent: "agentKey", status: "stateName" },
};

export const PENDING_FIELDSET: FieldsetSpec = {
  valid: ["repo", "number", "title", "url", "state", "updatedAt", "body", "labels", "agentKey", "prjKey"],
  compact: ["repo", "number", "title", "url", "state", "updatedAt", "labels", "agentKey", "prjKey"],
  aliases: { agent: "agentKey", status: "state" },
};

export const PULL_FIELDSET: FieldsetSpec = {
  valid: [
    "id", "displayId", "identifier", "title", "stateName", "stateType", "draft",
    "agentKey", "projectId", "projectName", "createdAt", "updatedAt", "author",
    "linkedTicket", "mergedAt", "additions", "deletions", "ciStatus", "repo",
    "url", "reviewState", "headBranch", "mergeMs", "reviewBucket", "reviewChecklist",
  ],
  compact: [
    "id", "displayId", "title", "stateName", "draft", "agentKey", "repo",
    "ciStatus", "reviewState", "reviewBucket", "linkedTicket", "updatedAt", "url",
  ],
  aliases: { key: "displayId", agent: "agentKey", status: "stateName" },
};

export const CI_FIELDSET: FieldsetSpec = {
  valid: ["repo", "ref", "sha", "conclusion", "recordedAt"],
  compact: ["repo", "ref", "conclusion", "recordedAt"],
  aliases: { status: "conclusion" },
};

function validList(spec: FieldsetSpec): string {
  const aliases = Object.entries(spec.aliases ?? {}).map(([alias, field]) => `${alias} (=${field})`);
  return [...spec.valid, ...aliases].join(", ");
}

export function parseFieldset(
  input: { fields?: string | null; view?: string | null },
  spec: FieldsetSpec,
): FieldsetResult {
  const viewRaw = input.view?.trim().toLowerCase() ?? "";
  if (viewRaw && viewRaw !== "compact" && viewRaw !== "full") {
    return { ok: false, status: 400, error: `invalid view "${input.view?.trim()}": use view=compact or view=full` };
  }
  const view = viewRaw === "compact" ? "compact" : "full";
  const fieldsRaw = input.fields?.trim() ?? "";
  if (!fieldsRaw) {
    return { ok: true, value: { fields: view === "compact" ? [...spec.compact] : null, view } };
  }
  const fields: string[] = [];
  for (const part of fieldsRaw.split(",")) {
    const name = part.trim();
    if (!name) return { ok: false, status: 400, error: `invalid fields: empty name in "${fieldsRaw}"; valid fields: ${validList(spec)}` };
    const resolved = spec.valid.includes(name) ? name : spec.aliases?.[name];
    if (!resolved) {
      return { ok: false, status: 400, error: `unknown field "${name}"; valid fields: ${validList(spec)}` };
    }
    if (!fields.includes(resolved)) fields.push(resolved);
  }
  // Explicit fields win over the compact default set; view still records
  // that aggregates (pulls/ci history) should be dropped.
  return { ok: true, value: { fields, view } };
}

/** Shape list items to the parsed fieldset; no fieldset = items untouched. */
export function applyFieldset<T extends object>(items: readonly T[], parsed: ParsedFieldset | undefined): T[] {
  if (!parsed?.fields) return [...items];
  const fields = parsed.fields;
  return items.map((item) => {
    const record = item as Record<string, unknown>;
    const shaped: Record<string, unknown> = {};
    for (const field of fields) {
      if (field in record) shaped[field] = record[field];
    }
    return shaped as T;
  });
}

/** Envelope echo, only when shaping was requested (defaults stay identical). */
export function fieldsetEcho(parsed: ParsedFieldset | undefined): Record<string, unknown> {
  if (!parsed?.fields) return {};
  return { view: parsed.view, fields: parsed.fields };
}

export interface UpdatedRange {
  updatedSince: string | null;
  updatedBefore: string | null;
}

export type UpdatedRangeResult =
  | { ok: true; value: UpdatedRange }
  | { ok: false; status: 400; error: string };

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_DATETIME = /^(\d{4})-(\d{2})-(\d{2})[Tt ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,6}))?)?\s*(Z|[+-]\d{2}:?\d{2})?$/i;

function parseIsoInstant(raw: string): string | null {
  const value = raw.trim();
  const date = ISO_DATE.exec(value);
  const dateTime = date ? null : ISO_DATETIME.exec(value);
  if (!date && !dateTime) return null;
  const match = (date ?? dateTime) as RegExpExecArray;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  // Reject rollover dates (2026-02-31) that Date.parse silently normalises.
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (probe.getUTCFullYear() !== year || probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day) return null;
  if (dateTime) {
    const [hour, minute, second] = [Number(match[4]), Number(match[5]), Number(match[6] ?? 0)];
    if (hour > 23 || minute > 59 || second > 59) return null;
  }
  // A bare date means midnight UTC; a naive datetime is read as UTC so the
  // window never depends on the server timezone.
  const normalised = date
    ? `${value}T00:00:00.000Z`
    : value.replace(" ", "T") + (match[8] ? "" : "Z");
  const ms = Date.parse(normalised);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

export function parseUpdatedRange(input: {
  updatedSince?: string | null;
  updatedBefore?: string | null;
}): UpdatedRangeResult {
  let updatedSince: string | null = null;
  let updatedBefore: string | null = null;
  if (input.updatedSince?.trim()) {
    updatedSince = parseIsoInstant(input.updatedSince);
    if (!updatedSince) {
      return { ok: false, status: 400, error: `invalid updatedSince "${input.updatedSince.trim()}": use an ISO date or datetime, e.g. 2026-12-16T09:00:00Z` };
    }
  }
  if (input.updatedBefore?.trim()) {
    updatedBefore = parseIsoInstant(input.updatedBefore);
    if (!updatedBefore) {
      return { ok: false, status: 400, error: `invalid updatedBefore "${input.updatedBefore.trim()}": use an ISO date or datetime, e.g. 2026-12-16T09:00:00Z` };
    }
  }
  if (updatedSince && updatedBefore && updatedSince >= updatedBefore) {
    return { ok: false, status: 400, error: "updatedSince must be before updatedBefore (since is inclusive, before is exclusive)" };
  }
  return { ok: true, value: { updatedSince, updatedBefore } };
}

/** In-memory twin of the SQL bounds: since inclusive, before exclusive. */
export function matchesUpdatedRange(updatedAt: string | null | undefined, range: UpdatedRange): boolean {
  if (!range.updatedSince && !range.updatedBefore) return true;
  if (!updatedAt) return false;
  const ms = Date.parse(updatedAt);
  if (!Number.isFinite(ms)) return false;
  if (range.updatedSince && ms < Date.parse(range.updatedSince)) return false;
  if (range.updatedBefore && ms >= Date.parse(range.updatedBefore)) return false;
  return true;
}
