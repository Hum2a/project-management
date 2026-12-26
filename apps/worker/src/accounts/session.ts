import {
  ACCOUNT_COOKIE,
  SESSION_COOKIE_PREFIX,
  adminTokenMatches,
  bearerToken,
  hashBoardToken,
  type AccountRole,
  type AccountSummary,
} from "@pm/core";
import { OWNER_ACCOUNT } from "../account-scope.ts";
import { getSystemSql, type Sql } from "../db.ts";
import { publicError, type Env } from "../env.ts";
import { SPACE_FUNCTION_CONTRACT, SPACE_POLICY_CONTRACT, SPACE_SERVICE_FUNCTION_CONTRACT, SPACE_MANAGEMENT_CONTRACT, SPACE_PLUGIN_FUNCTION_CONTRACT, SPACE_PLUGIN_LIFECYCLE_FUNCTION_CONTRACT, SPACE_PLUGIN_COLUMNS, SPACE_PLUGIN_CONSTRAINTS } from "./space-isolation-contract.ts";

/**
 * Who is calling, and for which account.
 *
 *  - session: a signed-in person, acting in one account they belong to
 *  - token:   an agent board token, bound to the account that issued it
 *  - owner:   the original account (accounts switched off, the admin token,
 *             a GitHub collaborator token, or a signed provider webhook)
 */
export type Principal =
  | {
      kind: "session";
      account: string;
      sessionId: string;
      userId: string;
      email: string;
      name: string;
      role: AccountRole;
      accounts: AccountSummary[];
    }
  | { kind: "session-without-account"; sessionId: string; userId: string; email: string; name: string }
  | { kind: "token"; account: string }
  | { kind: "mcp"; account: string; agent: string; capabilities: string[] }
  | { kind: "owner"; via: "disabled" | "admin" | "github" | "webhook" };

const principals = new WeakMap<Request, Principal>();

export function principalOf(request: Request): Principal | undefined {
  return principals.get(request);
}

export function rememberPrincipal(request: Request, principal: Principal): void {
  principals.set(request, principal);
}

/** Sign-in is on only when explicitly enabled and fully configured. */
export function accountsEnabled(env: Env): boolean {
  return env.ACCOUNTS_ENABLED === "true";
}

export function accountsConfigured(env: Env): boolean {
  return Boolean(
    env.DATABASE_URL &&
      (env.AUTH_SECRET?.length ?? 0) >= 32 &&
      env.SITE_ORIGIN &&
      /^https?:\/\/[^/]+$/.test(env.SITE_ORIGIN),
  );
}

export function sessionCookieName(env: Env): string {
  const base = `${SESSION_COOKIE_PREFIX}.session_token`;
  return env.SITE_ORIGIN?.startsWith("https:") ? `__Secure-${base}` : base;
}

export function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get("cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index < 0) continue;
    if (part.slice(0, index).trim() === name) return part.slice(index + 1).trim();
  }
  return null;
}

/**
 * Better Auth stores `token.signature` (HMAC-SHA256, base64) URL-encoded in
 * the session cookie. Verify the signature before touching the database.
 */
export async function verifySignedValue(raw: string, secret: string): Promise<string | null> {
  let decoded: string;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    return null;
  }
  const dot = decoded.lastIndexOf(".");
  if (dot < 1) return null;
  const value = decoded.slice(0, dot);
  const signature = decoded.slice(dot + 1);
  if (signature.length !== 44 || !signature.endsWith("=")) return null;
  let bytes: Uint8Array;
  try {
    bytes = Uint8Array.from(atob(signature), (char) => char.charCodeAt(0));
  } catch {
    return null;
  }
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
    "verify",
  ]);
  const ok = await crypto.subtle.verify("HMAC", key, bytes, new TextEncoder().encode(value));
  return ok ? value : null;
}

/** The signed-in person, if the request carries a valid, current session. */
export async function sessionPrincipal(request: Request, env: Env): Promise<Principal | null> {
  const raw = readCookie(request, sessionCookieName(env));
  if (!raw || !env.AUTH_SECRET || !env.DATABASE_URL) return null;
  const token = await verifySignedValue(raw, env.AUTH_SECRET);
  if (!token) return null;
  const sql = getSystemSql(env.DATABASE_URL);
  // One round trip: the session check and the person's accounts together.
  const rows = await sql`SELECT s.id AS session_id, u.id, u.email, u.name, a.id AS account_id, a.name AS account_name, m.role
    FROM auth_session s
    JOIN auth_user u ON u.id = s."userId"
    LEFT JOIN account_members m ON m.user_id = u.id
    LEFT JOIN accounts a ON a.id = m.account_id
    WHERE s.token = ${token} AND s."expiresAt" > now() AND u."emailVerified"
      AND NOT EXISTS (SELECT 1 FROM account_suspensions x WHERE x.email = u.email)
    ORDER BY (a.id = ${OWNER_ACCOUNT}::uuid) DESC, a.created_at, a.name`;
  const user = rows[0];
  if (!user) return null;
  const sessionId = String(user.session_id ?? "");
  const userId = String(user.id);
  const email = String(user.email);
  const name = String(user.name ?? "");
  const accounts: AccountSummary[] = rows
    .filter((row) => row.account_id != null)
    .map((row) => ({ id: String(row.account_id), name: String(row.account_name), role: String(row.role) as AccountRole }));
  if (accounts.length === 0) return { kind: "session-without-account", sessionId, userId, email, name };
  const wanted = readCookie(request, ACCOUNT_COOKIE);
  const chosen = accounts.find((account) => account.id === wanted) ?? accounts[0]!;
  return { kind: "session", account: chosen.id, sessionId, userId, email, name, role: chosen.role, accounts };
}

/** An agent board token: the definer function is the only path to its account. */
export async function tokenAccount(request: Request, env: Env): Promise<string | null> {
  const presented = bearerToken(request.headers.get("authorization"));
  if (!presented || presented.length > 500 || !env.DATABASE_URL) return null;
  const sql = getSystemSql(env.DATABASE_URL);
  const hash = await hashBoardToken(presented);
  const rows = await sql`SELECT account_id FROM account_for_board_token(${hash})`;
  if (rows[0]) await sql`SELECT touch_board_token(${hash})`.catch(() => undefined);
  return rows[0] ? String(rows[0].account_id) : null;
}

export function adminRequest(request: Request, env: Env): boolean {
  return adminTokenMatches(bearerToken(request.headers.get("authorization")), env.ADMIN_TOKEN);
}

/**
 * Control-plane tables are deliberately not tenant data: Better Auth and
 * account membership must be resolved before there is a tenant scope.
 * Every other application table (including future ones) must enforce RLS.
 * Keep this allow-list small; add new exceptions only with a security review.
 */
export const SYSTEM_TABLES = [
  "schema_migrations", "accounts", "account_members", "account_invitations", "account_suspensions", "account_audit",
  "auth_user", "auth_session", "auth_identity", "auth_verification", "auth_rate", "ai_site_usage",
] as const;

// pg_get_expr deparses the canonical policy used by every account migration.
const ACCOUNT_POLICY_EXPRESSION = "(account_id = (NULLIF(current_setting('app.account'::text, true), ''::text))::uuid)";
const ISOLATION_CHECK_MS = 60_000;
const ISOLATION_DENIAL_MS = 5_000;

/**
 * - enforced:     the catalog check ran and passed
 * - not_enforced: the check found a role, table or policy problem, or Postgres rejected it with a schema or permission error
 * - unavailable:  the check could not run (database down, suspended, over quota, bad credentials)
 *
 * Only "enforced" may serve data. The other two differ only in what they report.
 */
export type IsolationState = "enforced" | "not_enforced" | "unavailable";
export const ISOLATION_UNAVAILABLE_ERROR = "the database is unavailable, so account isolation could not be checked";

/** SQLSTATE classes 42, 0A and 3F mean the catalog or privileges are wrong, not the connection. */
function isSchemaError(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" && /^(42|0A|3F)/.test(code);
}

let isolationChecked: { databaseUrl: string; expires: number; state: Promise<IsolationState>; result: Promise<boolean> } | null = null;

/**
 * Accounts are only safe when the Worker's effective database role cannot
 * bypass RLS on any data table. A check of projects alone is not enough:
 * a missing policy on comments, uploads, tokens or any newly added table
 * must also fail closed. Check the entire public application catalog,
 * not data rows. Coalesce concurrent requests, and recheck periodically
 * so a warm isolate doesn't retain a successful pre-migration check forever.
 */
export function databaseEnforcesIsolation(env: Env): Promise<boolean> {
  return isolationCheck(env)?.result ?? Promise.resolve(false);
}

/** Why the guard refused, for error messages and health checks. Shares the guard's cached check. */
export function databaseIsolationState(env: Env): Promise<IsolationState> {
  return isolationCheck(env)?.state ?? Promise.resolve("unavailable");
}

function isolationCheck(env: Env): typeof isolationChecked {
  const databaseUrl = env.DATABASE_URL;
  if (!databaseUrl) return null;
  const now = Date.now();
  if (isolationChecked?.databaseUrl === databaseUrl && isolationChecked.expires > now) {
    return isolationChecked;
  }

  const state = (async (): Promise<IsolationState> => {
    try {
      const sql = getSystemSql(databaseUrl);
      const rows = await sql`WITH tenant_tables AS (
          SELECT c.oid, c.relname, c.relowner, c.relrowsecurity
            FROM pg_class c
           WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p')
             AND NOT (c.relname::text = ANY(${SYSTEM_TABLES}::text[]))
        ), public_relations AS (
          SELECT c.oid,c.relname FROM pg_class c
            WHERE c.relnamespace='public'::regnamespace AND c.relkind IN ('r','p','v','m','f')
        ), space_policies AS (
          SELECT * FROM jsonb_to_recordset(${JSON.stringify(SPACE_POLICY_CONTRACT)}::jsonb)
            AS e(table_name text, qual text, check_expr text)
        ), space_functions AS (
          SELECT * FROM jsonb_to_recordset(${JSON.stringify(SPACE_FUNCTION_CONTRACT)}::jsonb)
            AS e(signature text, body_md5 text, volatility text, language text, defaults integer, account_exec boolean)
        ), service_functions AS (
          SELECT * FROM jsonb_to_recordset(${JSON.stringify(SPACE_SERVICE_FUNCTION_CONTRACT)}::jsonb)
            AS e(signature text, body_md5 text, return_type text, returns_set boolean, all_types text,
              modes text, names text, account_exec boolean, service_exec boolean)
        ), plugin_functions AS (
          SELECT * FROM jsonb_to_recordset(${JSON.stringify(SPACE_PLUGIN_FUNCTION_CONTRACT)}::jsonb)
            AS e(signature text, body_md5 text, language text, volatility text, return_type text, returns_set boolean, all_types text,modes text,names text,account_exec boolean, reader_exec boolean)
        ), plugin_lifecycle_functions AS (
          SELECT * FROM jsonb_to_recordset(${JSON.stringify(SPACE_PLUGIN_LIFECYCLE_FUNCTION_CONTRACT)}::jsonb)
            AS e(signature text,body_md5 text,language text,volatility text,return_type text,names text,account_exec boolean,issuer_exec boolean)
        ), plugin_lifecycle AS (
          SELECT EXISTS (SELECT 1 FROM public.schema_migrations WHERE id='1028_private_space_official_key_lifecycle.sql')
            OR EXISTS (SELECT 1 FROM pg_roles WHERE rolname='pm_space_plugin_issuer')
            OR EXISTS (SELECT 1 FROM plugin_lifecycle_functions e WHERE to_regprocedure(e.signature) IS NOT NULL) AS installed
        ), plugin_columns AS (
          SELECT * FROM jsonb_to_recordset(${JSON.stringify(SPACE_PLUGIN_COLUMNS)}::jsonb)
            AS e(name text,type text,required boolean)
        ), plugin_constraints AS (
          SELECT unnest(${SPACE_PLUGIN_CONSTRAINTS}::text[]) AS definition
        ), plugin_runtime AS (
          SELECT EXISTS (SELECT 1 FROM public.schema_migrations WHERE id='1027_private_space_official_key_runtime.sql')
            OR EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('pm_space_plugin_reader','pm_space_plugin_verifier'))
            OR to_regnamespace('pm_space_plugin') IS NOT NULL OR to_regclass('public.space_plugin_bindings') IS NOT NULL
            OR EXISTS (SELECT 1 FROM plugin_functions e WHERE to_regprocedure(e.signature) IS NOT NULL) AS installed
        ), management_runtime AS (
          SELECT EXISTS (SELECT 1 FROM public.schema_migrations WHERE id='1026_private_space_service_management.sql')
            OR to_regprocedure(${SPACE_MANAGEMENT_CONTRACT.signature}) IS NOT NULL
            OR EXISTS (SELECT 1 FROM pg_attribute a JOIN tenant_tables t ON t.oid=a.attrelid
              WHERE t.relname='space_service_credentials' AND a.attname='created_by' AND NOT a.attisdropped) AS installed
        ), service_runtime AS (
          SELECT EXISTS (SELECT 1 FROM public.schema_migrations WHERE id='1025_private_space_service_reads.sql')
            OR EXISTS (SELECT 1 FROM pg_roles WHERE rolname='pm_space_service')
            OR EXISTS (SELECT 1 FROM tenant_tables WHERE relname='space_service_credentials')
            OR EXISTS (SELECT 1 FROM service_functions e WHERE to_regprocedure(e.signature) IS NOT NULL) AS installed
        ), space_runtime AS (
          -- The migration marker survives accidental policy/role removal.
          -- A partially applied or unmarked role/policy also fails shut.
          SELECT EXISTS (SELECT 1 FROM public.schema_migrations WHERE id='1024_private_space_runtime.sql')
            OR EXISTS (SELECT 1 FROM pg_roles WHERE rolname='pm_space_app')
            OR EXISTS (SELECT 1 FROM pg_policy WHERE polname='pm_space_boundary') AS installed
        )
        SELECT (r.rolsuper OR r.rolbypassrls) AS bypass,
          EXISTS (SELECT 1 FROM tenant_tables WHERE relname = 'projects') AS migrated,
          NOT EXISTS (
            SELECT 1 FROM tenant_tables t CROSS JOIN space_runtime stage
              LEFT JOIN space_policies expected ON expected.table_name=t.relname
             WHERE NOT t.relrowsecurity OR NOT row_security_active(t.oid)
                OR pg_has_role(t.relowner, 'MEMBER')
                OR NOT EXISTS (
                  SELECT 1 FROM pg_attribute a WHERE a.attrelid = t.oid AND a.attname = 'account_id'
                    AND a.attnum > 0 AND NOT a.attisdropped AND a.attnotnull AND a.atttypid = 'uuid'::regtype
                )
                OR (SELECT count(*) FROM pg_policy p WHERE p.polrelid = t.oid)
                    <> CASE WHEN stage.installed AND expected.table_name IS NOT NULL THEN 2 ELSE 1 END
                OR NOT EXISTS (
                  SELECT 1 FROM pg_policy p WHERE p.polrelid = t.oid AND p.polname = 'account_isolation'
                    AND p.polcmd = '*' AND p.polpermissive AND p.polroles = ARRAY[0::oid]
                    AND pg_get_expr(p.polqual, p.polrelid) = ${ACCOUNT_POLICY_EXPRESSION}
                    AND pg_get_expr(p.polwithcheck, p.polrelid) = ${ACCOUNT_POLICY_EXPRESSION}
                )
                OR (stage.installed AND expected.table_name IS NOT NULL AND NOT EXISTS (
                  SELECT 1 FROM pg_policy p WHERE p.polrelid=t.oid AND p.polname='pm_space_boundary'
                    AND p.polcmd='*' AND NOT p.polpermissive AND p.polroles=ARRAY[0::oid]
                    AND regexp_replace(pg_get_expr(p.polqual,p.polrelid),'[[:space:]]+',' ','g') IS NOT DISTINCT FROM expected.qual
                    AND regexp_replace(pg_get_expr(p.polwithcheck,p.polrelid),'[[:space:]]+',' ','g') IS NOT DISTINCT FROM expected.check_expr
                ))
          )
          AND (NOT stage.installed OR (
            -- Never accept partial removal of the reviewed nine-table runtime.
            NOT EXISTS (SELECT 1 FROM space_policies e
              WHERE NOT EXISTS (SELECT 1 FROM tenant_tables t WHERE t.relname=e.table_name))
            AND EXISTS (
              SELECT 1 FROM pg_roles space_role WHERE space_role.rolname='pm_space_app'
                AND NOT space_role.rolcanlogin AND NOT space_role.rolsuper AND NOT space_role.rolbypassrls
                AND NOT space_role.rolcreaterole AND NOT space_role.rolcreatedb AND NOT space_role.rolreplication
                AND r.oid <> space_role.oid AND pg_has_role(r.oid,space_role.oid,'SET')
                AND NOT pg_has_role(r.oid,space_role.oid,'USAGE')
                AND NOT EXISTS (SELECT 1 FROM pg_auth_members m WHERE m.member=space_role.oid)
                AND NOT EXISTS (SELECT 1 FROM tenant_tables t WHERE pg_has_role(space_role.oid,t.relowner,'MEMBER'))
                -- An account-level SELECT/INSERT accidentally granted to this
                -- role could bypass the staged per-space boundary on another
                -- tenant table. Preserve the exact reviewed relation ACL.
                AND NOT has_schema_privilege(space_role.oid,'public','CREATE')
                AND NOT EXISTS (
                  SELECT 1 FROM public_relations t WHERE
                    has_table_privilege(space_role.oid,t.oid,'SELECT')
                      <> (t.relname IN ('projects','issues','native_tickets','comments','account_spaces','space_memberships','space_project_assignments'))
                    OR has_any_column_privilege(space_role.oid,t.oid,'SELECT')
                      <> (t.relname IN ('projects','issues','native_tickets','comments','issue_relations','account_spaces','space_memberships','space_project_assignments'))
                    OR EXISTS (
                      SELECT 1 FROM pg_attribute a WHERE a.attrelid=t.oid AND a.attnum>0 AND NOT a.attisdropped
                        AND t.relname='issue_relations' AND has_column_privilege(space_role.oid,t.oid,a.attnum,'SELECT') <>
                          (a.attname IN ('account_id','issue_id','related_issue_id','type','direction'))
                    )
                    OR has_table_privilege(space_role.oid,t.oid,'INSERT') <> (t.relname='issue_events')
                    OR has_any_column_privilege(space_role.oid,t.oid,'INSERT') <> (t.relname='issue_events')
                    OR has_table_privilege(space_role.oid,t.oid,'update,delete,truncate,references,trigger')
                    OR has_any_column_privilege(space_role.oid,t.oid,'REFERENCES')
                    OR EXISTS (
                      SELECT 1 FROM pg_attribute a WHERE a.attrelid=t.oid AND a.attnum>0 AND NOT a.attisdropped
                        AND has_column_privilege(space_role.oid,t.oid,a.attnum,'UPDATE') <>
                          ((t.relname='issues' AND a.attname IN ('title','updated_at','synced_at'))
                            OR (t.relname='native_tickets' AND a.attname='updated_at'))
                    )
                )
                AND NOT EXISTS (
                  SELECT 1 FROM pg_class c WHERE c.relnamespace='public'::regnamespace AND c.relkind='S'
                    AND has_sequence_privilege(space_role.oid,c.oid,'USAGE,SELECT,UPDATE')
                )
                AND NOT EXISTS (
                  SELECT 1 FROM pg_proc f WHERE f.pronamespace='public'::regnamespace AND f.prosecdef
                    AND has_function_privilege(space_role.oid,f.oid,'EXECUTE')
                    AND NOT EXISTS (SELECT 1 FROM space_functions e WHERE f.oid=to_regprocedure(e.signature))
                )
                AND NOT EXISTS (
                  SELECT 1 FROM space_functions e WHERE NOT EXISTS (
                    SELECT 1 FROM pg_proc f JOIN pg_language l ON l.oid=f.prolang
                     WHERE f.oid=to_regprocedure(e.signature) AND f.prosecdef
                       AND f.provolatile::text=e.volatility AND l.lanname=e.language
                       AND f.prorettype='boolean'::regtype AND f.pronargdefaults=e.defaults
                       AND f.proconfig=ARRAY['search_path=pg_catalog, public']::text[]
                       AND md5(replace(f.prosrc,chr(13)||chr(10),chr(10)))=e.body_md5
                       AND NOT pg_has_role(r.oid,f.proowner,'MEMBER')
                       AND NOT pg_has_role(space_role.oid,f.proowner,'MEMBER')
                       AND has_function_privilege(space_role.oid,f.oid,'EXECUTE')
                       AND has_function_privilege(r.oid,f.oid,'EXECUTE')=e.account_exec
                       AND NOT EXISTS (SELECT 1 FROM aclexplode(coalesce(f.proacl,acldefault('f',f.proowner))) a
                         WHERE a.grantee=0 AND a.privilege_type='EXECUTE')
                  )
                )
            )
          ))
          AND (NOT service.installed OR (
            stage.installed
            AND EXISTS (
              SELECT 1 FROM tenant_tables t WHERE t.relname='space_service_credentials'
                AND NOT has_table_privilege(r.oid,t.oid,'select,insert,update,delete,truncate,references,trigger')
                AND NOT has_any_column_privilege(r.oid,t.oid,'select,insert,update,references')
            )
            AND EXISTS (
              SELECT 1 FROM pg_roles service_role WHERE service_role.rolname='pm_space_service'
                AND NOT service_role.rolcanlogin AND NOT service_role.rolsuper AND NOT service_role.rolbypassrls
                AND NOT service_role.rolcreaterole AND NOT service_role.rolcreatedb AND NOT service_role.rolreplication
                AND r.oid<>service_role.oid AND pg_has_role(r.oid,service_role.oid,'SET')
                AND NOT pg_has_role(r.oid,service_role.oid,'USAGE')
                AND NOT EXISTS (SELECT 1 FROM pg_auth_members m WHERE m.member=service_role.oid)
                AND NOT has_schema_privilege(service_role.oid,'public','CREATE')
                AND NOT EXISTS (
                  SELECT 1 FROM public_relations t WHERE
                    has_table_privilege(service_role.oid,t.oid,'select,insert,update,delete,truncate,references,trigger')
                    OR has_any_column_privilege(service_role.oid,t.oid,'select,insert,update,references')
                )
                AND NOT EXISTS (
                  SELECT 1 FROM pg_class c WHERE c.relnamespace='public'::regnamespace AND c.relkind='S'
                    AND has_sequence_privilege(service_role.oid,c.oid,'USAGE,SELECT,UPDATE')
                )
                AND NOT EXISTS (
                  SELECT 1 FROM pg_proc f WHERE f.pronamespace='public'::regnamespace AND f.prosecdef
                    AND has_function_privilege(service_role.oid,f.oid,'EXECUTE')
                    AND NOT EXISTS (SELECT 1 FROM service_functions e WHERE e.service_exec AND f.oid=to_regprocedure(e.signature))
                )
                AND NOT EXISTS (
                  SELECT 1 FROM service_functions e WHERE NOT EXISTS (
                    SELECT 1 FROM pg_proc f JOIN pg_language l ON l.oid=f.prolang
                     WHERE f.oid=to_regprocedure(e.signature) AND f.prosecdef
                       AND f.provolatile='s' AND l.lanname='sql' AND f.pronargdefaults=0
                       AND f.prorettype::regtype::text=e.return_type AND f.proretset=e.returns_set
                       AND f.proallargtypes::text IS NOT DISTINCT FROM e.all_types
                       AND f.proargmodes::text IS NOT DISTINCT FROM e.modes
                       AND f.proargnames::text=e.names
                       AND f.proconfig=ARRAY['search_path=pg_catalog, public']::text[]
                       AND md5(replace(f.prosrc,chr(13)||chr(10),chr(10)))=e.body_md5
                       AND NOT pg_has_role(r.oid,f.proowner,'MEMBER')
                       AND NOT pg_has_role(service_role.oid,f.proowner,'MEMBER')
                       AND has_function_privilege(service_role.oid,f.oid,'EXECUTE')=e.service_exec
                       AND has_function_privilege(r.oid,f.oid,'EXECUTE')=e.account_exec
                       AND NOT EXISTS (SELECT 1 FROM aclexplode(coalesce(f.proacl,acldefault('f',f.proowner))) a
                         WHERE a.grantee=0 AND a.privilege_type='EXECUTE')
                  )
                )
            )
          ))
          AND (NOT management.installed OR (
            service.installed
            AND EXISTS (SELECT 1 FROM pg_attribute a JOIN tenant_tables t ON t.oid=a.attrelid
              WHERE t.relname='space_service_credentials' AND a.attname='created_by' AND NOT a.attisdropped
                AND a.atttypid='text'::regtype)
            AND EXISTS (
              SELECT 1 FROM pg_proc f JOIN pg_language l ON l.oid=f.prolang
               WHERE f.oid=to_regprocedure(${SPACE_MANAGEMENT_CONTRACT.signature}) AND f.prosecdef
                 AND f.provolatile='v' AND l.lanname='plpgsql' AND f.prorettype='jsonb'::regtype
                 AND NOT f.proretset AND f.pronargdefaults=0 AND f.proconfig=ARRAY['search_path=pg_catalog, public']::text[]
                 AND md5(replace(f.prosrc,chr(13)||chr(10),chr(10)))=${SPACE_MANAGEMENT_CONTRACT.body_md5}
                 AND NOT pg_has_role(r.oid,f.proowner,'MEMBER')
                 AND has_function_privilege(r.oid,f.oid,'EXECUTE')
                 AND NOT EXISTS (SELECT 1 FROM pg_roles restricted WHERE restricted.rolname IN ('pm_space_app','pm_space_service')
                   AND (pg_has_role(restricted.oid,f.proowner,'MEMBER') OR has_function_privilege(restricted.oid,f.oid,'EXECUTE')))
                 AND NOT EXISTS (SELECT 1 FROM aclexplode(coalesce(f.proacl,acldefault('f',f.proowner))) a
                   WHERE a.grantee=0 AND a.privilege_type='EXECUTE')
            )
          ))
          AND (NOT lifecycle.installed OR plugin.installed)
          AND (NOT plugin.installed OR (
            management.installed
            AND EXISTS (
              SELECT 1 FROM pg_roles v,pg_roles read_role,pg_namespace ns,pg_class k,pg_class b
              WHERE v.rolname='pm_space_plugin_verifier' AND read_role.rolname='pm_space_plugin_reader'
                AND ns.nspname='pm_space_plugin' AND k.relnamespace=ns.oid AND k.relname='apikey' AND k.relkind='r'
                AND b.oid=to_regclass('public.space_plugin_bindings')
                AND NOT has_schema_privilege(r.oid,ns.oid,'USAGE,CREATE')
                AND NOT has_table_privilege(r.oid,k.oid,'select,insert,update,delete,truncate,references,trigger')
                AND NOT has_any_column_privilege(r.oid,k.oid,'select,insert,update,references')
                AND NOT has_table_privilege(r.oid,b.oid,'select,insert,update,delete,truncate,references,trigger')
                AND NOT has_any_column_privilege(r.oid,b.oid,'select,insert,update,references')
                AND k.relrowsecurity AND NOT pg_has_role(r.oid,k.relowner,'MEMBER')
                AND (SELECT count(*) FROM pg_class t WHERE t.relnamespace=ns.oid AND t.relkind IN ('r','p'))=1
                AND (SELECT count(*) FROM pg_attribute a WHERE a.attrelid=k.oid AND a.attnum>0 AND NOT a.attisdropped)=(SELECT count(*) FROM plugin_columns)
                AND NOT EXISTS (SELECT 1 FROM plugin_columns e WHERE NOT EXISTS (
                  SELECT 1 FROM pg_attribute a WHERE a.attrelid=k.oid AND a.attnum>0 AND NOT a.attisdropped
                    AND a.attname=e.name AND a.atttypid::regtype::text=e.type AND a.attnotnull=e.required))
                AND (SELECT count(*) FROM pg_constraint c WHERE c.conrelid=k.oid AND c.contype IN ('c','u','p'))=(SELECT count(*) FROM plugin_constraints)
                AND NOT EXISTS (SELECT 1 FROM plugin_constraints e WHERE NOT EXISTS (
                  SELECT 1 FROM pg_constraint c WHERE c.conrelid=k.oid AND c.convalidated AND c.contype IN ('c','u','p')
                    AND pg_get_constraintdef(c.oid)=e.definition))
                AND EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conrelid=b.oid AND c.contype='u' AND pg_get_constraintdef(c.oid)='UNIQUE (plugin_key_id)')
                AND EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conrelid=b.oid AND c.contype='f' AND c.confrelid=k.oid AND c.confdeltype='r'
                  AND pg_get_constraintdef(c.oid)='FOREIGN KEY (plugin_key_id) REFERENCES pm_space_plugin.apikey(id) ON DELETE RESTRICT')
                AND EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conrelid=b.oid AND c.contype='f' AND c.confrelid=to_regclass('public.space_service_grants') AND c.confdeltype='c'
                  AND pg_get_constraintdef(c.oid)='FOREIGN KEY (account_id, space_id, principal_id) REFERENCES space_service_grants(account_id, space_id, principal_id) ON DELETE CASCADE')
                AND (SELECT count(*) FROM pg_policy p WHERE p.polrelid=k.oid)=CASE WHEN lifecycle.installed THEN 4 ELSE 2 END
                AND EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid=k.oid AND p.polname='plugin_verify_read'
                  AND p.polcmd='r' AND p.polroles=ARRAY[v.oid] AND p.polpermissive AND pg_get_expr(p.polqual,p.polrelid)='true' AND p.polwithcheck IS NULL)
                AND EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid=k.oid AND p.polname='plugin_verify_quota'
                  AND p.polcmd='w' AND p.polroles=ARRAY[v.oid] AND p.polpermissive AND pg_get_expr(p.polqual,p.polrelid)='true'
                  AND pg_get_expr(p.polwithcheck,p.polrelid)='true')
                AND NOT EXISTS (
                  SELECT 1 FROM pg_roles role WHERE role.oid IN(v.oid,read_role.oid)
                    AND (role.rolcanlogin OR role.rolsuper OR role.rolbypassrls OR role.rolcreaterole OR role.rolcreatedb OR role.rolreplication
                      OR role.oid=r.oid OR NOT pg_has_role(r.oid,role.oid,'SET') OR pg_has_role(r.oid,role.oid,'USAGE')
                      OR EXISTS (SELECT 1 FROM pg_auth_members m WHERE m.member=role.oid)
                      OR has_schema_privilege(role.oid,'public','CREATE') OR has_schema_privilege(role.oid,ns.oid,'CREATE'))
                )
                AND has_schema_privilege(v.oid,ns.oid,'USAGE')
                AND NOT has_schema_privilege(read_role.oid,ns.oid,'USAGE')
                AND has_table_privilege(v.oid,k.oid,'select')
                AND NOT has_table_privilege(v.oid,k.oid,'insert,update,delete,truncate,references,trigger')
                AND NOT has_any_column_privilege(v.oid,k.oid,'insert,references')
                AND NOT EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid=k.oid AND a.attnum>0 AND NOT a.attisdropped
                  AND has_column_privilege(v.oid,k.oid,a.attnum,'update')<>(a.attname IN ('requestCount','lastRequest','updatedAt')))
                AND NOT EXISTS (SELECT 1 FROM pg_class t WHERE t.relnamespace IN ('public'::regnamespace,ns.oid)
                  AND t.relkind IN ('r','p','v','m','f') AND (
                    (t.oid<>k.oid AND (has_table_privilege(v.oid,t.oid,'select,insert,update,delete,truncate,references,trigger')
                      OR has_any_column_privilege(v.oid,t.oid,'select,insert,update,references')))
                    OR has_table_privilege(read_role.oid,t.oid,'select,insert,update,delete,truncate,references,trigger')
                    OR has_any_column_privilege(read_role.oid,t.oid,'select,insert,update,references')))
                AND NOT EXISTS (SELECT 1 FROM pg_class t WHERE t.relnamespace IN ('public'::regnamespace,ns.oid)
                  AND t.relkind='S' AND (has_sequence_privilege(v.oid,t.oid,'USAGE,SELECT,UPDATE') OR has_sequence_privilege(read_role.oid,t.oid,'USAGE,SELECT,UPDATE')))
                AND NOT EXISTS (SELECT 1 FROM pg_proc f WHERE f.pronamespace IN ('public'::regnamespace,ns.oid) AND f.prosecdef
                  AND (has_function_privilege(v.oid,f.oid,'EXECUTE') OR (has_function_privilege(read_role.oid,f.oid,'EXECUTE')
                    AND NOT EXISTS(SELECT 1 FROM plugin_functions e WHERE e.reader_exec AND f.oid=to_regprocedure(e.signature)))))
                AND NOT EXISTS (SELECT 1 FROM plugin_functions e WHERE NOT EXISTS (
                  SELECT 1 FROM pg_proc f JOIN pg_language l ON l.oid=f.prolang WHERE f.oid=to_regprocedure(e.signature)
                    AND f.prosecdef AND f.provolatile::text=e.volatility AND l.lanname=e.language
                    AND f.prorettype::regtype::text=e.return_type AND f.proretset=e.returns_set AND f.pronargdefaults=0
                    AND f.proallargtypes::text IS NOT DISTINCT FROM e.all_types
                    AND f.proargmodes::text IS NOT DISTINCT FROM e.modes
                    AND f.proargnames::text IS NOT DISTINCT FROM e.names
                    AND f.proconfig=ARRAY['search_path=pg_catalog, public']::text[]
                    AND md5(replace(f.prosrc,chr(13)||chr(10),chr(10)))=e.body_md5
                    AND NOT pg_has_role(r.oid,f.proowner,'MEMBER') AND NOT pg_has_role(v.oid,f.proowner,'MEMBER')
                    AND NOT pg_has_role(read_role.oid,f.proowner,'MEMBER')
                    AND has_function_privilege(r.oid,f.oid,'EXECUTE')=e.account_exec
                    AND has_function_privilege(read_role.oid,f.oid,'EXECUTE')=e.reader_exec
                    AND NOT has_function_privilege(v.oid,f.oid,'EXECUTE')
                    AND NOT EXISTS (SELECT 1 FROM aclexplode(coalesce(f.proacl,acldefault('f',f.proowner))) a
                       WHERE a.grantee=0 AND a.privilege_type='EXECUTE')
                ))
                AND (NOT lifecycle.installed OR EXISTS (
                  SELECT 1 FROM pg_roles i WHERE i.rolname='pm_space_plugin_issuer'
                    AND NOT (i.rolcanlogin OR i.rolsuper OR i.rolbypassrls OR i.rolcreaterole OR i.rolcreatedb OR i.rolreplication)
                    AND i.oid<>r.oid AND pg_has_role(r.oid,i.oid,'SET') AND NOT pg_has_role(r.oid,i.oid,'USAGE')
                    AND NOT EXISTS (SELECT 1 FROM pg_auth_members m WHERE m.member=i.oid)
                    AND NOT has_schema_privilege(i.oid,'public','CREATE') AND NOT has_schema_privilege(i.oid,ns.oid,'CREATE')
                    AND has_schema_privilege(i.oid,ns.oid,'USAGE')
                    AND NOT pg_has_role(i.oid,k.relowner,'MEMBER') AND NOT pg_has_role(i.oid,b.relowner,'MEMBER')
                    AND has_table_privilege(i.oid,k.oid,'select') AND has_table_privilege(i.oid,k.oid,'insert')
                    AND NOT has_table_privilege(i.oid,k.oid,'update,delete,truncate,references,trigger')
                    AND NOT has_any_column_privilege(i.oid,k.oid,'update,references')
                    AND NOT EXISTS (SELECT 1 FROM pg_class t WHERE t.relnamespace IN ('public'::regnamespace,ns.oid)
                      AND t.oid<>k.oid AND t.relkind IN ('r','p','v','m','f') AND
                      (has_table_privilege(i.oid,t.oid,'select,insert,update,delete,truncate,references,trigger')
                        OR has_any_column_privilege(i.oid,t.oid,'select,insert,update,references')))
                    AND NOT EXISTS (SELECT 1 FROM pg_class t WHERE t.relnamespace IN ('public'::regnamespace,ns.oid)
                      AND t.relkind='S' AND has_sequence_privilege(i.oid,t.oid,'USAGE,SELECT,UPDATE'))
                    AND NOT EXISTS (SELECT 1 FROM pg_proc f WHERE f.pronamespace IN ('public'::regnamespace,ns.oid) AND f.prosecdef
                      AND has_function_privilege(i.oid,f.oid,'EXECUTE') AND NOT EXISTS (
                        SELECT 1 FROM plugin_lifecycle_functions e WHERE e.issuer_exec AND f.oid=to_regprocedure(e.signature)))
                    AND EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid=k.oid AND p.polname='plugin_issuer_read'
                      AND p.polroles=ARRAY[i.oid] AND p.polcmd='r' AND p.polpermissive AND p.polwithcheck IS NULL
                      AND pg_get_expr(p.polqual,p.polrelid)='pm_space_plugin_issuer_row_allowed(id, "referenceId")')
                    AND EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid=k.oid AND p.polname='plugin_issuer_insert'
                      AND p.polroles=ARRAY[i.oid] AND p.polcmd='a' AND p.polpermissive AND p.polqual IS NULL
                      AND pg_get_expr(p.polwithcheck,p.polrelid)='pm_space_plugin_issuer_row_allowed(id, "referenceId")')
                    AND EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgrelid=k.oid AND t.tgname='plugin_key_bind_on_issue'
                      AND t.tgfoid=to_regprocedure('public.pm_space_plugin_bind_issued_key()') AND t.tgenabled='O'
                      AND t.tgtype=5 AND NOT t.tgisinternal AND pg_get_expr(t.tgqual,t.tgrelid)='(CURRENT_USER = ''pm_space_plugin_issuer''::name)')
                    AND NOT EXISTS (SELECT 1 FROM plugin_lifecycle_functions e WHERE NOT EXISTS (
                      SELECT 1 FROM pg_proc f JOIN pg_language l ON l.oid=f.prolang WHERE f.oid=to_regprocedure(e.signature)
                        AND f.prosecdef AND f.provolatile::text=e.volatility AND l.lanname=e.language
                        AND f.prorettype::regtype::text=e.return_type AND NOT f.proretset AND f.pronargdefaults=0
                        AND f.proallargtypes IS NULL AND f.proargmodes IS NULL AND f.proargnames::text IS NOT DISTINCT FROM e.names
                        AND f.proconfig=ARRAY['search_path=pg_catalog, public']::text[]
                        AND md5(replace(f.prosrc,chr(13)||chr(10),chr(10)))=e.body_md5
                        AND NOT pg_has_role(r.oid,f.proowner,'MEMBER') AND NOT pg_has_role(i.oid,f.proowner,'MEMBER')
                        AND has_function_privilege(r.oid,f.oid,'EXECUTE')=e.account_exec
                        AND has_function_privilege(i.oid,f.oid,'EXECUTE')=e.issuer_exec
                        AND NOT has_function_privilege(v.oid,f.oid,'EXECUTE') AND NOT has_function_privilege(read_role.oid,f.oid,'EXECUTE')
                        AND NOT EXISTS (SELECT 1 FROM aclexplode(coalesce(f.proacl,acldefault('f',f.proowner))) a WHERE a.grantee=0 AND a.privilege_type='EXECUTE')
                    ))
                ))
                AND EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgrelid=b.oid AND t.tgname='space_plugin_binding_retire'
                  AND t.tgfoid=to_regprocedure('public.pm_space_plugin_retire_binding()') AND t.tgenabled='O'
                  AND t.tgtype=27 AND NOT t.tgisinternal)
            )
          )) AS protected
        FROM pg_roles r CROSS JOIN space_runtime stage CROSS JOIN service_runtime service
          CROSS JOIN management_runtime management CROSS JOIN plugin_runtime plugin CROSS JOIN plugin_lifecycle lifecycle WHERE r.rolname = current_user`;
      const row = rows[0];
      return row && row.bypass === false && row.migrated === true && row.protected === true ? "enforced" : "not_enforced";
    } catch (error) {
      console.error("database isolation check could not run", publicError(error));
      return isSchemaError(error) ? "not_enforced" : "unavailable";
    }
  })();
  const result = state.then((value) => value === "enforced");
  const check = { databaseUrl, expires: now + ISOLATION_CHECK_MS, state, result };
  isolationChecked = check;
  // Cache a denial for only a short period. This avoids an anonymous
  // request storm hammering a broken database while allowing prompt recovery.
  void result.then((safe) => {
    if (!safe) check.expires = Date.now() + ISOLATION_DENIAL_MS;
  });
  return check;
}

/**
 * With sign-in off, every request acts for the original account. That is only
 * safe if the database role enforces isolation, or if no other account has
 * data yet. A role that bypasses row-level security (the table owner or a
 * superuser) would otherwise mix other accounts' rows into the owner's views.
 * Do not cache the permissive fallback: another installation may create an
 * account after this request, even while this isolate is still running.
 * A missing accounts table (before migrating) is not an error.
 */
export async function ownerModeIsSafe(env: Env): Promise<boolean> {
  if (!env.DATABASE_URL) return true;
  if (await databaseEnforcesIsolation(env)) return true;
  try {
    const sql = getSystemSql(env.DATABASE_URL);
    const rows = await sql`SELECT EXISTS (SELECT 1 FROM accounts WHERE id <> ${OWNER_ACCOUNT}::uuid) AS others`;
    return rows[0]?.others === false;
  } catch (error) {
    // Before the accounts migration there are no other accounts to expose.
    return /relation "accounts" does not exist/.test(String(error));
  }
}

/** Test harness only. */
export function resetIsolationCheckForTests(): void {
  isolationChecked = null;
}
