import {
  API_ENDPOINTS,
  agentKeysMatching,
  bearerToken,
  canonicalAgentKey,
  hashBoardToken,
  parseSecretCreate,
  parseSecretListQuery,
} from "@pm/core";
import { withAccount } from "./account-scope.ts";
import { accountsConfigured, accountsEnabled, databaseEnforcesIsolation, rememberPrincipal } from "./accounts/session.ts";
import { getSql, getSystemSql, text, type Sql } from "./db.ts";
import type { Env } from "./env.ts";
import { secretsEncryptionConfigured } from "./secrets-crypto.ts";
import {
  SecretVaultError,
  createSecret,
  getSecretMetadata,
  listSecrets,
  readSecretValue,
  recordSecretAudit,
  revokeSecret,
  updateSecret,
} from "./secrets.ts";

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const TOKEN = /^pm_mcp_[a-f0-9]{64}$/;
const HASH = /^[a-f0-9]{64}$/;
const PROJECT = /^[A-Za-z0-9_.:@/-]{1,80}$/;
const TICKET = /^(?:[A-Z][A-Z0-9_-]*-[1-9][0-9]*|github:[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+#[1-9][0-9]*)$/;
const MAX_OFFSET = 10_000;
type Row = Record<string, unknown>;
export const MCP_CAPABILITIES = ["read", "write", "admin", "super_admin", "secrets:read", "secrets:write"] as const;
export const MCP_SCOPE_KINDS = ["legacy-unclassified", "account-wide", "project-list"] as const;
export type McpScopeKind = typeof MCP_SCOPE_KINDS[number];
export function mcpScopeKind(value: unknown): McpScopeKind | null {
  return typeof value === "string" && (MCP_SCOPE_KINDS as readonly string[]).includes(value)
    ? value as McpScopeKind : null;
}
type Grant = {
  tokenHash: string; accountId: string; agent: string; projectIds: string[];
  capabilities: string[]; scopeKind: McpScopeKind; createdBy?: string | null;
};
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
    parsed.push({ tokenHash: g.tokenHash, accountId: g.accountId, agent: g.agent, projectIds: ids, capabilities: ["read"], scopeKind: "legacy-unclassified" });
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
export function legacyMcpGrants(env: Env, accountId: string): { agent: string; projectIds: string[]; capabilities: string[] }[] {
  const allowed = grants(env.MCP_READ_GRANTS, env.MCP_READ_PROJECT_SETS);
  if (!allowed) return [];
  return allowed
    .filter((grant) => grant.accountId === accountId)
    .map((grant) => ({ agent: grant.agent, projectIds: grant.projectIds, capabilities: grant.capabilities }));
}

export class McpAuthorizeError extends Error {
  readonly stage: string;
  constructor(stage: string, cause: unknown) {
    super(`mcp authorize failed at ${stage}: ${cause instanceof Error ? cause.name : "unknown"}`);
    this.stage = stage;
  }
}

async function stage<T>(name: string, run: () => Promise<T> | T): Promise<T> {
  try { return await run(); } catch (error) { throw new McpAuthorizeError(name, error); }
}

export async function createMcpTools(
  request: Request,
  env: Env,
  dispatch?: (internal: Request) => Promise<Response>,
): Promise<{ call(name: string, args: Record<string, unknown>): Promise<unknown> } | null> {
  if (env.MCP_ENABLED !== "true" || !accountsEnabled(env) || !accountsConfigured(env) || !env.DATABASE_URL) return null;
  const token = bearerToken(request.headers.get("authorization"));
  if (!token || !TOKEN.test(token)) return null;
  const allowed = await stage("manifest", () => grants(env.MCP_READ_GRANTS, env.MCP_READ_PROJECT_SETS));
  if (!allowed) return null;
  const digest = await stage("hash", () => hashBoardToken(token));
  let grant: Grant | undefined;
  for (const candidate of allowed) if (equals(candidate.tokenHash, digest)) grant = candidate;
  const sql = await stage("sql-client", () => getSql(env.DATABASE_URL!));
  if (!grant) {
    // Owner-issued credential from Settings > MCP keys (PRJ-1829). The
    // definer function is the only hash-to-grant path before account scope.
    // Pre-account lookup must use the unscoped client: getSql throws
    // outside an account scope, which surfaced as MCP 503 for every
    // database-issued key (legacy manifest grants skip this lookup).
    // An empty lookup means an unknown, expired or revoked key (401).
    // A database error is an unavailable authentication service (503), not
    // evidence a client's credential is invalid. Keep the error stage while
    // the transport masks details and never logs the credential.
    const rows = await stage("db-lookup", async () =>
      await getSystemSql(env.DATABASE_URL!)`SELECT account_id, agent, project_ids, capabilities, created_by, scope_kind FROM account_for_mcp_token_v2(${digest})`);
    const row = rows[0];
    const ids = row?.project_ids;
    const scopeKind = mcpScopeKind(row?.scope_kind);
    if (row && scopeKind && typeof row.account_id === "string" && typeof row.agent === "string" &&
        canonicalAgentKey(row.agent) === row.agent && row.agent !== "humza" && projectIds(ids, 10000)) {
      const caps = Array.isArray(row.capabilities)
        ? row.capabilities.filter((cap): cap is string =>
            typeof cap === "string" && (MCP_CAPABILITIES as readonly string[]).includes(cap))
        : ["read"];
      grant = {
        tokenHash: digest, accountId: row.account_id, agent: row.agent, projectIds: ids,
        capabilities: caps.length ? caps : ["read"],
        scopeKind, createdBy: typeof row.created_by === "string" ? row.created_by : null,
      };
      await getSystemSql(env.DATABASE_URL)`SELECT touch_mcp_token(${digest})`.catch(() => undefined);
    }
  }
  if (!grant || !await stage("isolation", () => databaseEnforcesIsolation(env))) return null;
  const key = await stage("key-import", () => crypto.subtle.importKey("raw", new TextEncoder().encode(token), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]));
  return scopedTools(grant, key, sql, env, dispatch);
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

function scopedTools(
  grant: Grant, key: CryptoKey, sql: Sql, env: Env,
  dispatch?: (internal: Request) => Promise<Response>,
) {
  const account = grant.accountId;
  const signature = async (scope: string, offset: number) => {
    const data = new TextEncoder().encode(JSON.stringify(grant.scopeKind === "legacy-unclassified"
      ? [account, grant.agent, grant.projectIds, scope, offset]
      : [account, grant.agent, grant.projectIds, grant.scopeKind, scope, offset]));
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
    if (grant.scopeKind !== "account-wide" && !grant.projectIds.includes(value)) throw new McpToolError("not_found");
    const projects = await sql`SELECT id FROM projects WHERE account_id = ${account}::uuid AND id = ${value} AND archived_at IS NULL`;
    if (!projects.length) throw new McpToolError("not_found");
    return value;
  };
  return { call: (name: string, args: Row) => withAccount(account, async () => {
    if (grant.scopeKind !== "legacy-unclassified" && !grant.capabilities.includes("read")
        && ["projects_list_spaces", "projects_get_work", "projects_get_ticket"].includes(name)) {
      throw new McpToolError("not_found");
    }
    if (name === "projects_list_spaces") {
      const input = parameters(args, ["cursor", "limit"]);
      const limit = pageLimit(input.limit), start = await page(input.cursor, name);
      const rows = await sql`SELECT id, left(name, 160) AS name FROM projects
        WHERE account_id = ${account}::uuid AND archived_at IS NULL
          AND (${grant.scopeKind === "account-wide"} OR id IN (SELECT jsonb_array_elements_text(${JSON.stringify(grant.projectIds)}::jsonb)))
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
    if (name === "projects_whoami") {
      parameters(args, []);
      return {
        agent: grant.agent, accountId: grant.accountId, capabilities: grant.capabilities,
        projectIds: grant.projectIds, scopeKind: grant.scopeKind, endpointCount: API_ENDPOINTS.length,
      };
    }
    if (name === "projects_list_endpoints") {
      const input = parameters(args, ["q", "tag", "auth", "limit", "offset"]);
      const q = typeof input.q === "string" ? input.q.toLowerCase() : "";
      const tag = typeof input.tag === "string" ? input.tag : "";
      const auth = typeof input.auth === "string" ? input.auth : "";
      const limit = typeof input.limit === "number" ? Math.min(300, Math.max(1, Math.floor(input.limit))) : 100;
      const offset = typeof input.offset === "number" ? Math.max(0, Math.floor(input.offset)) : 0;
      const all = API_ENDPOINTS.filter((endpoint) =>
        (!q || `${endpoint.method} ${endpoint.path} ${endpoint.summary} ${endpoint.tag}`.toLowerCase().includes(q)) &&
        (!tag || endpoint.tag === tag) && (!auth || endpoint.auth === auth));
      return {
        total: all.length, limit, offset,
        endpoints: all.slice(offset, offset + limit).map((endpoint) => ({
          method: endpoint.method, path: endpoint.path, tag: endpoint.tag,
          summary: endpoint.summary, auth: endpoint.auth, params: endpoint.params, body: endpoint.body,
        })),
      };
    }
    if (name === "projects_call_endpoint") {
      const input = parameters(args, ["method", "path", "query", "body"]);
      if (!dispatch) throw new McpToolError("invalid_arguments");
      const method = typeof input.method === "string" ? input.method.toUpperCase() : "";
      const path = typeof input.path === "string" ? input.path : "";
      if (!["GET", "POST", "PUT", "PATCH", "DELETE"].includes(method) ||
          !(path.startsWith("/api/") || path === "/llms.txt") || path.includes("..") || path === "/api/mcp") {
        throw new McpToolError("invalid_arguments");
      }
      const endpoint = API_ENDPOINTS.find((candidate) => candidate.method === method &&
        new RegExp(`^${candidate.path.replace(/:[A-Za-z]+/g, "[^/]+")}$`).test(path));
      if (!endpoint) throw new McpToolError("not_found");
      // Arbitrary REST handlers use account scope, not project scope. Never
      // dispatch a newly classified project-list credential even if it has
      // every capability; until a route-specific target guard exists, the
      // fixed read tools are its supported data surface.
      if (grant.scopeKind === "project-list") {
        return { status: 403, body: { error: "project-list credential cannot call account-wide endpoints; use project-scoped tools" } };
      }
      // An explicit service principal never impersonates a signed-in owner or
      // provider webhook. Legacy unclassified compatibility is unchanged.
      if (grant.scopeKind === "account-wide" && (endpoint.auth === "session" || endpoint.auth === "webhook")) {
        return { status: 403, body: { error: "a human session or provider webhook is required" } };
      }
      const caps = grant.capabilities;
      const needed = endpoint.auth === "public" || endpoint.auth === "read" || endpoint.auth === "source-grant"
        ? "read"
        : endpoint.auth === "agent" || endpoint.auth === "agent-or-admin" ? "write"
        : endpoint.auth === "admin" || endpoint.auth === "logs" ? "admin"
        : "super_admin"; // session + webhook
      if (!caps.includes(needed) && !(needed === "admin" && caps.includes("super_admin"))) {
        return { status: 403, body: { error: `MCP credential lacks ${needed} capability` } };
      }
      const url = new URL(path, env.SITE_ORIGIN ?? "https://projects.humza.website");
      const query = values(input.query) ?? {};
      for (const [k, v] of Object.entries(query)) {
        if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") url.searchParams.set(k, String(v));
      }
      const headers: Record<string, string> = { "x-agent": grant.agent, "x-projects-origin": "mcp" };
      let body: string | undefined;
      if (input.body !== undefined && method !== "GET") {
        body = JSON.stringify(input.body);
        headers["content-type"] = "application/json";
      }
      const internal = new Request(url, { method, headers, body });
      if (endpoint.auth === "session") {
        // Super-admin MCP acts as the account owner who issued the credential.
        const users = grant.createdBy && env.DATABASE_URL
          ? await getSystemSql(env.DATABASE_URL)`SELECT id, email, name FROM auth_user WHERE id = ${grant.createdBy}`.catch(() => [] as Row[])
          : [];
        const user = users[0];
        rememberPrincipal(internal, {
          kind: "session", account: grant.accountId, sessionId: "mcp", role: "owner",
          userId: user ? String(user.id) : (grant.createdBy ?? "mcp"),
          email: user ? String(user.email) : "", name: user ? String(user.name ?? "") : grant.agent,
          accounts: [{ id: grant.accountId, name: "", role: "owner" }],
        });
      } else {
        rememberPrincipal(internal, {
          kind: "mcp", account: grant.accountId, agent: grant.agent, capabilities: caps,
        });
      }
      const response = await dispatch(internal);
      const textBody = (await response.text()).slice(0, 200_000);
      if (method !== "GET" && env.DATABASE_URL) {
        await getSystemSql(env.DATABASE_URL)`INSERT INTO account_audit
            (account_id, actor_user, actor_email, action, target, detail)
          VALUES (${grant.accountId}::uuid, ${grant.createdBy ?? grant.agent}, ${grant.agent},
                  ${`mcp.call.${method.toLowerCase()}`}, ${`${endpoint.method} ${endpoint.path}`},
                  ${JSON.stringify({ status: response.status, agent: grant.agent })}::jsonb)`
          .catch(() => undefined);
      }
      let parsed: unknown = textBody;
      try { parsed = JSON.parse(textBody); } catch { /* plain text endpoint */ }
      return { status: response.status, body: parsed };
    }
    if (name === "projects_list_secrets") {
      const input = parameters(args, ["q", "system", "category", "environment", "service", "project", "tag", "status", "valueStatus", "limit", "offset"]);
      const actor = {
        type: "mcp" as const,
        id: grant.agent,
        via: "mcp" as const,
        ipHash: null,
        isOwner: grant.capabilities.includes("super_admin"),
      };
      const query = parseSecretListQuery({
        q: typeof input.q === "string" ? input.q : undefined,
        system: typeof input.system === "string" ? input.system : undefined,
        category: typeof input.category === "string" ? input.category : undefined,
        environment: typeof input.environment === "string" ? input.environment : undefined,
        service: typeof input.service === "string" ? input.service : undefined,
        project: typeof input.project === "string" ? input.project : undefined,
        tag: typeof input.tag === "string" ? input.tag : undefined,
        status: typeof input.status === "string" ? input.status : undefined,
        valueStatus: typeof input.valueStatus === "string" ? input.valueStatus : undefined,
        limit: typeof input.limit === "number" ? String(input.limit) : undefined,
        offset: typeof input.offset === "number" ? String(input.offset) : undefined,
      });
      try {
        const result = await listSecrets(sql, query, actor);
        return {
          total: result.total,
          limit: result.limit,
          offset: result.offset,
          facets: result.facets,
          secrets: result.secrets,
        };
      } catch (error) {
        if (error instanceof SecretVaultError) return { status: error.status, error: error.message };
        throw error;
      }
    }
    if (name === "projects_get_secret") {
      const input = parameters(args, ["key"]);
      const secretKey = typeof input.key === "string" ? input.key.trim() : "";
      if (!secretKey) throw new McpToolError("invalid_arguments");
      const actor = {
        type: "mcp" as const,
        id: grant.agent,
        via: "mcp" as const,
        ipHash: null,
        isOwner: grant.capabilities.includes("super_admin"),
      };
      if (!secretsEncryptionConfigured(env)) {
        return { status: 503, error: "Vault encryption key is not configured" };
      }
      try {
        return await readSecretValue(sql, env, secretKey, actor, "read");
      } catch (error) {
        if (error instanceof SecretVaultError) return { status: error.status, error: error.message };
        throw error;
      }
    }
    if (name === "projects_set_secret") {
      const input = parameters(args, ["key", "name", "value", "systemSlug", "category", "environment", "service", "projectSlug", "scopes", "owner", "tags", "description", "externalLocation", "rotationCadenceDays", "expiresAt"]);
      const actor = {
        type: "mcp" as const,
        id: grant.agent,
        via: "mcp" as const,
        ipHash: null,
        isOwner: grant.capabilities.includes("super_admin"),
      };
      if (!secretsEncryptionConfigured(env)) {
        return { status: 503, error: "Vault encryption key is not configured" };
      }
      const parsed = parseSecretCreate(input);
      if (!parsed.ok) throw new McpToolError("invalid_arguments");
      try {
        const existing = await getSecretMetadata(sql, parsed.value.key);
        if (existing) {
          const updated = await updateSecret(sql, env, parsed.value.key, {
            name: parsed.value.name,
            value: parsed.value.value,
            systemSlug: parsed.value.systemSlug,
            category: parsed.value.category,
            environment: parsed.value.environment,
            service: parsed.value.service,
            projectSlug: parsed.value.projectSlug,
            scopes: parsed.value.scopes,
            owner: parsed.value.owner,
            tags: parsed.value.tags,
            description: parsed.value.description,
            externalLocation: parsed.value.externalLocation,
            rotationCadenceDays: parsed.value.rotationCadenceDays,
            expiresAt: parsed.value.expiresAt,
          }, actor);
          return { action: "updated", secret: updated };
        }
        if (!actor.isOwner) {
          await recordSecretAudit(sql, {
            secretId: null,
            secretKey: parsed.value.key,
            action: "denied",
            outcome: "error",
            actor,
            detail: { needed: "owner_create" },
          });
          return { status: 403, error: "Forbidden: creating new vault keys is owner only" };
        }
        const created = await createSecret(sql, env, parsed.value, actor);
        return { action: "created", secret: created };
      } catch (error) {
        if (error instanceof SecretVaultError) return { status: error.status, error: error.message };
        throw error;
      }
    }
    if (name === "projects_revoke_secret") {
      const input = parameters(args, ["key"]);
      const secretKey = typeof input.key === "string" ? input.key.trim() : "";
      if (!secretKey) throw new McpToolError("invalid_arguments");
      const actor = {
        type: "mcp" as const,
        id: grant.agent,
        via: "mcp" as const,
        ipHash: null,
        isOwner: grant.capabilities.includes("super_admin"),
      };
      try {
        return { secret: await revokeSecret(sql, secretKey, actor) };
      } catch (error) {
        if (error instanceof SecretVaultError) return { status: error.status, error: error.message };
        throw error;
      }
    }
    throw new McpToolError("invalid_arguments");
  }) };
}
