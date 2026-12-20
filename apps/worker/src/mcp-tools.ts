import { agentKeysMatching, bearerToken, canonicalAgentKey, hashBoardToken } from "@pm/core";
import { withAccount } from "./account-scope.ts";
import { accountsConfigured, accountsEnabled, databaseEnforcesIsolation } from "./accounts/session.ts";
import { getSql, text, type Sql } from "./db.ts";
import type { Env } from "./env.ts";

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const TOKEN = /^pm_mcp_[a-f0-9]{64}$/;
const HASH = /^[a-f0-9]{64}$/;
const PROJECT = /^[A-Za-z0-9_.:@/-]{1,80}$/;
const TICKET = /^(?:[A-Z][A-Z0-9_-]*-[1-9][0-9]*|github:[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+#[1-9][0-9]*)$/;
const MAX_OFFSET = 10_000;
type Row = Record<string, unknown>;
type Grant = { tokenHash: string; accountId: string; agent: string; projectIds: string[] };
type ProjectSet = Pick<Grant, "accountId" | "projectIds">;
const PROJECT_SET_NAME = /^[a-z][a-z0-9-]{0,39}$/;

export class McpToolError extends Error {
  readonly code: "invalid_arguments" | "not_found";

  constructor(code: "invalid_arguments" | "not_found") {
    super(code === "not_found" ? "Not found" : "Invalid arguments");
    this.code = code;
  }
}

function values(value: unknown): Row | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Row : null;
}

function projectIds(value: unknown, max: number): value is string[] {
  return Array.isArray(value) && value.length > 0 && value.length <= max &&
    value.every(id => typeof id === "string" && PROJECT.test(id)) && new Set(value).size === value.length;
}

function projectSets(raw: string | undefined): Map<string, ProjectSet> | null {
  if (raw === undefined) return new Map();
  if (raw.length > 5_120) return null;
  let value: unknown;
  try { value = JSON.parse(raw); } catch { return null; }
  const record = values(value);
  if (!record || Array.isArray(value) || Object.keys(record).length > 32) return null;
  const sets = new Map<string, ProjectSet>();
  for (const [name, item] of Object.entries(record)) {
    const set = values(item);
    if (!PROJECT_SET_NAME.test(name) || !set || Object.keys(set).length !== 2 ||
        typeof set.accountId !== "string" || !UUID.test(set.accountId) || !projectIds(set.projectIds, 500)) return null;
    sets.set(name, { accountId: set.accountId, projectIds: set.projectIds });
  }
  return sets;
}

function grants(raw: string | undefined, rawSets: string | undefined): Grant[] | null {
  // No manifest is fine now that owner-issued credentials live in the
  // database (PRJ-1829); a present-but-invalid manifest still fails closed.
  if (raw === undefined) return projectSets(rawSets) ? [] : null;
  if (!raw || raw.length > 1_000_000) return null;
  let data: unknown;
  try { data = JSON.parse(raw); } catch { return null; }
  if (!Array.isArray(data) || data.length > 100) return null;
  const sets = projectSets(rawSets);
  if (!sets) return null;
  const parsed: Grant[] = [];
  const hashes = new Set<string>();
  for (const value of data) {
    const g = values(value);
    if (!g || Object.keys(g).length !== 4 ||
        typeof g.tokenHash !== "string" || !HASH.test(g.tokenHash) || hashes.has(g.tokenHash) ||
        typeof g.accountId !== "string" || !UUID.test(g.accountId) ||
        typeof g.agent !== "string" || !/^[a-z][a-z0-9-]{0,63}$/.test(g.agent) || canonicalAgentKey(g.agent) !== g.agent || g.agent === "humza") return null;
    let ids: string[];
    if (Object.hasOwn(g, "projectSet")) {
      if (typeof g.projectSet !== "string" || Object.hasOwn(g, "projectIds")) return null;
      const set = sets.get(g.projectSet);
      if (!set || set.accountId !== g.accountId) return null;
      ids = set.projectIds;
    } else {
      if (!projectIds(g.projectIds, 100)) return null;
      ids = g.projectIds;
    }
    hashes.add(g.tokenHash);
    parsed.push({ tokenHash: g.tokenHash, accountId: g.accountId, agent: g.agent, projectIds: ids });
  }
  return parsed;
}

function equals(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

/**
 * Legacy operator-manifest grants for one account, for the owner credentials
 * page. Hash-only by construction: the raw key was never stored, so these
 * can be listed but never copied. Never include the hash in the result.
 */
export function legacyMcpGrants(env: Env, accountId: string): { agent: string; projectIds: string[] }[] {
  const allowed = grants(env.MCP_READ_GRANTS, env.MCP_READ_PROJECT_SETS);
  if (!allowed) return [];
  return allowed
    .filter((grant) => grant.accountId === accountId)
    .map((grant) => ({ agent: grant.agent, projectIds: grant.projectIds }));
}

export async function createMcpTools(request: Request, env: Env): Promise<{ call(name: string, args: Record<string, unknown>): Promise<unknown> } | null> {
  if (env.MCP_ENABLED !== "true" || !accountsEnabled(env) || !accountsConfigured(env) || !env.DATABASE_URL) return null;
  const token = bearerToken(request.headers.get("authorization"));
  if (!token || !TOKEN.test(token)) return null;
  const allowed = grants(env.MCP_READ_GRANTS, env.MCP_READ_PROJECT_SETS);
  if (!allowed) return null;
  const digest = await hashBoardToken(token);
  let grant: Grant | undefined;
  for (const candidate of allowed) if (equals(candidate.tokenHash, digest)) grant = candidate;
  const sql = getSql(env.DATABASE_URL);
  if (!grant) {
    // Owner-issued credential from Settings > MCP keys (PRJ-1829). The
    // definer function is the only hash-to-grant path before account scope.
    const rows = await sql`SELECT account_id, agent, project_ids FROM account_for_mcp_token(${digest})`
      .catch(() => [] as Row[]);
    const row = rows[0];
    const ids = row?.project_ids;
    if (row && typeof row.account_id === "string" && typeof row.agent === "string" &&
        canonicalAgentKey(row.agent) === row.agent && row.agent !== "humza" && projectIds(ids, 500)) {
      grant = { tokenHash: digest, accountId: row.account_id, agent: row.agent, projectIds: ids };
      await sql`SELECT touch_mcp_token(${digest})`.catch(() => undefined);
    }
  }
  if (!grant || !await databaseEnforcesIsolation(env)) return null;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(token), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return scopedTools(grant, key, sql);
}

function parameters(args: unknown, permitted: string[]): Row {
  const row = values(args);
  if (!row || Object.keys(row).some(key => !permitted.includes(key))) throw new McpToolError("invalid_arguments");
  return row;
}

function pageLimit(value: unknown): number {
  if (value === undefined) return 20;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 50) throw new McpToolError("invalid_arguments");
  return value;
}

function ticketRef(row: Row) {
  const candidates = [text(row.display_id), text(row.identifier)];
  return candidates.find(ref => ref !== null && ref.length <= 180 && TICKET.test(ref)) ?? null;
}

function issue(row: Row) {
  return {
    ticketRef: ticketRef(row),
    title: text(row.title)?.slice(0, 300) ?? null,
    state: text(row.state_type),
    source: text(row.source_kind),
    priority: typeof row.priority === "number" ? row.priority : null,
    updatedAt: text(row.updated_at),
    syncedAt: text(row.synced_at),
    blockedByVisible: row.visible_blocked === true,
  };
}

function scopedTools(grant: Grant, key: CryptoKey, sql: Sql) {
  const account = grant.accountId;
  const signature = async (scope: string, offset: number) => {
    const data = new TextEncoder().encode(JSON.stringify([account, grant.agent, grant.projectIds, scope, offset]));
    const mac = await crypto.subtle.sign("HMAC", key, data);
    return Array.from(new Uint8Array(mac), n => n.toString(16).padStart(2, "0")).join("");
  };
  const page = async (v: unknown, scope: string) => {
    if (v === undefined) return 0;
    if (typeof v !== "string" || !/^[1-9][0-9]{0,4}\.[a-f0-9]{64}$/.test(v)) throw new McpToolError("invalid_arguments");
    const [start, mac] = v.split(".");
    const offset = Number(start);
    if (offset > MAX_OFFSET || !equals(mac!, await signature(scope, offset))) throw new McpToolError("invalid_arguments");
    return offset;
  };
  const paginate = async <T>(rows: T[], limit: number, start: number, scope: string) => {
    const offset = start + limit;
    return { items: rows.slice(0, limit), nextCursor: rows.length > limit && offset <= MAX_OFFSET ? offset + "." + await signature(scope, offset) : null };
  };
  const projectAllowed = async (value: unknown) => {
    if (typeof value !== "string" || !PROJECT.test(value)) throw new McpToolError("invalid_arguments");
    if (!grant.projectIds.includes(value)) throw new McpToolError("not_found");
    const projects = await sql`SELECT id FROM projects WHERE account_id = ${account}::uuid AND id = ${value} AND archived_at IS NULL`;
    if (!projects.length) throw new McpToolError("not_found");
    return value;
  };
  return { call: (name: string, args: Row) => withAccount(account, async () => {
    if (name === "projects_list_spaces") {
      const input = parameters(args, ["cursor", "limit"]);
      const limit = pageLimit(input.limit), start = await page(input.cursor, name);
      const rows = await sql`SELECT id, left(name, 160) AS name FROM projects
        WHERE account_id = ${account}::uuid AND archived_at IS NULL
          AND id IN (SELECT jsonb_array_elements_text(${JSON.stringify(grant.projectIds)}::jsonb))
        ORDER BY id LIMIT ${limit + 1} OFFSET ${start}`;
      return paginate(rows.map(row => ({ spaceId: String(row.id), name: text(row.name) })), limit, start, name);
    }
    if (name === "projects_get_work") {
      const input = parameters(args, ["spaceId", "cursor", "limit"]);
      const project = await projectAllowed(input.spaceId);
      const scope = name + ":" + project;
      const limit = pageLimit(input.limit), start = await page(input.cursor, scope);
      const agentKeys = JSON.stringify(agentKeysMatching(grant.agent));
      const rows = await sql`SELECT i.identifier, i.display_id, i.title, i.state_type, i.source_kind, i.priority, i.updated_at, i.synced_at,
        EXISTS (SELECT 1 FROM issue_relations r
          JOIN issues b ON b.account_id = i.account_id AND b.project_id = i.project_id AND b.id =
            CASE WHEN r.issue_id = i.id THEN r.related_issue_id ELSE r.issue_id END
          WHERE r.account_id = i.account_id AND r.type = 'blocks'
            AND ((r.issue_id = i.id AND r.direction = 'incoming') OR (r.related_issue_id = i.id AND r.direction = 'outgoing'))
            AND b.deleted_at IS NULL AND b.archived_at IS NULL
            AND coalesce(b.state_type, '') NOT IN ('completed', 'canceled'))
          AS visible_blocked
        FROM issues i
        WHERE i.account_id = ${account}::uuid AND i.project_id = ${project}
          AND i.deleted_at IS NULL AND i.archived_at IS NULL AND i.kind = 'issue'
          AND coalesce(i.state_type, '') NOT IN ('completed', 'canceled')
          AND lower(i.agent_key) IN (SELECT jsonb_array_elements_text(${agentKeys}::jsonb))
        ORDER BY (NULLIF(i.priority, 0)) ASC NULLS LAST, i.id ASC LIMIT ${limit + 1} OFFSET ${start}`;
      return { ...await paginate(rows.map(issue), limit, start, scope), freshness: "snapshot", blockerScope: "selected space only" };
    }
    if (name === "projects_get_ticket") {
      const input = parameters(args, ["spaceId", "ticketRef"]);
      if (typeof input.ticketRef !== "string" || input.ticketRef.length > 180 || !TICKET.test(input.ticketRef)) throw new McpToolError("invalid_arguments");
      const project = await projectAllowed(input.spaceId);
      const ref = input.ticketRef;
      const rows = await sql`SELECT id, identifier, display_id, title, state_type, source_kind, priority, updated_at, synced_at
        FROM issues WHERE account_id = ${account}::uuid AND project_id = ${project}
          AND deleted_at IS NULL AND archived_at IS NULL AND kind = 'issue'
          AND (display_id = ${ref} OR identifier = ${ref} OR
            (source_kind = 'github' AND lower(display_id) = lower(${ref}))) LIMIT 2`;
      const row = rows[0];
      if (!row || rows.length !== 1) throw new McpToolError("not_found");
      const id = String(row.id);
      const dependencies = await sql`SELECT b.identifier, b.display_id, b.state_type, r.type, r.direction,
          (r.issue_id = ${id}) AS from_ticket
        FROM issue_relations r JOIN issues b
          ON b.account_id = r.account_id AND b.project_id = ${project}
          AND b.id = CASE WHEN r.issue_id = ${id} THEN r.related_issue_id ELSE r.issue_id END
        WHERE r.account_id = ${account}::uuid AND (r.issue_id = ${id} OR r.related_issue_id = ${id})
          AND b.deleted_at IS NULL AND b.archived_at IS NULL ORDER BY r.id LIMIT 50`;
      const links = await sql`SELECT b.identifier, b.display_id, b.state_type, b.kind, l.link_type
        FROM ticket_links l JOIN issues b
          ON b.account_id = l.account_id AND b.project_id = ${project}
          AND b.id = CASE WHEN l.from_ticket = ${id} THEN l.to_ticket ELSE l.from_ticket END
        WHERE l.account_id = ${account}::uuid AND (l.from_ticket = ${id} OR l.to_ticket = ${id})
          AND NOT l.suppressed AND b.deleted_at IS NULL AND b.archived_at IS NULL
        ORDER BY l.created_at DESC, l.id LIMIT 50`;
      const { blockedByVisible: _omit, ...safe } = issue(row);
      return { ...safe, freshness: "snapshot", dependencyScope: "selected space only",
        dependencies: dependencies.map(x => ({ ticketRef: ticketRef(x), state: text(x.state_type), type: text(x.type), direction: text(x.direction), fromTicket: x.from_ticket === true })),
        links: links.map(x => ({ ticketRef: ticketRef(x), state: text(x.state_type), kind: text(x.kind), type: text(x.link_type) })) };
    }
    throw new McpToolError("invalid_arguments");
  }) };
}
