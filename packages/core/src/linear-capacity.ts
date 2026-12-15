import { asArray, asRecord, str } from "./json.ts";

/**
 * Linear free-plan capacity for the primary workspace (Mudkips Army).
 * The cap counts active (non-archived) issues. Archived issues do not count,
 * which is why archiving Done work frees capacity.
 */
export const LINEAR_FREE_ISSUE_CAP = 250;

/** Count-only page: ids only, archived explicitly excluded. */
export const LINEAR_CAPACITY_QUERY = `query LinearCapacity($after: String) {
  issues(first: 50, after: $after, includeArchived: false) {
    nodes { id }
    pageInfo { hasNextPage endCursor }
  }
}`;

export type LinearCapacityLevel = "ok" | "warning" | "critical" | "over";

export interface LinearCapacity {
  active: number;
  cap: number;
  remaining: number;
  overBy: number;
  percentUsed: number;
  level: LinearCapacityLevel;
}

export function linearCapacity(active: number, cap: number = LINEAR_FREE_ISSUE_CAP): LinearCapacity {
  const safeActive = Math.max(0, Math.floor(Number.isFinite(active) ? active : 0));
  const safeCap = Math.max(1, Math.floor(Number.isFinite(cap) ? cap : LINEAR_FREE_ISSUE_CAP));
  const remaining = Math.max(0, safeCap - safeActive);
  const overBy = Math.max(0, safeActive - safeCap);
  const level: LinearCapacityLevel =
    overBy > 0 ? "over" : remaining <= 10 ? "critical" : remaining <= 25 ? "warning" : "ok";
  return {
    active: safeActive,
    cap: safeCap,
    remaining,
    overBy,
    percentUsed: Math.round((safeActive / safeCap) * 1000) / 10,
    level,
  };
}

export interface LinearCapacityPage {
  count: number;
  hasNextPage: boolean;
  endCursor: string | null;
}

/** Parse one GraphQL capacity page. Returns null on an errors/malformed body. */
export function parseLinearCapacityPage(body: unknown): LinearCapacityPage | null {
  const record = asRecord(body);
  if (!record || asArray(record.errors)?.length) return null;
  const connection = asRecord(asRecord(record.data)?.issues);
  if (!connection) return null;
  const nodes = asArray(connection.nodes);
  if (!nodes) return null;
  const pageInfo = asRecord(connection.pageInfo);
  const hasNextPage = pageInfo?.hasNextPage === true;
  const endCursor = str(pageInfo?.endCursor);
  // A next page without a cursor would loop or undercount; treat as failure
  // so the caller falls back to the synced archive count instead.
  if (hasNextPage && !endCursor) return null;
  return { count: nodes.length, hasNextPage, endCursor };
}
