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
import type { Env } from "../env.ts";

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
 * Accounts are only safe when the Worker's database role is subject to
 * row-level security: not a superuser, no BYPASSRLS, and not the owner of the
 * data tables. Checked once per isolate; sign-in stays closed until it holds.
 */
let isolationChecked: Promise<boolean> | null = null;

export function databaseEnforcesIsolation(env: Env): Promise<boolean> {
  isolationChecked ??= (async () => {
    try {
      const sql = getSystemSql(env.DATABASE_URL!);
      const rows = await sql`SELECT (r.rolsuper OR r.rolbypassrls) AS bypass,
          EXISTS (SELECT 1 FROM pg_class c WHERE c.relname = 'projects' AND c.relnamespace = 'public'::regnamespace
                  AND c.relowner = r.oid) AS owns,
          EXISTS (SELECT 1 FROM pg_class c WHERE c.relname = 'projects' AND c.relnamespace = 'public'::regnamespace
                  AND c.relrowsecurity) AS rls
        FROM pg_roles r WHERE r.rolname = current_user`;
      const row = rows[0];
      return Boolean(row && row.bypass === false && row.owns === false && row.rls === true);
    } catch {
      isolationChecked = null;
      return false;
    }
  })();
  return isolationChecked;
}

/**
 * With sign-in off, every request acts for the original account. That is only
 * safe if the database role enforces isolation, or if no other account has
 * data yet. A role that bypasses row-level security (the table owner or a
 * superuser) would otherwise mix other accounts' rows into the owner's views,
 * for example after a rollback that points the Worker back at the owner role.
 * Fails closed; a missing accounts table (before migrating) is not an error.
 */
let ownerModeChecked: Promise<boolean> | null = null;

export function ownerModeIsSafe(env: Env): Promise<boolean> {
  ownerModeChecked ??= (async () => {
    if (!env.DATABASE_URL) return true;
    if (await databaseEnforcesIsolation(env)) return true;
    try {
      const sql = getSystemSql(env.DATABASE_URL);
      const rows = await sql`SELECT EXISTS (SELECT 1 FROM accounts WHERE id <> ${OWNER_ACCOUNT}::uuid) AS others`;
      return rows[0]?.others !== true;
    } catch (error) {
      ownerModeChecked = null;
      // Before the accounts migration there are no other accounts to expose.
      return /relation "accounts" does not exist/.test(String(error));
    }
  })();
  return ownerModeChecked;
}

/** Test harness only. */
export function resetIsolationCheckForTests(): void {
  isolationChecked = null;
  ownerModeChecked = null;
}
