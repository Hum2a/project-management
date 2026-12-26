import { hashBoardToken, parseMagicFragment } from "@pm/core";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { OWNER_ACCOUNT, withAccount } from "../src/account-scope.ts";
import { databaseEnforcesIsolation, resetIsolationCheckForTests, SYSTEM_TABLES } from "../src/accounts/session.ts";
import worker from "../src/index.ts";
import { getSql } from "../src/db.ts";
import { loopback } from "./seeded-database.ts";

// Runs only from scripts/accounts-ci-db.mjs, which creates the restricted
// `pm_app` role on a loopback database and passes both URLs.
const appUrl = process.env.PM_ACCOUNTS_APP_URL ?? "";
const adminUrl = process.env.PM_ACCOUNTS_ADMIN_URL ?? "";
const enabled = loopback(appUrl.replace(/:[^:@/]+@/, "@")) && loopback(adminUrl.replace(/:[^:@/]+@/, "@"));

const ORIGIN = "http://pm.test";
const OWNER = "owner@example.test";
const FRIEND = "friend@example.test";
const COLLABORATOR = "collab@example.test";
const STRANGER = "stranger@example.test";
const DATA_TABLES = [
  "agent_board_posts", "agent_board_reactions", "agent_board_reads", "agent_board_tokens",
  "agent_ping_breakers", "agent_pings", "ai_cache", "ai_usage", "attachments", "blocker_ping_state",
  "comments", "cycles", "digest_sends", "digest_summaries", "documents", "github_pending_issues",
  "github_pull_requests", "idempotency_keys", "issue_events", "issue_relations", "issues", "labels",
  "mcp_credentials", "milestones", "native_tickets", "notification_preferences", "notification_rules", "notifications",
  "outbound_webhook_deliveries", "outbound_webhooks",
  "preferences", "project_agent_restrictions", "project_restriction_denials", "project_updates", "projects", "reconcile_state", "reconciliations", "repo_ci_checks",
  "repo_commit_days", "repo_project_map", "saved_views", "sources", "sync_runs", "sync_state", "teams",
  "ticket_attachments", "ticket_links", "users", "webhook_receipts", "weekly_digest_sends", "weekly_digests",
  "space_memberships", "space_project_assignments", "space_service_grants", "space_service_principals", "account_spaces",
];

const mail: { to: string; url: string; code: string }[] = [];
let ip = 0;

function env(overrides: Record<string, unknown> = {}) {
  return {
    DATABASE_URL: appUrl,
    ADMIN_TOKEN: "test-admin",
    ACCOUNTS_ENABLED: "true",
    AUTH_SECRET: "test-secret-that-is-long-enough-0123456789",
    TOKEN_ENCRYPTION_KEY: "test-token-encryption-key-32chars!!",
    SITE_ORIGIN: ORIGIN,
    OWNER_EMAIL: OWNER,
    LINK_MAIL: {
      link: async (to: string, url: string, code: string) => void mail.push({ to, url, code }),
      invite: async () => undefined,
    },
    ASSETS: { fetch: () => Promise.resolve(new Response("asset")) },
    ...overrides,
  };
}

/** A browser: keeps cookies, sends Origin on writes, and a fresh client IP per call. */
class Browser {
  cookies = new Map<string, string>();
  constructor(private readonly overrides: Record<string, unknown> = {}) {}

  async fetch(path: string, init: { method?: string; body?: unknown; bearer?: string; origin?: string | null } = {}) {
    const headers = new Headers({ "cf-connecting-ip": `198.51.100.${(ip++ % 200) + 20}` });
    if (init.body !== undefined) headers.set("content-type", "application/json");
    if (path === "/api/mcp" || path.endsWith("/service/mcp")) {
      headers.set("accept", "application/json, text/event-stream");
      headers.set("mcp-protocol-version", "2025-11-25");
    }
    if (init.method && init.method !== "GET" && init.origin !== null) headers.set("origin", init.origin ?? ORIGIN);
    if (init.bearer) headers.set("authorization", `Bearer ${init.bearer}`);
    else if (this.cookies.size) headers.set("cookie", [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; "));
    const request = new Request(ORIGIN + path, {
      method: init.method ?? "GET",
      headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
    const waits: Promise<unknown>[] = [];
    const response = await worker.fetch(request, env(this.overrides) as never, {
      waitUntil: (promise: Promise<unknown>) => void waits.push(promise),
      passThroughOnException: () => undefined,
    } as unknown as ExecutionContext);
    await Promise.allSettled(waits);
    for (const line of response.headers.getSetCookie()) {
      const [pair, ...attributes] = line.split(";");
      const index = pair!.indexOf("=");
      const name = pair!.slice(0, index).trim();
      const value = pair!.slice(index + 1).trim();
      const expired = attributes.some((a) => /max-age=0\b/i.test(a.trim())) || value === "";
      if (expired) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
    return response;
  }

  async json<T = Record<string, unknown>>(path: string, init: { method?: string; body?: unknown; bearer?: string; origin?: string | null } = {}) {
    const response = await this.fetch(path, init);
    return { status: response.status, body: (await response.json().catch(() => ({}))) as T };
  }

  async signIn(email: string) {
    const before = mail.length;
    const sent = await this.json("/api/auth/link", { method: "POST", body: { email } });
    expect(sent).toEqual({ status: 200, body: { ok: true } });
    const message = mail.slice(before).find((m) => m.to === email);
    expect(message, `no sign-in link mailed to ${email}`).toBeTruthy();
    const url = new URL(message!.url);
    expect(url.origin + url.pathname).toBe(ORIGIN + "/login");
    const magic = parseMagicFragment(url.hash);
    expect(magic).not.toBeNull();
    const verified = await this.json("/api/auth/magic", { method: "POST", body: { token: magic!.token } });
    expect(verified.status).toBe(200);
    return magic!.token;
  }
}

describe.skipIf(!enabled)("accounts: sign-in and isolation on a restricted role", () => {
  let admin: pg.Client;
  let ownerProjects = 0;
  const owner = new Browser();
  const friend = new Browser();
  const collaborator = new Browser();
  let friendAccount = "";

  // Leaves only the original account: later CI steps (e2e) run as a superuser
  // with sign-in off, which refuses to serve while other accounts exist.
  async function cleanUp() {
    for (const table of [...DATA_TABLES, "account_counters"]) {
      await admin.query(`DELETE FROM ${table} WHERE account_id <> $1`, [OWNER_ACCOUNT]);
    }
    await admin.query(`DELETE FROM account_members; DELETE FROM account_invitations; DELETE FROM account_suspensions;
      DELETE FROM auth_session; DELETE FROM auth_identity; DELETE FROM auth_verification; DELETE FROM auth_user;
      DELETE FROM auth_rate; UPDATE accounts SET owner_user = NULL`);
    await admin.query("DELETE FROM accounts WHERE id <> $1", [OWNER_ACCOUNT]);
  }

  beforeAll(async () => {
    admin = new pg.Client(adminUrl);
    await admin.connect();
    await cleanUp();
    ownerProjects = Number((await admin.query("SELECT count(*) FROM projects")).rows[0].count);
    resetIsolationCheckForTests();
  });
  afterAll(async () => {
    if (admin) await cleanUp();
    await admin?.end();
    resetIsolationCheckForTests();
  });

  it("refuses to open while the database role can bypass isolation", async () => {
    resetIsolationCheckForTests();
    const superuser = new Browser({ DATABASE_URL: adminUrl });
    const blocked = await superuser.json("/api/projects");
    expect(blocked.status).toBe(503);
    resetIsolationCheckForTests();
  });

  it("fails closed when a non-project data table is unprotected or its policy is broadened", async () => {
    const caller = new Browser();
    async function assertBlocked(change: string, restore: string) {
      await admin.query(change);
      try {
        resetIsolationCheckForTests();
        expect((await caller.json("/api/projects")).status).toBe(503);
      } finally {
        await admin.query(restore);
        resetIsolationCheckForTests();
      }
      expect(await databaseEnforcesIsolation(env() as never)).toBe(true);
    }
    expect(await databaseEnforcesIsolation(env() as never)).toBe(true);
    await assertBlocked("ALTER TABLE comments DISABLE ROW LEVEL SECURITY", "ALTER TABLE comments ENABLE ROW LEVEL SECURITY");
    await assertBlocked(
      "ALTER POLICY account_isolation ON comments USING (true) WITH CHECK (true)",
      "ALTER POLICY account_isolation ON comments USING (account_id = nullif(current_setting('app.account', true), '')::uuid) WITH CHECK (account_id = nullif(current_setting('app.account', true), '')::uuid)",
    );
    await assertBlocked("CREATE POLICY isolation_guard_fixture ON comments USING (true)", "DROP POLICY isolation_guard_fixture ON comments");
    await assertBlocked("CREATE TABLE isolation_guard_fixture (id text PRIMARY KEY)", "DROP TABLE isolation_guard_fixture");
  });

  it("accepts exactly migration 1024's restrictive space boundary and fails closed on policy, role, helper and ACL drift", async () => {
    const caller = new Browser();
    const projectBoundary = "CREATE POLICY pm_space_boundary ON projects AS RESTRICTIVE TO PUBLIC USING (current_user <> 'pm_space_app' OR public.pm_space_project_allowed(account_id,id,false))";
    const cleanFunction = (await admin.query("SELECT pg_get_functiondef('public.pm_space_project_allowed(uuid,text,boolean)'::regprocedure) AS def")).rows[0].def as string;
    async function assertBlocked(change: string, restore: string) {
      await admin.query(change);
      try {
        resetIsolationCheckForTests();
        expect((await caller.json("/api/projects")).status).toBe(503);
      } finally {
        await admin.query(restore);
        resetIsolationCheckForTests();
      }
      expect(await databaseEnforcesIsolation(env() as never)).toBe(true);
    }
    expect(await databaseEnforcesIsolation(env() as never)).toBe(true);
    await assertBlocked(
      "ALTER POLICY pm_space_boundary ON projects USING (true)",
      "ALTER POLICY pm_space_boundary ON projects USING (current_user <> 'pm_space_app' OR public.pm_space_project_allowed(account_id,id,false))",
    );
    await assertBlocked("DROP POLICY pm_space_boundary ON projects", projectBoundary);
    await assertBlocked(
      "DROP POLICY pm_space_boundary ON projects; CREATE POLICY pm_space_boundary ON projects TO PUBLIC USING (true)",
      "DROP POLICY pm_space_boundary ON projects; " + projectBoundary,
    );
    await assertBlocked(
      "ALTER POLICY pm_space_boundary ON issues WITH CHECK (true)",
      "ALTER POLICY pm_space_boundary ON issues WITH CHECK (current_user <> 'pm_space_app' OR public.pm_space_issue_allowed(account_id,id,true))",
    );
    await assertBlocked(
      "CREATE POLICY unknown_restrictive ON comments AS RESTRICTIVE USING (true)",
      "DROP POLICY unknown_restrictive ON comments",
    );
    await assertBlocked(
      "CREATE OR REPLACE FUNCTION public.pm_space_project_allowed(row_account uuid,row_project text,write_access boolean DEFAULT false) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$ SELECT true $$",
      cleanFunction,
    );
    await assertBlocked(
      "ALTER FUNCTION pm_space_issue_allowed(uuid,text,boolean) SET search_path TO public",
      "ALTER FUNCTION pm_space_issue_allowed(uuid,text,boolean) SET search_path TO pg_catalog,public",
    );
    await assertBlocked(
      "GRANT EXECUTE ON FUNCTION pm_space_project_allowed(uuid,text,boolean) TO PUBLIC",
      "REVOKE EXECUTE ON FUNCTION pm_space_project_allowed(uuid,text,boolean) FROM PUBLIC",
    );
    await assertBlocked("ALTER ROLE pm_space_app LOGIN", "ALTER ROLE pm_space_app NOLOGIN");
    await assertBlocked("GRANT pm_space_app TO pm_app WITH INHERIT TRUE", "GRANT pm_space_app TO pm_app WITH INHERIT FALSE");
    await assertBlocked("GRANT SELECT ON attachments TO pm_space_app", "REVOKE SELECT ON attachments FROM pm_space_app");
    await assertBlocked("REVOKE SELECT ON comments FROM pm_space_app", "GRANT SELECT ON comments TO pm_space_app");
    await assertBlocked("GRANT SELECT (raw) ON issue_relations TO pm_space_app", "REVOKE SELECT (raw) ON issue_relations FROM pm_space_app");
    await assertBlocked("REVOKE SELECT (direction) ON issue_relations FROM pm_space_app", "GRANT SELECT (direction) ON issue_relations TO pm_space_app");
    await assertBlocked("GRANT SELECT (email) ON auth_user TO pm_space_app", "REVOKE SELECT (email) ON auth_user FROM pm_space_app");
    await assertBlocked("GRANT UPDATE (project_id) ON issues TO pm_space_app", "REVOKE UPDATE (project_id) ON issues FROM pm_space_app");
    await assertBlocked("GRANT INSERT ON account_audit TO pm_space_app", "REVOKE INSERT ON account_audit FROM pm_space_app");
    await assertBlocked(
      "GRANT EXECUTE ON FUNCTION account_for_board_token(text) TO pm_space_app",
      "REVOKE EXECUTE ON FUNCTION account_for_board_token(text) FROM pm_space_app",
    );
  });

  it("fails closed on staged service role, credential ACL, and exact helper drift", async () => {
    const caller = new Browser();
    async function assertBlocked(change: string, restore: string) {
      await admin.query(change);
      try {
        resetIsolationCheckForTests();
        expect((await caller.json("/api/projects")).status).toBe(503);
      } finally {
        await admin.query(restore);
        resetIsolationCheckForTests();
      }
      expect(await databaseEnforcesIsolation(env() as never)).toBe(true);
    }
    expect(await databaseEnforcesIsolation(env() as never)).toBe(true);
    await assertBlocked("GRANT SELECT ON projects TO pm_space_service", "REVOKE SELECT ON projects FROM pm_space_service");
    await assertBlocked("GRANT SELECT (email) ON auth_user TO pm_space_service", "REVOKE SELECT (email) ON auth_user FROM pm_space_service");
    await assertBlocked("GRANT SELECT ON space_service_credentials TO pm_app", "REVOKE SELECT ON space_service_credentials FROM pm_app");
    await assertBlocked("GRANT EXECUTE ON FUNCTION account_for_space_service_token(text) TO pm_space_service", "REVOKE EXECUTE ON FUNCTION account_for_space_service_token(text) FROM pm_space_service");
    await assertBlocked("GRANT EXECUTE ON FUNCTION pm_space_issue_allowed(uuid,text,boolean) TO pm_space_service", "REVOKE EXECUTE ON FUNCTION pm_space_issue_allowed(uuid,text,boolean) FROM pm_space_service");
    await assertBlocked("ALTER FUNCTION pm_space_service_project_rows(uuid,uuid,uuid,integer,integer) SECURITY INVOKER", "ALTER FUNCTION pm_space_service_project_rows(uuid,uuid,uuid,integer,integer) SECURITY DEFINER");
    await assertBlocked("GRANT EXECUTE ON FUNCTION pm_space_service_context_allowed(uuid,uuid,uuid) TO PUBLIC", "REVOKE EXECUTE ON FUNCTION pm_space_service_context_allowed(uuid,uuid,uuid) FROM PUBLIC");
    await assertBlocked("ALTER ROLE pm_space_service LOGIN", "ALTER ROLE pm_space_service NOLOGIN");
  });

  it("fails closed on 1026 owner-management helper permissions and definition drift", async () => {
    const caller=new Browser();
    const signature="pm_space_manage_service(uuid,uuid,text,text,uuid,text,text,text,integer,integer)";
    async function assertBlocked(change:string,restore:string) {
      await admin.query(change);
      try {resetIsolationCheckForTests();expect((await caller.json("/api/projects")).status).toBe(503);}
      finally {await admin.query(restore);resetIsolationCheckForTests();}
      expect(await databaseEnforcesIsolation(env() as never)).toBe(true);
    }
    expect(await databaseEnforcesIsolation(env() as never)).toBe(true);
    await assertBlocked(`GRANT EXECUTE ON FUNCTION ${signature} TO PUBLIC`,`REVOKE EXECUTE ON FUNCTION ${signature} FROM PUBLIC`);
    await assertBlocked(`GRANT EXECUTE ON FUNCTION ${signature} TO pm_space_app`,`REVOKE EXECUTE ON FUNCTION ${signature} FROM pm_space_app`);
    await assertBlocked(`GRANT EXECUTE ON FUNCTION ${signature} TO pm_space_service`,`REVOKE EXECUTE ON FUNCTION ${signature} FROM pm_space_service`);
    await assertBlocked(`ALTER FUNCTION ${signature} SECURITY INVOKER`,`ALTER FUNCTION ${signature} SECURITY DEFINER`);
    await assertBlocked(`ALTER FUNCTION ${signature} SET search_path TO public`,`ALTER FUNCTION ${signature} SET search_path TO pg_catalog,public`);
    await assertBlocked(`REVOKE EXECUTE ON FUNCTION ${signature} FROM pm_app`,`GRANT EXECUTE ON FUNCTION ${signature} TO pm_app`);
  });

  it("rechecks the sign-in-off fallback after a second account is created", async () => {
    resetIsolationCheckForTests();
    const legacy = new Browser({ ACCOUNTS_ENABLED: undefined, DATABASE_URL: adminUrl });
    expect((await legacy.json("/api/projects")).status).toBe(200);
    const other = crypto.randomUUID();
    await admin.query("INSERT INTO accounts (id, name) VALUES ($1, 'Fallback isolation fixture')", [other]);
    try {
      // Do not reset the isolate between these two requests: the previous
      // permissive fallback must never be reused after a second account exists.
      expect((await legacy.json("/api/projects")).status).toBe(503);
    } finally {
      await admin.query("DELETE FROM accounts WHERE id = $1", [other]);
      resetIsolationCheckForTests();
    }
  });

  it("Projects MCP enforces the dedicated grant against real account RLS", async () => {
    const allowed = crypto.randomUUID();
    const foreign = crypto.randomUUID();
    const slug = crypto.randomUUID();
    const space = `mcp-${slug}-allowed`;
    const sibling = `mcp-${slug}-sibling`;
    const other = `mcp-${slug}-other`;
    await admin.query("INSERT INTO accounts (id, name) VALUES ($1, 'MCP fixture'), ($2, 'MCP other fixture')", [allowed, foreign]);
    await admin.query("INSERT INTO projects (id, name, account_id) VALUES ($1, 'Granted project', $4), ($2, 'Sibling project', $4), ($3, 'Other account project', $5)", [space, sibling, other, allowed, foreign]);
    const refs = ["PRJ-99901", "PRJ-99902", "PRJ-99903", "PRJ-99904"];
    const [ownId, blockerId, siblingId, foreignId] = refs.map((ref) => `mcp-${slug}-${ref}`);
    for (const [id, ref, project, account, agent] of [
      [ownId, refs[0], space, allowed, "dot"], [blockerId, refs[1], space, allowed, "muse"],
      [siblingId, refs[2], sibling, allowed, "dot"], [foreignId, refs[3], other, foreign, "dot"],
    ]) {
      await admin.query(`INSERT INTO issues
        (id, display_id, identifier, title, description, kind, state_type, source_kind, project_id, account_id, agent_key)
        VALUES ($1, $2, $2, $2, 'description omitted by MCP', 'issue', 'unstarted', 'projects', $3, $4, $5)`,
        [id, ref, project, account, agent]);
    }
    for (const id of [blockerId, siblingId, foreignId]) {
      await admin.query(`INSERT INTO issue_relations (id, issue_id, related_issue_id, type, direction, account_id)
        VALUES ($1, $2, $3, 'blocks', 'incoming', $4)`, [`${slug}-${id}`, ownId, id, allowed]);
    }

    const hex = (bytes: Uint8Array) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
    const token = `pm_mcp_${hex(crypto.getRandomValues(new Uint8Array(32)))}`;
    const tokenHash = hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token))));
    const grants = JSON.stringify([{ tokenHash, accountId: allowed, agent: "dot", projectIds: [space, other] }]);
    const binding = env({ MCP_ENABLED: "true", MCP_READ_GRANTS: grants });
    function rpc(method: string, params: unknown, bearer = token, vars = binding) {
      return worker.fetch(new Request(`${ORIGIN}/api/mcp`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${bearer}`, accept: "application/json, text/event-stream",
          "content-type": "application/json", "mcp-protocol-version": "2025-11-25",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      }), vars as never, {
        waitUntil: () => undefined, passThroughOnException: () => undefined,
      } as unknown as ExecutionContext);
    }
    async function call(name: string, args: Record<string, unknown>, vars = binding) {
      const response = await rpc("tools/call", { name, arguments: args }, token, vars);
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toBe("private, no-store");
      const body = await response.json() as { result: { isError?: boolean; content: { text: string }[] } };
      const text = body.result.content[0]!.text;
      return body.result.isError ? { error: text } : JSON.parse(text);
    }

    const initialized = await rpc("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "fixture", version: "1" } });
    expect(initialized.status).toBe(200);
    expect((await rpc("tools/list", {}, "test-admin")).status).toBe(401);
    expect((await rpc("tools/list", {}, token, env({ MCP_ENABLED: "true", MCP_READ_GRANTS: "[]" }))).status).toBe(401);
    expect((await rpc("tools/list", {}, token, env({ MCP_READ_GRANTS: grants }))).status).toBe(404);
    expect((await new Browser().json("/api/projects", { bearer: token })).status).toBe(401);
    expect(await call("projects_list_spaces", {})).toMatchObject({ items: [{ spaceId: space, name: "Granted project" }] });
    const work = await call("projects_get_work", { spaceId: space });
    expect(work.items).toHaveLength(1);
    expect(work.items[0]).toMatchObject({ ticketRef: refs[0], blockedByVisible: true });
    const ticket = await call("projects_get_ticket", { spaceId: space, ticketRef: refs[0] });
    expect(ticket.dependencies.map((dependency: { ticketRef: string }) => dependency.ticketRef)).toEqual([refs[1]]);
    expect(JSON.stringify(ticket)).not.toContain("description omitted by MCP");
    const missing = await call("projects_get_ticket", { spaceId: space, ticketRef: "PRJ-99999" });
    expect(missing).toEqual({ error: "Not found" });
    expect(await call("projects_get_ticket", { spaceId: space, ticketRef: refs[2] })).toEqual(missing);
    expect(await call("projects_get_ticket", { spaceId: other, ticketRef: refs[3] })).toEqual(missing);
    expect(await call("projects_get_work", { spaceId: sibling })).toEqual(missing);

    const shared = env({
      MCP_ENABLED: "true",
      MCP_READ_GRANTS: JSON.stringify([{ tokenHash, accountId: allowed, agent: "dot", projectSet: "shared" }]),
      MCP_READ_PROJECT_SETS: JSON.stringify({ shared: { accountId: allowed, projectIds: [space, other] } }),
    });
    expect(await call("projects_list_spaces", {}, shared)).toEqual({
      items: [{ spaceId: space, name: "Granted project" }], nextCursor: null,
    });
    expect(await call("projects_get_work", { spaceId: space }, shared)).toEqual(work);
    expect(await call("projects_get_ticket", { spaceId: other, ticketRef: refs[3] }, shared)).toEqual(missing);
    expect(await call("projects_get_ticket", { spaceId: sibling, ticketRef: refs[2] }, shared)).toEqual(missing);

    // A real database-backed key must work as the restricted runtime role,
    // and the actual internal dispatch must create a native ticket without
    // forwarding the raw MCP secret to the REST endpoint.
    const credentialId = crypto.randomUUID();
    await admin.query(`INSERT INTO mcp_credentials
      (id, account_id, agent, token_hash, project_ids, capabilities)
      VALUES ($1, $2, 'dot', $3, $4::jsonb, '["read","write"]'::jsonb)`,
      [credentialId, allowed, tokenHash, JSON.stringify([space])]);
    const dbBinding = env({ MCP_ENABLED: "true", MCP_READ_GRANTS: "[]" });
    expect((await rpc("tools/list", {}, token, dbBinding)).status).toBe(200);
    const creation = await call("projects_call_endpoint", {
      method: "POST", path: "/api/tickets",
      body: { project: space, agent: "dot", title: "MCP fixture ticket", type: "bug" },
    }, dbBinding);
    expect(creation.status).toBe(201);
    expect(creation.body.key).toMatch(/^PRJ-/);
    const persisted = await admin.query("SELECT account_id, project_id, title FROM issues WHERE display_id = $1 AND account_id = $2", [creation.body.key, allowed]);
    expect(persisted.rows).toContainEqual({ account_id: allowed, project_id: space, title: "MCP fixture ticket" });
    await admin.query("UPDATE mcp_credentials SET revoked_at = now() WHERE id = $1", [credentialId]);
    expect((await rpc("tools/list", {}, token, dbBinding)).status).toBe(401);

  });

  it("sends signed-out visitors away and keeps public routes open", async () => {
    const visitor = new Browser();
    expect((await visitor.json("/api/projects")).status).toBe(401);
    expect((await visitor.json("/api/projects")).body).toEqual({ error: "sign in required" });
    expect((await visitor.json("/api/tickets")).status).toBe(401);
    expect((await visitor.json("/api/auth/me")).status).toBe(401);
    expect((await visitor.json("/api/health")).status).toBe(200);
    expect((await visitor.json("/api/auth/methods")).body).toMatchObject({ enabled: true, methods: { link: true } });
    // An unknown bearer is not a way in either.
    expect((await visitor.json("/api/projects", { bearer: "pmb_not-a-real-token" })).status).toBe(401);
  });

  it("never mails a link to an address that is not invited, and answers the same way", async () => {
    const before = mail.length;
    const stranger = new Browser();
    expect(await stranger.json("/api/auth/link", { method: "POST", body: { email: STRANGER } })).toEqual({ status: 200, body: { ok: true } });
    expect(mail.length).toBe(before);
  });

  it("signs the owner into the original account with every existing project", async () => {
    const token = await owner.signIn(OWNER);
    const me = await owner.json<{ account: { id: string; role: string }; siteAdmin: boolean }>("/api/auth/me");
    expect(me.status).toBe(200);
    expect(me.body.account).toMatchObject({ id: OWNER_ACCOUNT, role: "owner" });
    expect(me.body.siteAdmin).toBe(true);
    const projects = await owner.json<{ projects: unknown[] }>("/api/projects");
    expect(projects.status).toBe(200);
    expect(projects.body.projects.length).toBe(ownerProjects);
    // A sign-in link works once.
    const replay = new Browser();
    expect((await replay.json("/api/auth/magic", { method: "POST", body: { token } })).status).toBe(401);
    expect(replay.cookies.size).toBe(0);
    // The emailed 6-digit code signs in on its own, and an unexpired code is not stored in plain text.
    const coded = new Browser();
    const before = mail.length;
    expect(await coded.json("/api/auth/link", { method: "POST", body: { email: OWNER } })).toEqual({ status: 200, body: { ok: true } });
    const message = mail.slice(before).find((m) => m.to === OWNER)!;
    expect(message.code).toMatch(/^\d{6}$/);
    const stored = await admin.query("SELECT value FROM auth_verification WHERE identifier = $1", [`sign-in-otp-${OWNER}`]);
    expect(stored.rows[0]?.value).not.toContain(message.code);
    const wrong = message.code === "000000" ? "111111" : "000000";
    expect((await coded.json("/api/auth/code", { method: "POST", body: { email: OWNER, code: wrong } })).status).toBe(401);
    expect((await coded.json("/api/auth/code", { method: "POST", body: { email: OWNER, code: message.code } })).status).toBe(200);
    expect((await coded.json("/api/auth/me")).status).toBe(200);
    // The code also works once.
    expect((await new Browser().json("/api/auth/code", { method: "POST", body: { email: OWNER, code: message.code } })).status).toBe(401);
  });

  it("blocks cookie-authenticated writes from foreign or absent origins", async () => {
    const target = { method: "POST", body: { account: OWNER_ACCOUNT } };
    for (const origin of ["http://evil.test", null]) {
      const response = await owner.fetch("/api/auth/switch", { ...target, origin });
      expect(response.status).toBe(403);
      expect(response.headers.getSetCookie()).toEqual([]);
      expect(await response.json()).toEqual({ error: "cross-origin write denied" });
    }
    expect((await owner.json("/api/auth/switch", target)).status).toBe(200);
    expect((await owner.json("/api/auth/me")).status).toBe(200);
  });

  it("gives an invited friend a new, empty account that cannot see the owner's data", async () => {
    const invited = await owner.json("/api/site/invitations", { method: "POST", body: { email: FRIEND } });
    expect(invited.status).toBe(201);
    await friend.signIn(FRIEND);
    const me = await friend.json<{ account: { id: string; role: string; name: string }; accounts: unknown[]; siteAdmin: boolean }>("/api/auth/me");
    expect(me.body.account.role).toBe("owner");
    expect(me.body.account.id).not.toBe(OWNER_ACCOUNT);
    expect(me.body.accounts).toHaveLength(1);
    expect(me.body.siteAdmin).toBe(false);
    friendAccount = me.body.account.id;

    expect((await friend.json<{ projects: unknown[] }>("/api/projects")).body.projects).toEqual([]);
    expect((await friend.json<{ tickets: unknown[] }>("/api/tickets")).body.tickets).toEqual([]);
    // Switching into the owner's account is refused; the cookie cannot be forged into it either.
    expect((await friend.json("/api/auth/switch", { method: "POST", body: { account: OWNER_ACCOUNT } })).status).toBe(404);
    friend.cookies.set("pm_account", OWNER_ACCOUNT);
    expect((await friend.json<{ account: { id: string } }>("/api/auth/me")).body.account.id).toBe(friendAccount);
    expect((await friend.json<{ projects: unknown[] }>("/api/projects")).body.projects).toEqual([]);
    friend.cookies.delete("pm_account");
    // Site administration belongs to the owner alone.
    expect((await friend.json("/api/site/invitations")).status).toBe(403);
  });

  it("keeps each account's tickets, numbering and agent tokens to itself", async () => {
    const created = await friend.json<{ key: string; id: string }>("/api/tickets", { method: "POST", body: { type: "task", title: "friend-only ticket" } });
    expect(created.status).toBe(201);
    expect(created.body.key).toBe("PRJ-1");
    expect(created.body.id).toContain(friendAccount);

    const ownerTickets = await owner.json<{ tickets: { title: string }[] }>("/api/tickets?limit=200");
    expect(ownerTickets.body.tickets.some((t) => t.title === "friend-only ticket")).toBe(false);

    const issued = await friend.json<{ token: string }>("/api/account/tokens", { method: "POST", body: { agent: "claude" } });
    expect(issued.status).toBe(201);
    const bot = new Browser();
    const botTickets = await bot.json<{ tickets: { title: string }[] }>("/api/tickets", { bearer: issued.body.token });
    expect(botTickets.body.tickets.map((t) => t.title)).toEqual(["friend-only ticket"]);
    expect((await bot.json<{ projects: unknown[] }>("/api/projects", { bearer: issued.body.token })).body.projects).toEqual([]);
    // A friend's token can never reach the owner's account, even with the account cookie set.
    bot.cookies.set("pm_account", OWNER_ACCOUNT);
    expect((await bot.json<{ projects: unknown[] }>("/api/projects", { bearer: issued.body.token })).body.projects).toEqual([]);

    // The owner's tools still see everything.
    expect((await new Browser().json<{ projects: unknown[] }>("/api/projects", { bearer: "test-admin" })).body.projects.length).toBe(ownerProjects);
  });

  it("issues an MCP credential scoped to more than 100 projects (select-all payload)", async () => {
    const ids = Array.from({ length: 150 }, (_, i) => `payload-project-${i}-${"x".repeat(24)}`);
    for (const [i, id] of ids.entries()) {
      await admin.query("INSERT INTO projects (id, name, account_id) VALUES ($1, $2, $3)", [id, `Payload project ${i}`, friendAccount]);
    }
    const body = { agent: "muse", projectIds: ids, capabilities: ["read", "write", "admin", "super_admin"] };
    expect(JSON.stringify(body).length).toBeGreaterThan(4000);
    const issued = await friend.json<{ id: string; token: string; projectIds: string[] }>("/api/account/mcp-credentials", { method: "POST", body });
    expect(issued.status).toBe(201);
    expect(issued.body.projectIds).toHaveLength(150);
    const patched = await friend.json<{ projectIds: string[] }>(`/api/account/mcp-credentials/${issued.body.id}`, {
      method: "PATCH", body: { projectIds: ids.slice().reverse() },
    });
    expect(patched.status).toBe(200);
    expect(patched.body.projectIds).toHaveLength(150);
    expect((await friend.json(`/api/account/mcp-credentials/${issued.body.id}`, { method: "DELETE" })).status).toBe(200);
    await admin.query("DELETE FROM projects WHERE id = ANY($1)", [ids]);
  });

  it("classifies MCP credentials explicitly without silently changing legacy grants", async () => {
    const projects = ["explicit-scope-a", "explicit-scope-b"];
    for (const id of projects) await admin.query("INSERT INTO projects (id, name, account_id) VALUES ($1, $1, $2)", [id, friendAccount]);
    const activated = new Browser({ MCP_EXPLICIT_SCOPES: "true" });
    activated.cookies = new Map(friend.cookies);
    const ordinary = new Browser({ MCP_ENABLED: "true" }); // classification flag is off
    const body = { agent: "dot", projectIds: [projects[0]], capabilities: ["read", "write", "admin", "super_admin"] };
    type Issued = { id: string; token: string; scopeKind: string };
    const legacy = await friend.json<Issued>("/api/account/mcp-credentials", { method: "POST", body });
    expect(legacy.status).toBe(201);
    expect(legacy.body.scopeKind).toBe("legacy-unclassified");
    const keys = [legacy.body.id];
    const rpc = async (token: string, name: string, args: Record<string, unknown>) => {
      const response = await ordinary.fetch("/api/mcp", {
        method: "POST", bearer: token, body: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } },
      });
      expect(response.status).toBe(200);
      const json = await response.json() as { result: { isError?: boolean; content: { text: string }[] } };
      return { error: json.result.isError ?? false, text: json.result.isError ? json.result.content[0]!.text : JSON.parse(json.result.content[0]!.text) };
    };
    try {
      expect((await friend.json("/api/account/mcp-credentials", {
        method: "POST", body: { ...body, scopeKind: "project-list" },
      })).status).toBe(503);
      expect((await rpc(legacy.body.token, "projects_call_endpoint", { method: "GET", path: "/api/projects" })).text.status).toBe(200);
      const classified = await activated.json<Issued>(`/api/account/mcp-credentials/${legacy.body.id}`, {
        method: "PATCH", body: { scopeKind: "project-list", projectIds: [projects[0]] },
      });
      expect(classified.status).toBe(200);
      expect(classified.body.scopeKind).toBe("project-list");
      // Same raw key, classification stays enforced even with the flag off.
      const blocked = await rpc(legacy.body.token, "projects_call_endpoint", { method: "GET", path: "/api/projects" });
      expect(blocked.text.status).toBe(403);
      expect((await rpc(legacy.body.token, "projects_list_spaces", {})).text.items.map((item: { spaceId: string }) => item.spaceId)).toEqual([projects[0]]);
      expect((await rpc(legacy.body.token, "projects_get_work", { spaceId: projects[1] })).error).toBe(true);

      const wide = await activated.json<Issued>("/api/account/mcp-credentials", {
        method: "POST", body: { agent: "muse", scopeKind: "account-wide", capabilities: ["read", "super_admin"] },
      });
      expect(wide.status).toBe(201);
      keys.push(wide.body.id);
      expect(wide.body.scopeKind).toBe("account-wide");
      expect((await rpc(wide.body.token, "projects_call_endpoint", { method: "GET", path: "/api/projects" })).text.status).toBe(200);
      expect((await rpc(wide.body.token, "projects_call_endpoint", { method: "GET", path: "/api/account/mcp-credentials" })).text.status).toBe(403);
      const newProject = "explicit-scope-new";
      projects.push(newProject);
      await admin.query("INSERT INTO projects (id, name, account_id) VALUES ($1, $1, $2)", [newProject, friendAccount]);
      expect((await rpc(wide.body.token, "projects_list_spaces", {})).text.items.map((item: { spaceId: string }) => item.spaceId)).toContain(newProject);
      expect((await friend.json(`/api/account/mcp-credentials/${wide.body.id}`, {
        method: "PATCH", body: { projectIds: [projects[0]] },
      })).status).toBe(409);
      expect((await activated.json(`/api/account/mcp-credentials/${wide.body.id}`, {
        method: "PATCH", body: { scopeKind: "legacy-unclassified" },
      })).status).toBe(400);
    } finally {
      for (const id of keys) await friend.json(`/api/account/mcp-credentials/${id}`, { method: "DELETE" });
      await admin.query("DELETE FROM projects WHERE id = ANY($1)", [projects]);
    }
  });

  it("bulk grant-all-access upgrades Grokbot keys and converts legacy grants (owner action only)", async () => {
    await admin.query("INSERT INTO projects (id, name, account_id) VALUES ($1, $2, $3)", ["bulk-project", "Bulk project", friendAccount]);
    const grok = await friend.json<{ id: string }>("/api/account/mcp-credentials", {
      method: "POST", body: { agent: "grok", projectIds: ["bulk-project"], capabilities: ["read"], expiresInDays: 30 },
    });
    expect(grok.status).toBe(201);
    const muse = await friend.json<{ id: string }>("/api/account/mcp-credentials", {
      method: "POST", body: { agent: "muse", projectIds: ["bulk-project"], capabilities: ["read"] },
    });
    // Legacy operator grant for slopbot in the friend account.
    const digest = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode("legacy-token"))))
      .map((byte) => byte.toString(16).padStart(2, "0")).join("");
    const withLegacy = new Browser({
      MCP_READ_GRANTS: JSON.stringify([{ tokenHash: digest, accountId: friendAccount, agent: "slopbot", projectIds: ["bulk-project"] }]),
    });
    withLegacy.cookies = new Map(friend.cookies);
    const bulk = await withLegacy.json<{ updated: { agent: string }[]; converted: { agent: string; token: string }[] }>(
      "/api/account/mcp-credentials/grant-all-access", { method: "POST", body: { product: "Grokbot" } },
    );
    expect(bulk.status).toBe(200);
    expect(bulk.body.updated.map((row) => row.agent)).toEqual(["grok"]);
    expect(bulk.body.converted).toHaveLength(1);
    expect(bulk.body.converted[0]!.agent).toBe("slopbot");
    expect(bulk.body.converted[0]!.token).toMatch(/^pm_mcp_/);
    const listed = await friend.json<{ credentials: { id: string; agent: string; capabilities: string[]; expiresAt: string | null; projects: unknown[] }[] }>(
      "/api/account/mcp-credentials",
    );
    const grokKey = listed.body.credentials.find((c) => c.id === grok.body.id)!;
    expect(grokKey.capabilities).toEqual(["read", "write", "admin", "super_admin"]);
    expect(grokKey.expiresAt).toBeNull();
    const museKey = listed.body.credentials.find((c) => c.id === muse.body.id)!;
    expect(museKey.capabilities).toEqual(["read"]);
    // Label + expiry editing without rotation.
    const patched = await friend.json<{ label: string; expiresAt: string | null }>(
      `/api/account/mcp-credentials/${grok.body.id}`,
      { method: "PATCH", body: { label: "mudkip main", expiresInDays: 90 } },
    );
    expect(patched.body.label).toBe("mudkip main");
    expect(patched.body.expiresAt).toBeTruthy();
    for (const c of listed.body.credentials) {
      await friend.json(`/api/account/mcp-credentials/${c.id}`, { method: "DELETE" });
    }
    await admin.query("DELETE FROM projects WHERE id = $1", ["bulk-project"]);
  });

  it("lets an account owner invite a collaborator into that account only", async () => {
    const invited = await friend.json("/api/account/invitations", { method: "POST", body: { email: COLLABORATOR, role: "member" } });
    expect(invited.status).toBe(201);
    await collaborator.signIn(COLLABORATOR);
    const me = await collaborator.json<{ account: { id: string; role: string } }>("/api/auth/me");
    expect(me.body.account).toMatchObject({ id: friendAccount, role: "member" });
    const tickets = await collaborator.json<{ tickets: { title: string }[] }>("/api/tickets");
    expect(tickets.body.tickets.map((t) => t.title)).toEqual(["friend-only ticket"]);
    // Members cannot invite or issue tokens.
    expect((await collaborator.json("/api/account/invitations", { method: "POST", body: { email: STRANGER } })).status).toBe(403);
    expect((await collaborator.json("/api/account/tokens", { method: "POST", body: { agent: "claude" } })).status).toBe(403);
  });

  it("requires explicit private-space memberships, isolates same-looking space ids, and audits grants", async () => {
    const activeOwner = new Browser({ PRIVATE_SPACE_METADATA_ENABLED: "true" });
    activeOwner.cookies = new Map(friend.cookies);
    const member = new Browser({ PRIVATE_SPACE_METADATA_ENABLED: "true" });
    member.cookies = new Map(collaborator.cookies);
    const memberId = (await collaborator.json<{ user: { id: string } }>("/api/auth/me")).body.user.id;
    const originalId = (await owner.json<{ user: { id: string } }>("/api/auth/me")).body.user.id;
    const base = `/api/v2/accounts/${friendAccount}/spaces`;
    expect((await friend.json(base)).status).toBe(503);
    expect((await activeOwner.json(base)).body).toEqual({ spaces: [] });
    const created = await activeOwner.json<{ space: { id: string; role: null } }>(base, { method: "POST", body: { name: "Example company" } });
    expect(created.status).toBe(201);
    const id = created.body.space.id;
    expect(created.body.space.role).toBeNull();
    const path = `${base}/${id}`;
    const principalId = crypto.randomUUID();
    const cascadeUser = `space-cascade-${crypto.randomUUID()}`;
    const otherProject = "space-foreign-project";
    const localProject = "space-local-project";
    try {
      // Same immutable-looking ID in a different account is independent.
      await admin.query("INSERT INTO account_spaces (id, account_id, name) VALUES ($1,$2,'Other company')", [id, OWNER_ACCOUNT]);
      expect((await activeOwner.json(path)).status).toBe(404);
      expect((await activeOwner.json(base + "/manage")).body).toMatchObject({ spaces: [{ id, name: "Example company", role: null }] });
      expect((await member.json(path)).status).toBe(404);
      expect((await activeOwner.json(`/api/v2/accounts/${OWNER_ACCOUNT}/spaces/${id}`)).status).toBe(404);
      // Account admin metadata management is not a content membership and
      // cannot grant themselves a space role.
      await admin.query("UPDATE account_members SET role='admin' WHERE account_id=$1 AND user_id=$2", [friendAccount, memberId]);
      expect((await member.json(base + "/manage")).status).toBe(200);
      expect((await member.json(path)).status).toBe(404);
      expect((await member.json(`${path}/members/${memberId}`, { method: "PUT", body: { role: "admin" } })).status).toBe(403);
      await admin.query("UPDATE account_members SET role='member' WHERE account_id=$1 AND user_id=$2", [friendAccount, memberId]);
      expect((await activeOwner.json(`${path}/members/${originalId}`, { method: "PUT", body: { role: "reader" } })).status).toBe(404);
      expect((await activeOwner.json(`${path}/members/${memberId}`, { method: "PUT", body: { role: "reader" } })).status).toBe(200);
      const detail = await member.fetch(path);
      expect(detail.status).toBe(200);
      expect(detail.headers.get("cache-control")).toBe("private, no-store");
      expect(await detail.json()).toMatchObject({ space: { id, name: "Example company", role: "reader" } });
      expect((await activeOwner.json(path)).status).toBe(404); // no implicit owner membership
      expect((await activeOwner.json(`${path}/members`)).body).toEqual({ members: [{ userId: memberId, role: "reader" }] });
      expect((await activeOwner.json(`${path}/members/${memberId}`, { method: "DELETE" })).status).toBe(200);
      expect((await member.json(path)).status).toBe(404);
      const audited = await admin.query("SELECT action FROM account_audit WHERE account_id=$1 AND target=$2 ORDER BY created_at", [friendAccount, id]);
      expect(audited.rows.map((row) => row.action)).toEqual(["space.create", "space.member.grant", "space.member.revoke"]);
      // Removing an account membership immediately cascades space membership.
      await admin.query('INSERT INTO auth_user(id,name,email,"emailVerified") VALUES ($1,$1,$2,true)', [cascadeUser, cascadeUser + "@example.test"]);
      await admin.query("INSERT INTO account_members(account_id,user_id,role) VALUES ($1,$2,'member')", [friendAccount, cascadeUser]);
      expect((await activeOwner.json(`${path}/members/${cascadeUser}`, { method: "PUT", body: { role: "reader" } })).status).toBe(200);
      await admin.query("DELETE FROM account_members WHERE account_id=$1 AND user_id=$2", [friendAccount, cascadeUser]);
      expect((await activeOwner.json(`${path}/members`)).body).toEqual({ members: [] });

      // The database constraints reject cross-account joins even under its
      // owner role: membership must be an actual member of that account.
      await expect(admin.query("INSERT INTO space_memberships(account_id,space_id,user_id,role) VALUES ($1,$2,$3,'reader')", [OWNER_ACCOUNT, id, memberId]))
        .rejects.toThrow(/foreign key/);
      await admin.query("INSERT INTO projects(id,name,account_id) VALUES ($1,$1,$2),($3,$3,$4)", [otherProject, OWNER_ACCOUNT, localProject, friendAccount]);
      await expect(admin.query("INSERT INTO space_project_assignments(account_id,space_id,project_id) VALUES ($1,$2,$3)", [friendAccount, id, otherProject]))
        .rejects.toThrow(/foreign key/);
      await admin.query("INSERT INTO space_project_assignments(account_id,space_id,project_id) VALUES ($1,$2,$3)", [friendAccount, id, localProject]);
      const second = (await admin.query("INSERT INTO account_spaces(account_id,name) VALUES ($1,'Second company') RETURNING id", [friendAccount])).rows[0].id;
      try {
        await expect(admin.query("INSERT INTO space_project_assignments(account_id,space_id,project_id) VALUES ($1,$2,$3)", [friendAccount, second, localProject]))
          .rejects.toThrow(/duplicate key/);
      } finally { await admin.query("DELETE FROM account_spaces WHERE account_id=$1 AND id=$2", [friendAccount, second]); }
      await admin.query("INSERT INTO space_service_principals(account_id,id,agent_key,label) VALUES ($1,$2,'dot','Example principal')", [OWNER_ACCOUNT, principalId]);
      await expect(admin.query("INSERT INTO space_service_grants(account_id,space_id,principal_id,capabilities) VALUES ($1,$2,$3,ARRAY['read'])", [friendAccount, id, principalId]))
        .rejects.toThrow(/foreign key/);
    } finally {
      await admin.query("UPDATE account_members SET role='member' WHERE account_id=$1 AND user_id=$2", [friendAccount, memberId]);
      await admin.query("DELETE FROM account_spaces WHERE id=$1 AND account_id IN ($2,$3)", [id, friendAccount, OWNER_ACCOUNT]);
      await admin.query("DELETE FROM projects WHERE id IN ($1,$2)", [localProject, otherProject]);
      await admin.query("DELETE FROM space_service_principals WHERE account_id=$1 AND id=$2", [OWNER_ACCOUNT, principalId]);
      await admin.query("DELETE FROM auth_user WHERE id=$1", [cascadeUser]);
    }
  });

  it("assigns synthetic project metadata only to explicit spaces and immediately denies revoked/guessed access", async () => {
    const flags = { PRIVATE_SPACE_METADATA_ENABLED: "true", PRIVATE_SPACE_PROJECTS_ENABLED: "true" };
    const activeOwner = new Browser(flags);
    activeOwner.cookies = new Map(friend.cookies);
    const member = new Browser(flags);
    member.cookies = new Map(collaborator.cookies);
    const metadataOnly = new Browser({ PRIVATE_SPACE_METADATA_ENABLED: "true" });
    metadataOnly.cookies = new Map(friend.cookies);
    const memberId = (await collaborator.json<{ user: { id: string } }>("/api/auth/me")).body.user.id;
    const base = `/api/v2/accounts/${friendAccount}/spaces`;
    const createdA = await activeOwner.json<{ space: { id: string } }>(base, { method: "POST", body: { name: "Company A" } });
    const createdB = await activeOwner.json<{ space: { id: string } }>(base, { method: "POST", body: { name: "Company B" } });
    expect(createdA.status).toBe(201);
    expect(createdB.status).toBe(201);
    const a = createdA.body.space.id, b = createdB.body.space.id;
    const pa = `${base}/${a}/projects`, pb = `${base}/${b}/projects`;
    const ids = ["space-mapped-a", "space-mapped-a2", "space-mapped-b", "space-unassigned", "space-foreign"];
    try {
      for (const id of ids) await admin.query(
        "INSERT INTO projects(id,name,account_id,raw,url,state,progress) VALUES ($1,$1,$2,$3,'https://private.example.test','active',0.5)",
        [id, id === ids[4] ? OWNER_ACCOUNT : friendAccount, JSON.stringify({ privateFixture: "not visible" })],
      );
      expect((await metadataOnly.json(pa)).status).toBe(503);
      expect((await activeOwner.json(`${base}/${a}/members/${memberId}`, { method: "PUT", body: { role: "reader" } })).status).toBe(200);
      for (const id of ids.slice(0, 2)) expect((await activeOwner.json(`${pa}/${id}`, { method: "PUT" })).status).toBe(200);
      expect((await activeOwner.json(`${pb}/${ids[2]}`, { method: "PUT" })).status).toBe(200);
      expect((await activeOwner.json(`${pa}/${ids[0]}`, { method: "PUT" })).status).toBe(200); // idempotent same target
      expect((await activeOwner.json(`${pb}/${ids[0]}`, { method: "PUT" })).status).toBe(409);
      expect((await member.json(`${pa}/${ids[3]}`, { method: "PUT" })).status).toBe(403);
      expect((await activeOwner.json(`${pa}/${ids[4]}`, { method: "PUT" })).status).toBe(404);
      expect((await activeOwner.json(pa)).status).toBe(404); // no owner read fallback
      expect((await member.json(pb)).status).toBe(404);

      const page = await member.json<{ projects: { id: string }[]; nextOffset: number | null }>(pa + "?limit=1");
      expect(page.status).toBe(200);
      expect(page.body.projects.map((p) => p.id)).toEqual([ids[0]]);
      expect(page.body.nextOffset).toBe(1);
      const next = await member.json<{ projects: { id: string }[]; nextOffset: number | null }>(pa + "?limit=1&offset=1");
      expect(next.body.projects.map((p) => p.id)).toEqual([ids[1]]);
      expect(next.body.nextOffset).toBeNull();
      const detail = await member.fetch(`${pa}/${ids[0]}`);
      expect(detail.status).toBe(200);
      expect(detail.headers.get("cache-control")).toBe("private, no-store");
      const result = await detail.json() as { project: Record<string, unknown> };
      expect(Object.keys(result.project).sort()).toEqual(["id","name","progress","state","updatedAt"].sort());
      expect(result.project.id).toBe(ids[0]);
      for (const guessed of ids.slice(2)) expect((await member.json(`${pa}/${guessed}`)).status).toBe(404);
      // The rehearsal mapping is not a live private-content boundary: old
      // account-wide data routes are deliberately unchanged until cutover.
      const legacy = await friend.json<{ projects: { id: string }[] }>("/api/projects");
      expect(legacy.body.projects.map((p) => p.id)).toContain(ids[2]);

      expect((await activeOwner.json(`${base}/${a}/members/${memberId}`, { method: "DELETE" })).status).toBe(200);
      expect((await member.json(pa)).status).toBe(404);
      expect((await member.json(`${pa}/${ids[0]}`)).status).toBe(404);
      expect((await activeOwner.json(`${base}/${a}/members/${memberId}`, { method: "PUT", body: { role: "reader" } })).status).toBe(200);
      expect((await activeOwner.json(`${pa}/${ids[0]}`, { method: "DELETE" })).status).toBe(200);
      expect((await member.json(`${pa}/${ids[0]}`)).status).toBe(404);
      expect((await admin.query("SELECT id FROM projects WHERE id=$1", [ids[0]])).rowCount).toBe(1); // never delete source data
      const audit = await admin.query("SELECT action FROM account_audit WHERE account_id=$1 AND target=$2 AND action LIKE 'space.project.%'", [friendAccount, a]);
      expect(audit.rows.map((row) => row.action).sort()).toEqual(["space.project.assign","space.project.assign","space.project.assign","space.project.unassign"].sort());
    } finally {
      await admin.query("DELETE FROM account_spaces WHERE account_id=$1 AND id IN ($2,$3)", [friendAccount, a, b]);
      await admin.query("DELETE FROM projects WHERE id=ANY($1)", [ids]);
    }
  });

  it("scopes native tickets to explicit human space members, edits only eligible titles and audits atomically", async () => {
    const flags = { PRIVATE_SPACE_METADATA_ENABLED: "true", PRIVATE_SPACE_PROJECTS_ENABLED: "true", PRIVATE_SPACE_NATIVE_TICKETS_ENABLED: "true" };
    const activeOwner = new Browser(flags); activeOwner.cookies = new Map(friend.cookies);
    const member = new Browser(flags); member.cookies = new Map(collaborator.cookies);
    const memberId = (await collaborator.json<{ user: { id: string } }>("/api/auth/me")).body.user.id;
    const base = `/api/v2/accounts/${friendAccount}/spaces`;
    const a = (await activeOwner.json<{ space: { id: string } }>(base, { method:"POST",body:{name:"Ticket Company A"} })).body.space.id;
    const b = (await activeOwner.json<{ space: { id: string } }>(base, { method:"POST",body:{name:"Ticket Company B"} })).body.space.id;
    const projectA = "scope-ticket-project-a", projectB = "scope-ticket-project-b";
    const nums = [2147483601,2147483602,2147483603,2147483604,2147483605];
    const ids = nums.map(n => "fixture-ticket-"+n);
    const keys = nums.map(n => "PRJ-"+n);
    const route = `${base}/${a}/projects/${projectA}/tickets`;
    try {
      await admin.query("INSERT INTO projects(id,name,slug,account_id) VALUES ($1,$1,$1,$3),($2,$2,$2,$3)",[projectA,projectB,friendAccount]);
      expect((await activeOwner.json(`${base}/${a}/projects/${projectA}`,{method:"PUT"})).status).toBe(200);
      expect((await activeOwner.json(`${base}/${b}/projects/${projectB}`,{method:"PUT"})).status).toBe(200);
      for (let i=0;i<nums.length;i++) {
        const accountId = i===4 ? OWNER_ACCOUNT : friendAccount;
        const project = i===1 ? projectB : projectA;
        await admin.query("INSERT INTO issues(id,identifier,title,project_id,source_id,source_kind,account_id) VALUES ($1,$2,$3,$4,'projects','projects',$5)",[ids[i],keys[i],"Fixture "+i,project,accountId]);
        await admin.query("INSERT INTO native_tickets(issue_id,number,creator_agent,status,origin,account_id) VALUES ($1,$2,'dot','todo',$3,$4)",[ids[i],nums[i],i===2?"linear":"api",accountId]);
      }
      await admin.query("INSERT INTO issue_relations(id,issue_id,related_issue_id,type,direction,account_id) VALUES ('fixture-space-related',$1,$2,'related','outgoing',$3)",[ids[3],ids[1],friendAccount]);
      expect((await activeOwner.json(route)).status).toBe(404);
      expect((await activeOwner.json(`${base}/${a}/members/${memberId}`,{method:"PUT",body:{role:"reader"}})).status).toBe(200);
      const listed = await member.json<{tickets:{key:string,title:string}[]}>(route);
      expect(listed.status).toBe(200);
      expect(listed.body.tickets.map(t=>t.key)).toEqual([keys[0],keys[3]]);
      for (const i of [1,2,4]) expect((await member.json(route+"/"+keys[i])).status).toBe(404);
      expect((await member.json(route+"/"+keys[0],{method:"PATCH",body:{title:"Not permitted"}})).status).toBe(404);
      expect((await activeOwner.json(`${base}/${a}/members/${memberId}`,{method:"PUT",body:{role:"editor"}})).status).toBe(200);
      expect((await member.json(route+"/"+keys[3],{method:"PATCH",body:{title:"Related; not permitted"}})).status).toBe(404);
      await admin.query("INSERT INTO project_agent_restrictions(account_id,project_slug,allowed_agents,updated_by) VALUES ($1,$2,ARRAY['dot'],'fixture')",[friendAccount,projectA]);
      expect((await member.json(route+"/"+keys[0],{method:"PATCH",body:{title:"Restricted; not permitted"}})).status).toBe(404);
      await admin.query("DELETE FROM project_agent_restrictions WHERE account_id=$1 AND project_slug=$2",[friendAccount,projectA]);
      const changed = await member.json<{ticket:{title:string}}>(route+"/"+keys[0],{method:"PATCH",body:{title:"New title"}});
      expect(changed.status).toBe(200);
      expect(changed.body.ticket.title).toBe("New title");
      const row = (await admin.query("SELECT i.title,i.updated_at=n.updated_at AS synced FROM issues i JOIN native_tickets n ON n.issue_id=i.id AND n.account_id=i.account_id WHERE i.id=$1",[ids[0]])).rows[0];
      expect(row).toEqual({title:"New title",synced:true});
      expect((await admin.query("SELECT action FROM account_audit WHERE account_id=$1 AND target=$2 AND action='space.ticket.rename'",[friendAccount,keys[0]])).rowCount).toBe(1);
      expect((await admin.query("SELECT id FROM issue_events WHERE account_id=$1 AND issue_id=$2 AND event_type='updated'",[friendAccount,ids[0]])).rowCount).toBe(1);
      expect((await activeOwner.json(`${base}/${a}/members/${memberId}`,{method:"DELETE"})).status).toBe(200);
      expect((await member.json(route+"/"+keys[0])).status).toBe(404);
      expect((await member.json(route+"/"+keys[0],{method:"PATCH",body:{title:"Revoked"}})).status).toBe(404);
      expect((await admin.query("SELECT title FROM issues WHERE id=$1",[ids[0]])).rows[0].title).toBe("New title");
    } finally {
      await admin.query("DELETE FROM issue_events WHERE issue_id=ANY($1::text[])",[ids]);
      await admin.query("DELETE FROM account_audit WHERE account_id=$1 AND target=ANY($2::text[]) AND action='space.ticket.rename'",[friendAccount,keys]);
      await admin.query("DELETE FROM project_agent_restrictions WHERE account_id=$1 AND project_slug=$2",[friendAccount,projectA]);
      await admin.query("DELETE FROM issue_relations WHERE id='fixture-space-related'");
      await admin.query("DELETE FROM native_tickets WHERE issue_id=ANY($1::text[])",[ids]);
      await admin.query("DELETE FROM issues WHERE id=ANY($1::text[])",[ids]);
      await admin.query("DELETE FROM account_spaces WHERE account_id=$1 AND id IN ($2,$3)",[friendAccount,a,b]);
      await admin.query("DELETE FROM projects WHERE id IN ($1,$2)",[projectA,projectB]);
    }
  });

  it("owner-only synthetic service key/grant lifecycle, one-time key delivery, exact scopes and atomic audit", async () => {
    const flags={PRIVATE_SPACE_METADATA_ENABLED:"true",PRIVATE_SPACE_PROJECTS_ENABLED:"true",PRIVATE_SPACE_NATIVE_TICKETS_ENABLED:"true",
      PRIVATE_SPACE_REHEARSAL_FENCE_ENABLED:"true",PRIVATE_SPACE_SERVICE_READS_ENABLED:"true",PRIVATE_SPACE_SERVICE_MANAGEMENT_ENABLED:"true",PRIVATE_SPACE_SERVICE_MCP_ENABLED:"true"};
    const actualOwner=new Browser(flags);actualOwner.cookies=new Map(friend.cookies);
    const member=new Browser(flags);member.cookies=new Map(collaborator.cookies);
    const bearerClient=new Browser(flags);
    const memberId=(await collaborator.json<{user:{id:string}}>("/api/auth/me")).body.user.id;
    const actualOwnerId=(await friend.json<{user:{id:string}}>("/api/auth/me")).body.user.id;
    const base=`/api/v2/accounts/${friendAccount}/spaces`;
    const a=(await actualOwner.json<{space:{id:string}}>(base,{method:"POST",body:{name:"Synthetic management A"}})).body.space.id;
    const b=(await actualOwner.json<{space:{id:string}}>(base,{method:"POST",body:{name:"Synthetic management B"}})).body.space.id;
    const pathA=`${base}/${a}/service`, pathB=`${base}/${b}/service`;
    const statusPath=`/api/v2/accounts/${friendAccount}/service-management/status`;
    const projects=["synthetic-management-project-a","synthetic-management-project-b"];
    let principal="";
    const tokens:string[]=[];
    try {
      expect((await actualOwner.json(statusPath)).body).toEqual({enabled:true,accountId:friendAccount});
      expect((await friend.json(statusPath)).status).toBe(503);
      expect((await bearerClient.json(statusPath)).status).toBe(401);
      expect((await member.json(statusPath)).status).toBe(403);
      expect((await actualOwner.json(statusPath.replace(friendAccount,OWNER_ACCOUNT))).status).toBe(404);
      expect((await member.json(pathA+"/manage")).status).toBe(403);
      await admin.query("UPDATE account_members SET role='admin' WHERE account_id=$1 AND user_id=$2",[friendAccount,memberId]);
      expect((await member.json(pathA+"/principals",{method:"POST",body:{agentKey:"dot",label:"Forbidden"}})).status).toBe(403);
      await admin.query("UPDATE account_members SET role='member' WHERE account_id=$1 AND user_id=$2",[friendAccount,memberId]);
      expect((await actualOwner.json(pathA.replace(friendAccount,OWNER_ACCOUNT)+"/manage")).status).toBe(404);
      expect((await actualOwner.json(pathA+"/principals",{method:"POST",body:{agentKey:"dot",label:"Forbidden"},origin:"https://other.example.test"})).status).toBe(403);
      const created=await actualOwner.json<{principal:{id:string}}>(pathA+"/principals",{method:"POST",body:{agentKey:"dot",label:"Synthetic management fixture"}});
      expect(created.status).toBe(201);principal=created.body.principal.id;
      expect((await actualOwner.json(pathB+"/grants/"+principal,{method:"PUT"})).status).toBe(200);
      await admin.query("UPDATE space_service_grants SET capabilities=ARRAY['write'] WHERE account_id=$1 AND space_id=$2 AND principal_id=$3",[friendAccount,b,principal]);
      expect((await actualOwner.json(pathB+"/grants/"+principal,{method:"PUT"})).status).toBe(409);
      expect((await admin.query("SELECT capabilities FROM space_service_grants WHERE account_id=$1 AND space_id=$2 AND principal_id=$3",[friendAccount,b,principal])).rows[0].capabilities).toEqual(["write"]);
      await admin.query("UPDATE space_service_grants SET capabilities=ARRAY['read'] WHERE account_id=$1 AND space_id=$2 AND principal_id=$3",[friendAccount,b,principal]);
      for(const id of projects) await admin.query("INSERT INTO projects(id,name,slug,account_id) VALUES ($1,$1,$1,$2)",[id,friendAccount]);
      expect((await actualOwner.json(`${base}/${a}/projects/${projects[0]}`,{method:"PUT"})).status).toBe(200);
      expect((await actualOwner.json(`${base}/${b}/projects/${projects[1]}`,{method:"PUT"})).status).toBe(200);
      async function issue(path:string) {
        const result=await actualOwner.json<{credential:{id:string};token:string}>(path+"/credentials",{method:"POST",body:{principalId:principal,expiresInDays:7}});
        expect(result.status).toBe(201);expect(/^pm_space_service_[a-f0-9]{64}$/.test(result.body.token)).toBe(true);tokens.push(result.body.token);return result.body;
      }
      const first=await issue(pathA);
      const read=await bearerClient.json<{projects:{id:string}[]}>(pathA+"/projects",{bearer:first.token});
      expect(read.status).toBe(200);expect(read.body.projects.map(p=>p.id)).toEqual([projects[0]]);
      const rpc=async(path:string,token:string,name:string,args:object={})=>bearerClient.json<{result:{isError?:boolean;content:{text:string}[]}}>(path+"/mcp",{method:"POST",bearer:token,
        body:{jsonrpc:"2.0",id:1,method:"tools/call",params:{name,arguments:args}}});
      const scoped=await rpc(pathA,first.token,"space_list_projects");
      expect(scoped.status).toBe(200);
      expect(JSON.parse(scoped.body.result.content[0]!.text).projects.map((p:{id:string})=>p.id)).toEqual([projects[0]]);
      const ownTickets=await rpc(pathA,first.token,"space_list_native_tickets",{projectId:projects[0]});
      expect(JSON.parse(ownTickets.body.result.content[0]!.text)).toEqual({tickets:[],nextOffset:null});
      const foreign=await rpc(pathA,first.token,"space_list_native_tickets",{projectId:projects[1]});
      expect(foreign.body.result).toMatchObject({isError:true,content:[{text:"Not found"}]});
      expect((await rpc(pathB,first.token,"space_list_projects")).status).toBe(404);

      expect((await bearerClient.json(pathB+"/projects",{bearer:first.token})).status).toBe(404);
      expect((await bearerClient.json(pathA+"/manage",{bearer:first.token})).status).toBe(401);
      // A duplicate verifier is impossible to intentionally submit through
      // the HTTP endpoint, but the database rotation must still be atomic on
      // insertion failure: the old key must survive a rolled-back change.
      const duplicate=await hashBoardToken(first.token);
      await withAccount(friendAccount,async()=>await expect(getSql(appUrl)`SELECT pm_space_manage_service(
        ${friendAccount}::uuid,${a}::uuid,${actualOwnerId},'rotate-key',${first.credential.id}::uuid,NULL,NULL,${duplicate},7,NULL)
      `).rejects.toThrow(/duplicate key/));
      expect((await bearerClient.json(pathA+"/projects",{bearer:first.token})).status).toBe(200);
      const rotated=await actualOwner.json<{credential:{id:string};token:string}>(pathA+"/credentials/"+first.credential.id+"/rotate",{method:"POST",body:{expiresInDays:7}});
      expect(rotated.status).toBe(201);tokens.push(rotated.body.token);
      expect((await bearerClient.json(pathA+"/projects",{bearer:first.token})).status).toBe(401);
      expect((await rpc(pathA,first.token,"space_list_projects")).status).toBe(401);
      expect((await bearerClient.json(pathA+"/projects",{bearer:rotated.body.token})).status).toBe(200);
      expect((await actualOwner.json(pathA+"/credentials/"+first.credential.id+"/rotate",{method:"POST",body:{expiresInDays:7}})).status).toBe(404);
      expect((await actualOwner.json(pathB+"/credentials/"+rotated.body.credential.id+"/revoke",{method:"POST"})).status).toBe(404);
      expect((await actualOwner.json(pathA+"/credentials/"+rotated.body.credential.id+"/revoke",{method:"POST"})).status).toBe(200);
      expect((await bearerClient.json(pathA+"/projects",{bearer:rotated.body.token})).status).toBe(401);
      const third=await issue(pathA);
      expect((await actualOwner.json(pathA+"/grants/"+principal,{method:"DELETE"})).status).toBe(200);
      expect((await actualOwner.json(pathA+"/grants/"+principal,{method:"PUT"})).status).toBe(200);
      expect((await bearerClient.json(pathA+"/projects",{bearer:third.token})).status).toBe(401);
      const liveA=await issue(pathA), liveB=await issue(pathB);
      // Both real restricted data roles are barred from management definer.
      for(const scope of [{spaceId:a,userId:memberId},{kind:"service" as const,spaceId:a,credentialId:liveA.credential.id}]){
        await withAccount(friendAccount,async()=>await expect(getSql(appUrl,scope)`SELECT pm_space_manage_service(${friendAccount}::uuid,${a}::uuid,${memberId},'list',NULL,NULL,NULL,NULL,NULL,0)`).rejects.toThrow(/permission denied/));
      }
      const disabled=await actualOwner.json<{revokedCredentials:number}>(`/api/v2/accounts/${friendAccount}/service-principals/${principal}/disable`,{method:"POST"});
      expect(disabled.status).toBe(200);expect(disabled.body.revokedCredentials).toBe(2);
      expect((await bearerClient.json(pathA+"/projects",{bearer:liveA.token})).status).toBe(401);
      expect((await bearerClient.json(pathB+"/projects",{bearer:liveB.token})).status).toBe(401);
      expect((await rpc(pathA,liveA.token,"space_list_projects")).status).toBe(401);
      expect((await actualOwner.json(pathA+"/credentials",{method:"POST",body:{principalId:principal,expiresInDays:7}})).status).toBe(404);
      const listed=await actualOwner.json<{audit:{action:string}[]}>(pathA+"/manage");
      expect(listed.status).toBe(200);expect(listed.body.audit.map(r=>r.action)).toEqual(expect.arrayContaining(["space.service.key.issue","space.service.key.rotate","space.service.key.revoke","space.service.grant.revoke","space.service.principal.disable"]));
      const audited=(await admin.query("SELECT action,detail FROM account_audit WHERE account_id=$1 AND detail->>'principalId'=$2",[friendAccount,principal])).rows;
      for(const token of tokens){
        const digest=await hashBoardToken(token);
        expect(JSON.stringify(listed.body).includes(token)).toBe(false);
        expect(JSON.stringify(listed.body).includes(digest)).toBe(false);
        expect(JSON.stringify(audited).includes(token)).toBe(false);
        expect(JSON.stringify(audited).includes(digest)).toBe(false);
      }
    }finally{
      await admin.query("UPDATE account_members SET role='member' WHERE account_id=$1 AND user_id=$2",[friendAccount,memberId]);
      await admin.query("DELETE FROM account_spaces WHERE account_id=$1 AND id IN ($2,$3)",[friendAccount,a,b]);
      if(principal){await admin.query("DELETE FROM space_service_principals WHERE account_id=$1 AND id=$2",[friendAccount,principal]);await admin.query("DELETE FROM account_audit WHERE account_id=$1 AND detail->>'principalId'=$2",[friendAccount,principal]);}
      await admin.query("DELETE FROM projects WHERE id=ANY($1::text[])",[projects]);
    }
  });

  it("official plugin owner lifecycle is atomic, explicit, redacted and disabled unless rehearsal is opted in", async () => {
    const flags={PRIVATE_SPACE_METADATA_ENABLED:"true",PRIVATE_SPACE_PROJECTS_ENABLED:"true",PRIVATE_SPACE_NATIVE_TICKETS_ENABLED:"true",
      PRIVATE_SPACE_REHEARSAL_FENCE_ENABLED:"true",PRIVATE_SPACE_SERVICE_READS_ENABLED:"true",PRIVATE_SPACE_SERVICE_MANAGEMENT_ENABLED:"true",
      PRIVATE_SPACE_BETTER_AUTH_KEYS_ENABLED:"true",PRIVATE_SPACE_BETTER_AUTH_LIFECYCLE_ENABLED:"true"};
    const actualOwner=new Browser(flags);actualOwner.cookies=new Map(friend.cookies);
    const member=new Browser(flags);member.cookies=new Map(collaborator.cookies);
    const bearer=new Browser(flags);
    const base=`/api/v2/accounts/${friendAccount}/spaces`;
    const a=(await actualOwner.json<{space:{id:string}}>(base,{method:"POST",body:{name:"Synthetic official lifecycle A"}})).body.space.id;
    const b=(await actualOwner.json<{space:{id:string}}>(base,{method:"POST",body:{name:"Synthetic official lifecycle B"}})).body.space.id;
    const pathA=`${base}/${a}/service`,pathB=`${base}/${b}/service`,keys=pathA+"/official-keys";
    const ownerId=(await friend.json<{user:{id:string}}>("/api/auth/me")).body.user.id;
    let principal="";
    const ids:string[]=[];
    try {
      expect((await friend.json(keys)).status).toBe(503);
      expect((await member.json(keys)).status).toBe(403);
      expect((await actualOwner.json(keys.replace(friendAccount,OWNER_ACCOUNT))).status).toBe(404);
      expect((await actualOwner.json(keys)).body).toEqual({credentials:[],nextOffset:null});
      const created=await actualOwner.json<{principal:{id:string}}>(pathA+"/principals",{method:"POST",body:{agentKey:"dot",label:"Synthetic official lifecycle"}});
      expect(created.status).toBe(201);principal=created.body.principal.id;
      type KeyResponse={key:{id:string;expiresAt:string};token:string};
      const issue=await actualOwner.json<KeyResponse>(keys,{method:"POST",body:{action:"issue",principalId:principal,expiresInDays:7}});
      expect(issue.status).toBe(201);
      expect(/^pm_space_service_plugin_[a-f0-9]{64}$/.test(issue.body.token)).toBe(true);
      ids.push(issue.body.key.id);
      expect((await bearer.json(pathA+"/projects",{bearer:issue.body.token})).status).toBe(200);
      expect((await bearer.json(pathB+"/projects",{bearer:issue.body.token})).status).toBe(404);
      expect((await bearer.json(keys,{bearer:issue.body.token})).status).toBe(401);
      expect((await actualOwner.json(pathB+"/official-keys",{method:"POST",body:{action:"rotate",keyId:issue.body.key.id,expiresInDays:7}})).status).toBe(409);
      expect((await actualOwner.json(keys,{method:"POST",body:{action:"rotate",keyId:issue.body.key.id,expiresInDays:7},origin:"https://other.example.test"})).status).toBe(403);
      const inventory=await actualOwner.json<{credentials:{id:string;principalId:string;enabled:boolean}[]}>(keys);
      expect(inventory.body.credentials).toMatchObject([{id:issue.body.key.id,principalId:principal,enabled:true}]);
      expect(JSON.stringify(inventory.body).includes(issue.body.token)).toBe(false);
      // Inject a failure in the final audit insert. The official create call
      // must roll back the new verifier/binding and old-key retirement.
      await admin.query(`CREATE FUNCTION public.synthetic_lifecycle_reject_audit() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN IF NEW.action='space.plugin.key.rotate' THEN RAISE EXCEPTION 'synthetic audit failure'; END IF; RETURN NEW; END $$;
        CREATE TRIGGER synthetic_lifecycle_reject_audit BEFORE INSERT ON public.account_audit FOR EACH ROW EXECUTE FUNCTION public.synthetic_lifecycle_reject_audit()`);
      try {
        expect((await actualOwner.json(keys,{method:"POST",body:{action:"rotate",keyId:issue.body.key.id,expiresInDays:7}})).status).toBe(409);
      } finally {await admin.query("DROP TRIGGER synthetic_lifecycle_reject_audit ON public.account_audit; DROP FUNCTION public.synthetic_lifecycle_reject_audit()");}
      expect((await bearer.json(pathA+"/projects",{bearer:issue.body.token})).status).toBe(200);
      expect((await admin.query("SELECT count(*)::int AS n FROM space_plugin_bindings WHERE account_id=$1 AND space_id=$2 AND principal_id=$3",[friendAccount,a,principal])).rows[0].n).toBe(1);
      const rotations=await Promise.all([1,2].map(()=>actualOwner.json<KeyResponse>(keys,{method:"POST",body:{action:"rotate",keyId:issue.body.key.id,expiresInDays:7}})));
      expect(rotations.map(r=>r.status).sort()).toEqual([201,409]);
      const rotated=rotations.find(r=>r.status===201)!.body;
      ids.push(rotated.key.id);
      expect((await bearer.json(pathA+"/projects",{bearer:issue.body.token})).status).toBe(401);
      expect((await bearer.json(pathA+"/projects",{bearer:rotated.token})).status).toBe(200);
      expect((await actualOwner.json(pathB+"/official-keys",{method:"POST",body:{action:"revoke",keyId:rotated.key.id}})).status).toBe(404);
      expect((await actualOwner.json(keys,{method:"POST",body:{action:"revoke",keyId:rotated.key.id}})).status).toBe(200);
      expect((await actualOwner.json(keys,{method:"POST",body:{action:"revoke",keyId:rotated.key.id}})).status).toBe(200);
      expect((await bearer.json(pathA+"/projects",{bearer:rotated.token})).status).toBe(401);
      const audit=(await admin.query("SELECT action,target,detail FROM account_audit WHERE account_id=$1 AND actor_user=$2 AND detail->>'principalId'=$3 AND action LIKE 'space.plugin.%'",[friendAccount,ownerId,principal])).rows;
      expect(audit.map(r=>r.action).sort()).toEqual(["space.plugin.key.issue","space.plugin.key.revoke","space.plugin.key.rotate"]);
      expect(JSON.stringify(audit).includes(issue.body.token)||JSON.stringify(audit).includes(rotated.token)).toBe(false);
    } finally {
      // Isolated fixture keys only; delete binding first to exercise retire trigger.
      if(principal){
        const createdIds=(await admin.query("SELECT plugin_key_id FROM space_plugin_bindings WHERE account_id=$1 AND principal_id=$2",[friendAccount,principal])).rows.map(r=>String(r.plugin_key_id));
        await admin.query("DELETE FROM space_plugin_bindings WHERE account_id=$1 AND principal_id=$2",[friendAccount,principal]);
        await admin.query("DELETE FROM pm_space_plugin.apikey WHERE id=ANY($1::text[])",[[...new Set([...createdIds,...ids])]]);
        await admin.query("DELETE FROM account_audit WHERE account_id=$1 AND detail->>'principalId'=$2",[friendAccount,principal]);
        await admin.query("DELETE FROM space_service_principals WHERE account_id=$1 AND id=$2",[friendAccount,principal]);
      }
      await admin.query("DELETE FROM account_spaces WHERE account_id=$1 AND id IN ($2,$3)",[friendAccount,a,b]);
    }
  });

  it("token lifecycle, audit log, export and removal revocation (PRJ-722/723/724/772)", async () => {
    const issued = await friend.json<{ token: string; expiresAt: string }>("/api/account/tokens", {
      method: "POST", body: { agent: "dot", expiresInDays: 30 },
    });
    expect(issued.status).toBe(201);
    expect(issued.body.expiresAt).toBeTruthy();
    expect((await new Browser().json("/api/tickets", { bearer: issued.body.token })).status).toBe(200);
    const listed = await friend.json<{ tokens: { id: string; agent: string; createdBy: string; lastUsedAt: string | null; expiresAt: string | null; copyable: boolean }[] }>("/api/account/tokens");
    const mine = listed.body.tokens.find((token) => token.agent === "dot");
    expect(mine?.createdBy).toBe(FRIEND);
    expect(mine?.lastUsedAt).toBeTruthy();
    expect(mine?.expiresAt).toBeTruthy();
    expect(mine?.copyable).toBe(true);
    expect(JSON.stringify(listed.body)).not.toContain(issued.body.token);

    const audit = await friend.json<{ entries: { action: string }[] }>("/api/account/audit");
    expect(audit.body.entries.map((e) => e.action)).toContain("token.create");
    expect(audit.body.entries.map((e) => e.action)).toContain("invitation.create");
    expect((await collaborator.json("/api/account/audit")).status).toBe(403);

    const exported = await friend.json<{ user: { email: string }; tables: Record<string, { rows: unknown[] }> }>("/api/account/export");
    expect(exported.body.user.email).toBe(FRIEND);
    expect(JSON.stringify(exported.body)).toContain("friend-only ticket");
    expect(JSON.stringify(exported.body)).not.toContain("test-admin");
    expect((await friend.json("/api/account", { method: "DELETE", body: { confirmEmail: STRANGER } })).status).toBe(400);

    // Per-account connections (PRJ-770): write-only, encrypted, invisible to others.
    const saved = await friend.json("/api/account/connections", {
      method: "POST", body: { provider: "linear", secret: "lin_api_friend_secret_123" },
    });
    expect(saved.status).toBe(200);
    const connections = await friend.json<{ connections: { provider: string }[] }>("/api/account/connections");
    expect(connections.body.connections.map((c) => c.provider)).toContain("linear");
    expect(JSON.stringify(connections.body)).not.toContain("lin_api_friend_secret_123");
    expect((await collaborator.json("/api/account/connections")).status).toBe(403);
    const exportedAgain = await friend.json("/api/account/export");
    expect(JSON.stringify(exportedAgain.body)).not.toContain("lin_api_friend_secret_123");

    // A removed member's tokens die with the removal.
    expect((await friend.json("/api/account/invitations", { method: "POST", body: { email: STRANGER, role: "admin" } })).status).toBe(201);
    const stranger = new Browser();
    await stranger.signIn(STRANGER);
    const strangerToken = await stranger.json<{ token: string }>("/api/account/tokens", { method: "POST", body: { agent: "claude" } });
    expect(strangerToken.status).toBe(201);
    const members = await friend.json<{ members: { id: string; email: string }[] }>("/api/account");
    const strangerId = members.body.members.find((m) => m.email === STRANGER)!.id;
    const removed = await friend.json<{ tokensRevoked: number }>(`/api/account/members/${strangerId}`, { method: "DELETE" });
    expect(removed.body.tokensRevoked).toBeGreaterThanOrEqual(1);
    expect((await new Browser().json("/api/tickets", { bearer: strangerToken.body.token })).status).toBe(401);
  });

  it("lets only the signed-in owner copy or rotate a token, never a board token or an admin", async () => {
    const minted = await friend.json<{ id: string; token: string; copyable: boolean }>("/api/account/tokens", {
      method: "POST",
      body: { agent: "tepig", label: "hermes laptop" },
    });
    expect(minted.status).toBe(201);
    expect(minted.body.copyable).toBe(true);

    const revealed = await friend.json<{ token: string }>(`/api/account/tokens/${minted.body.id}/reveal`, { method: "POST" });
    expect(revealed.status).toBe(200);
    expect(revealed.body.token).toBe(minted.body.token);

    expect((await new Browser().json(`/api/account/tokens/${minted.body.id}/reveal`, { method: "POST" })).status).toBe(401);
    expect((await new Browser().json(`/api/account/tokens/${minted.body.id}/reveal`, { method: "POST", bearer: minted.body.token })).status).toBe(401);
    expect((await collaborator.json(`/api/account/tokens/${minted.body.id}/reveal`, { method: "POST" })).status).toBe(403);

    const listed = await friend.json<{ tokens: { id: string; label: string | null; copyable: boolean }[] }>("/api/account/tokens");
    expect(listed.body.tokens.find((token) => token.id === minted.body.id)?.label).toBe("hermes laptop");

    const { hashBoardToken } = await import("@pm/core");
    const legacyPlain = "legacy-hash-only-token-value";
    const admin = new pg.Client(adminUrl);
    await admin.connect();
    try {
      await admin.query(
        `INSERT INTO agent_board_tokens (id, agent, token_hash, account_id) VALUES ($1, 'muse', $2, $3::uuid)`,
        ["legacy-hash-only", await hashBoardToken(legacyPlain), friendAccount],
      );
    } finally {
      await admin.end();
    }
    const legacyReveal = await friend.json<{ error: string }>("/api/account/tokens/legacy-hash-only/reveal", { method: "POST" });
    expect(legacyReveal.status).toBe(409);
    const rotated = await friend.json<{ token: string; copyable: boolean }>("/api/account/tokens/legacy-hash-only/rotate", { method: "POST" });
    expect(rotated.status).toBe(200);
    expect(rotated.body.copyable).toBe(true);
    expect(rotated.body.token).not.toBe(legacyPlain);
    expect((await new Browser().json("/api/tickets", { bearer: legacyPlain })).status).toBe(401);
    expect((await new Browser().json("/api/tickets", { bearer: rotated.body.token })).status).toBe(200);
    const revealedRotated = await friend.json<{ token: string }>("/api/account/tokens/legacy-hash-only/reveal", { method: "POST" });
    expect(revealedRotated.body.token).toBe(rotated.body.token);

    const audit = await friend.json<{ entries: { action: string }[] }>("/api/account/audit");
    expect(audit.body.entries.map((entry) => entry.action)).toEqual(expect.arrayContaining(["token.reveal", "token.rotate"]));
    expect(JSON.stringify(audit.body)).not.toContain(minted.body.token);
  });

  it("updates profiles and lets people manage their own sessions without touching another person's", async () => {
    const profile = await friend.json<{
      user: { email: string; name: string };
      account: { id: string; role: string };
      accounts: { id: string }[];
    }>("/api/account/profile");
    expect(profile.status).toBe(200);
    expect(profile.body.user.email).toBe(FRIEND);
    expect(profile.body.account).toMatchObject({ id: friendAccount, role: "owner" });
    expect(profile.body.accounts.map((account) => account.id)).toEqual([friendAccount]);

    const renamed = await friend.json<{ ok: boolean; user: { name: string } }>("/api/account/profile", {
      method: "PATCH",
      body: { name: "Friend Person" },
    });
    expect(renamed.status).toBe(200);
    expect(renamed.body.user.name).toBe("Friend Person");
    expect((await friend.json<{ user: { name: string } }>("/api/auth/me")).body.user.name).toBe("Friend Person");
    expect((await friend.json("/api/account/profile", { method: "PATCH", body: { name: "" } })).status).toBe(400);
    expect((await friend.json("/api/account/profile", { method: "PATCH", body: { email: STRANGER } })).status).toBe(400);

    const other = new Browser();
    await other.signIn(FRIEND);
    const listed = await friend.json<{ sessions: { id: string; current: boolean }[] }>("/api/account/sessions");
    expect(listed.status).toBe(200);
    expect(listed.body.sessions.filter((session) => session.current)).toHaveLength(1);
    const otherSession = listed.body.sessions.find((session) => !session.current);
    expect(otherSession).toBeTruthy();

    // Another person cannot revoke a session they do not own: only the signed-in person sees their own ids.
    expect((await owner.json(`/api/account/sessions/${otherSession!.id}`, { method: "DELETE" })).status).toBe(404);
    expect((await friend.json(`/api/account/sessions/${otherSession!.id}`, { method: "DELETE" })).status).toBe(200);
    expect((await other.json("/api/auth/me")).status).toBe(401);

    const third = new Browser();
    await third.signIn(FRIEND);
    const revoked = await friend.json<{ ok: boolean; revoked: number }>("/api/account/sessions/revoke-others", { method: "POST" });
    expect(revoked.status).toBe(200);
    expect(revoked.body.revoked).toBeGreaterThanOrEqual(1);
    expect((await third.json("/api/auth/me")).status).toBe(401);
    expect((await friend.json("/api/auth/me")).status).toBe(200);
  });

  it("leaves no table without account isolation except sign-in and system tables", async () => {
    // A new data table must be added to migrations/1000_accounts.sql (or a later
    // migration) with account_id and the account_isolation policy.
    const system = new Set<string>(SYSTEM_TABLES);
    const { rows } = await admin.query(`SELECT c.relname AS name, c.relrowsecurity AS rls,
        EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = c.relname
                AND p.policyname = 'account_isolation') AS policy,
        EXISTS (SELECT 1 FROM information_schema.columns k WHERE k.table_schema = 'public'
                AND k.table_name = c.relname AND k.column_name = 'account_id') AS scoped
      FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'`);
    const unprotected = rows
      .filter((row) => !system.has(row.name) && !(row.rls && row.policy && row.scoped))
      .map((row) => row.name);
    expect(unprotected).toEqual([]);
    expect(rows.length - system.size).toBeGreaterThanOrEqual(DATA_TABLES.length);
  });

  it("isolates every data table at the database, not just in the API", async () => {
    const app = new pg.Client(appUrl);
    await app.connect();
    try {
      for (const table of DATA_TABLES) {
        await app.query("BEGIN");
        await app.query("SELECT set_config('app.account', $1, true)", [friendAccount]);
        const { rows } = await app.query(`SELECT count(*)::int AS n FROM ${table} WHERE account_id <> $1`, [friendAccount]);
        await app.query("ROLLBACK");
        expect(rows[0].n, table).toBe(0);
      }
      // No account set: nothing at all is visible.
      expect((await app.query("SELECT count(*)::int AS n FROM projects")).rows[0].n).toBe(0);
      // Writing into another account is refused.
      await app.query("BEGIN");
      await app.query("SELECT set_config('app.account', $1, true)", [friendAccount]);
      await expect(app.query(`INSERT INTO preferences (key, value, account_id) VALUES ('x', '{}'::jsonb, $1)`, [OWNER_ACCOUNT])).rejects.toThrow(/row-level security/);
      await app.query("ROLLBACK");
      await app.query("BEGIN");
      await app.query("SELECT set_config('app.account', $1, true)", [friendAccount]);
      const updated = await app.query("UPDATE projects SET name = name || ' (changed)'");
      await app.query("ROLLBACK");
      expect(updated.rowCount).toBe(0);
    } finally {
      await app.end();
    }
  });

  it("ends sessions on suspension and on sign out everywhere", async () => {
    const second = new Browser();
    await second.signIn(COLLABORATOR);
    expect((await collaborator.json("/api/auth/logout-all", { method: "POST" })).status).toBe(200);
    expect((await second.json("/api/auth/me")).status).toBe(401);
    expect((await collaborator.json("/api/auth/me")).status).toBe(401);

    expect((await owner.json("/api/site/suspend", { method: "POST", body: { email: FRIEND } })).status).toBe(200);
    expect((await friend.json("/api/auth/me")).status).toBe(401);
    const before = mail.length;
    await new Browser().json("/api/auth/link", { method: "POST", body: { email: FRIEND } });
    expect(mail.length).toBe(before);
    // The owner cannot suspend themself.
    expect((await owner.json("/api/site/suspend", { method: "POST", body: { email: OWNER } })).status).toBe(400);
  });

  it("runs as the owner when sign-in is switched off, and never mixes accounts", async () => {
    resetIsolationCheckForTests();
    const off = new Browser({ ACCOUNTS_ENABLED: undefined });
    expect((await off.json("/api/auth/me")).body).toEqual({ enabled: false });
    expect((await off.json<{ projects: unknown[] }>("/api/projects")).body.projects.length).toBe(ownerProjects);
    const tickets = await off.json<{ tickets: { title: string }[] }>("/api/tickets?limit=200");
    expect(tickets.body.tickets.some((t) => t.title === "friend-only ticket")).toBe(false);

    // A role that bypasses isolation would show the friend's rows: refuse instead.
    resetIsolationCheckForTests();
    const bypass = new Browser({ ACCOUNTS_ENABLED: undefined, DATABASE_URL: adminUrl });
    expect((await bypass.json("/api/tickets")).status).toBe(503);
    expect((await bypass.json("/api/health")).status).toBe(200);
    resetIsolationCheckForTests();
  });
});
