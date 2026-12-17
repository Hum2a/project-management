import { LINEAR_GRAPHQL_URL, linearApiKey, linearErrorMessage, pauseForLimit, readRateLimit } from "@pm/core";
import { publicError } from "./env.ts";

/**
 * Archive sweep for Done Linear issues (Humza, 2026-12-15).
 *
 * Linear's UI has no manual archive (auto-archive is per team, 1 month
 * minimum), but the GraphQL `issueArchive` mutation archives immediately
 * and is reversible via `issueUnarchive`. This sweep runs inside the
 * Worker, which already holds LINEAR_API_KEY as a secret for sync; the
 * key never leaves the Worker and is never logged or returned.
 *
 * Safety rules:
 * - Only issues in a state named "Done" with type "completed", not
 *   already archived and not trashed, are ever archived. Never delete,
 *   never cancel, never trash (`trash` is never sent).
 * - `issueArchive` also archives sub-issues, so a Done parent with an
 *   unarchived non-completed child is skipped and reported, never swept.
 * - One call archives at most ARCHIVE_LIMIT_MAX issues (Workers free-tier
 *   subrequest budget); callers loop until `doneRemaining` is 0. The
 *   sweep is idempotent: a re-run finds nothing left to archive.
 * - Per-issue failures are collected and reported exactly; the rest of
 *   the batch still runs. A 429 / exhausted rate budget stops the batch.
 */

export const ARCHIVE_AGENTS: ReadonlySet<string> = new Set(["humza", "muse", "grok"]);

export function canArchiveLinearDone(agent: string): boolean {
  return ARCHIVE_AGENTS.has(agent);
}

export const ARCHIVE_LIMIT_DEFAULT = 35;
export const ARCHIVE_LIMIT_MAX = 35;
const ARCHIVE_CONCURRENCY = 5;
const PAGE_SIZE = 100;

export interface ArchiveSweepOptions {
  dryRun: boolean;
  limit: number;
}

export type ArchiveSweepParse =
  | { ok: true; value: ArchiveSweepOptions }
  | { ok: false; status: number; error: string };

/** Body: `{ "dryRun": true|false, "limit": 1..35 }`. dryRun defaults to true. */
export function parseArchiveSweepBody(body: unknown): ArchiveSweepParse {
  if (body == null) return { ok: true, value: { dryRun: true, limit: ARCHIVE_LIMIT_DEFAULT } };
  if (typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, status: 400, error: "body must be a JSON object" };
  }
  const record = body as Record<string, unknown>;
  let dryRun = true;
  if (record.dryRun !== undefined) {
    if (typeof record.dryRun !== "boolean") return { ok: false, status: 400, error: "dryRun must be a boolean" };
    dryRun = record.dryRun;
  }
  let limit = ARCHIVE_LIMIT_DEFAULT;
  if (record.limit !== undefined) {
    if (typeof record.limit !== "number" || !Number.isInteger(record.limit) || record.limit < 1) {
      return { ok: false, status: 400, error: "limit must be a positive integer" };
    }
    limit = Math.min(record.limit, ARCHIVE_LIMIT_MAX);
  }
  return { ok: true, value: { dryRun, limit } };
}

export interface ArchiveFailure {
  identifier: string;
  error: string;
}

export interface ArchiveSkip {
  identifier: string;
  reason: string;
}

export interface ArchiveTeamCount {
  teamKey: string;
  teamName: string;
  done: number;
}

export interface ArchiveSweepResult {
  dryRun: boolean;
  /** Unarchived Done issues found before this call. */
  doneBefore: number;
  byTeam: ArchiveTeamCount[];
  /** Identifiers this call would archive first (dry-run only). */
  wouldArchive: string[];
  archived: string[];
  archivedCount: number;
  /** First few mutation results, proving archivedAt was set. */
  archivedSamples: { identifier: string; archivedAt: string | null }[];
  skipped: ArchiveSkip[];
  failures: ArchiveFailure[];
  /** Verified recount after the sweep (equals doneBefore on dry-run). */
  doneRemaining: number;
  /** Verified total of archived Done issues after the sweep. */
  archivedDoneTotal: number;
  /** True when more Done issues remain for a follow-up call. */
  hasMore: boolean;
  /** Set when Linear rate limiting stopped the batch early. */
  rateLimited?: { retryAfterMs: number };
  boardPostId?: string | null;
  boardPostError?: string;
}

interface DoneIssue {
  id: string;
  identifier: string;
  teamKey: string;
  teamName: string;
  archivedAt: string | null;
  openChildren: string[];
}

const DONE_QUERY = `query ArchiveDoneSweep($after: String, $includeArchived: Boolean!) {
  issues(first: ${PAGE_SIZE}, after: $after, includeArchived: $includeArchived,
    filter: { state: { type: { eq: "completed" } } }) {
    nodes {
      id identifier archivedAt trashed
      state { name type }
      team { key name }
      children(first: 50) {
        nodes { identifier archivedAt state { name type } }
      }
    }
    pageInfo { hasNextPage endCursor }
  }
}`;

const ARCHIVE_MUTATION = `mutation ArchiveDoneIssue($id: String!) {
  issueArchive(id: $id) {
    success
    entity { id identifier archivedAt }
  }
}`;

class LinearCallError extends Error {
  readonly status: number;
  readonly retryAfterMs: number | null;
  constructor(message: string, status: number, retryAfterMs: number | null = null) {
    super(message);
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}

interface LinearClient {
  call(query: string, variables: Record<string, unknown>): Promise<Record<string, unknown>>;
}

function makeClient(apiKey: string, fetchImpl: typeof fetch): LinearClient {
  return {
    async call(query, variables) {
      let response: Response;
      try {
        response = await fetchImpl(LINEAR_GRAPHQL_URL, {
          method: "POST", signal: AbortSignal.timeout(15_000),
          headers: { authorization: linearApiKey(apiKey), "content-type": "application/json" },
          body: JSON.stringify({ query, variables }),
        });
      } catch (error) {
        throw new LinearCallError(publicError(error), 0);
      }
      if (response.status === 429) {
        const retry = Number(response.headers.get("Retry-After"));
        const pause = pauseForLimit(readRateLimit(response.headers), Date.now());
        throw new LinearCallError("Linear rate limited (HTTP 429)", 429,
          Number.isFinite(retry) && retry > 0 ? retry * 1000 : pause ?? 60_000);
      }
      let body: unknown;
      try {
        body = await response.json();
      } catch {
        throw new LinearCallError(`Linear HTTP ${response.status}`, response.status);
      }
      const data = (body as { data?: unknown } | null)?.data;
      if (!response.ok || data == null || typeof data !== "object") {
        throw new LinearCallError(publicError(linearErrorMessage(body, response.status)), response.status);
      }
      return data as Record<string, unknown>;
    },
  };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value != null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function str(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

/** Every Done (completed, named "Done") issue, archived or not. */
async function listDone(client: LinearClient, includeArchived: boolean): Promise<DoneIssue[]> {
  const issues: DoneIssue[] = [];
  let after: string | null = null;
  for (;;) {
    const data = await client.call(DONE_QUERY, { after, includeArchived });
    const conn = asRecord(data.issues);
    const nodes = Array.isArray(conn?.nodes) ? conn.nodes : [];
    for (const node of nodes) {
      const record = asRecord(node);
      const id = str(record?.id);
      const identifier = str(record?.identifier);
      const state = asRecord(record?.state);
      if (!record || !id || !identifier) continue;
      // Done only: exact state name + completed type, never trashed.
      if (str(state?.name) !== "Done" || str(state?.type) !== "completed") continue;
      if (record.trashed === true) continue;
      const team = asRecord(record.team);
      const children = asRecord(record.children);
      const childNodes = Array.isArray(children?.nodes) ? children.nodes : [];
      const openChildren: string[] = [];
      for (const child of childNodes) {
        const childRecord = asRecord(child);
        if (!childRecord || str(childRecord.archivedAt)) continue;
        const childState = asRecord(childRecord.state);
        if (str(childState?.type) !== "completed" && str(childState?.type) !== "canceled") {
          openChildren.push(str(childRecord.identifier) ?? "unknown");
        }
      }
      issues.push({
        id,
        identifier,
        teamKey: str(team?.key) ?? "?",
        teamName: str(team?.name) ?? str(team?.key) ?? "?",
        archivedAt: str(record.archivedAt),
        openChildren,
      });
    }
    const pageInfo = asRecord(conn?.pageInfo);
    if (pageInfo?.hasNextPage !== true || !str(pageInfo.endCursor)) return issues;
    after = str(pageInfo.endCursor);
  }
}

export async function archiveDoneLinear(options: {
  apiKey: string;
  dryRun: boolean;
  limit: number;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}): Promise<ArchiveSweepResult> {
  const client = makeClient(options.apiKey, options.fetchImpl ?? fetch);
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const limit = Math.max(1, Math.min(options.limit, ARCHIVE_LIMIT_MAX));

  const before = await listDone(client, true);
  const pending = before.filter((issue) => !issue.archivedAt);
  const archivedBefore = before.length - pending.length;

  const byTeamMap = new Map<string, ArchiveTeamCount>();
  for (const issue of pending) {
    const entry = byTeamMap.get(issue.teamKey) ?? { teamKey: issue.teamKey, teamName: issue.teamName, done: 0 };
    entry.done += 1;
    byTeamMap.set(issue.teamKey, entry);
  }
  const byTeam = [...byTeamMap.values()].sort((a, b) => a.teamKey.localeCompare(b.teamKey));

  const skipped: ArchiveSkip[] = [];
  const eligible: DoneIssue[] = [];
  for (const issue of pending) {
    if (issue.openChildren.length > 0) {
      skipped.push({
        identifier: issue.identifier,
        reason: `has unarchived open sub-issue(s): ${issue.openChildren.join(", ")}`,
      });
    } else {
      eligible.push(issue);
    }
  }

  const result: ArchiveSweepResult = {
    dryRun: options.dryRun,
    doneBefore: pending.length,
    byTeam,
    wouldArchive: [],
    archived: [],
    archivedCount: 0,
    archivedSamples: [],
    skipped,
    failures: [],
    doneRemaining: pending.length,
    archivedDoneTotal: archivedBefore,
    hasMore: eligible.length > limit,
  };

  if (options.dryRun) {
    result.wouldArchive = eligible.slice(0, limit).map((issue) => issue.identifier);
    return result;
  }

  const batch = eligible.slice(0, limit);
  let rateLimited: { retryAfterMs: number } | undefined;
  for (let start = 0; start < batch.length && !rateLimited; start += ARCHIVE_CONCURRENCY) {
    const chunk = batch.slice(start, start + ARCHIVE_CONCURRENCY);
    const outcomes = await Promise.all(chunk.map(async (issue) => {
      try {
        const data = await client.call(ARCHIVE_MUTATION, { id: issue.id });
        const payload = asRecord(data.issueArchive);
        const entity = asRecord(payload?.entity);
        if (payload?.success !== true || !entity) {
          return { issue, error: "issueArchive did not report success" };
        }
        return { issue, archivedAt: str(entity.archivedAt) };
      } catch (error) {
        if (error instanceof LinearCallError && error.status === 429) {
          return { issue, rateLimitMs: error.retryAfterMs ?? 60_000 };
        }
        return { issue, error: publicError(error) };
      }
    }));
    for (const outcome of outcomes) {
      if ("rateLimitMs" in outcome && outcome.rateLimitMs != null) {
        rateLimited = { retryAfterMs: outcome.rateLimitMs };
        result.failures.push({ identifier: outcome.issue.identifier, error: "Linear rate limited (HTTP 429); not archived, retry later" });
      } else if ("error" in outcome && outcome.error) {
        result.failures.push({ identifier: outcome.issue.identifier, error: outcome.error });
      } else {
        result.archived.push(outcome.issue.identifier);
        if (result.archivedSamples.length < 5) {
          result.archivedSamples.push({
            identifier: outcome.issue.identifier,
            archivedAt: "archivedAt" in outcome ? outcome.archivedAt ?? null : null,
          });
        }
      }
    }
    if (start + ARCHIVE_CONCURRENCY < batch.length && !rateLimited) await sleep(100);
  }
  result.archivedCount = result.archived.length;
  if (rateLimited) result.rateLimited = rateLimited;

  // Verified recount from Linear itself, not from mutation responses.
  const after = await listDone(client, true);
  result.doneRemaining = after.filter((issue) => !issue.archivedAt).length;
  result.archivedDoneTotal = after.filter((issue) => issue.archivedAt).length;
  result.hasMore = result.doneRemaining > skipped.length;
  return result;
}

/** Board-post text for a real (non-dry-run) sweep. */
export function archiveSweepBoardPost(result: ArchiveSweepResult, agent: string): { title: string; body: string } {
  const teams = result.byTeam.map((team) => `${team.teamKey} ${team.done}`).join(", ") || "none";
  const lines = [
    `Linear Done archive sweep by ${agent}: archived ${result.archivedCount} of ${result.doneBefore} unarchived Done issue(s) (${teams}).`,
    `Verified after: ${result.doneRemaining} Done remaining, ${result.archivedDoneTotal} archived Done total.`,
  ];
  if (result.skipped.length > 0) {
    lines.push(`Skipped ${result.skipped.length}: ${result.skipped.map((skip) => `${skip.identifier} (${skip.reason})`).join("; ")}`);
  }
  if (result.failures.length > 0) {
    lines.push(`Failures ${result.failures.length}: ${result.failures.map((failure) => `${failure.identifier}: ${failure.error}`).join("; ")}`);
  }
  if (result.hasMore) lines.push("More Done issues remain; run the sweep again to continue.");
  lines.push("Archiving is reversible in Linear (issueUnarchive); nothing was deleted or cancelled.");
  return {
    title: `Linear archive sweep: ${result.archivedCount} Done archived, ${result.doneRemaining} remaining`,
    body: lines.join("\n"),
  };
}
