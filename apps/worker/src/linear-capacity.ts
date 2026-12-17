import {
  LINEAR_CAPACITY_QUERY,
  LINEAR_GRAPHQL_URL,
  linearApiKey,
  linearCapacity,
  linearErrorMessage,
  parseLinearCapacityPage,
  type LinearCapacity,
} from "@pm/core";
import { currentAccount } from "./account-scope.ts";
import { num, text, type Sql } from "./db.ts";
import type { Env } from "./env.ts";
import { publicError } from "./env.ts";

/**
 * Linear free-plan capacity for the dashboard header.
 *
 * Primary source is a count-only Linear GraphQL query (archived excluded)
 * using the Worker's LINEAR_API_KEY secret — the key never leaves the Worker.
 * Results are cached in memory for five minutes (the header is on every
 * page) and concurrent requests share one in-flight count. If Linear is
 * unreachable or unconfigured, the synced archive count is served instead
 * with `stale: true`, so the header degrades to "last synced" rather than
 * disappearing. A manual sync / refresh re-asks; the five-minute cache is
 * the bound on how stale the live count can be.
 */

export interface LinearCapacityResponse extends Omit<LinearCapacity, "active"> {
  active: number | null;
  workspace: string;
  source: "linear" | "archive" | "unavailable";
  stale: boolean;
  checkedAt: string;
  /** Last primary-source sync time, when known (archive fallback). */
  lastSyncAt: string | null;
  error: string | null;
}

const CACHE_MS = 5 * 60_000;
const FALLBACK_CACHE_MS = 60_000;
/** 40 pages × 50 = 2,000 issues; far above the 250 cap, stops runaway paging. */
const MAX_PAGES = 40;

// Keyed by account: the archive fallback counts that account's own rows.
const MAX_ACCOUNTS = 64;
const cache = new Map<string, { expires: number; body: LinearCapacityResponse }>();
const inflight = new Map<string, Promise<LinearCapacityResponse>>();

function remember(account: string, body: LinearCapacityResponse, expires: number) {
  cache.delete(account);
  cache.set(account, { expires, body });
  if (cache.size > MAX_ACCOUNTS) cache.delete(cache.keys().next().value!);
}

/** Test hook: drop the in-memory cache between cases. */
export function resetLinearCapacityCache(): void {
  cache.clear();
  inflight.clear();
}

type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

export async function countLinearActiveIssues(apiKey: string, fetchFn: FetchFn = fetch): Promise<number> {
  let after: string | null = null;
  let total = 0;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const response = await fetchFn(LINEAR_GRAPHQL_URL, {
      method: "POST", signal: AbortSignal.timeout(15_000),
      headers: { authorization: linearApiKey(apiKey), "content-type": "application/json" },
      body: JSON.stringify({ query: LINEAR_CAPACITY_QUERY, variables: { after } }),
    });
    const body = (await response.json().catch(() => null)) as unknown;
    if (!response.ok) throw new Error(linearErrorMessage(body, response.status));
    const parsed = parseLinearCapacityPage(body);
    if (!parsed) throw new Error(linearErrorMessage(body, response.status));
    total += parsed.count;
    if (!parsed.hasNextPage) return total;
    after = parsed.endCursor;
  }
  throw new Error("Linear capacity count exceeded page limit");
}

async function archiveCount(sql: Sql): Promise<{ active: number; lastSyncAt: string | null }> {
  const rows = await sql`SELECT
      (SELECT count(*)::int FROM issues
        WHERE coalesce(source_kind, 'linear') = 'linear'
          AND coalesce(source_id, 'linear') = 'linear'
          AND coalesce(kind, 'issue') = 'issue'
          AND archived_at IS NULL
          AND deleted_at IS NULL) AS active,
      (SELECT last_sync_at FROM sources WHERE id = 'linear') AS last_sync_at`;
  return { active: num(rows[0]?.active), lastSyncAt: text(rows[0]?.last_sync_at) };
}

export async function linearCapacityResponse(
  env: Env,
  sql: Sql | null,
  options: { fetchFn?: FetchFn; now?: number } = {},
): Promise<LinearCapacityResponse> {
  const now = options.now ?? Date.now();
  const account = currentAccount();
  const hit = cache.get(account);
  if (hit && hit.expires > now) return hit.body;
  const running = inflight.get(account);
  if (running) return running;

  const pending = (async (): Promise<LinearCapacityResponse> => {
    const checkedAt = new Date(now).toISOString();
    let liveError: string | null = null;
    if (env.LINEAR_API_KEY) {
      try {
        const active = await countLinearActiveIssues(env.LINEAR_API_KEY, options.fetchFn);
        const body: LinearCapacityResponse = {
          ...linearCapacity(active),
          workspace: "Mudkips Army",
          source: "linear",
          stale: false,
          checkedAt,
          lastSyncAt: null,
          error: null,
        };
        remember(account, body, now + CACHE_MS);
        return body;
      } catch (error) {
        liveError = publicError(error);
      }
    } else {
      liveError = "LINEAR_API_KEY is not configured";
    }

    if (sql) {
      try {
        const fallback = await archiveCount(sql);
        const body: LinearCapacityResponse = {
          ...linearCapacity(fallback.active),
          workspace: "Mudkips Army",
          source: "archive",
          stale: true,
          checkedAt,
          lastSyncAt: fallback.lastSyncAt,
          error: liveError,
        };
        remember(account, body, now + FALLBACK_CACHE_MS);
        return body;
      } catch (error) {
        liveError = liveError ?? publicError(error);
      }
    }

    const unavailable: LinearCapacityResponse = {
      active: null,
      cap: linearCapacity(0).cap,
      remaining: 0,
      overBy: 0,
      percentUsed: 0,
      level: "critical",
      workspace: "Mudkips Army",
      source: "unavailable",
      stale: true,
      checkedAt,
      lastSyncAt: null,
      error: liveError ?? "Linear capacity unavailable",
    };
    remember(account, unavailable, now + FALLBACK_CACHE_MS);
    return unavailable;
  })();

  try {
    inflight.set(account, pending);
    return await pending;
  } finally {
    inflight.delete(account);
  }
}
