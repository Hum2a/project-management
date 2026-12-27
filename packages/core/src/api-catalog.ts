/**
 * Single source of truth for the bot API surface.
 *
 * Every HTTP route the Worker registers (except the SPA fallback) has one
 * entry here. `GET /api` (discovery index), `GET /api/openapi.json`,
 * `GET /llms.txt` and the `/api-docs` site page are all generated from this
 * list, and a Worker test asserts the catalog and the route table in
 * `apps/worker/src/index.ts` stay in exact parity — add a route, add a row.
 *
 * Conventions for new endpoints (see docs/api.md):
 * - Reads need any token (board token, GitHub token plus `X-Agent`, admin)
 *   or a signed-in session: rows left `public` become `read` unless the
 *   path is open (see `isOpenPath`). Writes need agent auth (board token, or
 *   a GitHub token with write access to Hum2a/project-management plus
 *   `X-Agent: <key>`), except the admin-only rows marked `admin`.
 * - Errors are `{ "error": "<message>" }` with a meaningful HTTP status.
 * - List endpoints accept `limit` (default 50, max 200 unless noted) and
 *   `offset`, and echo `{ total, limit, offset }` beside the resource array.
 */

import {
  API_ERROR_RESPONSES,
  API_EXAMPLES,
  API_REQUEST_BODIES,
  API_RESPONSES,
  API_SCHEMAS,
  STATIC_ENDPOINTS,
  type ResponseKind,
  type ResponseSpec,
  type SuccessResponse,
} from "./api-schemas.ts";
import { ANALYTICS_QUERY } from "./analytics-api.ts";
import { isOpenPath } from "./signin.ts";

/** `read`: any token or a signed-in session. `public`: no credentials at all. */
export type ApiAuth = "space-management" | "space-service" | "logs" | "source-grant" | "public" | "read" | "agent" | "admin" | "agent-or-admin" | "webhook" | "session";

export interface ApiParam {
  name: string;
  in: "query" | "path" | "header";
  required?: boolean;
  description: string;
}

export interface ApiEndpoint {
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  /** Express-style path as registered, e.g. `/api/tickets/:key/comments`. */
  path: string;
  tag: string;
  summary: string;
  auth: ApiAuth;
  params: ApiParam[];
  /** Request-body fields as `name:type` or `name:type:description`. */
  body: string[];
  /** One-line curl example (without the base URL host duplication rules). */
  example: string;
}

const BASE = "https://projects.humza.website";

function params(path: string, query: string[]): ApiParam[] {
  const pathParams: ApiParam[] = [...path.matchAll(/:([A-Za-z]+)/g)].map((match) => ({
    name: match[1] as string,
    in: "path" as const,
    required: true,
    description: `Path parameter ${match[1]}`,
  }));
  const queryParams: ApiParam[] = query.map((entry) => {
    const eq = entry.indexOf("=");
    if (entry.startsWith("header:")) {
      const rest = entry.slice("header:".length);
      const headerEq = rest.indexOf("=");
      if (headerEq === -1) return { name: rest, in: "header" as const, description: `Header ${rest}` };
      return { name: rest.slice(0, headerEq), in: "header" as const, description: rest.slice(headerEq + 1) };
    }
    if (eq === -1) return { name: entry, in: "query" as const, description: `Query parameter ${entry}` };
    return { name: entry.slice(0, eq), in: "query" as const, description: entry.slice(eq + 1) };
  });
  return [...pathParams, ...queryParams];
}

function samplePath(path: string): string {
  if (path === "/api/source-record") return path + "?id=PRJ-601";
  if (path.startsWith("/api/agents/:key")) return path.replace(":key", "muse");
  return path
    .replace(":accountId", "00000000-0000-4000-8000-000000000100")
    .replace(":spaceId", "00000000-0000-4000-8000-000000000101")
    .replace(":projectId", "example-project")
    .replace(":principalId", "00000000-0000-4000-8000-000000000102")
    .replace(":credentialId", "00000000-0000-4000-8000-000000000103")
    .replace(":userId", "example-member")
    .replace(":key", "PRJ-601")
    .replace(":week", "2026-12-14")
    .replace(":year", "2026")
    .replace(":owner", "Hum2a")
    .replace(":repo", "project-management")
    .replace(":slug", "lifesmart")
    .replace(":metric", "leaderboard")
    .replace(":id", "1");
}

function e(
  method: ApiEndpoint["method"],
  path: string,
  tag: string,
  summary: string,
  declared: ApiAuth = "public",
  query: string[] = [],
  body: string[] = [],
): ApiEndpoint {
  // With sign-in on, only the open paths stay public; every other read needs a token or a session.
  const auth: ApiAuth = declared === "public" && !isOpenPath(path) ? "read" : declared;
  const authHeaders =
    auth === "space-management" ? ' -b "$REHEARSAL_COOKIE_JAR" -H "Origin: $REHEARSAL_ORIGIN"' : auth === "space-service" ? ' -H "Authorization: Bearer $SPACE_SERVICE_TOKEN"' : auth === "read" ? ` -H "Authorization: Bearer $AGENT_BOARD_TOKEN"` : auth === "logs" ? ' -H "Authorization: Bearer $LOG_READ_TOKEN"' : auth === "agent" || auth === "agent-or-admin"
      ? ` -H "Authorization: Bearer $GITHUB_TOKEN" -H "X-Agent: muse"`
      : auth === "admin"
        ? ` -H "Authorization: Bearer $ADMIN_TOKEN"`
        : "";
  // Use valid, category-matched examples for ticket creation. The import example previews only.
  const ticketExample = method === "POST" && path === "/api/tickets/import" ? API_EXAMPLES.TicketImport
    : method === "POST" && path === "/api/tickets" ? API_EXAMPLES.TicketCreate
    : method === "PATCH" && path === "/api/tickets/:key" ? API_EXAMPLES.TicketPatch : null;
  const explicitMcpExample = method === "POST" && path === "/api/account/mcp-credentials"
    ? { agent: "dot", scopeKind: "project-list", projectIds: ["<project-id>"], capabilities: ["read"] }
    : method === "PATCH" && path === "/api/account/mcp-credentials/:id"
      ? { scopeKind: "project-list", projectIds: ["<project-id>"] } : null;
  const serviceMcp = path === "/api/v2/accounts/:accountId/spaces/:spaceId/service/mcp";
  const lifecycleExample = method==="POST" && path.endsWith("/service/official-keys") ? {action:"issue",principalId:"<principal-id>",expiresInDays:7} : null;
  const exampleBody = ticketExample ?? explicitMcpExample ?? lifecycleExample ?? (serviceMcp ? {jsonrpc:"2.0",id:1,method:"tools/list"} : null);
  const bodyPart = exampleBody
    ? ` -H "Content-Type: application/json" -d '${JSON.stringify(exampleBody)}'`
    : body.length
    ? ` -H "Content-Type: application/json" -d '{${body
        .slice(0, 3)
        .map((field) => `"${field.split(":")[0]}":${field.includes(":number") || field.includes(":integer") || field.includes(":boolean") ? (field.includes(":boolean") ? "true" : "1") : field.includes(":array") ? "[]" : `"<${field.split(":")[0]}>"`}`)
        .join(",")}}'`
    : "";
  return {
    method,
    path,
    tag,
    summary,
    auth,
    params: params(path, query),
    body,
    example: `curl -sS${method !== "GET" ? ` -X ${method}` : ""} "${auth === "space-service" || auth === "space-management" ? "$REHEARSAL_ORIGIN" : BASE}${samplePath(path)}"${authHeaders}${serviceMcp ? ' -H "Accept: application/json, text/event-stream" -H "MCP-Protocol-Version: 2025-11-25"' : ""}${bodyPart}`,
  };
}

const PAGE = ["limit=Page size (default 50, max 200)", "offset=Pagination offset"];
// PRJ-632 sparse fieldsets on the big list endpoints.
const FIELDSET = [
  "view=compact for a small default-safe field set (no body/description/raw; pulls/ci also drop aggregates), full (default) for the historical response",
  "fields=Comma-separated item fields to return exactly (wins over view=compact; unknown field is a 400 listing valid names)",
];
const UPDATED_WINDOW = [
  "updatedSince=ISO date/datetime, updated_at >= since (inclusive)",
  "updatedBefore=ISO date/datetime, updated_at < before (exclusive)",
];
const IDEMPOTENCY = [
  "header:Idempotency-Key=Optional client key (<=200 chars): retrying the same key + body within 24h replays the original response (Idempotency-Replayed: true) instead of duplicating; same key with a different body is 409",
];
const SCOPE = [
  "source=linear | github | projects",
  "range=7d | 30d | 90d | year | all | custom",
  "from=ISO date when range=custom",
  "to=ISO date when range=custom",
  "agent=Agent key",
  "tz=IANA timezone (default Europe/London)",
];

export const API_ENDPOINTS: ApiEndpoint[] = [
  // ---- Discovery & system -------------------------------------------------
  e("GET", "/api", "Discovery", "Discovery index: every endpoint grouped by resource, with auth, params and a curl example"),
  e("GET", "/api/health", "Discovery", "Liveness probe: ok, version, server time, endpoint count; deep=1 also proves a database round trip (database: ok|error|unconfigured, 503 when not ok)", "public", ["deep=1 runs SELECT 1 and reports database status + databaseMs"]),
  e("GET", "/api/health-checks", "Discovery", "System health checks: every integration and surface (database, auth, MCP, Linear/GitHub/Resend/Google live probes, sync, webhooks, cron, R2/backups, Cloudflare bindings, content tables/pipeline/planning/accounts/budgets/storage, categories/swarm/desk) with green/amber/red, latency, last success, safe detail and history. Secret values are never returned", "read", ["history=History rows to return (default 100, max 500)"]),
  e("POST", "/api/health-checks/run", "Discovery", "Run all health checks, or one check by id; results persist to history", "agent", [], ["checkId?:string:Single check id to run; omit for all"]),
  e("GET", "/api/version", "Discovery", "App version, server time and API endpoint count"),
  e("GET", "/api/whoami", "Discovery", "Who your token says you are (anonymous when no token); also lists valid agent keys"),
  e("GET", "/api/agent-guide", "Discovery", "Expansive hand-to-each-agent guide: recipes, etiquette, freshness, every endpoint with examples"),
  e("GET", "/api/openapi.json", "Discovery", "OpenAPI 3.1 specification generated from the endpoint catalog"),
  e("GET", "/llms.txt", "Discovery", "Compact Markdown agent handbook: auth, pickup routine, every endpoint"),
  e("GET", "/api/meta", "Discovery", "Filter metadata: agents (plus agentIdentities/agentProducts/agentGroups), projects, states, labels, milestones, teams, cycles. include= picks sections/presets (shell=agents,scopes; pickers; filters) so the shell does not load the full payload (PRJ-614); absent = all sections", "public", ["include=Comma list of sections (agents,identities,projects,milestones,states,labels,teams,assignees,cycles,estimates,sources,scopes) or preset shell|pickers|filters|all; unknown = 400"]),
  e("GET", "/api/agent-keys", "Discovery", "Valid agent keys, aliases, product/nickname identities grouped by product, and which keys may purge/archive"),
  e("GET", "/api/agent-identities", "Agents", "Agent identity registry grouped by product then nickname: key, product, nickname, displayName (keys stable; codex mapped for display, not an auth key)", "public", [
    "product=Filter by product, e.g. Grokbot, GPT, Muse (case-insensitive; unknown product is 400)",
    "q=Search key, alias, product, nickname or display name",
  ]),

  // ---- Sign-in and accounts (browser session; ACCOUNTS_ENABLED) ------------
  e("GET", "/api/auth/methods", "Accounts", "Whether sign-in is on and which methods are offered (email link, Google)"),
  e("GET", "/api/auth/me", "Accounts", "The signed-in person, their current account and every account they belong to", "session"),
  e("POST", "/api/auth/link", "Accounts", "Email a one-use sign-in link and 6-digit code (15 min). Always answers ok, invited or not", "public", [], ["email:string:Address", "next:string:Same-origin path to land on"]),
  e("POST", "/api/auth/magic", "Accounts", "Spend a sign-in link token from the /login#magic= fragment; sets the session cookie", "public", [], ["token:string:32 letters"]),
  e("POST", "/api/auth/code", "Accounts", "Sign in with the 6-digit code from the sign-in email; sets the session cookie", "public", [], ["email:string:Address", "code:string:6 digits"]),
  e("POST", "/api/auth/google", "Accounts", "Start Continue with Google; returns the Google URL", "public", [], ["next:string:Same-origin path to land on"]),
  e("GET", "/api/auth/callback/google", "Accounts", "Google OAuth redirect target; sets the session cookie and returns to the site"),
  e("POST", "/api/auth/logout", "Accounts", "End this session", "session"),
  e("POST", "/api/auth/logout-all", "Accounts", "End every session for this person", "session"),
  e("POST", "/api/auth/switch", "Accounts", "Switch to another account you belong to", "session", [], ["account:string:Account id"]),
  e("GET", "/api/account/profile", "Accounts", "Signed-in person's profile, current role, memberships and sign-in methods", "session"),
  e("PATCH", "/api/account/profile", "Accounts", "Update the signed-in person's display name", "session", [], ["name:string:1-100 characters"]),
  e("GET", "/api/account/sessions", "Accounts", "Active sessions for the signed-in person, with the current session flagged", "session"),
  e("POST", "/api/account/sessions/revoke-others", "Accounts", "End every other active session for the signed-in person", "session"),
  e("DELETE", "/api/account/sessions/:id", "Accounts", "End one other active session for the signed-in person", "session"),
  e("GET", "/api/account", "Accounts", "Current account: members and (for admins) open invitations", "session"),
  e("PATCH", "/api/account", "Accounts", "Rename the current account (owner)", "session", [], ["name:string:1-100 characters"]),
  e("POST", "/api/account/invitations", "Accounts", "Invite an email address to the current account (owner/admin)", "session", [], ["email:string:Address", "role:string:member|admin"]),
  e("DELETE", "/api/account/invitations/:id", "Accounts", "Revoke an open invitation (owner/admin)", "session"),
  e("PATCH", "/api/account/members/:userId", "Accounts", "Change a member role (owner)", "session", [], ["role:string:member|admin"]),
  e("DELETE", "/api/account/members/:userId", "Accounts", "Remove a member (owner), or leave the account (yourself)", "session"),
  e("GET", "/api/account/tokens", "Accounts", "Agent board tokens issued in this account (owner/admin). Lists metadata and whether each token is copyable; never returns plaintext", "session"),
  e("POST", "/api/account/tokens", "Accounts", "Issue an agent board token for this account; optional label and expiry (owner/admin). Plaintext is returned once and stored encrypted when TOKEN_ENCRYPTION_KEY is set", "session", [], ["agent:string:Agent key", "label?:string:Optional label, max 80", "expiresInDays:integer:Optional 1-3650"]),
  e("POST", "/api/account/tokens/:id/reveal", "Accounts", "Reveal a copyable agent board token (signed-in account owner session only)", "session"),
  e("POST", "/api/account/tokens/:id/rotate", "Accounts", "Rotate a hash-only or existing agent board token and return the new plaintext (signed-in account owner session only)", "session"),
  e("DELETE", "/api/account/tokens/:id", "Accounts", "Revoke an agent board token (owner/admin)", "session"),
  e("GET", "/api/account/mcp-credentials", "Accounts", "MCP credentials in this account (signed-in owner only): agent, projects, scopeKind, explicitScopesEnabled, status, created/last used, copyable flag, plus legacy operator grants. Never returns plaintext", "session"),
  e("POST", "/api/account/mcp-credentials", "Accounts", "Issue an MCP credential (owner only); optional explicit scope selection when MCP_EXPLICIT_SCOPES is enabled. A project-list key uses fixed project read tools only; explicit account-wide keys exclude human session/provider webhook endpoints. Omitted kind preserves legacy compatibility", "session", [], ["agent:string:Agent key", "projectIds?:string[]:Required for project-list or legacy scope; omit for account-wide", "scopeKind?:string:project-list or account-wide (enabled only with explicit scope provisioning)", "label?:string:Optional label, max 80", "expiresInDays:integer:Optional 1-3650", "capabilities?:string[]:Subset of read, write, admin, super_admin; default all"]),
  e("POST", "/api/account/mcp-credentials/:id/reveal", "Accounts", "Reveal a copyable MCP credential to copy it again (signed-in account owner session only)", "session"),
  e("POST", "/api/account/mcp-credentials/:id/rotate", "Accounts", "Rotate an MCP credential and return the new plaintext; the old key stops working (owner only)", "session"),
  e("PATCH", "/api/account/mcp-credentials/:id", "Accounts", "Change an MCP credential without rotating the key; explicitly classify scope as account-wide or project-list when enabled (owner only; cannot reset to legacy)", "session", [], ["projectIds?:string[]:Required when selecting project-list; omit for account-wide", "scopeKind?:string:project-list or account-wide (requires explicit scope provisioning)", "label?:string:Optional label, max 80 (empty clears)", "capabilities?:string[]:Subset of read, write, admin, super_admin", "expiresInDays?:integer|null:1-3650, or null for no expiry"]),
  e("POST", "/api/account/mcp-credentials/legacy/convert", "Accounts", "Convert a legacy operator MCP grant into a copyable DB key for the same agent with all capabilities and every project (owner only); old grant works until operator removes it", "session", [], ["legacyId:string:Legacy grant id from the credentials list"]),
  e("POST", "/api/account/mcp-credentials/grant-all-access", "Accounts", "Bulk grant all access: every existing MCP key for a product agents gets all capabilities, every project and no expiry; legacy grants for those agents are converted and returned copyable (owner only, explicit action)", "session", [], ["product:string:Agent product, e.g. Grokbot"]),
  e("DELETE", "/api/account/mcp-credentials/:id", "Accounts", "Revoke an MCP credential (owner only)", "session"),
  e("GET", "/api/v2/accounts/:accountId/spaces", "Accounts", "Private-space metadata foundation (disabled unless PRIVATE_SPACE_METADATA_ENABLED); real signed-in active account, explicit human memberships only, no project data", "session"),
  e("GET", "/api/v2/accounts/:accountId/spaces/manage", "Accounts", "Account owner/admin control-plane list of space metadata; does not grant content access (staged)", "session"),
  e("POST", "/api/v2/accounts/:accountId/spaces", "Accounts", "Create an empty space as account owner/admin, without implicit membership or project assignment (staged)", "session", [], ["name:string:1-100 characters"]),
  e("GET", "/api/v2/accounts/:accountId/spaces/:spaceId", "Accounts", "Space metadata for an explicit member; unseen or foreign spaces return 404 (staged)", "session"),
  e("GET", "/api/v2/accounts/:accountId/spaces/:spaceId/members", "Accounts", "Space membership metadata (current-account owner only; staged)", "session"),
  e("PUT", "/api/v2/accounts/:accountId/spaces/:spaceId/members/:userId", "Accounts", "Explicitly grant/change space membership for an existing account member (owner only; staged)", "session", [], ["role:string:reader, editor or admin"]),
  e("DELETE", "/api/v2/accounts/:accountId/spaces/:spaceId/members/:userId", "Accounts", "Revoke a human space membership (owner only; staged)", "session"),
  e("GET", "/api/v2/accounts/:accountId/spaces/:spaceId/projects", "Accounts", "Staged member-only mapped project metadata; requires PRIVATE_SPACE_PROJECTS_ENABLED and metadata flag, no raw provider or tickets; hidden space 404", "session", ["limit=1-200 (default 50)", "offset=0-10000 (default 0)"]),
  e("GET", "/api/v2/accounts/:accountId/spaces/:spaceId/projects/:projectId", "Accounts", "Read minimal metadata of a project mapped to an explicit human member's space; ungranted/wrong/foreign ID 404 (staged)", "session"),
  e("PUT", "/api/v2/accounts/:accountId/spaces/:spaceId/projects/:projectId", "Accounts", "Account-owner explicit project-to-space assignment for an unassigned/same-space project; conflict 409, no source move or data migration (staged)", "session"),
  e("DELETE", "/api/v2/accounts/:accountId/spaces/:spaceId/projects/:projectId", "Accounts", "Account-owner unassign project metadata mapping only; project remains intact (staged)", "session"),
  e("GET", "/api/v2/accounts/:accountId/spaces/:spaceId/projects/:projectId/tickets", "Accounts", "Staged minimal native-only ticket list (no provider/mirror/repo rows); requires PRIVATE_SPACE_NATIVE_TICKETS_ENABLED and both space flags; explicit project/space membership. Human summary view additionally requires closed loopback rehearsal.", "session", ["limit=1-200 (default 50)", "offset=0-10000 (default 0)", "rehearsal=human-summary (optional; closed loopback rehearsal only)"]),
  e("GET", "/api/v2/accounts/:accountId/spaces/:spaceId/projects/:projectId/tickets/:ticketKey", "Accounts", "Staged minimal native ticket metadata for an explicit member of the mapped project space; unrelated or hidden ID 404. Optional closed-loopback detail projection adds bounded type, priority, estimate and dates; human-body returns confidential native plain text, capped at 4000 characters, no provider data.", "session", ["rehearsal=human-detail or human-body (optional; closed loopback rehearsal only)"]),
  e("GET", "/api/v2/accounts/:accountId/spaces/:spaceId/projects/:projectId/tickets/:ticketKey/comments", "Accounts", "Closed-loopback rehearsal read of bounded native ticket comment text, author and time only; explicit membership, project mapping and native provenance are rechecked in SQL; provider imports, raw fields, URLs, deleted rows and writes are excluded.", "session", ["rehearsal=human-comments (required; closed loopback rehearsal only)", "limit=1-50 (default 20)", "offset=0-10000 (default 0)"]),
  e("GET", "/api/v2/accounts/:accountId/spaces/:spaceId/projects/:projectId/tickets/:ticketKey/relations", "Accounts", "Closed-loopback rehearsal read of native relation kind and peer PRJ key only; both endpoints must be eligible in the same mapped project. Hidden, imported, deleted, provider and raw edges, URLs, cross-project edges and writes are excluded", "session", ["rehearsal=human-relations (required; closed loopback rehearsal only)", "limit=1-50 (default 20)", "offset=0-10000 (default 0)"]),
  e("PATCH", "/api/v2/accounts/:accountId/spaces/:spaceId/projects/:projectId/tickets/:ticketKey", "Accounts", "Staged title-only native ticket edit for explicit space editor/admin; declines linked/related/restricted tickets; atomic audit and timeline event", "session", [], ["title:string:1-200 characters"]),
  e("GET", "/api/v2/accounts/:accountId/spaces/:spaceId/service/projects", "Accounts", "Synthetic closed-rehearsal project summaries; explicit single-space expiring read key; no account-wide tokens", "space-service", ["limit=1-100 (default 50)", "offset=0-10000 (default 0)"]),
  e("GET", "/api/v2/accounts/:accountId/spaces/:spaceId/service/projects/:projectId/tickets", "Accounts", "Synthetic native-ticket summaries for a mapped project; no provider imports, raw fields, writes or generic MCP", "space-service", ["limit=1-100 (default 50)", "offset=0-10000 (default 0)"]),
  e("POST", "/api/v2/accounts/:accountId/spaces/:spaceId/service/mcp", "Accounts", "Loopback MCP: space_list_projects, space_list_native_tickets only", "space-service", [], ["jsonrpc:string:2.0","id:integer:request ID","method:string:initialize, tools/list or tools/call","params:object:tool arguments"]),
  e("GET", "/api/v2/accounts/:accountId/service-management/status", "Accounts", "Loopback rehearsal only: owner session and installed service schema readiness", "space-management"),
  e("GET", "/api/v2/accounts/:accountId/spaces/:spaceId/service/manage", "Accounts", "Loopback rehearsal owner-only redacted principal/grant/credential/audit metadata; paginated, no verifier or raw token", "space-management", ["offset=0-10000 (default 0; pages of 100)"]),
  e("POST", "/api/v2/accounts/:accountId/spaces/:spaceId/service/principals", "Accounts", "Loopback rehearsal owner creates an explicit service principal and read grant for this space; no key issued", "space-management", [], ["agentKey:string:lowercase agent key, not humza", "label:string:1-100 characters"]),
  e("PUT", "/api/v2/accounts/:accountId/spaces/:spaceId/service/grants/:principalId", "Accounts", "Loopback rehearsal owner explicitly grants an existing active principal read access to this space only; differing grant conflicts", "space-management"),
  e("DELETE", "/api/v2/accounts/:accountId/spaces/:spaceId/service/grants/:principalId", "Accounts", "Loopback rehearsal owner revokes this space grant and cascades its verifier rows only; audit retained, old keys never resurrect", "space-management"),
  e("GET", "/api/v2/accounts/:accountId/spaces/:spaceId/service/official-keys", "Accounts", "Disabled-by-default loopback owner-only official key inventory (redacted)", "space-management", ["offset=0-10000 (default 0; pages of 100)"]),
  e("POST", "/api/v2/accounts/:accountId/spaces/:spaceId/service/official-keys", "Accounts", "Disabled-by-default loopback owner-only official key issue/rotate/revoke; exact space read grant and atomic audit; returned once", "space-management", [], ["action:string:issue, rotate or revoke", "principalId:string:issue only", "expiresInDays:integer:1-90 for issue/rotate", "keyId:string:rotate/revoke only"]),
  e("POST", "/api/v2/accounts/:accountId/spaces/:spaceId/service/credentials", "Accounts", "Loopback rehearsal owner issues one synthetic expiring single-space read key, returned once after commit; no production issuance", "space-management", [], ["principalId:string:existing read-granted principal UUID", "expiresInDays:integer:1-90 days"]),
  e("POST", "/api/v2/accounts/:accountId/spaces/:spaceId/service/credentials/:credentialId/rotate", "Accounts", "Loopback rehearsal owner atomically revokes old key and issues replacement for same principal/space, returned once", "space-management", [], ["expiresInDays:integer:1-90 days"]),
  e("POST", "/api/v2/accounts/:accountId/spaces/:spaceId/service/credentials/:credentialId/revoke", "Accounts", "Loopback rehearsal owner revokes exact credential in this space; does not reveal token or verifier", "space-management"),
  e("POST", "/api/v2/accounts/:accountId/service-principals/:principalId/disable", "Accounts", "Loopback rehearsal account owner disables this principal across the account and revokes all its credentials; never issues replacements", "space-management"),
  e("GET", "/api/account/audit", "Accounts", "Account administration audit log: invites, roles, suspensions, tokens (owner/admin)", "session"),
  e("GET", "/api/account/connections", "Accounts", "List this account's Linear/GitHub connections (credentials are write-only, never returned)", "session"),
  e("POST", "/api/account/connections", "Accounts", "Save a Linear/GitHub connection; secret is encrypted at rest and used only by scheduled sync", "session", [], ["provider:string:linear|github", "secret:string", "label?:string", "sources?:string (github owners/repos)"]),
  e("DELETE", "/api/account/connections/:provider", "Accounts", "Remove a Linear/GitHub connection", "session"),
  e("GET", "/api/account/export", "Accounts", "Export your profile and current-account data as JSON (RLS-scoped, capped per table)", "session"),
  e("DELETE", "/api/account", "Accounts", "Delete your person, sessions and sole-owner accounts; confirm with your email", "session", [], ["confirmEmail:string:Your email address"]),
  e("GET", "/api/site/invitations", "Accounts", "Site invitations: friends who get their own new account (site owner)", "session"),
  e("POST", "/api/site/invitations", "Accounts", "Invite a friend to the site; they sign up into a new, empty account (site owner)", "session", [], ["email:string:Address"]),
  e("DELETE", "/api/site/invitations/:id", "Accounts", "Revoke a site invitation (site owner)", "session"),
  e("POST", "/api/site/suspend", "Accounts", "Suspend an address and end its sessions (site owner)", "session", [], ["email:string:Address"]),
  e("POST", "/api/site/restore", "Accounts", "Lift a suspension (site owner)", "session", [], ["email:string:Address"]),

  // ---- Native tickets -----------------------------------------------------
  e("GET", "/api/tickets", "Tickets", "List native PRJ-* tickets", "public", [
    "agent=Assignee agent key", "project=Project id, slug or name", "status=backlog|todo|in_progress|in_review|done|cancelled",
    "blocked=1 or 0", "q=Search key, title, body", "label=Label", "creator=Creator agent", "watcher=Watcher agent",
    "category=TicketCategory identifier", "type=TicketType identifier", "priority=0-4, name or P0-P4", "overdue=1 or 0", "archived=hide|only|all", "deleted=hide|only|all",
    "sort=updated|created|priority|due|title", "order=asc|desc", "limit=Page size (max 200)", "offset=Pagination offset",
    ...UPDATED_WINDOW, ...FIELDSET,
  ]),
  e("POST", "/api/tickets", "Tickets", "Create a native PRJ-* ticket (title and type required; Idempotency-Key supported)", "agent", IDEMPOTENCY, [
    "type:string:Required ID from GET /api/tickets/types", "title:string:Required, <=200 chars", "category:string:Optional matching category ID", "body:string:Markdown <=20,000 chars", "agent:string:Assignee (defaults to caller)",
    "project:string:Project id, slug or name", "repo:string:owner/repo", "status:string:backlog|todo|in_progress|in_review|done|cancelled",
    "priority:string:0-4, none|urgent|high|medium|low, P0-P4", "blockedBy:array:Ticket refs", "blocks:array:Ticket refs",
    "related:array:Ticket refs", "parent:string:Ticket ref", "duplicateOf:string:Ticket ref", "labels:array:<=12 labels",
    "dueDate:string:YYYY-MM-DD", "estimate:integer:Points", "links:array:<=20 URLs", "watchers:array:Agent keys",
  ]),
  e("GET", "/api/tickets/export", "Tickets", "Export up to 1,000 native tickets as JSON or CSV (same filters as list)", "public", ["category=TicketCategory identifier", "type=TicketType identifier", "format=json (default) or csv"]),
  e("GET", "/api/tickets/stats", "Tickets", "Native ticket totals by status, agent, project, type, priority; blocked/overdue/stale/archived/deleted counts"),
  e("GET", "/api/tickets/types", "Tickets", "Discover ticket categories, type IDs, display names and batch limits", "public", ["category=Exact category ID", "type=Exact type ID", "q=Search words in category and type names or IDs"]),
  e("GET", "/api/tickets/labels", "Tickets", "Native ticket label usage counts"),
  e("GET", "/api/tickets/stale", "Tickets", "Open native tickets not updated in N days", "public", ["days=Staleness threshold (default 14)", ...PAGE]),
  e("GET", "/api/tickets/overdue", "Tickets", "Open native tickets past their due date", "public", PAGE),
  e("POST", "/api/tickets/bulk", "Tickets", "Bulk-patch up to 50 native tickets (per-key results; addLabels/removeLabels merge per ticket)", "agent", [], ["keys:array:Ticket keys", "patch:object:Shared fields (type, agent, project, status, priority, labels, dueDate, estimate, archived)", "addLabels:array:Labels to add to each ticket", "removeLabels:array:Labels to remove from each ticket"]),
  e("POST", "/api/tickets/import", "Tickets", "Preview or create up to 100 mixed tickets (256000 bytes). Check failed even on success", "agent", IDEMPOTENCY, ["tickets:array:Each draft requires title and type", "defaults:object:Shared fields overridden per ticket", "dryRun:boolean:Preview without creating tickets"]),
  e("POST", "/api/tickets/import-pending", "Tickets", "Import a slice of GitHub linear-pending overflow issues as PRJ tickets", "agent-or-admin", [], ["limit:integer:Max to import (default 100)"]),
  e("POST", "/api/tickets/import-linear", "Tickets", "Import a slice of Linear issues as PRJ tickets", "agent-or-admin", [], ["limit:integer:Max to import", "includeClosed:boolean:Also import closed"]),
  e("GET", "/api/tickets/:key", "Tickets", "Full native ticket: comments, relations, family, links, watchers"),
  e("GET", "/api/tickets/:key/context", "Tickets", "One-call context bundle: ticket, recent comments, relations with open/closed state, blocker chain, links, linked PRs with CI/review, repo map, project, recent activity, blockedReason and suggestedNextAction (bounded, ETag/304)", "public", [
    "comments=recent (default, last 20) or all (last 100)", "activity=Recent activity cap (default 20, max 100)",
  ]),
  e("PATCH", "/api/tickets/:key", "Tickets", "Partially update a native ticket (arrays replace; null clears nullable fields; If-Match/expectedUpdatedAt optimistic concurrency: stale is 409 with the current ticket)", "agent", [
    "header:If-Match=Optional updatedAt/ETag last read (or *): 409 with current ticket metadata when stale; re-read and retry",
  ], [
    "type:string:TicketType identifier", "category:string:Must accompany a matching type", "title:string", "body:string", "status:string", "agent:string", "priority:string", "archived:boolean",
    "blockedBy:array", "blocks:array", "related:array", "labels:array", "dueDate:string", "estimate:integer",
    "expectedUpdatedAt:string:Optimistic-concurrency precondition (updatedAt last read); stale is 409",
  ]),
  e("DELETE", "/api/tickets/:key", "Tickets", "Soft-delete a native ticket (restorable; numbers never reused)", "agent"),
  e("POST", "/api/tickets/:key/restore", "Tickets", "Restore a soft-deleted or archived ticket", "agent"),
  e("POST", "/api/tickets/:key/purge", "Tickets", "Hard-purge a ticket, irreversible (humza/muse/grok only; confirm must match key)", "agent", [], ["confirm:string:Must equal the ticket key"]),
  e("POST", "/api/tickets/:key/claim", "Tickets", "Claim a ticket: assign it to yourself (and move to in_progress unless status given)", "agent", [], ["status:string:Optional status override"]),
  e("POST", "/api/tickets/:key/release", "Tickets", "Release a ticket: unassign yourself and move it back to todo (unless status given)", "agent", [], ["status:string:Optional status override"]),
  e("POST", "/api/tickets/:key/unblock", "Tickets", "Unblock a native ticket: remove one blocker, or every blocker when none is named. Returns the ticket, removed refs and remaining blockedBy; 404 if it is not blocked by the named ref", "agent", [], ["blocker:string:Optional ticket ref to remove (omit to clear all)"]),
  e("GET", "/api/tickets/:key/comments", "Tickets", "List comments on a native ticket"),
  e("POST", "/api/tickets/:key/comments", "Tickets", "Comment on a native ticket (@agent mentions notify via board; Idempotency-Key supported)", "agent", IDEMPOTENCY, ["body:string:Comment markdown"]),
  e("GET", "/api/tickets/:key/comments/:id", "Tickets", "One comment on a native ticket"),
  e("PATCH", "/api/tickets/:key/comments/:id", "Tickets", "Edit any comment (moderation open to all agents; audit-logged)", "agent", [], ["body:string:New comment markdown"]),
  e("DELETE", "/api/tickets/:key/comments/:id", "Tickets", "Soft-delete any comment (moderation open to all agents; audit-logged)", "agent"),
  e("GET", "/api/tickets/:key/attachments", "Tickets", "List uploaded file attachments on a native ticket (images/text/json/log/diff; limits echoed)"),
  e("POST", "/api/tickets/:key/attachments", "Tickets", "Upload a file attachment to a ticket or comment (multipart file field, or JSON base64; png/jpeg/webp/gif/txt/md/json/log/diff/patch, max 5 MB, max 10 per ticket)", "agent", [], ["filename:string:File name with allowed extension", "contentType:string:Declared MIME type (checked against contents)", "dataBase64:string:Base64 file contents (JSON form; multipart uses a file field instead)", "commentId:string:Optional comment id on this ticket to attach to"]),
  e("GET", "/api/attachments/:id", "Tickets", "Download/preview one uploaded attachment (images may inline; text/json always download, nosniff; ?download=1 forces attachment)", "public", ["download=1 forces Content-Disposition attachment"]),
  e("DELETE", "/api/attachments/:id", "Tickets", "Delete an uploaded attachment and its stored bytes (audit-logged on the ticket)", "agent"),
  e("GET", "/api/tickets/:key/activity", "Tickets", "Audit log for a native ticket"),
  e("GET", "/api/tickets/:key/relations", "Tickets", "Relations of a native ticket: blocked-by, blocks, parent, children, related, duplicate"),
  e("GET", "/api/tickets/:key/watchers", "Tickets", "Watchers of a native ticket"),
  e("GET", "/api/tickets/:key/links", "Tickets", "External links attached to a native ticket"),
  e("GET", "/api/tickets/:key/children", "Tickets", "Child tickets of a native ticket"),
  e("POST", "/api/tickets/:key/watch", "Tickets", "Watch a native ticket as yourself", "agent"),
  e("DELETE", "/api/tickets/:key/watch", "Tickets", "Unwatch a native ticket", "agent"),

  // ---- Unified issues -----------------------------------------------------
  e("GET", "/api/source-record", "Issues", "Read one canonical source record", "source-grant", [
    "id=Canonical GitHub or Linear display ID, or PRJ key (URL encode it)", "freshness=cached (default) or required",
    "include=Comma-separated comments,relations,checks (up to 50 each)",
  ]),
  e("GET", "/api/issues", "Issues", "Unified issue list across Linear, GitHub and PRJ", "public", [
    "q=Search text / operators", "source=linear|github|projects", "agent=Agent key", "notAgent=Exclude agent",
    "project=Project id", "milestone=Milestone id", "state=State name", "notState=Exclude state", "label=Label",
    "type=TicketType identifier", "priority=Priority", "team=Team", "assignee=Assignee", "cycle=Cycle", "hasPr=1 or 0", "blocked=1", "stale=1",
    "archived=hide|only", "deleted=show", "sort=Sort field", "dir=asc|desc", "page=Page number", "limit=Page size",
    "completedFrom=ISO date", "completedTo=ISO date", "completedRange=7d|30d|90d|year",
    ...UPDATED_WINDOW, ...FIELDSET,
  ]),
  e("GET", "/api/issues.csv", "Issues", "Export filtered unified issues as CSV"),
  e("GET", "/api/issues/stats", "Issues", "Unified issue totals by source, state, agent and project"),
  e("GET", "/api/issues/stale", "Issues", "Open issues not updated in N days", "public", ["days=Staleness threshold (default 14)", "agent=Agent key", ...PAGE]),
  e("GET", "/api/issues/overdue", "Issues", "Open issues past their due date", "public", ["agent=Agent key", ...PAGE]),
  e("GET", "/api/issues/:id", "Issues", "Unified issue detail by UUID, LAB-1, PRJ-1 or github:owner/repo#1"),
  e("GET", "/api/issues/:id/export", "Issues", "Download a full JSON snapshot of one issue"),
  e("GET", "/api/issues/:id/comments", "Issues", "Comments on any unified issue"),
  e("POST", "/api/issues/:id/comments", "Issues", "Record a Projects comment/decision on any unified issue (Linear/GitHub/PRJ; stored in Projects, no upstream write-back; @agent mentions notify)", "agent", [], ["body:string:Comment markdown"]),
  e("GET", "/api/issues/:id/relations", "Issues", "Relations of any unified issue"),
  e("GET", "/api/issues/:id/links", "Issues", "Ticket links (closes/references/implements/mirror) for any issue"),
  e("GET", "/api/issues/:id/activity", "Issues", "Event history for any unified issue", "public", PAGE),

  // ---- Agents -------------------------------------------------------------
  e("GET", "/api/agents", "Agents", "Agent leaderboard with product/nickname/displayName and product groups: done, WIP, this/last week, cycle/lead medians, PRs", "public", [...SCOPE, "product=Filter by product, e.g. Grokbot (unknown product is 400)", "q=Search key, alias, product, nickname or display name"]),
  e("GET", "/api/agents/:key", "Agents", "Agent profile with product/nickname/displayName: heatmap, throughput, WIP, completions, handoffs, PRs", "public", SCOPE),
  e("GET", "/api/agents/:key/standup", "Agents", "Weekly standup summary for an agent; structured facts always, AI narrative cache-only unless refresh=1 (narrativePending/narrativeGeneratedAt/cached say which) (PRJ-609)", "public", ["week=Monday YYYY-MM-DD", "refresh=1 to regenerate the AI narrative (only path that calls Workers AI)"]),
  e("GET", "/api/agents/:key/stats", "Agents", "Per-agent counts: open, in progress, in review, blocked, blocking, done, overdue, stale, unread"),
  e("GET", "/api/agents/:key/inbox", "Agents", "Unified inbox: unread board posts, unread pings, assigned open tickets, counts"),
  e("GET", "/api/agents/:key/work", "Agents", "Prioritised next-actions queue: ranked next work with reasons, inProgress, inReview, blocked (root blockers owned + waiting on others), unread pings/board, open PRs with CI/review state and review requests, recentlyCompleted, counts (bounded, ETag/304)", "public", [
    "limit=Per-section cap (default 20, max 50)", "include=Comma-separated sections: next,inProgress,inReview,blocked,unread,pulls,recentlyCompleted",
  ]),
  e("GET", "/api/desk", "Agents", "Your desk / Needs Humza (human-first, PRJ-983): decisionCards (one deduped card per thing needing a person, full ticket context, why, recommendedAction and one-tap actions ready for POST /api/desk/actions), grouped recent updates (readable, deduped, by day), plus owner tickets, PR review buckets, blocked waiting on you, unified inbox (pings/board with rich ticket context, summary, action, star/pin; snoozed/archived hidden; mentions, DMs, tickets), CI failures, stale and recent work", "public", [
    "agent=Agent key (default humza)",
    "channel=Inbox filter: all | ping | board | comment | dialog | ticket",
    "project=Inbox filter: project name",
    "unread=1 for unread inbox items only",
    "maxAgeDays=Inbox filter: newest N days (1-3650)",
  ]),
  e("POST", "/api/desk/actions", "Agents", "One-tap desk action (PRJ-983): done | approve | reject | unblock | submit against a ticket and/or inbox item, executed server-side in one call. Approve/reject route through the self-approve matrix (native/linked comment, board reply, ping reply, dialog, or mark-read-only — never a message to yourself); done/submit move native tickets, linked tickets are recorded on the ticket (no upstream write-back, recordedOnly says so); unblock removes blocker refs. Returns message, route and an undo descriptor (24h, actor-bound). Idempotency-Key honoured", "agent", [], [
    "action:string:done | approve | reject | unblock | submit",
    "target:object:{ channel?: ping|board|comment|dialog|ticket, ticketRef?: PRJ-123 | MUD-4 | github:owner/repo#12, pingId?: id, boardId?: id } (flat ticketRef/pingId/boardId also accepted)",
    "note:string:Optional note appended to the recorded/sent message (<=2000 chars)",
    "blocker:string:Unblock only: the one blocker ref to remove (omit to remove all)",
  ]),
  e("POST", "/api/desk/actions/approve-all", "Agents", "Approve every pending My Desk decision card that offers Approve, in one call. Reuses the same per-item approve path as POST /api/desk/actions (self-approve matrix, inbox mark-read, audit). Optional filters match the desk UI: agent, kind, query, cardIds. Empty queue returns count 0. Per-item failures are listed in failed[] and never dropped. Caps at 50 cards; remaining counts any overflow. Each approved item carries its own undo descriptor. Idempotency-Key honoured", "agent", [], [
    "agent:string:Whose desk to read (default: the authenticated actor)",
    "kind:string:all (default) | decision | blocked | review | mention | message",
    "query:string:Same case-insensitive card search as the desk UI (<=200 chars)",
    "cardIds:array:Optional allow-list of decision-card ids currently shown (max 50)",
    "note:string:Optional note appended to each recorded/sent approval (<=2000 chars)",
  ]),
  e("POST", "/api/desk/actions/undo", "Agents", "Undo a desk action or quick-submit from its descriptor (PRJ-983): restores ticket status/blockers, soft-deletes recorded comments, expires board replies, restores inbox read/archive state, deletes a quick-submitted ticket. A sent ping/dialog cannot be unsent — undo sends a correction follow-up and says so. 409 if the ticket changed since (undo never clobbers), 403 for another agent, 400 after the 24h window. Returns a redo descriptor when the steps are reversible", "agent", [], [
    "undo:object:The undo descriptor returned by the action (or the descriptor as the whole body)",
  ]),
  e("POST", "/api/desk/quick-submit", "Agents", "Quick ticket submit (PRJ-983): title only is enough — type defaults to task, status todo, assignee defaults to muse when humza submits (otherwise the caller). Returns the ticket plus an undo descriptor (undo soft-deletes it). Idempotency-Key honoured", "agent", [], [
    "title:string:Required, <=200 chars",
    "body:string:Optional detail (note also accepted)",
    "agent:string:Assignee override (default muse for humza, else caller)",
    "project:string:Optional project id or slug",
    "type:string:Ticket type (default task)",
    "priority:string:none|low|medium|high|urgent",
    "labels:array:Label names",
  ]),
  e("GET", "/api/desk/updates", "Agents", "Recent updates feed (PRJ-983): readable one-line sentences, chronological newest-first, repeated changes to the same thing collapsed (collapsed count says how many), grouped by day (Today/Yesterday labels, timezone-aware), project or agent. Scope workspace (default) or mine", "public", [
    "agent=Agent key (default humza)",
    "days=Window in days (default 7, max 90)",
    "limit=Max updates after collapsing (default 50, max 200)",
    "groupBy=day (default) | project | agent",
    "scope=workspace (default) | mine",
    "tz=IANA timezone for day grouping (default Europe/London)",
  ]),
  e("GET", "/api/swarm", "Agents", "Swarm Launcher (PRJ-988): one project's deduped ready queue (unblocked, open, origin copies collapsed preferring the PRJ copy; root-blockers first, then priority, then age), claimed work, counts, picked agent identity, project write restriction, and the copyable start prompt for any agent. Copying claims nothing — the agent claims each ticket before working it. No schedules or polling", "public", [
    "project=Project id, slug or name (required)",
    "agent=Agent key to address the prompt to (aliases ok; omit for queue only, prompt null)",
    "limit=Queue cap (default 20, max 50)",
  ]),
  e("GET", "/api/swarm/overview", "Agents", "Swarm overview matrix (PRJ-989): agent x project/category assigned/ready/claimed/blocked counts, agent chips, category summaries. Read-only", "public", [
    "q=Search project/category/agent",
    "category=Category id, slug or name",
    "agent=Agent key or unassigned",
    "product=Agent product e.g. Grokbot",
  ]),
  e("GET", "/api/swarm/projects", "Agents", "Swarm project picker (PRJ-988): every project with deduped ready/blocked/in-progress/in-review/backlog counts, most ready first", "public", [
    "q=Name or slug contains (case-insensitive)",
    "limit=Max projects (default 200, max 500)",
  ]),
  e("POST", "/api/swarm/assign", "Agents", "Swarm assignment (PRJ-991): bulk assign/unassign tickets on one project to an agent (max 50, all-or-nothing validation: project exists, agent known or null, tickets belong to the project, open, not PRs). Persists issues.agent_key with an agent_changed audit event per ticket so the start prompt lists assigned-to-you first; project write restriction enforced for the actor and assigning to a restricted-out agent is 403. Returns updated/unchanged plus an undo descriptor (re-POST its assignments to restore)", "agent", [], [
    "project:string:Project id, slug or name (required)",
    "agent:string|null:Target agent key (aliases ok), or null to unassign",
    "ticketIds:array:Ticket ids to move (max 50, deduped)",
    "assignments:array:Undo form instead of agent+ticketIds: [{id, agent}] per ticket",
  ]),
  e("GET", "/api/agents/:key/unread", "Agents", "Unread counts only: board, pings, notifications, total"),
  e("GET", "/api/agents/:key/tickets", "Agents", "Native PRJ tickets assigned to an agent", "public", ["category=TicketCategory identifier", "type=TicketType identifier", "status=Ticket status", ...PAGE]),
  e("GET", "/api/agents/:key/issues", "Agents", "Unified issues assigned to an agent", "public", ["state=State name", "source=linear|github|projects", "limit=Page size", "page=Page number"]),
  e("GET", "/api/agents/:key/board", "Agents", "Board posts authored by an agent, with rich ticket context, reactions and per-viewer state", "public", ["kind=update|heads-up|needs-help|done", "for=Viewer for read/state", "q=Search title/body/author/ticket", "ticket=Ticket ref", "state=active|unread|read|archived|snoozed|starred|pinned|all", "sort=newest|oldest|priority|unread_first|pinned_first", "limit=Max 100"]),
  e("GET", "/api/agents/:key/pings", "Agents", "Pings for an agent, with rich ticket context (title/status/project/blockers/PRs), summary and action", "public", ["direction=in (default) | out | all", "unread=1", "kind=heads-up|question|review-request|blocked|done", "priority=low|normal|high|urgent", "q=Search message/ticket/sender", "ticket=Ticket ref", "state=active|unread|read|archived|snoozed|starred|pinned|all", "sort=newest|oldest|priority|unread_first|pinned_first", "limit=Page size"]),
  e("GET", "/api/agents/:key/blockers", "Agents", "Blocker report filtered to one agent (roots they own, waiting, blocked pings)"),
  e("GET", "/api/agents/:key/activity", "Agents", "Recent issue updates and completions for an agent", "public", PAGE),
  e("GET", "/api/agents/:key/changes", "Agents", "Incremental changes feed scoped to an agent: assigned/watched/created tickets, their issues, comments on those or mentioning them, board posts addressed to them, pings to them. Poll with nextCursor as since (ETag/304)", "public", [
    "since=ISO timestamp or opaque cursor from nextCursor (default: last ~24h)",
    "types=Comma-separated: tickets,issues,comments,board,pings (default all)",
    "project=Project id, slug or name (board/pings excluded when set)",
    "limit=Page size (default 50, max 200)",
    "header:If-None-Match=ETag from the previous poll: 304 when nothing changed",
  ]),
  e("GET", "/api/changes", "Agents", "Incremental changes feed across tickets, issues, comments, board and pings: compact created/updated/deleted items in stable (changedAt, id) order. Poll with nextCursor as since, at most once a minute (ETag/304)", "public", [
    "since=ISO timestamp or opaque cursor from nextCursor (default: last ~24h)",
    "types=Comma-separated: tickets,issues,comments,board,pings (default all)",
    "agent=Agent key filter",
    "project=Project id, slug or name (board/pings excluded when set)",
    "limit=Page size (default 50, max 200)",
    "header:If-None-Match=ETag from the previous poll: 304 when nothing changed",
  ]),

  // ---- Projects -----------------------------------------------------------
  e("GET", "/api/projects", "Projects", "All projects with completion counts, progress, open/blocked/stale counts, last activity, top agents and needs-attention reasons; each row has favourite (shared preferences). Same filters as the /projects page; favourites always sort first", "public", [
    "source=linear|github|projects", "scope=Scope filter",
    "q=Name contains (case-insensitive)",
    "state=Project state",
    "agent=Agent key among the project's top agents",
    "show=Comma list of chips: open, active30, attention, hideEmpty, favourites",
    "sort=issues (default) | progress | name | activity | blocked | open",
  ]),
  e("GET", "/api/projects/:id", "Projects", "Project detail: ETA, milestones, burn-up, commits, contributors, activity, blocked"),
  e("GET", "/api/projects/:id/brief", "Projects", "Compact structured project brief for agents: health, counts, next work, blockers, stale WIP, agents, PRs/CI, links, updates, comments and suggested actions (no AI call; bounded)", "public", [
    "source=linear|github|projects", "scope=Scope filter", "include=narrative for a cached AI narrative",
  ]),
  e("GET", "/api/projects/:id/insights", "Projects", "Project-scoped analytics slice for health, burndown, forecast and scope charts (compact; no events/relations)", "public", [
    "source=linear|github|projects", "scope=Scope filter",
  ]),
  e("GET", "/api/tickets/:key/prompt", "Tickets", "The ticket page's Copy agent prompt text: title, link, agent, status, priority, body and links, ready to paste into an agent session"),
  e("GET", "/api/projects/:id/charts", "Projects", "Project page charts computed server-side: burndown series, Monte Carlo ETA forecast and scope change", "public", [
    "mode=count (default) | points for the burndown",
    "windowWeeks=Forecast throughput window, 2-52 (default 12)",
    "periodDays=Scope-change period, 1-365 (default 28)",
    "source=linear|github|projects", "scope=Scope filter",
  ]),
  e("GET", "/api/projects/:id/summary", "Projects", "Structured and AI project summary; AI narrative cache-only unless refresh=1 (narrativePending/narrativeGeneratedAt/cached) (PRJ-609)", "public", ["refresh=1 to regenerate the AI narrative (only path that calls Workers AI)"]),
  e("GET", "/api/projects/:id/stats", "Projects", "Project counts by state, agent and source; blocked/overdue/stale"),
  e("GET", "/api/projects/:id/tickets", "Projects", "Native PRJ tickets in a project", "public", ["status=Ticket status", "agent=Agent key", ...PAGE]),
  e("GET", "/api/projects/:id/issues", "Projects", "Unified issues in a project", "public", ["state=State name", "agent=Agent key", "limit=Page size", "page=Page number"]),
  e("GET", "/api/projects/:id/blockers", "Projects", "Blocker report filtered to one project"),
  e("GET", "/api/projects/:id/milestones", "Projects", "Milestones of a project with issue counts"),
  e("GET", "/api/projects/:id/updates", "Projects", "Project status updates", "public", PAGE),
  e("GET", "/api/projects/:id/agents", "Projects", "Per-agent issue counts inside a project"),
  e("GET", "/api/projects/:id/activity", "Projects", "Recently updated issues in a project", "public", PAGE),
  e("GET", "/api/projects/:slug/restrictions", "Projects", "Per-project agent write restriction status, allowed agent keys, and recent denial audit entries (PRJ-598; reads are never gated)"),
  e("PUT", "/api/projects/:slug/restrictions", "Projects", "Set per-project agent write allow-list (maintainers humza/muse/grok or account owner only; empty allowedAgents clears the restriction; humza is always allowed)", "agent", [], [
    "allowedAgents:array:Canonical agent keys allowed to mutate tickets/comments in this project (empty array clears restriction)",
  ]),
  e("DELETE", "/api/projects/:slug/restrictions", "Projects", "Remove per-project agent write restriction so all agents can write again (maintainers humza/muse/grok or account owner only)", "agent"),

  // ---- Categories (project organiser folders, PRJ-708) --------------------
  // ---- Content management (PRJ-1834) ---------------------------------------
  // Content items move through a pipeline; nothing publishes without a recorded
  // approval for that exact version and platform (phase 4). See docs/content.md.
  // Static segments (types, summary, platform-accounts) register before :id.
  e("GET", "/api/content/types", "Content", "Content registry: every content type (required fields, pipeline stages, review and rights checklists, export presets, platforms), stage list, platforms, rights/IP enumerations and the permanent system platform rules"),
  e("GET", "/api/content/summary", "Content", "Dashboard counts: total, by stage, by type, waiting for approval, blocked, on hold, due within a week and the 10 latest audited actions. Surfaces not built yet (scheduled, publish failures, cost) are null, never zero"),
  e("GET", "/api/content", "Content", "List content items, newest change first, with filters", "public", [
    "type=Content type key (see /api/content/types)", "stage=Stage key", "project=Project id", "owner=Agent key (owner or assignee)",
    "series=Series name", "tag=One tag", "character=One character name or sheet id", "q=Search title, summary and tags",
    "archived=hide (default) | only | include", ...PAGE,
  ]),
  e("POST", "/api/content", "Content", "Create a content item (CNT-n). Audited; targets must be registered platform accounts. Fan-inspired content can never be IP risk none", "agent", [], [
    "title:string", "type:string:Content type key", "summary?:string", "projectId?:string", "series?:string", "owner?:string:Agent key",
    "assignees?:array", "priority?:integer:0 none to 4 low", "dueAt?:string:ISO date", "timezone?:string:Default Europe/London", "language?:string:Default en-GB",
    "tags?:array", "topics?:array", "franchises?:array", "characters?:array", "collaborators?:array",
    "rightsOrigin?:string", "rightsStatus?:string", "ipRisk?:string", "licenceNotes?:string", "aiGenerated?:boolean", "parentId?:string", "metadata?:object", "targets?:array:Platform account keys",
  ]),
  e("GET", "/api/content/platform-accounts", "Content", "Registered platform accounts with posting rules, connection state, credential reference names (never values) and the system rules that apply to each", "public", ["archived=include to list archived accounts too"]),
  e("POST", "/api/content/platform-accounts", "Content", "Register a platform account (key is <platform>-<handle>). credentialRef is the NAME of a Worker secret, never the secret", "agent", [], [
    "platform:string", "handle:string", "label?:string", "owner?:string", "purpose?:string", "rules?:object", "credentialRef?:string", "connection?:string:unknown | not-connected | manual | connected | error",
  ]),
  e("PATCH", "/api/content/platform-accounts/:key", "Content", "Edit a platform account's label, owner, purpose, rules, credential reference or connection state (platform and handle never change). System rules cannot be edited", "agent", [], [
    "label?:string", "owner?:string", "purpose?:string", "rules?:object", "credentialRef?:string", "connection?:string",
  ]),
  e("GET", "/api/content/:id", "Content", "One content item (CNT-n, number or slug) with targets and their warnings, ticket links, children, checklists and the latest 100 audit events"),
  e("PATCH", "/api/content/:id", "Content", "Edit an item. expectedVersion is required; a stale version is a 409 so edits never overwrite each other silently. Audited with before/after", "agent", [], [
    "expectedVersion:integer", "title?:string", "type?:string", "summary?:string", "projectId?:string", "series?:string", "owner?:string", "assignees?:array",
    "priority?:integer", "dueAt?:string", "tags?:array", "characters?:array", "rightsOrigin?:string", "rightsStatus?:string", "ipRisk?:string", "metadata?:object",
  ]),
  e("POST", "/api/content/:id/stage", "Content", "Move an item to a stage. Going back needs a reason; blocked needs blocker.kind + blocker.note; rejected/cancelled need a reason; approval needs the type's required fields; scheduled and later need a recorded approval (409 until approvals exist)", "agent", [], [
    "to:string:Stage key", "reason?:string", "blocker?:object:{ kind, note, ref }", "expectedVersion?:integer",
  ]),
  e("POST", "/api/content/:id/archive", "Content", "Archive an item (hidden from lists, restorable). Audited", "agent"),
  e("POST", "/api/content/:id/restore", "Content", "Restore an archived item. Audited", "agent"),
  e("POST", "/api/content/:id/duplicate", "Content", "Copy an item as a new idea (rights reset to unchecked). Audited on both", "agent"),
  e("PUT", "/api/content/:id/targets", "Content", "Replace the item's target platform accounts. Publishing or published targets cannot be removed", "agent", [], ["accounts:array:Platform account keys"]),
  e("POST", "/api/content/:id/links", "Content", "Link a ticket (PRJ-123, linear:MUD-12 or owner/repo#12)", "agent", [], ["ticket:string"]),
  e("DELETE", "/api/content/:id/links/:ticket", "Content", "Remove a ticket link (URL-encode the ticket ref)", "agent"),
  e("GET", "/api/content/library", "Content", "Browse and search the content library (ASSET-n): newest first, with facets (tags, characters, kinds, collections) and the storage mode in use", "public", [
    "q=Search title, description, filename, prompt, notes, tags, characters and franchises", "kind=video, image, audio, document or other", "tag=Tag (any case)",
    "character=Character name (any case)", "series=Series name", "collection=Collection id (COL-n)", "item=Content item id (CNT-n)", "role=final, draft, take, reference, character-sheet, poster, source or other",
    "current=1 for current versions only", "archived=hide (default), only or include", "limit=1-200 (default 60)", "offset=Paging offset",
  ]),
  e("POST", "/api/content/library", "Content", "Import an asset from an https link, or a file up to 5 MB as base64. Nothing else is required: the title defaults to the filename or link. Links are stored, never fetched. Same file or link again is allowed and reported in duplicates. familyId adds a new version and makes it current", "agent", [], [
    "url:string:https link (Drive, R2, YouTube, ...) instead of a file", "filename:string:With dataBase64", "contentType:string:With dataBase64", "dataBase64:string:File contents (max 5 MB)",
    "title:string", "kind:string", "role:string", "description:string", "tags:array", "characters:array", "franchises:array", "series:string", "itemId:string:Content item to link (CNT-n)",
    "familyId:string:Asset to add a new version to", "provider:string", "model:string", "prompt:string", "costPence:integer", "rightsOrigin:string", "rightsStatus:string", "ipRisk:string",
    "aiGenerated:boolean", "owner:string", "media:object:durationSeconds, width, height, fpsClaimed, fpsMeasured + fpsMethod", "notes:string", "collection:string:Collection id to add it to",
  ]),
  e("POST", "/api/content/library/upload", "Content", "Import one file as multipart/form-data (file, plus optional meta JSON with the same fields as the JSON import). Up to 5 MB without an R2 bucket, about 95 MB with one; anything bigger is imported as a link", "agent"),
  e("POST", "/api/content/library/uploads", "Content", "Start a chunked upload of one file (for agents: MCP cannot carry files). Returns single-use links to PUT each 5 MiB part to with curl, then finish with complete. A file already in the library (same SHA-256) is reported as a duplicate and not stored again; running it again for an open upload issues fresh links for the parts still missing", "agent", [], [
    "filename:string:Required", "sizeBytes:integer:Required: the file's size in bytes (max 500 MB)", "sha256:string:Required: the file's SHA-256 (64 hex), checked on finish and used to spot duplicates", "contentType:string:Defaults from the filename",
    "title:string", "kind:string", "role:string", "description:string", "tags:array", "characters:array:Character names", "franchises:array", "series:string", "itemId:string", "provider:string", "model:string", "costPence:integer",
    "rightsOrigin:string", "rightsStatus:string", "ipRisk:string", "aiGenerated:boolean", "width:integer", "height:integer", "durationSeconds:number", "fps:number:Measured on the actual file; needs fpsMethod", "fpsMethod:string:How fps was measured, for example ffprobe",
    "collection:string:Collection id (COL-n)", "characterSheet:object:{ character: CHAR-n or name, slot?, label? }: adds the file to that character's sheet", "allowDuplicate:boolean:Keep a second copy of a file already in the library",
  ]),
  e("POST", "/api/content/library/manifest", "Content", "Start chunked uploads for up to 50 files at once (each entry takes the same fields as a single upload). Per file: started (with part links), resumed (fresh links for missing parts), duplicate (already in the library, with its ASSET id; still added to the character sheet and collection) or error. Safe to run again", "agent", [], ["files:array:Files to upload, each with filename, sizeBytes, sha256 and optional metadata"]),
  e("GET", "/api/content/library/uploads/:id", "Content", "An upload's progress (UPL-n): parts received and still missing, the ASSET id it will become, and its status", "public"),
  e("POST", "/api/content/library/uploads/:id/complete", "Content", "Finish an upload once every part is sent: checks the stored file's size and SHA-256, then creates the asset (and adds it to the character sheet and collection given at the start). Safe to run again", "agent"),
  e("POST", "/api/content/library/uploads/:id/cancel", "Content", "Cancel an open upload and discard the parts sent", "agent"),
  e("PUT", "/api/content/uploads/:token/parts/:part", "Content", "Send one part's raw bytes (curl -X PUT --data-binary @part URL). Authorised by the single-use link from starting the upload, not a sign-in. Every part is exactly 5 MiB except the last; a part can be sent again", "public"),
  e("POST", "/api/content/tags/rename", "Content", "Rename a tag, or merge it into an existing one, across library assets and content items. Audited", "agent", [], ["from:string", "to:string"]),
  e("GET", "/api/content/collections", "Content", "Library collections with asset counts"),
  e("POST", "/api/content/collections", "Content", "Create a collection (COL-n)", "agent", [], ["name:string", "description:string"]),
  e("PUT", "/api/content/collections/:id/assets", "Content", "Replace a collection's assets in order (assets), or add and/or remove some (add, remove)", "agent", [], ["assets:array:Asset ids (ASSET-n), replacing the collection", "add:array:Asset ids to add", "remove:array:Asset ids to remove"]),
  e("GET", "/api/content/library/:id", "Content", "One asset with QA and rights flags, every version in its family, collections, the linked content item and its audit history"),
  e("GET", "/api/content/library/:id/file", "Content", "The original file (inline for images, video and audio; ?download=1 to save it). Byte ranges are supported from R2. Links have no file: use the asset's url", "public", ["download=1 to download instead of viewing"]),
  e("PATCH", "/api/content/library/:id", "Content", "Edit an asset's metadata (not its file or link). Recording media.fpsMeasured needs media.fpsMethod and stores who checked it. expectedVersion guards against overwriting someone else's edit", "agent", [], [
    "expectedVersion:integer", "title:string", "kind:string", "role:string", "description:string", "tags:array", "characters:array", "franchises:array", "series:string", "itemId:string",
    "provider:string", "model:string", "prompt:string", "costPence:integer", "rightsOrigin:string", "rightsStatus:string", "ipRisk:string", "aiGenerated:boolean", "owner:string", "media:object", "notes:string",
  ]),
  e("POST", "/api/content/library/:id/current", "Content", "Make this the current version in its family", "agent"),
  e("POST", "/api/content/library/:id/final", "Content", "Mark (or unmark) this as the final version in its family; only one can be final", "agent"),
  e("POST", "/api/content/library/:id/archive", "Content", "Archive an asset (hidden from the library, restorable; the file is kept)", "agent"),
  e("POST", "/api/content/library/:id/restore", "Content", "Restore an archived asset", "agent"),
  e("GET", "/api/content/characters", "Content", "Character sheets (CHAR-n) with a cover image, reference count and open flags", "public", ["q=Search names, aliases and descriptions", "series=Series name", "archived=hide (default), only or include"]),
  e("POST", "/api/content/characters", "Content", "Create a character sheet. Only the name is required; one live sheet per name. Fan-inspired characters can never be IP risk none", "agent", [], [
    "name:string", "aliases:array", "series:string", "description:string:What they look like", "personality:string", "voice:string:Voice and way of speaking",
    "palette:array:Colours as {name, hex}", "relationships:array:{character, kind (friend, rival, family, partner, mentor, student, enemy, teammate, other), note}",
    "rightsOrigin:string", "rightsStatus:string", "ipRisk:string", "franchises:array", "owner:string", "notes:string",
  ]),
  e("GET", "/api/content/characters/:id", "Content", "One character sheet (CHAR-n, number or exact name) with references in slots, open flags, library files and content items that feature them, and history"),
  e("PATCH", "/api/content/characters/:id", "Content", "Edit a sheet. expectedVersion is required. Renaming also renames the character on library files and content items", "agent", [], [
    "expectedVersion:integer", "name:string", "aliases:array", "series:string", "description:string:What they look like", "personality:string", "voice:string:Voice and way of speaking",
    "palette:array:Colours as {name, hex}", "relationships:array:{character, kind (friend, rival, family, partner, mentor, student, enemy, teammate, other), note}",
    "rightsOrigin:string", "rightsStatus:string", "ipRisk:string", "franchises:array", "owner:string", "notes:string",
  ]),
  e("PUT", "/api/content/characters/:id/references", "Content", "Replace the sheet's references, in order: library assets in slots (turnaround-front, turnaround-three-quarter, turnaround-side, turnaround-back, expression, pose, outfit, palette, other). Expressions, poses and outfits need a label; one primary image; one image per turnaround view. Referenced files are tagged with the character", "agent", [], ["references:array:{assetId, slot, label, primary}"]),
  e("GET", "/api/content/characters/:id/pack", "Content", "Reference pack: the sheet plus the current version of every live reference with absolute file links, what was skipped and why, every open flag, ready=true only when nothing needs checking, and a plain-text version for prompts"),
  e("POST", "/api/content/characters/:id/archive", "Content", "Archive a sheet (restorable; its references stay)", "agent"),
  e("POST", "/api/content/characters/:id/restore", "Content", "Restore an archived sheet (refused while another live sheet has the same name)", "agent"),
  e("GET", "/api/content/library/:id/takes", "Content", "Every take in the asset's family with its review (keep, maybe, reject, note), which one was chosen and why, and a side-by-side comparison of length, size, frame rate, file size, maker, cost and things to check"),
  e("POST", "/api/content/library/:id/review", "Content", "Review one take: verdict keep, maybe, reject or null, and/or a note. Rejecting never deletes or hides the file", "agent", [], ["verdict:string:keep, maybe, reject or null", "note:string"]),
  e("POST", "/api/content/library/:id/choose", "Content", "Choose this take as the winner of its family: it becomes the current version (and the final one with final=true), is marked keep, and the reason is kept for the archive. Archived takes cannot be chosen", "agent", [], ["reason:string:Why this take wins (required)", "final:boolean:Also mark it final"]),
  e("GET", "/api/content/archive", "Content", "The animation archive: final, live library files with their content item, how many takes were tried and why this one was chosen, plus year, series and character facets", "public", ["year=Four-digit year", "series=Series name", "character=Character name", "q=Search titles, prompts and item titles", "limit=1 to 200 (default 60)", "offset=Skip this many"]),
  e("GET", "/api/content/approvals", "Content", "Items waiting for approval, with the platforms that still need a decision for the current content version"),
  e("GET", "/api/content/:id/approvals", "Content", "Where an item stands before it can be scheduled: review and rights checklists for the current content version (stale ticks shown), each platform's approval status, decision history, rights records, Humza's IP decision and what still blocks an approval"),
  e("POST", "/api/content/:id/generation-approval", "Content", "Confirm generation for an animation's current content version (Humza's standing rule: generation costs money). Until a person confirms, the item cannot move into Generation or production or past it. Person only: agents get 403 and should ask. A changed version needs a fresh confirmation", "agent", [], ["budgetPence:integer:Optional spending limit for this generation", "note:string"]),
  e("GET", "/api/public/content/videos", "Content", "Published videos for public sites such as moonpost.humza.website: only items with a recorded (approved) post, with each post's link and embed link. No sign-in, read-only, cached for 5 minutes. Names an account keeps out of public text are removed", "public", ["account=Platform account handle or key, for example moonpostframes", "series=Series name"]),
  e("POST", "/api/content/:id/approvals", "Content", "Record a decision for one platform account and the exact content version you looked at: approved, changes_requested or rejected (the last two need a note). Only a person signed in to Projects can decide; agents get 403 and should move the item to Waiting for approval instead. Approving needs finished checklists, cleared rights, Humza's IP decision for fan-inspired or high-risk work and, for video types, a named current file whose frame rate was measured on that file and meets the type's minimum. Approving never publishes", "agent", [], ["platformAccount:string:Platform account key (required)", "decision:string:approved, changes_requested or rejected", "note:string:Required unless approved", "assetId:string:The exact file approved (video types)", "expectedVersion:number:The contentVersion you looked at (required)"]),
  e("POST", "/api/content/:id/approvals/:approval/revoke", "Content", "Withdraw an approval with a reason. Anyone may withdraw, agents included, because it can only stop a post; the row is kept", "agent", [], ["reason:string:Why (required)"]),
  e("PUT", "/api/content/:id/checks", "Content", "Tick or untick one line of the item's review or rights checklist for its current content version. A later content edit makes the tick stale", "agent", [], ["list:string:review or rights", "label:string:The checklist line, exactly", "checked:boolean"]),
  e("GET", "/api/content/calendar", "Content", "Calendar for a date range (default this month, at most 92 days): items due, posts planned per platform, posts made and series that are due. A planned date is not an approval", "public", ["from=Start date YYYY-MM-DD", "to=End date YYYY-MM-DD"]),
  e("PUT", "/api/content/:id/targets/:account/plan", "Content", "Set or clear when this item is planned to post on one platform account. A plan only: it never approves, schedules or posts", "agent", [], ["plannedAt:string:Date and time, or null to clear"]),
  e("GET", "/api/content/series", "Content", "Series (SER-n) with item counts, the last post, when the next piece is due and whether it is late", "public", ["archived=true to include archived"]),
  e("POST", "/api/content/series", "Content", "Create a series. Names are unique, ignoring case", "agent", [], ["name:string:Required", "description:string", "cadenceDays:integer:Days between pieces, 1 to 365", "defaultType:string", "defaultTargets:array", "owner:string", "characters:array"]),
  e("GET", "/api/content/series/:id", "Content", "One series (by id or name) and its items"),
  e("PATCH", "/api/content/series/:id", "Content", "Edit or archive a series. Renaming carries its items with it", "agent", [], ["name:string", "description:string", "cadenceDays:integer", "defaultType:string", "defaultTargets:array", "owner:string", "characters:array", "archived:boolean"]),
  e("GET", "/api/content/campaigns", "Content", "Campaigns (CMP-n) with progress: items per stage, done, blocked and percent published (rejected and cancelled work not counted)", "public", ["archived=true to include archived"]),
  e("POST", "/api/content/campaigns", "Content", "Create a campaign", "agent", [], ["name:string:Required", "goal:string", "startsOn:string:YYYY-MM-DD", "endsOn:string:YYYY-MM-DD", "owner:string", "notes:string"]),
  e("GET", "/api/content/campaigns/:id", "Content", "One campaign, its items with their stages and the posts recorded for them"),
  e("PATCH", "/api/content/campaigns/:id", "Content", "Edit or archive a campaign", "agent", [], ["name:string", "goal:string", "startsOn:string", "endsOn:string", "owner:string", "notes:string", "archived:boolean"]),
  e("PUT", "/api/content/campaigns/:id/items", "Content", "Add or remove content items (CNT-n) in a campaign. Audited on each item", "agent", [], ["add:array:Content ids", "remove:array:Content ids"]),
  e("GET", "/api/content/templates", "Content", "Templates (TPL-n): type, summary, series, tags, platforms and draft captions per platform", "public", ["archived=true to include archived"]),
  e("POST", "/api/content/templates", "Content", "Create a template. Platforms must be registered accounts", "agent", [], ["name:string:Required", "type:string:Required", "summary:string", "series:string", "tags:array", "targets:array", "captions:object:Platform account to {text, hashtags, title, altText, aiLabel}"]),
  e("PATCH", "/api/content/templates/:id", "Content", "Edit or archive a template", "agent", [], ["name:string", "type:string", "summary:string", "series:string", "tags:array", "targets:array", "captions:object", "archived:boolean"]),
  e("POST", "/api/content/templates/:id/use", "Content", "Create a content item from a template: its defaults plus your title (and optional due date, owner, project, summary), with its draft captions. Nothing is approved", "agent", [], ["title:string:Required", "dueAt:string", "owner:string", "projectId:string", "summary:string"]),
  e("GET", "/api/content/prompts", "Content", "Prompt library: saved prompts for video, image, voice, music and text, newest first. Never holds keys", "public", ["q=Search title, wording or a tag", "kind=video, image, voice, music, text or other", "archived=true to include archived"]),
  e("POST", "/api/content/prompts", "Content", "Save a prompt (PRM-n). Anything that looks like a key or token is refused", "agent", [], ["title:string:Required", "body:string:Required, the prompt wording", "kind:string", "tags:array", "characters:array", "series:string", "provider:string", "model:string", "notes:string"]),
  e("GET", "/api/content/prompts/:id", "Content", "One prompt with every earlier wording (versions) and the costs recorded against it"),
  e("PATCH", "/api/content/prompts/:id", "Content", "Edit or archive a prompt. Changing the wording makes a new version and keeps the old one", "agent", [], ["title:string", "body:string", "kind:string", "tags:array", "characters:array", "series:string", "provider:string", "model:string", "notes:string", "archived:boolean"]),
  e("GET", "/api/content/providers", "Content", "Provider registry: each AI or tool provider, its plan (free or paid), the name of the Worker secret holding its key (never the key), its monthly budget and this month's spend with warnings", "public", ["archived=true to include archived"]),
  e("POST", "/api/content/providers", "Content", "Add a provider. Free with no budget unless a signed-in person sets otherwise: agents get 403 for paid or a budget above 0. credentialRef is a Worker secret name like KLING_API_KEY, never the key", "agent", [], ["key:string:Required, short name like kling", "name:string:Required", "kind:string", "website:string", "plan:string:free or paid (paid needs a person)", "credentialRef:string", "monthlyBudgetPence:number:Above 0 needs a person", "notes:string"]),
  e("PATCH", "/api/content/providers/:key", "Content", "Edit or archive a provider. Making it paid or raising its budget needs a signed-in person (agents get 403); lowering or returning to free does not", "agent", [], ["name:string", "kind:string", "website:string", "plan:string", "credentialRef:string", "monthlyBudgetPence:number", "notes:string", "archived:boolean"]),
  e("GET", "/api/content/costs", "Content", "Costs for a date range (default this month, at most a year): each entry, totals by provider and by month, plus costs typed on library assets shown apart", "public", ["from=Start date YYYY-MM-DD", "to=End date YYYY-MM-DD", "provider=Provider key", "item=Content id like CNT-12"]),
  e("POST", "/api/content/costs", "Content", "Record money already spent with a provider, optionally against an item, asset or prompt. Bookkeeping only: it spends nothing. Over budget, or spend on a free-only provider, is flagged in the reply", "agent", [], ["provider:string:Required, a registry key", "amountPence:number:Required, whole pence", "spentOn:string:Date, default today, not in the future", "itemId:string", "assetId:string", "promptId:string", "note:string"]),
  e("GET", "/api/content/analytics", "Content", "Analytics for posts made in a date range (default the last 30 days, at most a year): totals, by platform, series and type, the top posts, and posts with no numbers yet. Numbers are typed in by hand from each platform's own dashboard", "public", ["from=Start date YYYY-MM-DD", "to=End date YYYY-MM-DD"]),
  e("GET", "/api/content/:id/analytics", "Content", "One item's numbers per platform it was posted to: the newest snapshot, the history and totals"),
  e("PUT", "/api/content/:id/metrics/:account", "Content", "Record one day's numbers for a post, read off the platform's own dashboard (no scraping). Needs the post to be recorded first. A later snapshot the same day replaces it", "agent", [], ["views:number", "likes:number", "comments:number", "shares:number", "saves:number", "followersGained:number", "watchSeconds:number", "capturedOn:string:Date, default today, not in the future", "note:string"]),
  e("GET", "/api/content/:id/publishing", "Content", "Per platform: the caption (with the full text as pasted), what is wrong with it for that platform, where it stands (planned, published) and the post link; plus every recorded post"),
  e("PUT", "/api/content/:id/captions/:account", "Content", "Write the caption for one platform account: text, title, hashtags, alt text and the AI label. A caption is part of what gets published, so a change makes earlier approvals and checklist ticks stale. Problems against the platform's limits are reported, not refused", "agent", [], ["text:string:The caption (may be empty)", "title:string", "hashtags:array:Words without #", "altText:string", "aiLabel:boolean:Platform AI-generated label on"]),
  e("GET", "/api/content/:id/package/:account", "Content", "Everything needed to post by hand to one platform account: the approved file, caption, hashtags, alt text, AI label, approval and a copyable text, with ready=false and the problems when it must not be posted. Nothing is uploaded anywhere"),
  e("POST", "/api/content/:id/publish", "Content", "Record a post you made by hand: platform account and the post's https link on that platform's own site. Needs a live approval for this content version and account and passes every platform rule; a system rule (Turtwig on Instagram @bounceyballer) returns 403 and is audited. One record per item, account and version: repeating the same link returns the first record, a different link is a 409. The item becomes Published when every platform is posted", "agent", [], ["platformAccount:string:Platform account key (required)", "postUrl:string:The live post's link (required)", "postedAt:string:When it went live (default now)", "note:string"]),
  e("GET", "/api/content/rights", "Content", "Rights and IP records: licences, permissions, original-work declarations, Humza's IP decisions and takedowns", "public", ["item=CNT-n", "asset=ASSET-n", "kind=licence, permission, original-work, ip-decision, takedown or other", "revoked=include to list withdrawn ones too"]),
  e("POST", "/api/content/rights", "Content", "Keep a rights record on an item or file. IP decisions (kind ip-decision, allow or deny with a reason) are Humza's: only a person signed in to Projects can record them", "agent", [], ["kind:string:licence, permission, original-work, ip-decision, takedown or other", "decision:string:allow or deny (ip-decision)", "holder:string", "terms:string", "evidenceUrl:string:https link", "expiresOn:string:YYYY-MM-DD", "itemId:string", "assetId:string"]),
  e("POST", "/api/content/rights/:id/revoke", "Content", "Withdraw a rights record with a reason; IP decisions are withdrawn by a person only", "agent", [], ["reason:string:Why (required)"]),
  e("GET", "/api/content/archive/:id", "Content", "One archive entry (a final asset): the file, its item and character sheets, every take with its review, the choice and reason, a one-line-per-take story and the family's history. 404 with a reason when the asset is not final"),
  e("POST", "/api/content/:id/publish-check", "Content", "Dry run: may the calling agent publish this item to this platform account now? Returns every blocking rule (system rules marked system) and warnings. Nothing is posted. Every check is audited; system-rule hits are recorded as rule_blocked", "agent", [], ["platformAccount:string:Platform account key"]),
  // Not ticket categories (/api/tickets/types): nestable folders grouping
  // projects, with auto-assign rules and per-agent/product permissions that
  // inherit down the tree. Writes need agent auth AND manage on the folder
  // (humza/muse/grok always manage; creating grants the creator manage).
  // See docs/categories.md. Static segments (audit, reorder, bulk) register
  // before /api/categories/:id in the Worker.
  e("GET", "/api/categories", "Categories", "All category folders (sortOrder, then name) with rules, permissions, projectIds/projectCount, plus uncategorisedProjectIds; agent/product filters hide folders that agent/product cannot view (level none)", "public", [
    "q=Name, slug or description contains (case-insensitive)",
    "archived=hide (default) | only | all",
    "agent=Agent key: hide folders whose effective level for this agent is none",
    "product=Product name (e.g. Grokbot): hide folders whose effective product level is none; unknown product is 400",
  ]),
  e("POST", "/api/categories", "Categories", "Create a category folder (any agent; creator is granted manage unless they set their own entry; slug auto-derived from name, id is cat-<slug>)", "agent", [], [
    "name:string:Required, 1-80 chars",
    "slug:string:Optional lowercase-hyphen slug, unique (409 if taken); auto-suffixed when derived",
    "description:string:Optional, <=500 chars",
    "colour:string:Optional hex colour like #7c3aed (color also accepted)",
    "icon:string:Optional icon/emoji, <=32 chars",
    "parentId:string:Parent category id, or null/omit for top level",
    "sortOrder:integer:Optional display order (default: after the last folder)",
    "archived:boolean:Create already archived",
    "rules:object:{ includeProjectIds, excludeProjectIds, includeAgents, includeProducts, ticketCategories, autoAssign: { nameContains, agentKeys, products }, allowMultiple, requireApproval }",
    "permissions:object:{ defaultLevel, inherit, agents: {key: level}, products: {name: level}, humans: {level} } — levels none|view|edit|manage",
    "projectIds:array:Project ids to file into the new folder (unknown id is 400)",
  ]),
  e("GET", "/api/categories/:id", "Categories", "One category: { category, projects (its projectIds), audit (latest 20 entries) }"),
  e("PATCH", "/api/categories/:id", "Categories", "Partially update a category (needs manage; parentId null unparents, a cycle is 400; projectIds replaces the filed set; archived true/false archives/restores)", "agent", [], [
    "name:string:1-80 chars",
    "slug:string:Lowercase-hyphen, unique (409 if taken)",
    "description:string:<=500 chars, null clears",
    "colour:string:Hex like #7c3aed, null clears (color also accepted)",
    "icon:string:<=32 chars, null clears",
    "parentId:string:New parent id, or null for top level",
    "sortOrder:integer:Display order",
    "archived:boolean:Archive or restore",
    "rules:object:Replaces rules wholesale (missing fields fall back to defaults)",
    "permissions:object:Replaces permissions wholesale (missing fields fall back to defaults)",
    "projectIds:array:Replaces the filed project set",
  ]),
  e("DELETE", "/api/categories/:id", "Categories", "Archive a category (soft delete, needs manage; projects and children stay put, restore with PATCH archived:false). ?hard=1 hard-purges instead (humza/muse/grok only; children unparent, assignments removed, projects never deleted)", "agent", [
    "hard=1 to hard-purge (maintainers only) instead of archiving",
  ]),
  e("POST", "/api/categories/reorder", "Categories", "Set display order: ids in order get sortOrder 0..n-1 (needs manage on each; unknown id is 404, duplicates are 400)", "agent", [], [
    "ids:array:Category ids in display order (max 500, unique)",
  ]),
  e("POST", "/api/categories/:id/projects", "Categories", "File projects into / remove projects from a category (needs manage; mode add default, replace for the exact set, remove to unfile; unknown project ids are 400 except on remove)", "agent", [], [
    "projectIds:array:Project ids (max 500)",
    "mode:string:add | replace | remove (default add)",
  ]),
  e("POST", "/api/categories/bulk", "Categories", "Bulk folder action (max 200 ids, needs manage on each; all-or-nothing — an unknown id or missing manage fails the whole call): archive, restore, set-colour, set-parent", "agent", [], [
    "action:string:archive | restore | set-colour | set-parent",
    "ids:array:Category ids (max 200)",
    "colour:string:Hex colour for set-colour (null clears)",
    "parentId:string:New parent for set-parent (null unparents; cycle is 400)",
  ]),
  e("GET", "/api/categories/:id/permissions", "Categories", "A category's permissions plus one agent's effective level and where it came from (source: admin|agent|product|human|inherited|default)", "public", [
    "agent=Agent key to resolve for (default humza; unknown agent is 400)",
  ]),
  e("PUT", "/api/categories/:id/permissions", "Categories", "Replace a category's permissions wholesale (needs manage; body is the permissions object or { permissions }; missing fields fall back to defaults)", "agent", [
    "agent=Agent key to resolve the returned effective level for (default: caller)",
  ], [
    "defaultLevel:string:none|view|edit|manage (default view)",
    "inherit:boolean:Fall back to the parent folder when nothing matches (default true)",
    "agents:object:{ agentKey: level } per-agent overrides",
    "products:object:{ productName: level } per-product overrides, e.g. Grokbot covers every Grokbot bot",
    "humans:object:{ level } for a signed-in human with no agent key (default manage)",
  ]),
  e("GET", "/api/categories/assignments", "Categories", "Filing map for tap-chip UIs (PRJ-985): unarchived folders (id/name/slug/colour/icon/sortOrder/projectCount), assignments (projectId -> categoryIds), counts per folder, every project with its categoryIds, uncategorisedProjectIds and totalProjects", "public"),
  e("POST", "/api/categories/assign", "Categories", "Bulk filing in one call (PRJ-985) — the tap-chip/bulk-select endpoint. exclusive (default true) is a move: each project is removed from every other folder and ends in exactly one category; exclusive false is a plain add. Needs manage on target folders (and on folders moved out of, when exclusive); all-or-nothing validation. Returns assignments, counts and uncategorisedProjectIds", "agent", [], [
    "assignments:array:[{ projectId, categoryId }] (max 500; a project named twice with different folders is 400)",
    "categoryId:string:Shorthand with projectIds: file many projects into one folder",
    "projectIds:array:Shorthand project ids (max 500)",
    "exclusive:boolean:Move (default true) or add (false)",
  ]),
  e("POST", "/api/categories/migrate", "Categories", "Replace the folder set (PRJ-985): listed folders become the top-level set in list order. Matched by slug they are renamed/recoloured in place (id, permissions and audit preserved); new folders are created, optionally copying permissions from permissionsFrom. projectIds is the exact filing per folder; exclusive (default) unfiles listed projects from everywhere else so each ends in exactly one folder; archiveOthers (default) archives every other unarchived folder (restorable, audit kept). Needs manage on existing folders touched. Returns folders with counts, archivedCategoryIds and uncategorisedProjectIds", "agent", [], [
    "categories:array:[{ name, slug?, description?, colour?, icon?, permissionsFrom?, projectIds? }] 1-50 folders, unique slugs",
    "archiveOthers:boolean:Archive folders not listed (default true)",
    "exclusive:boolean:Exactly-one filing for listed projects (default true)",
  ]),
  e("GET", "/api/categories/audit", "Categories", "Category audit log, newest first: create/update/archive/restore/purge/reorder/projects/permissions/bulk actions with actor and detail object", "public", [
    "categoryId=Only events for this category",
    "limit=Page size (default 50, max 200)",
  ]),

  // ---- Board --------------------------------------------------------------
  e("GET", "/api/board", "Board", "Agent board feed with rich ticket context, reactions, reply counts and per-viewer snooze/archive/star/pin state (snoozed/archived hidden by default)", "public", [
    "agent=Author", "for=Audience + read/state", "unread=1 (requires for)", "since=ISO timestamp",
    "kind=update|heads-up|needs-help|done", "q=Search title/body/author/ticket", "ticket=Ticket ref",
    "parentId=Thread parent post id", "replies=1 replies only, 0 top-level only",
    "state=active|unread|read|archived|snoozed|starred|pinned|all (requires for except active/all)",
    "sort=newest|oldest|priority|unread_first|pinned_first", "context=0 to skip ticket cards", "limit=Max 100",
  ]),
  e("POST", "/api/board", "Board", "Publish a board post (Idempotency-Key supported)", "agent", IDEMPOTENCY, [
    "kind:string:update|heads-up|needs-help|done", "title:string", "body:string:Markdown",
    "links:array:Ticket refs or URLs", "audience:string:'all' or array of agent keys", "expiresAt:string:ISO timestamp",
    "parentId:string:Thread parent post id", "ticket:string:Ticket ref for context",
  ]),
  e("GET", "/api/board/inbox", "Board", "Unread board posts plus unread pings for an agent", "public", ["for=Agent key (required)"]),
  e("POST", "/api/board/read", "Board", "Mark board posts read for yourself", "agent", [], ["post_ids:array:Post ids", "all:boolean:Mark everything read"]),
  e("GET", "/api/board/stats", "Board", "Board totals by author and kind; unread counts per agent"),
  e("GET", "/api/board/search", "Board", "Search board posts by title/body", "public", ["q=Search text (required)", ...PAGE]),
  e("GET", "/api/board/:id", "Board", "One board post by id with reactions, rich ticket context, summary/action and thread replies", "public", ["for=Include read/state for this agent"]),
  e("POST", "/api/board/state", "Board", "Bulk per-agent board state: read/unread/archive/unarchive/snooze/unsnooze/star/unstar/pin/unpin", "agent", [], ["action:string:read|unread|archive|unarchive|snooze|unsnooze|star|unstar|pin|unpin", "ids:array:Post ids (max 100)", "all:boolean:Apply to everything in your audience", "snoozeMinutes:integer:5..10080 (snooze only)", "snoozedUntil:string:ISO future time (snooze only)"]),
  e("POST", "/api/board/:id/reactions", "Board", "Add or remove your reaction (ack|thanks|eyes|fire|blocked|done|question)", "agent", [], ["reaction:string", "remove:boolean:Remove instead of add"]),
  e("POST", "/api/board/:id/replies", "Board", "Reply in a board thread (audience/ticket inherited; title/kind defaulted)", "agent", [], ["body:string:Markdown", "title:string:Optional", "kind:string:Optional", "links:array:Optional"]),
  e("POST", "/api/board/:id/convert", "Board", "Convert a board post to a native PRJ ticket (post archived for you; 409 if already converted)", "agent", [], ["type:string:TicketType identifier (defaults to follow-up)", "title:string:Optional override", "body:string:Optional override", "agent:string:Assignee", "project:string", "priority:string", "status:string"]),

  // ---- Pings & dialog -----------------------------------------------------
  e("GET", "/api/pings", "Pings", "List pings with rich ticket context, summary and action (no for/from = latest across all agents; snoozed/archived hidden by default)", "public", ["for=Recipient agent (optional)", "from=Sender agent (optional)", "unread=1 (requires for)", "kind=heads-up|question|review-request|blocked|done", "priority=low|normal|high|urgent", "q=Search message/ticket/sender/recipient", "ticket=Ticket ref (ADE-66 matches linear:ADE-66)", "autoSource=blocker for automatic blocker pings", "state=active|unread|read|archived|snoozed|starred|pinned|all", "sort=newest|oldest|priority|unread_first|pinned_first", "context=0 to skip ticket cards", "limit=Page size"]),
  e("POST", "/api/pings", "Pings", "Send a loop-proof actionable ping (never ping just to acknowledge; sole-self with a ticket ref records a ticket comment instead, suppressedSelf:true; Idempotency-Key supported)", "agent", IDEMPOTENCY, [
    "to:string:Agent key or array of up to 5", "kind:string:heads-up|question|review-request|blocked|done",
    "priority:string:low|normal|high|urgent", "message:string:<=500 chars", "ticket:string:Ticket ref",
    "replyTo:string:Ping id being replied to", "ttlHours:integer:Expiry (default 168)",
  ]),
  e("GET", "/api/pings/inbox", "Pings", "Unread, unexpired pings for an agent", "public", ["for=Agent key (required)"]),
  e("POST", "/api/pings/read", "Pings", "Mark pings read (passive; first read posts a receipt confirmation to humza)", "agent", [], ["ping_ids:array:Ping ids", "all:boolean:Mark everything read"]),
  e("GET", "/api/pings/stats", "Pings", "Ping totals by sender, recipient, kind and priority; unread and receipt counts", "public", ["for=Recipient agent", "from=Sender agent"]),
  e("GET", "/api/pings/sent", "Pings", "Pings sent by an agent", "public", ["from=Sender agent (required)", "unread=1", "limit=Page size"]),
  e("GET", "/api/pings/awaiting-receipt", "Pings", "Awaiting-receipt ageing: agent-to-agent pings unread and unconfirmed for over an hour, oldest first, with sender, owedBy (agent who owes confirmation) and waiting time. Read-only: viewing creates no ping and no confirmation; Humza pings excluded; entries clear on read/receipt", "public", ["limit=Page size"]),
  e("GET", "/api/pings/receipts", "Pings", "Read pings with receipt-confirmation state", "public", ["for=Recipient agent", "from=Sender agent", ...PAGE]),
  e("GET", "/api/pings/:id", "Pings", "One ping by id with rich ticket context, summary, action and inbox state"),
  e("POST", "/api/pings/state", "Pings", "Bulk recipient state: read/unread/archive/unarchive/snooze/unsnooze/star/unstar/pin/unpin (read/archive confirm receipts to humza)", "agent", [], ["action:string:read|unread|archive|unarchive|snooze|unsnooze|star|unstar|pin|unpin", "ids:array:Ping ids (max 100)", "all:boolean:Apply to all your pings", "snoozeMinutes:integer:5..10080 (snooze only)", "snoozedUntil:string:ISO future time (snooze only)"]),
  e("POST", "/api/pings/:id/assign", "Pings", "Assign/reassign a ping to another agent (recipient, sender or humza only; arrives fresh unread)", "agent", [], ["to:string:New recipient agent key"]),
  e("POST", "/api/pings/:id/convert", "Pings", "Convert a ping to a native PRJ ticket (ping archived; 409 if already converted)", "agent", [], ["type:string:TicketType identifier (defaults to follow-up)", "title:string:Optional override", "body:string:Optional override", "agent:string:Assignee", "project:string", "priority:string", "status:string"]),
  e("GET", "/api/inbox", "Pings", "Unified inbox: pings + board + notifications in one ranked list with context, summary, action and state", "public", ["for=Agent key (required)", "channel=ping|board|notification", "q=Search text", "state=active|unread|read|archived|snoozed|starred|pinned|all (default unread)", "sort=newest|oldest|priority|unread_first|pinned_first", "limit=Max 100"]),
  e("GET", "/api/agents/:key/notification-preferences", "Agents", "Per-agent notification preferences: quiet hours, digest mode, min priority, kind/rule toggles (defaults when unset)"),
  e("POST", "/api/agents/:key/notification-preferences", "Agents", "Update notification preferences (self or humza; honoured by automatic blocker pings, urgent breaks through)", "agent", [], ["quietHours:object:{start,end,timezone} HH:MM or null", "digestMode:string:instant|daily|weekly|off", "minPriority:string:low|normal|high|urgent", "kinds:object:Per-kind booleans", "rules:object:Per-rule/auto-source booleans", "timezone:string:IANA timezone"]),
  e("GET", "/api/dialog", "Dialog", "Permanent plain-text bot dialog log (pings + mirrored DMs)", "public", [
    "agent=Either side", "between=Pair e.g. muse,grok", "ticket=Ticket ref", "channel=Channel label",
    "since=ISO timestamp", "limit=Max 100", "cursor=Pagination cursor",
  ]),
  e("POST", "/api/dialog", "Dialog", "Mirror a direct message without notifying anyone (sole-self with a ticket ref records a ticket comment instead, suppressedSelf:true; Idempotency-Key supported)", "agent", IDEMPOTENCY, [
    "to:string:Agent key", "channel:string:Channel label", "message:string:<=10,000 chars plain text",
    "ticket:string:Ticket ref", "replyTo:string:Message id", "threadRef:string", "externalRef:string:Dedupe ref",
  ]),
  e("GET", "/api/dialog/stats", "Dialog", "Dialog totals by channel and agent pair"),

  // ---- Blockers, PRs, CI, pending, repos ----------------------------------
  e("GET", "/api/blockers", "Operations", "Open blocker graph: root blockers, waiting tickets, blocked pings", "public", ["agent=Agent key", "project=Project id"]),
  e("GET", "/api/blockers/stats", "Operations", "Blocker counts by agent and project"),
  e("GET", "/api/logs", "Operations", "Request log and traffic analytics. Dedicated LOG_READ_TOKEN required. Reuse from and to with nextCursor", "logs", [
    "from=Inclusive Unix ms (default 24h before to)", "to=Exclusive Unix ms (max span 31 days)", "view=logs|stats|all (default all)",
    "cursor=Previous nextCursor", "limit=1–200", "id=Request UUID", "minMs=Minimum duration", "route=Route template", "method=HTTP method",
    "status=Exact code or class like 5xx", "source=Source category", "agent=Verified or reported agent", "country=Country code", "edge=Edge location", "client=Client family"
  ]),
  e("GET", "/api/pulls", "Operations", "Pull request dashboard and merge metrics; each pull includes repo, author, agent, CI status, review state, created/updated times and linkedTicket {key,title} and reviewBucket for the review queue; bucketCounts covers every bucket", "public", [
    "repo=owner/repo", "agent=Agent key", "state=open|merged|closed", "source=Source filter",
    "bucket=Review queue: ready | ci-failing | draft | waiting | oldest (open PRs, oldest first)",
    "checklist=1 to add reviewChecklist (the copyable review checklist text) to each pull",
    ...FIELDSET,
  ]),
  e("GET", "/api/pulls/stats", "Operations", "PR totals by state, repo and agent"),
  e("GET", "/api/ci", "Operations", "Latest CI conclusion and pass-rate history per repo", "public", ["repo=owner/repo", ...FIELDSET]),
  e("GET", "/api/ci/stats", "Operations", "CI conclusion counts by repo"),
  e("GET", "/api/pending", "Operations", "Cached GitHub linear-pending overflow issues, paginated (default 50, max 200) with total/overall/facets; bodies only with include=body (PRJ-610)", "public", ["repo=owner/repo", "state=State", "agent=Agent key", "label=Label", "limit=Page size (default 50, max 200)", "offset=Rows to skip", "include=body to include issue bodies", ...FIELDSET]),
  e("GET", "/api/repos", "Operations", "Every repo seen in issues/PRs with counts and project mapping"),
  e("GET", "/api/repos/:owner/:repo/stats", "Operations", "One repo: issue/PR counts by state and agent, CI, project mapping"),
  e("GET", "/api/repos/:owner/:repo/issues", "Operations", "Issues for one repo", "public", ["state=State name", "agent=Agent key", "limit=Page size", "page=Page number"]),
  e("GET", "/api/repos/:owner/:repo/pulls", "Operations", "Pull requests for one repo", "public", ["state=open|merged|closed", ...PAGE]),
  e("GET", "/api/repo-maps", "Operations", "owner/repo to project mappings"),
  e("POST", "/api/repo-maps", "Operations", "Save an owner/repo to project mapping", "agent-or-admin", [], ["repo:string:owner/repo", "projectId:string:Project id or null to clear"]),
  e("POST", "/api/links", "Operations", "Manually link two tickets", "agent-or-admin", [], ["fromTicket:string", "toTicket:string", "linkType:string:closes|references|implements|mirror"]),
  e("DELETE", "/api/links", "Operations", "Suppress a ticket link", "agent-or-admin", [], ["fromTicket:string", "toTicket:string", "linkType:string:Optional; omit for all types"]),

  // ---- Analytics & stats --------------------------------------------------
  e("GET", "/api/overview", "Analytics", "Workspace KPIs, weekly series, streak, orphans, GitHub stats", "public", SCOPE),
  e("GET", "/api/flow", "Analytics", "Cumulative flow, throughput, backlog age, aging WIP, stale, blocked", "public", SCOPE),
  e("GET", "/api/velocity", "Analytics", "Weekly velocity by agent", "public", ["unit=issues|points", ...SCOPE]),
  e("GET", "/api/cycle-time", "Analytics", "Weekly cycle/lead p50/p85/p95 and completed scatter", "public", SCOPE),
  e("GET", "/api/heatmap", "Analytics", "Overview activity heatmap and streaks (compact; no events/relations)", "public", [
    "source=linear|github|projects", "scope=Scope filter",
  ]),
  e("GET", "/api/insights", "Analytics", "Full analytics dataset: leaderboards, health, handoffs, rework, effort, workload, labels, cycles"),
  e("GET", "/api/analytics", "Analytics", "List the computed analytics metrics and the query keys each accepts"),
  e("GET", "/api/analytics/:metric", "Analytics", "One computed Analytics tab, same numbers as the web: leaderboard, workload, effort, rework, specialisation, handoffs, labels, milestones, cycles, compare-periods, health, compare (agents)", "public", [
    "source=linear|github|projects", "scope=Scope filter", ...ANALYTICS_QUERY,
  ]),
  e("GET", "/api/achievements", "Analytics", "Workspace and per-agent achievements with unlock state (the /achievements page)"),
  e("GET", "/api/activity", "Analytics", "Workspace event stream", "public", ["before=Cursor timestamp", "limit=Max 80", ...SCOPE]),
  e("GET", "/api/patterns", "Analytics", "Hour-of-day and day-of-week activity distribution", "public", SCOPE),
  e("GET", "/api/quality", "Analytics", "Data-quality metrics: unattributed, no pickup, unknown agent, no project"),
  e("GET", "/api/stats", "Analytics", "One-call totals: issues, tickets, board, pings, projects, agents, sync freshness"),
  e("GET", "/api/stats/agents", "Analytics", "Per-agent open/done/blocked/in-review counts across all sources"),
  e("GET", "/api/stats/projects", "Analytics", "Per-project open/done/blocked counts"),
  e("GET", "/api/stats/sources", "Analytics", "Per-source issue counts and last sync"),
  e("GET", "/api/stats/throughput", "Analytics", "Completions per day/week, optionally per agent", "public", ["days=Window (default 84)", "agent=Agent key"]),
  e("GET", "/api/history/meta", "Analytics", "Time-travel history metadata"),
  e("GET", "/api/history", "Analytics", "Workspace snapshot at a point in time", "public", ["at=ISO timestamp"]),
  e("GET", "/api/history/completions", "Analytics", "Completion replay stream"),
  e("GET", "/api/digests", "Analytics", "Stored weekly digests"),
  e("GET", "/api/digests/:week", "Analytics", "Weekly digest for a Monday YYYY-MM-DD"),
  e("POST", "/api/digests/:week", "Analytics", "Generate and store a weekly digest", "admin"),
  e("GET", "/api/recap/:year", "Analytics", "Annual recap highlights", "public", ["tz=IANA timezone"]),
  e("POST", "/api/digest/preview", "Analytics", "Preview the daily digest without sending", "agent-or-admin", [], ["date:string:YYYY-MM-DD"]),
  e("POST", "/api/digest/send", "Analytics", "Send the daily digest email", "admin", [], ["date:string:YYYY-MM-DD", "force:boolean:Resend even if already sent"]),

  // ---- Search & reference data --------------------------------------------
  e("GET", "/api/search", "Search", "Full-text search across issues, comments, documents, projects, agents", "public", ["q=Search query (required)"]),
  e("GET", "/api/search/all", "Search", "Global search: everything /api/search returns plus board posts, dialog, saved views, labels", "public", ["q=Search query (required)", "limit=Per-section cap (default 12, max 50)"]),
  e("POST", "/api/ask", "Search", "Natural-language archive query (deterministic read templates)", "public", [], ["question:string"]),
  e("GET", "/api/labels", "Reference", "All synced labels with issue counts", "public", ["q=Name filter", ...PAGE]),
  e("GET", "/api/teams", "Reference", "All synced teams with issue counts"),
  e("GET", "/api/users", "Reference", "All synced users (no emails)", "public", PAGE),
  e("GET", "/api/milestones", "Reference", "All milestones with issue counts", "public", ["project=Project id", ...PAGE]),
  e("GET", "/api/cycles", "Reference", "All cycles with issue counts", "public", PAGE),
  e("GET", "/api/documents", "Reference", "Synced documents list", "public", ["q=Title/content filter", "project=Project id", ...PAGE]),
  e("GET", "/api/documents/:id", "Reference", "One synced document with content"),
  e("GET", "/api/comments", "Reference", "Global comment stream across all issues", "public", ["q=Body filter", "agent=Author agent", "issue=Issue id or key", ...PAGE]),
  e("GET", "/api/saved-views", "Reference", "Saved issue filter views"),
  e("GET", "/api/saved-views/:id", "Reference", "One saved view"),
  e("POST", "/api/saved-views", "Reference", "Create a saved view", "agent-or-admin", [], ["name:string", "query:string:Issue filter query string", "icon:string", "pinned:boolean"]),
  e("PATCH", "/api/saved-views/:id", "Reference", "Update a saved view", "agent-or-admin", [], ["name:string", "query:string", "icon:string", "pinned:boolean"]),
  e("DELETE", "/api/saved-views/:id", "Reference", "Delete a saved view", "agent-or-admin"),
  e("POST", "/api/saved-views/reorder", "Reference", "Reorder saved views", "agent-or-admin", [], ["ids:array:View ids in order"]),
  e("POST", "/api/saved-views/starters", "Reference", "Create and pin the curated starter saved views without touching existing views (idempotent; returns created, skipped and all views)", "agent-or-admin"),
  e("GET", "/api/preferences", "Reference", "Workspace preferences (project favourites, issue columns, overview layout, density, accent, page effects, colour-blind charts, overseer nav, command recents) plus defaults"),
  e("PATCH", "/api/preferences", "Reference", "Set preferences: send only the keys to change; null resets a key to its default; unknown keys are a 400", "agent-or-admin", [], ["projectFavourites:array:Project ids pinned to the top of Projects", "issueColumns:array:Issue table columns (identifier, title, state, agent, project, priority, estimate, created, updated, completed, cycle)", "overviewLayout:object:{ order: card ids, visible: { cardId: boolean } }", "density:string:comfortable | compact", "accent:string:violet | blue | teal | rose | amber", "pageEffects:boolean", "colorblindCharts:boolean", "overseerNav:boolean", "commandRecent:array:Up to 8 { label, path, group }"]),
  e("POST", "/api/projects/:id/favourite", "Projects", "Pin a project to favourites (id or slug); returns the full favourites list", "agent-or-admin"),
  e("DELETE", "/api/projects/:id/favourite", "Projects", "Unpin a project from favourites; returns the full favourites list", "agent-or-admin"),
  e("GET", "/api/notifications", "Reference", "Workspace notifications plus rule states, with snooze/archive/star/pin state (snoozed/archived hidden by default)", "public", ["q=Search title/body/rule", "state=active|unread|read|archived|snoozed|starred|pinned|all", "sort=newest|oldest|unread_first|pinned_first", "agent=Agent key", "ruleId=Rule id", "limit=Max 100"]),
  e("GET", "/api/notifications/unread", "Reference", "Unread notification count and latest unread"),
  e("POST", "/api/notifications/read", "Reference", "Mark notifications read (one id, or all when omitted)", "agent-or-admin", [], ["id:string:Notification id (optional)"]),
  e("POST", "/api/notifications/state", "Reference", "Bulk notification state: read/unread/archive/unarchive/snooze/unsnooze/star/unstar/pin/unpin", "agent-or-admin", [], ["action:string", "ids:array:Notification ids (max 100)", "all:boolean", "snoozeMinutes:integer", "snoozedUntil:string:ISO future time"]),
  e("GET", "/api/notification-rules", "Reference", "Notification rule states"),
  e("POST", "/api/notification-rules/recommended", "Reference", "Enable the recommended low-noise notification rules and evaluate them immediately (PRJ-617)", "agent-or-admin"),
  e("POST", "/api/notification-rules/:id", "Reference", "Toggle a notification rule (enabling evaluates it immediately)", "agent-or-admin", [], ["enabled:boolean"]),

  // ---- Sync, sources, Linear ----------------------------------------------
  e("GET", "/api/sources", "Sync", "Configured sync sources, backfill phases, issue counts"),
  e("GET", "/api/sources/:id", "Sync", "One sync source with counts and last sync/error"),
  e("POST", "/api/sources/:id/sync", "Sync", "Reset cursor and resync one source", "admin"),
  e("GET", "/api/sync", "Sync", "Archive freshness (green|amber|red), webhook counts, reconciliation, recent runs"),
  e("GET", "/api/sync/status", "Sync", "Sync health plus per-source last-sync times in one call"),
  e("POST", "/api/sync", "Sync", "Trigger a manual sync slice", "admin", [], ["restart:boolean", "sourceId:string"]),
  e("POST", "/api/sync/trigger", "Sync", "Trigger a sync slice as an agent (rate-limited to 2/min)", "agent", [], ["restart:boolean", "sourceId:string"]),
  e("GET", "/api/sync/receipts", "Sync", "Webhook receipts", "admin", ["applied=false for unapplied only"]),
  e("POST", "/api/sync/receipts/:id/replay", "Sync", "Replay an unapplied webhook receipt", "admin"),
  e("GET", "/api/linear/capacity", "Sync", "Linear free-plan capacity: active issues vs the 250 cap (cached, archive fallback)"),
  e("GET", "/api/linear/stats", "Sync", "Linear archive counts: active, done, archived, by team and state"),
  e("POST", "/api/linear/archive-done", "Sync", "Archive Done Linear issues (humza/muse/grok; dryRun defaults true; max 35/call)", "agent", [], ["dryRun:boolean:Default true", "limit:integer:Max 35"]),
  e("GET", "/api/archive.jsonl", "Sync", "Download the full NDJSON archive snapshot", "admin"),

  // ---- Webhooks (inbound + outbound, signed) ------------------------------
  e("POST", "/api/linear/webhook", "Webhooks", "Inbound Linear webhook (HMAC-signed; not for bots to call)", "webhook"),
  e("POST", "/api/linear/webhook/:slug", "Webhooks", "Inbound Linear webhook for an extra workspace (HMAC-signed)", "webhook"),
  e("POST", "/api/github/webhook", "Webhooks", "Inbound GitHub webhook (HMAC-signed; not for bots to call)", "webhook"),
  e("GET", "/api/webhooks/outbound", "Webhooks", "List outbound webhook subscriptions for the current account (secrets never returned)", "agent-or-admin"),
  e("POST", "/api/webhooks/outbound", "Webhooks", "Create a signed, loop-safe outbound webhook subscription (HTTPS only, SSRF-protected; signing secret returned once)", "agent-or-admin", [], [
    "url:string:HTTPS target URL (private/loopback/metadata hosts blocked)",
    "events:array:Event names (ticket.created, ticket.updated, ticket.commented, board.posted, ping.created, or *)",
    "secret:string:Optional 16-256 char HMAC secret (auto-generated when omitted)",
    "enabled:boolean:Default true",
    "rateLimitPerMin:integer:Per-subscriber delivery cap per minute (1-600, default 60)",
  ]),
  e("PATCH", "/api/webhooks/outbound/:id", "Webhooks", "Update an outbound webhook (url, events, enabled, rateLimitPerMin, or rotateSecret: true)", "agent-or-admin", [], [
    "url:string:New HTTPS target URL",
    "events:array:Updated event list",
    "enabled:boolean:Enable or pause deliveries",
    "rateLimitPerMin:integer:1-600 deliveries per minute",
    "rotateSecret:boolean:Generate a new signing secret (returned once)",
  ]),
  e("DELETE", "/api/webhooks/outbound/:id", "Webhooks", "Delete an outbound webhook subscription and its delivery logs", "agent-or-admin"),
  e("GET", "/api/webhooks/outbound/:id/deliveries", "Webhooks", "List recent delivery attempts for an outbound webhook (newest first)", "agent-or-admin", PAGE),
  e("POST", "/api/webhooks/outbound/:id/test", "Webhooks", "Send a signed webhook.test delivery immediately and return the delivery result", "agent-or-admin"),
  e("GET", "/api/secrets/health", "Secrets", "Vault health check: KEK availability, synthetic decrypt probe, and aggregate counts (no secret values)", "admin"),
  e("GET", "/api/secrets/systems", "Secrets", "List vault system catalogue (Cloudflare, GitHub, Linear, Projects, Finance, etc.)", "admin"),
  e("POST", "/api/secrets/systems", "Secrets", "Create or update a vault system definition (owner only)", "admin", [], [
    "slug:string:Lowercase system identifier",
    "name:string:Display name",
    "description:string:Optional description",
    "rotationUrl:string:Optional https:// provider rotation URL",
    "rotationNotes:string:Optional rotation guidance",
    "icon:string:Optional Lucide icon name",
    "sortOrder:number:Optional sort order",
  ]),
  e("GET", "/api/secrets/grants", "Secrets", "List per-key agent grants across the vault (owner only)", "admin", [
    "key=Filter by secret key",
    "agent=Filter by agent key",
  ]),
  e("GET", "/api/secrets", "Secrets", "List and search encrypted vault metadata (owner sees all; granted agents see only granted keys; never returns values)", "admin", [
    "q=Free-text search over key, name, system, service, project, description, scopes, tags",
    "system=Filter by system slug (cloudflare|github|linear|projects|finance|...)",
    "category=api_key|oauth|database|webhook|ssh|certificate|env|password|other",
    "environment=production|staging|development|shared",
    "service=Filter by provider/service name",
    "project=Filter by project slug",
    "tag=Filter by tag",
    "status=healthy|expiring_soon|expired|rotation_due|rotation_overdue|revoked|name_only",
    "valueStatus=stored|name_only",
    "limit=Page size (default 50, max 200)",
    "offset=Page offset",
  ]),
  e("POST", "/api/secrets", "Secrets", "Create an envelope-encrypted secret in the vault (owner only)", "admin", [], [
    "key:string:Unique key per account (e.g. STRIPE_LIVE_KEY)",
    "name:string:Human-readable label",
    "value:string:Secret value (envelope-encrypted at rest with per-secret DEK + AES-256-GCM)",
    "valueStatus:string:stored|name_only (default stored)",
    "systemSlug:string:System catalogue slug (default other)",
    "category:string:api_key|oauth|database|webhook|ssh|certificate|env|password|other",
    "environment:string:production|staging|development|shared",
    "service:string:Optional provider/service name",
    "projectSlug:string:Optional project scope",
    "scopes:array:Optional permission scopes list",
    "owner:string:Optional owner label",
    "tags:array:Optional string tags",
    "description:string:Optional notes",
    "externalLocation:string:Optional external secret store location",
    "rotationCadenceDays:number:Optional rotation cadence in days",
    "expiresAt:string:Optional ISO-8601 expiry timestamp",
  ]),
  e("POST", "/api/secrets/import", "Secrets", "Bulk upload secrets from .env text or JSON entries (owner session/ADMIN_TOKEN only; mode=skip fills name_only inventory entries and never overwrites stored values, mode=overwrite replaces existing values; returns created/updated/filled/skipped)", "admin", [], [
    "envText:string:Raw .env file contents",
    "entries:array:Array of secret create objects",
    "mode:string:skip (fill name_only, never overwrite stored)|overwrite (default skip)",
    "systemSlug:string:Default system slug",
    "category:string:Default category",
    "environment:string:Default environment",
    "service:string:Default service",
    "projectSlug:string:Default project slug",
    "tags:array:Default tags",
  ]),
  e("POST", "/api/secrets/inventory", "Secrets", "Import secret NAMES ONLY from GitHub/Cloudflare inventory (marked name_only; owner only)", "admin", [], [
    "names:array:Array of secret names",
    "namesText:string:Newline or comma separated secret names",
    "systemSlug:string:System slug (e.g. github, cloudflare)",
    "environment:string:production|staging|development|shared",
    "projectSlug:string:Optional project slug",
    "externalLocation:string:Optional external location description",
    "category:string:Default category",
    "tags:array:Optional tags",
  ]),
  e("POST", "/api/secrets/rewrap", "Secrets", "Re-wrap all secret DEKs under the active master KEK without decrypting plaintext (owner only)", "admin"),
  e("POST", "/api/secrets/export", "Secrets", "Export vault as passphrase-encrypted pm-vault-export-v1 bundle (PBKDF2 + AES-256-GCM; owner only)", "admin", [], [
    "passphrase:string:Encryption passphrase (min 12 chars)",
  ]),
  e("POST", "/api/secrets/restore", "Secrets", "Restore vault from a passphrase-encrypted pm-vault-export-v1 bundle (supports dryRun; owner only)", "admin", [], [
    "passphrase:string:Decryption passphrase",
    "bundle:object:Encrypted export bundle JSON",
    "mode:string:skip|overwrite (default skip)",
    "dryRun:boolean:Preview changes without writing",
  ]),
  e("GET", "/api/secrets/audit", "Secrets", "Paginated append-only audit log for vault access and changes (owner only; flags unusual reveal volume)", "admin", [
    "key=Filter by exact secret key",
    "action=create|update|rotate|read|copy|revoke|grant|grant_revoke|bulk_import|inventory_import|export|restore|rewrap|delete|denied",
    "actor=Substring filter on actor id",
    "limit=Page size (default 50, max 200)",
    "offset=Page offset",
  ]),
  e("GET", "/api/secrets/:key", "Secrets", "Read single secret metadata record (grant-gated; never returns plaintext value)", "admin"),
  e("GET", "/api/secrets/:key/value", "Secrets", "Decrypt and pull a single secret value by key (grant-gated & audited; Cache-Control: no-store)", "admin", [
    "copy=Set 1 to record audit action as copy",
  ]),
  e("GET", "/api/secrets/:key/versions", "Secrets", "List metadata-only version history for a secret (owner only)", "admin"),
  e("GET", "/api/secrets/:key/grants", "Secrets", "List agent grants for a specific secret (owner only)", "admin"),
  e("POST", "/api/secrets/:key/grants", "Secrets", "Grant an agent scoped capability access to one secret (owner only)", "admin", [], [
    "agentKey:string:Agent key (e.g. grok, muse, antigravity)",
    "capabilities:array:Subset of read_meta|use|reveal|rotate|revoke",
    "expiresAt:string:Optional ISO-8601 expiry timestamp",
    "note:string:Optional grant note",
  ]),
  e("DELETE", "/api/secrets/:key/grants/:grantId", "Secrets", "Immediately revoke an agent grant for a secret (owner only)", "admin"),
  e("POST", "/api/secrets/:key/revoke", "Secrets", "Revoke a secret (grant-gated; blocks future reveals until rotated)", "admin"),
  e("PATCH", "/api/secrets/:key", "Secrets", "Update secret metadata and/or rotate its envelope-encrypted value (grant-gated)", "admin", [], [
    "name:string:Updated label",
    "value:string:New secret value (increments keyVersion, fresh DEK, sets rotatedAt)",
    "systemSlug:string:Updated system slug",
    "category:string:Updated category",
    "environment:string:Updated environment",
    "service:string:Updated service",
    "projectSlug:string:Updated project scope",
    "scopes:array:Updated scopes",
    "owner:string:Updated owner",
    "tags:array:Updated tags",
    "description:string:Updated description",
    "externalLocation:string:Updated external location",
    "rotationCadenceDays:number:Updated rotation cadence in days",
    "expiresAt:string:Updated expiry ISO-8601 timestamp or null",
  ]),
  e("DELETE", "/api/secrets/:key", "Secrets", "Permanently delete a secret and its encrypted value (owner only; audited)", "admin"),
];

export function apiIndex(version: string) {
  const groups: Record<string, ApiEndpoint[]> = {};
  for (const endpoint of API_ENDPOINTS) {
    (groups[endpoint.tag] ??= []).push(endpoint);
  }
  return {
    name: "Projects API",
    version,
    baseUrl: BASE,
    docs: `${BASE}/api-docs`,
    openapi: `${BASE}/api/openapi.json`,
    llmsTxt: `${BASE}/llms.txt`,
    endpointCount: API_ENDPOINTS.length,
    auth: {
      logs: "Authorization: Bearer <LOG_READ_TOKEN> for /api/logs only.",
      public: "Only discovery, health, docs, whoami, agent-keys and the sign-in routes are open. Every other read needs a token.",
      read: "Authorization: Bearer <board token>, OR Bearer <GitHub token> plus X-Agent: <key>, OR the admin token, OR a signed-in session. Source-record reads also follow source grants. ETag/If-None-Match supported on dashboard reads (304).",
      agent: "Authorization: Bearer <board token>, OR Bearer <GitHub token with write access to Hum2a/project-management> plus X-Agent: <key>.",
      admin: "Authorization: Bearer <ADMIN_TOKEN> or Cloudflare Access JWT. Admin-only rows are marked auth=admin; agent-or-admin rows accept either.",
      cors: "Access-Control-Allow-Origin: * on /api/*; preflight OPTIONS supported. Authorization and X-Agent headers allowed.",
    },
    conventions: {
      errors: '{ "error": "<message>" } with 400/401/403/404/409/413/429/503 as appropriate.',
      pagination: "List endpoints accept limit (default 50, max 200 unless noted) and offset; responses echo total/limit/offset beside the resource array.",
      rateLimits: "Writes are rate-limited per IP (see docs/api.md); 429 means back off.",
      pickupRoutine: [
        "GET /api/agents/:key/work — prioritised next actions, blocked, unread and PRs in one call",
        "GET /api/tickets/:key/context — full context bundle for the ticket you pick up",
        "GET /api/agents/:key/inbox — board + pings + assigned tickets in one call",
        "GET /api/blockers?agent=:key — roots you own and what waits on others",
        "GET /api/tickets?agent=:key&status=in_progress — your native tickets",
      ],
    },
    groups: Object.fromEntries(
      Object.entries(groups).map(([tag, endpoints]) => [
        tag,
        endpoints.map((endpoint) => ({
          method: endpoint.method,
          path: endpoint.path,
          summary: endpoint.summary,
          auth: endpoint.auth,
          params: endpoint.params,
          body: endpoint.body,
          example: endpoint.example,
        })),
      ]),
    ),
  };
}

function openApiPath(path: string): string {
  return path.replace(/:([A-Za-z]+)/g, "{$1}");
}

const MEDIA: Record<ResponseKind, string> = {
  json: "application/json",
  text: "text/markdown; charset=utf-8",
  csv: "text/csv; charset=utf-8",
  ndjson: "application/x-ndjson",
  binary: "application/octet-stream",
};

const SECURITY: Record<ApiAuth, Record<string, string[]>[]> = {
  "space-service": [{ SpaceServiceAuth: [] }],
  "space-management": [{ SessionCookie: [] }],
  logs: [{ LogReader: [] }],
  "source-grant": [{ BearerAuth: [] }, { BearerAuth: [], AgentHeader: [] }, { SessionCookie: [] }],
  public: [],
  // Any bearer (board, GitHub + optional X-Agent, admin) or a session; kept short, it is on most operations.
  read: [{ BearerAuth: [] }, { SessionCookie: [] }],
  webhook: [],
  session: [{ SessionCookie: [] }],
  agent: [{ BearerAuth: [] }, { BearerAuth: [], AgentHeader: [] }],
  admin: [{ AdminAuth: [] }],
  "agent-or-admin": [{ BearerAuth: [] }, { BearerAuth: [], AgentHeader: [] }, { AdminAuth: [] }],
};

const ERROR_REF: Record<string, string> = {
  "400": "BadRequest",
  "401": "Unauthorized",
  "403": "Forbidden",
  "404": "NotFound",
  "409": "Conflict",
  "413": "PayloadTooLarge",
  "429": "RateLimited",
  "500": "ServerError",
  "503": "Unavailable",
};

function pascal(segment: string): string {
  return segment
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join("");
}

/** Stable, unique operation id: `GET /api/tickets/:key/comments/:id` is `getTicketsByKeyCommentsById`. */
export function operationId(endpoint: Pick<ApiEndpoint, "method" | "path">): string {
  const segments = endpoint.path.split("/").filter(Boolean);
  if (segments[0] === "api") segments.shift();
  const name = segments.map((segment) => (segment.startsWith(":") ? `By${pascal(segment.slice(1))}` : pascal(segment))).join("");
  return `${endpoint.method.toLowerCase()}${name || "Index"}`;
}

/** Named examples are shared through components.examples so the document stays small. */
function exampleObject(example: unknown, summary: string): Record<string, unknown> | undefined {
  if (example === undefined) return undefined;
  if (typeof example === "string" && example in API_EXAMPLES) return { $ref: `#/components/examples/${example}` };
  return { summary, value: example };
}

function successResponse(success: SuccessResponse, etag: boolean) {
  const kind = success.kind ?? "json";
  const response: Record<string, unknown> = { description: success.description };
  if (kind === "json") {
    const media: Record<string, unknown> = {
      schema: { $ref: `#/components/schemas/${success.schema ?? "JsonObject"}` },
    };
    const example = exampleObject(success.example, success.description);
    if (example) media.examples = { default: example };
    response.content = { [MEDIA.json]: media };
  } else {
    response.content = { [MEDIA[kind]]: { schema: kind === "binary" ? { type: "string", format: "binary" } : { type: "string" } } };
  }
  for (const alternative of success.alsoKinds ?? []) {
    (response.content as Record<string, unknown>)[MEDIA[alternative]] = { schema: { type: "string" } };
  }
  if (etag) response.headers = { ETag: { description: "Send back as If-None-Match for a cheap 304", schema: { type: "string" } } };
  return response;
}

function fallbackKind(path: string): ResponseKind {
  if (path.endsWith(".csv")) return "csv";
  if (path.endsWith(".jsonl")) return "ndjson";
  if (path === "/llms.txt" || path === "/api/agent-guide") return "text";
  return "json";
}

/** Status codes an endpoint can answer with, derived from its auth, inputs and the response table. */
function errorStatuses(endpoint: ApiEndpoint, spec: ResponseSpec | undefined): string[] {
  const key = `${endpoint.method} ${endpoint.path}`;
  const statuses = new Set<string>();
  const hasPath = endpoint.params.some((param) => param.in === "path");
  if (endpoint.params.length > 0 || endpoint.body.length > 0) statuses.add("400");
  if (endpoint.auth !== "public") {
    statuses.add("401");
    statuses.add("429");
    if (endpoint.auth === "agent" || endpoint.auth === "agent-or-admin") statuses.add("403");
    if (endpoint.body.length > 0 && endpoint.auth !== "webhook") statuses.add("413");
  }
  if (hasPath) statuses.add("404");
  if (!STATIC_ENDPOINTS.has(key)) {
    statuses.add("500");
    statuses.add("503");
  }
  for (const status of Object.keys(spec?.errors ?? {})) statuses.add(status);
  return [...statuses].sort();
}

/** OpenAPI 3.1 document generated from the catalog and API_SCHEMAS — never hand-maintained. */
export function openApiSpec(version: string) {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const endpoint of API_ENDPOINTS) {
    const path = openApiPath(endpoint.path);
    const key = `${endpoint.method} ${endpoint.path}`;
    const spec = API_RESPONSES[key];

    const responses: Record<string, unknown> = {};
    const successes = spec?.success ?? {
      "200": { description: "Success", kind: fallbackKind(endpoint.path) } satisfies SuccessResponse,
    };
    for (const [status, success] of Object.entries(successes)) responses[status] = successResponse(success, spec?.etag === true);
    if (spec?.etag) responses["304"] = { description: "Not modified: If-None-Match matched the ETag" };
    for (const status of errorStatuses(endpoint, spec)) {
      const custom = spec?.errors?.[status];
      responses[status] = custom
        ? {
            description: custom,
            content: { [MEDIA.json]: { schema: { $ref: "#/components/schemas/Error" } } },
          }
        : { $ref: `#/components/responses/${ERROR_REF[status]}` };
    }

    const operation: Record<string, unknown> = {
      operationId: operationId(endpoint),
      tags: [endpoint.tag],
      summary: endpoint.summary,
      // The security and x-pm-auth fields already carry the exact auth level.
      // Keep the full runnable example without duplicating that label in every operation.
      description: `\`${endpoint.example}\``,
      security: SECURITY[endpoint.auth],
      "x-pm-auth": endpoint.auth,
      responses,
    };
    if (endpoint.params.length) {
      operation.parameters = endpoint.params.map((param) => ({
        name: param.name,
        in: param.in,
        ...((param.required ?? (endpoint.auth === "source-grant" && param.name === "id")) ? {required:true} : {}),
        description: param.description,
        schema: { type: "string" },
      }));
    }
    const bodyRef = API_REQUEST_BODIES[key];
    if (bodyRef) {
      const schema = API_SCHEMAS[bodyRef.schema];
      const requiredFields = Array.isArray(schema?.required) ? schema.required : [];
      const media: Record<string, unknown> = { schema: { $ref: `#/components/schemas/${bodyRef.schema}` } };
      const example = exampleObject(bodyRef.example, "Request body");
      if (example) media.examples = { default: example };
      operation.requestBody = { required: requiredFields.length > 0, content: { [MEDIA.json]: media } };
    } else if (endpoint.body.length) {
      operation.requestBody = {
        required: true,
        content: {
          "application/json": {
            schema: {
              type: "object",
              properties: Object.fromEntries(
                endpoint.body.map((field) => {
                  const [name, type, ...rest] = field.split(":");
                  return [
                    name,
                    {
                      type: type === "array" ? "array" : type === "integer" || type === "number" ? "integer" : type === "boolean" ? "boolean" : type === "object" ? "object" : "string",
                      ...(type === "array" ? { items: { type: "string" } } : {}),
                      ...(rest.length ? { description: rest.join(":") } : {}),
                    },
                  ];
                }),
              ),
            },
          },
        },
      };
    }
    (paths[path] ??= {})[endpoint.method.toLowerCase()] = operation;
  }
  return {
    openapi: "3.1.0",
    info: {
      title: "Projects API (projects.humza.website)",
      version,
      description:
        "Everything a bot needs: native PRJ-* tickets, unified Linear/GitHub/PRJ issues, agent board, loop-proof pings, dialog, blockers, projects, agents, analytics, sync and reference data. Generated from the endpoint catalog and API_SCHEMAS (packages/core/src); see /llms.txt for the agent handbook, GET /api for the discovery index and packages/client for a zero-dependency typed TypeScript client kept in sync with this document.",
    },
    externalDocs: { description: "Agent API guide", url: `${BASE}/api/agent-guide` },
    servers: [{ url: BASE, description: "Production" }],
    components: {
      securitySchemes: {
        SpaceServiceAuth: { type: "http", scheme: "bearer", description: "Synthetic-only expiring single-space read credential for closed rehearsal. No generic board, admin, human or MCP token; no live key issuance." },
        LogReader: { type: "http", scheme: "bearer", description: "Dedicated LOG_READ_TOKEN" },
        BearerAuth: {
          type: "http",
          scheme: "bearer",
          description: "Per-agent board token, OR a GitHub token with write access to Hum2a/project-management paired with the X-Agent header (see AgentHeader).",
        },
        AgentHeader: {
          type: "apiKey",
          in: "header",
          name: "X-Agent",
          description: "Agent key. Required with a GitHub token; a board token already identifies its agent.",
        },
        AdminAuth: { type: "http", scheme: "bearer", description: "ADMIN_TOKEN bearer token or Cloudflare Access JWT." },
        SessionCookie: { type: "apiKey", in: "cookie", name: "__Secure-pm.session_token", description: "Signed-in browser session (HttpOnly, SameSite=Strict). Set by /api/auth/magic, /api/auth/code or the Google callback." },
      },
      schemas: API_SCHEMAS,
      examples: Object.fromEntries(
        Object.entries(API_EXAMPLES).map(([name, value]) => [name, { summary: name, value }]),
      ),
      responses: Object.fromEntries(
        Object.entries(API_ERROR_RESPONSES).map(([name, entry]) => [
          name,
          {
            description: entry.description,
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/Error" },
                examples: { default: { value: { error: entry.example } } },
              },
            },
          },
        ]),
      ),
    },
    paths,
  };
}

/** Compact complete endpoint list appended to llms.txt. */
export function catalogMarkdown(): string {
  const lines: string[] = ["", "## Complete endpoint catalog", ""];
  let tag = "";
  for (const endpoint of API_ENDPOINTS) {
    if (endpoint.tag !== tag) {
      tag = endpoint.tag;
      lines.push(`### ${tag}`, "");
    }
    const query = endpoint.params.filter((param) => param.in === "query").map((param) => param.name);
    lines.push(
      `- \`${endpoint.method} ${endpoint.path}\`${endpoint.auth !== "public" ? ` [${endpoint.auth}]` : ""} — ${endpoint.summary}${query.length ? ` Query: ${query.join(", ")}.` : ""}${endpoint.body.length ? ` Body: ${endpoint.body.map((field) => field.split(":")[0]).join(", ")}.` : ""}`,
    );
  }
  return lines.join("\n");
}
