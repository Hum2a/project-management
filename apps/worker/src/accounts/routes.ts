import type { Context, Hono } from "hono";
import pg from "pg";
import {
  ACCOUNT_COOKIE,
  BOARD_AGENTS,
  MAGIC_TOKEN,
  agentKeysForProduct,
  SIGN_IN_CODE,
  accountName,
  boardAgentKey,
  hashBoardToken,
  normalEmail,
  safeNext,
  signInMethods,
  type MeResponse,
} from "@pm/core";
import { OWNER_ACCOUNT, withAccount } from "../account-scope.ts";
import { getSql, getSystemSql, type Sql } from "../db.ts";
import { publicError, type Env } from "../env.ts";
import { ARCHIVE_TABLES } from "../archive.ts";
import { deleteConnection, encryptCredential, listConnections, upsertConnection, type ConnectionProvider } from "../connections.ts";
import { decryptBoardToken, encryptBoardToken, tokenEncryptionConfigured } from "../token-crypto.ts";
import { legacyMcpGrants, mcpScopeKind, type McpScopeKind } from "../mcp-tools.ts";
import { alertHumza } from "../alerts.ts";
import { eligible, makeAuth, type Auth, type AuthMailHooks } from "./auth.ts";
import { linkMail } from "./mail.ts";
import { accountsConfigured, accountsEnabled, principalOf, type Principal } from "./session.ts";

type AppContext = Context<{ Bindings: Env }>;
type SessionPrincipal = Extract<Principal, { kind: "session" }>;

type HttpStatus = 400 | 401 | 403 | 404 | 409 | 413 | 429 | 503;

class HttpError extends Error {
  readonly status: HttpStatus;
  constructor(status: HttpStatus, message: string) {
    super(message);
    this.status = status;
  }
}

const hashed = async (value: string) =>
  Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");

function setCookies(headers: Headers): string[] {
  return "getSetCookie" in headers ? (headers as { getSetCookie(): string[] }).getSetCookie() : [];
}

/** Only ever redirect back into this origin, never to /login or /api. */
export function landing(origin: string, location: string | null): string {
  const failed = `${origin}/login?signin=failed`;
  if (!location) return failed;
  let url: URL;
  try {
    url = new URL(location, origin);
  } catch {
    return failed;
  }
  if (url.origin !== origin || url.searchParams.has("error")) return failed;
  return origin + safeNext(url.pathname + url.search);
}

// Credential issue/scope bodies carry every selected project id: with 119+
// projects that alone exceeds the small default account-body cap, so owner
// credential endpoints get a roomy limit instead of "payload too large".
const CREDENTIAL_BODY_LIMIT = 1_048_576;

async function readBody(c: AppContext, maxBytes = 4000): Promise<Record<string, unknown>> {
  const declared = Number(c.req.raw.headers.get("content-length") ?? 0);
  if (declared > maxBytes) throw new HttpError(413, "payload too large");
  const raw = await c.req.raw.text();
  if (new TextEncoder().encode(raw).byteLength > maxBytes) throw new HttpError(413, "payload too large");
  if (!raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
  } catch {
    // fall through
  }
  throw new HttpError(400, "invalid json");
}

/** Fixed-window counter keyed by a hash; never stores an address or IP. */
async function budget(sql: Sql, bucket: string, max: number, unit: "minute" | "hour" = "minute"): Promise<void> {
  const rows = await sql.query(
    `INSERT INTO auth_rate (bucket, window_start, count) VALUES ($1, date_trunc($2, now()), 1)
     ON CONFLICT (bucket, window_start) DO UPDATE SET count = auth_rate.count + 1
     RETURNING count`,
    [bucket, unit],
  );
  if (Math.random() < 0.02) await sql`DELETE FROM auth_rate WHERE window_start < now() - interval '1 day'`;
  if (Number(rows[0]?.count ?? 0) > max) throw new HttpError(429, "too many attempts, try again later");
}

function withAuth<T>(c: AppContext, run: (auth: Auth, pool: pg.Pool) => Promise<T>, hooks: AuthMailHooks = {}): Promise<T> {
  const pool = new pg.Pool({ connectionString: c.env.DATABASE_URL, max: 1 });
  const auth = makeAuth(c.env, pool, hooks);
  return run(auth, pool).finally(() => {
    const ended = pool.end().catch(() => undefined);
    try {
      c.executionCtx.waitUntil(ended);
    } catch {
      // No execution context in unit tests.
    }
  });
}

function respond(c: AppContext, body: unknown, status = 200, cookies: string[] = []): Response {
  const headers = new Headers({ "content-type": "application/json", "cache-control": "no-store" });
  for (const cookie of cookies) headers.append("set-cookie", cookie);
  return new Response(JSON.stringify(body), { status, headers });
}

function fail(c: AppContext, error: unknown): Response {
  if (error instanceof HttpError) return respond(c, { error: error.message }, error.status);
  console.error(JSON.stringify({ route: c.req.path, outcome: "error", error: publicError(error) }));
  return respond(c, { error: "internal error" }, 500);
}

function session(c: AppContext): SessionPrincipal {
  const principal = principalOf(c.req.raw);
  if (principal?.kind !== "session") throw new HttpError(401, "sign in required");
  return principal;
}

type AnySessionPrincipal = Extract<Principal, { kind: "session" | "session-without-account" }>;

function anySession(c: AppContext): AnySessionPrincipal {
  const principal = principalOf(c.req.raw);
  if (principal?.kind !== "session" && principal?.kind !== "session-without-account") {
    throw new HttpError(401, "sign in required");
  }
  return principal;
}

function clearAccountCookie(c: AppContext): string {
  const secure = c.env.SITE_ORIGIN?.startsWith("https:") ? "; Secure" : "";
  return `${ACCOUNT_COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure}`;
}

function requireRole(principal: SessionPrincipal, roles: readonly string[]): void {
  if (!roles.includes(principal.role)) throw new HttpError(403, "not allowed in this account");
}

async function isSiteAdmin(sql: Sql, userId: string): Promise<boolean> {
  const rows = await sql`SELECT 1 FROM account_members WHERE account_id = ${OWNER_ACCOUNT}::uuid
    AND user_id = ${userId} AND role = 'owner' LIMIT 1`;
  return rows.length > 0;
}

/** PRJ-724: account-admin audit. Never pass secrets/tokens in detail. */
async function audit(
  c: AppContext,
  actor: { userId: string; email: string },
  account: string | null,
  action: string,
  target: string | null,
  detail: Record<string, unknown> = {},
): Promise<void> {
  await getSystemSql(c.env.DATABASE_URL!)`INSERT INTO account_audit
    (account_id, actor_user, actor_email, action, target, detail)
    VALUES (${account}::uuid, ${actor.userId}, ${actor.email}, ${action}, ${target}, ${JSON.stringify(detail)}::jsonb)`
    .catch(() => undefined);
}

function ready(c: AppContext): void {
  if (!accountsEnabled(c.env)) throw new HttpError(503, "sign-in is not enabled");
  if (!accountsConfigured(c.env)) throw new HttpError(503, "sign-in is not configured");
}

async function sendInvite(env: Env, email: string, account: string): Promise<boolean> {
  const mail = linkMail(env);
  if (!mail || !env.SITE_ORIGIN) return false;
  try {
    await mail.invite(email, account, `${env.SITE_ORIGIN}/login`);
    return true;
  } catch {
    return false;
  }
}

function newMcpToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return "pm_mcp_" + Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function newBoardToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return "pmb_" + btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function registerAccountRoutes(app: Hono<{ Bindings: Env }>): void {
  // ---------------------------------------------------------------- sign-in
  app.get("/api/auth/methods", (c) =>
    respond(c, {
      enabled: accountsEnabled(c.env) && accountsConfigured(c.env),
      methods: signInMethods(c.env),
    }),
  );

  app.get("/api/auth/me", async (c) => {
    if (!accountsEnabled(c.env)) return respond(c, { enabled: false });
    const principal = principalOf(c.req.raw);
    if (principal?.kind === "session-without-account") {
      return respond(c, { enabled: true, user: { id: principal.userId, email: principal.email, name: principal.name }, account: null, accounts: [] });
    }
    if (principal?.kind !== "session") return respond(c, { error: "sign in required" }, 401);
    const body: MeResponse & { enabled: true } = {
      enabled: true,
      user: { id: principal.userId, email: principal.email, name: principal.name },
      account: principal.accounts.find((account) => account.id === principal.account)!,
      accounts: principal.accounts,
      siteAdmin: await isSiteAdmin(getSystemSql(c.env.DATABASE_URL!), principal.userId),
    };
    return respond(c, body);
  });

  // Every remaining sign-in route shares a per-client budget.
  const guard = async (c: AppContext) => {
    ready(c);
    if (c.req.header("authorization")) throw new HttpError(400, "sign-in routes do not take tokens");
    const client = c.req.header("cf-connecting-ip") ?? "local";
    await budget(getSystemSql(c.env.DATABASE_URL!), "auth-ip:" + (await hashed(client)), 30);
  };

  app.post("/api/auth/link", async (c) => {
    try {
      await guard(c);
      if (!signInMethods(c.env).link) throw new HttpError(503, "email sign-in is not set up");
      const body = await readBody(c);
      const email = normalEmail(body.email);
      if (!email) throw new HttpError(400, "enter a valid email address");
      const sql = getSystemSql(c.env.DATABASE_URL!);
      const key = await hashed(email);
      await budget(sql, "link:" + key, 5);
      await budget(sql, "link:" + key, 20, "hour");
      // Always the same answer: never reveal whether an address is invited.
      let linkUrl = "";
      let code = "";
      const next = safeNext(body.next);
      await withAuth(
        c,
        async (auth, pool) => {
          if (!(await eligible(pool, c.env, email))) return;
          await auth.api.signInMagicLink({ body: { email, metadata: { next } }, headers: c.req.raw.headers });
          await auth.api.sendVerificationOTP({ body: { email, type: "sign-in" }, headers: c.req.raw.headers });
          const mail = linkMail(c.env);
          if (!mail || !linkUrl || !SIGN_IN_CODE.test(code)) throw new Error("mail unavailable");
          try {
            await mail.link(email, linkUrl, code);
          } catch (error) {
            // Never log the recipient, link or code; alert on the failure only.
            await alertHumza(c.env, "signin-mail", publicError(error));
            throw error;
          }
        },
        {
          onMagicLink: async (_email, url) => {
            linkUrl = url;
          },
          onSignInCode: async (_email, otp) => {
            code = otp;
          },
        },
      );
      return respond(c, { ok: true });
    } catch (error) {
      return fail(c, error);
    }
  });

  app.post("/api/auth/magic", async (c) => {
    try {
      await guard(c);
      const body = await readBody(c);
      const token = typeof body.token === "string" ? body.token : "";
      if (!MAGIC_TOKEN.test(token)) throw new HttpError(401, "this sign-in link is invalid or has expired");
      const origin = c.env.SITE_ORIGIN!;
      return await withAuth(c, async (auth) => {
        const result = await auth.api.magicLinkVerify({ query: { token, callbackURL: "/" }, headers: c.req.raw.headers, asResponse: true });
        const location = result.headers.get("location");
        if (!location || landing(origin, location).endsWith("signin=failed")) {
          throw new HttpError(401, "this sign-in link is invalid or has expired");
        }
        return respond(c, { ok: true }, 200, setCookies(result.headers));
      });
    } catch (error) {
      return fail(c, error);
    }
  });

  app.post("/api/auth/code", async (c) => {
    try {
      await guard(c);
      const body = await readBody(c);
      const email = normalEmail(body.email);
      if (!email) throw new HttpError(400, "enter a valid email address");
      const code = typeof body.code === "string" ? body.code.replace(/\s+/g, "") : "";
      if (!SIGN_IN_CODE.test(code)) throw new HttpError(401, "this sign-in code is invalid or has expired");
      const sql = getSystemSql(c.env.DATABASE_URL!);
      await budget(sql, "code:" + (await hashed(email)), 10, "minute");
      return await withAuth(c, async (auth) => {
        try {
          const result = await auth.api.signInEmailOTP({
            body: { email, otp: code },
            headers: c.req.raw.headers,
            asResponse: true,
          });
          if (!result.ok) throw new HttpError(401, "this sign-in code is invalid or has expired");
          return respond(c, { ok: true }, 200, setCookies(result.headers));
        } catch (error) {
          if (error instanceof HttpError) throw error;
          // Better Auth refuses a wrong, expired or already-used code as an API error.
          throw new HttpError(401, "this sign-in code is invalid or has expired");
        }
      });
    } catch (error) {
      return fail(c, error);
    }
  });

  app.post("/api/auth/google", async (c) => {
    try {
      await guard(c);
      if (!signInMethods(c.env).google) throw new HttpError(503, "Google sign-in is not set up");
      const body = await readBody(c);
      const origin = c.env.SITE_ORIGIN!;
      const next = safeNext(body.next);
      return await withAuth(c, async (auth) => {
        const result = await auth.api.signInSocial({
          body: {
            provider: "google",
            disableRedirect: true,
            callbackURL: origin + next,
            newUserCallbackURL: origin + next,
            errorCallbackURL: `${origin}/login?signin=failed`,
          },
          headers: c.req.raw.headers,
          asResponse: true,
        });
        const json = (await result.json()) as { url?: unknown };
        if (!result.ok || typeof json.url !== "string" || !json.url.startsWith("https://accounts.google.com/")) {
          throw new HttpError(503, "Google sign-in is unavailable");
        }
        return respond(c, { url: json.url }, 200, setCookies(result.headers));
      });
    } catch (error) {
      return fail(c, error);
    }
  });

  app.get("/api/auth/callback/google", async (c) => {
    const origin = c.env.SITE_ORIGIN ?? new URL(c.req.url).origin;
    const failed = `${origin}/login?signin=failed`;
    try {
      ready(c);
      const client = c.req.header("cf-connecting-ip") ?? "local";
      await budget(getSystemSql(c.env.DATABASE_URL!), "auth-ip:" + (await hashed(client)), 30);
      if (!signInMethods(c.env).google) return c.redirect(failed, 302);
      return await withAuth(c, async (auth) => {
        const result = await auth.api.callbackOAuth({
          params: { id: "google" },
          query: Object.fromEntries(new URL(c.req.url).searchParams),
          headers: c.req.raw.headers,
          asResponse: true,
        });
        const headers = new Headers({ location: landing(origin, result.headers.get("location")), "cache-control": "no-store" });
        for (const cookie of setCookies(result.headers)) headers.append("set-cookie", cookie);
        return new Response(null, { status: 302, headers });
      });
    } catch {
      return c.redirect(failed, 302);
    }
  });

  app.post("/api/auth/logout", async (c) => {
    try {
      ready(c);
      return await withAuth(c, async (auth) => {
        const result = await auth.api.signOut({ headers: c.req.raw.headers, asResponse: true });
        return respond(c, { ok: true }, 200, [...setCookies(result.headers), clearAccountCookie(c)]);
      });
    } catch (error) {
      return fail(c, error);
    }
  });

  app.post("/api/auth/logout-all", async (c) => {
    try {
      ready(c);
      const principal = principalOf(c.req.raw);
      if (principal?.kind !== "session" && principal?.kind !== "session-without-account") throw new HttpError(401, "sign in required");
      await getSystemSql(c.env.DATABASE_URL!)`DELETE FROM auth_session WHERE "userId" = ${principal.userId}`;
      return await withAuth(c, async (auth) => {
        const result = await auth.api.signOut({ headers: c.req.raw.headers, asResponse: true });
        return respond(c, { ok: true }, 200, [...setCookies(result.headers), clearAccountCookie(c)]);
      });
    } catch (error) {
      return fail(c, error);
    }
  });

  app.post("/api/auth/switch", async (c) => {
    try {
      const principal = session(c);
      const body = await readBody(c);
      const target = principal.accounts.find((account) => account.id === body.account);
      if (!target) throw new HttpError(404, "not a member of that account");
      const secure = c.env.SITE_ORIGIN?.startsWith("https:") ? "; Secure" : "";
      const cookie = `${ACCOUNT_COOKIE}=${target.id}; Path=/; HttpOnly; SameSite=Strict; Max-Age=31536000${secure}`;
      return respond(c, { ok: true, account: target }, 200, [cookie]);
    } catch (error) {
      return fail(c, error);
    }
  });

  // ---------------------------------------------------------------- profile & sessions
  app.get("/api/account/profile", async (c) => {
    try {
      const principal = anySession(c);
      const sql = getSystemSql(c.env.DATABASE_URL!);
      const rows = await sql`SELECT id, email, name, "emailVerified", "createdAt", "updatedAt"
        FROM auth_user WHERE id = ${principal.userId} LIMIT 1`;
      const row = rows[0];
      if (!row) throw new HttpError(404, "not found");
      const accounts = principal.kind === "session" ? principal.accounts : [];
      const account = principal.kind === "session"
        ? accounts.find((item) => item.id === principal.account) ?? null
        : null;
      return respond(c, {
        user: {
          id: String(row.id),
          email: String(row.email),
          name: String(row.name ?? ""),
          emailVerified: row.emailVerified === true,
          createdAt: row.createdAt,
          updatedAt: row.updatedAt,
        },
        account,
        accounts,
        siteAdmin: await isSiteAdmin(sql, principal.userId),
        signInMethods: signInMethods(c.env),
      });
    } catch (error) {
      return fail(c, error);
    }
  });

  app.patch("/api/account/profile", async (c) => {
    try {
      const principal = anySession(c);
      const body = await readBody(c);
      if (body.email != null && normalEmail(body.email) !== principal.email) {
        throw new HttpError(400, "email is tied to your sign-in invitation and cannot be changed here");
      }
      const name = accountName(body.name);
      if (!name) throw new HttpError(400, "name must be 1-100 characters");
      const sql = getSystemSql(c.env.DATABASE_URL!);
      await sql`UPDATE auth_user SET name = ${name}, "updatedAt" = now() WHERE id = ${principal.userId}`;
      return respond(c, { ok: true, user: { id: principal.userId, email: principal.email, name } });
    } catch (error) {
      return fail(c, error);
    }
  });

  app.get("/api/account/sessions", async (c) => {
    try {
      const principal = anySession(c);
      const sql = getSystemSql(c.env.DATABASE_URL!);
      const rows = await sql`SELECT id, "createdAt", "updatedAt", "expiresAt", "ipAddress", "userAgent"
        FROM auth_session
        WHERE "userId" = ${principal.userId} AND "expiresAt" > now()
        ORDER BY "createdAt" DESC LIMIT 50`;
      return respond(c, {
        currentSessionId: principal.sessionId,
        sessions: rows.map((row) => ({
          id: String(row.id),
          createdAt: row.createdAt,
          updatedAt: row.updatedAt,
          expiresAt: row.expiresAt,
          ipAddress: row.ipAddress ? String(row.ipAddress) : null,
          userAgent: row.userAgent ? String(row.userAgent) : null,
          current: String(row.id) === principal.sessionId,
        })),
      });
    } catch (error) {
      return fail(c, error);
    }
  });

  app.post("/api/account/sessions/revoke-others", async (c) => {
    try {
      const principal = anySession(c);
      const sql = getSystemSql(c.env.DATABASE_URL!);
      const rows = await sql`DELETE FROM auth_session
        WHERE "userId" = ${principal.userId} AND id <> ${principal.sessionId}
        RETURNING id`;
      return respond(c, { ok: true, revoked: rows.length });
    } catch (error) {
      return fail(c, error);
    }
  });

  app.delete("/api/account/sessions/:id", async (c) => {
    try {
      const principal = anySession(c);
      const id = c.req.param("id");
      if (!id || id.length > 200) throw new HttpError(404, "not found");
      if (id === principal.sessionId) throw new HttpError(400, "use sign out to end this session");
      const rows = await getSystemSql(c.env.DATABASE_URL!)`DELETE FROM auth_session
        WHERE id = ${id} AND "userId" = ${principal.userId}
        RETURNING id`;
      if (!rows.length) throw new HttpError(404, "not found");
      return respond(c, { ok: true });
    } catch (error) {
      return fail(c, error);
    }
  });

  // ---------------------------------------------------------------- account
  app.get("/api/account", async (c) => {
    try {
      const principal = session(c);
      const sql = getSystemSql(c.env.DATABASE_URL!);
      const members = await sql`SELECT u.id, u.email, u.name, m.role, m.created_at FROM account_members m
        JOIN auth_user u ON u.id = m.user_id WHERE m.account_id = ${principal.account}::uuid
        ORDER BY CASE m.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END, u.email`;
      const admin = principal.role === "owner" || principal.role === "admin";
      const invitations = admin
        ? await sql`SELECT id, email, role, created_at, expires_at FROM account_invitations
            WHERE account_id = ${principal.account}::uuid AND accepted_at IS NULL AND revoked_at IS NULL
            ORDER BY created_at DESC LIMIT 200`
        : [];
      const account = principal.accounts.find((item) => item.id === principal.account)!;
      return respond(c, {
        account,
        members: members.map((row) => ({ id: row.id, email: row.email, name: row.name, role: row.role, joinedAt: row.created_at })),
        invitations: invitations.map((row) => ({ id: row.id, email: row.email, role: row.role, createdAt: row.created_at, expiresAt: row.expires_at })),
      });
    } catch (error) {
      return fail(c, error);
    }
  });

  app.patch("/api/account", async (c) => {
    try {
      const principal = session(c);
      requireRole(principal, ["owner"]);
      const name = accountName((await readBody(c)).name);
      if (!name) throw new HttpError(400, "account name must be 1-100 characters");
      await getSystemSql(c.env.DATABASE_URL!)`UPDATE accounts SET name = ${name} WHERE id = ${principal.account}::uuid`;
      await audit(c, principal, principal.account, "account.rename", principal.account, { name });
      return respond(c, { ok: true, name });
    } catch (error) {
      return fail(c, error);
    }
  });

  app.post("/api/account/invitations", async (c) => {
    try {
      const principal = session(c);
      requireRole(principal, ["owner", "admin"]);
      const body = await readBody(c);
      const email = normalEmail(body.email);
      if (!email) throw new HttpError(400, "enter a valid email address");
      const role = body.role === "admin" ? "admin" : "member";
      if (role === "admin" && principal.role !== "owner") throw new HttpError(403, "only the owner can invite admins");
      const sql = getSystemSql(c.env.DATABASE_URL!);
      await budget(sql, "invite:" + principal.userId, 30, "hour");
      const already = await sql`SELECT 1 FROM account_members m JOIN auth_user u ON u.id = m.user_id
        WHERE m.account_id = ${principal.account}::uuid AND u.email = ${email}`;
      if (already.length) throw new HttpError(409, "already a member");
      const rows = await sql`INSERT INTO account_invitations (email, account_id, role, invited_by)
        VALUES (${email}, ${principal.account}::uuid, ${role}, ${principal.userId})
        ON CONFLICT (email, coalesce(account_id, '00000000-0000-0000-0000-000000000000'::uuid))
          WHERE accepted_at IS NULL AND revoked_at IS NULL
        DO UPDATE SET role = EXCLUDED.role, expires_at = now() + interval '7 days', invited_by = EXCLUDED.invited_by
        RETURNING id, expires_at`;
      const account = principal.accounts.find((item) => item.id === principal.account)!;
      const emailed = await sendInvite(c.env, email, account.name);
      await audit(c, principal, principal.account, "invitation.create", email, { role });
      return respond(c, { ok: true, id: rows[0]!.id, expiresAt: rows[0]!.expires_at, emailed }, 201);
    } catch (error) {
      return fail(c, error);
    }
  });

  app.delete("/api/account/invitations/:id", async (c) => {
    try {
      const principal = session(c);
      requireRole(principal, ["owner", "admin"]);
      const rows = await getSystemSql(c.env.DATABASE_URL!)`UPDATE account_invitations SET revoked_at = now()
        WHERE id::text = ${c.req.param("id")} AND account_id = ${principal.account}::uuid AND accepted_at IS NULL AND revoked_at IS NULL
        RETURNING id`;
      if (!rows.length) throw new HttpError(404, "not found");
      await audit(c, principal, principal.account, "invitation.revoke", c.req.param("id"));
      return respond(c, { ok: true });
    } catch (error) {
      return fail(c, error);
    }
  });

  app.patch("/api/account/members/:userId", async (c) => {
    try {
      const principal = session(c);
      requireRole(principal, ["owner"]);
      const target = c.req.param("userId");
      if (target === principal.userId) throw new HttpError(400, "you cannot change your own role");
      const role = (await readBody(c)).role;
      if (role !== "admin" && role !== "member") throw new HttpError(400, "role must be admin or member");
      const rows = await getSystemSql(c.env.DATABASE_URL!)`UPDATE account_members SET role = ${role}
        WHERE account_id = ${principal.account}::uuid AND user_id = ${target} AND role <> 'owner' RETURNING user_id`;
      if (!rows.length) throw new HttpError(404, "not found");
      await audit(c, principal, principal.account, "member.role", target, { role });
      return respond(c, { ok: true });
    } catch (error) {
      return fail(c, error);
    }
  });

  app.delete("/api/account/members/:userId", async (c) => {
    try {
      const principal = session(c);
      const target = c.req.param("userId");
      const leaving = target === principal.userId;
      if (leaving && principal.role === "owner") throw new HttpError(400, "the owner cannot leave their own account");
      if (!leaving) requireRole(principal, ["owner"]);
      const rows = await getSystemSql(c.env.DATABASE_URL!)`DELETE FROM account_members
        WHERE account_id = ${principal.account}::uuid AND user_id = ${target} AND role <> 'owner' RETURNING user_id`;
      if (!rows.length) throw new HttpError(404, "not found");
      const revoked = await withAccount(principal.account, async () => {
        const sql = getSql(c.env.DATABASE_URL!);
        const board = await sql`UPDATE agent_board_tokens SET revoked_at = now()
          WHERE created_by = ${target} AND revoked_at IS NULL RETURNING id`;
        const mcp = await sql`UPDATE mcp_credentials SET revoked_at = now()
          WHERE created_by = ${target} AND revoked_at IS NULL RETURNING id`;
        return [...board, ...mcp];
      });
      await audit(c, principal, principal.account, leaving ? "member.leave" : "member.remove", target, { tokensRevoked: revoked.length });
      return respond(c, { ok: true, tokensRevoked: revoked.length });
    } catch (error) {
      return fail(c, error);
    }
  });

  // Agent board tokens for this account. Hash stays the auth path; ciphertext
  // lets the signed-in owner copy a token later. Reveal/rotate are owner-only.
  app.get("/api/account/tokens", async (c) => {
    try {
      const principal = session(c);
      requireRole(principal, ["owner", "admin"]);
      const rows = await withAccount(principal.account, () =>
        getSql(c.env.DATABASE_URL!)`SELECT t.id, t.agent, t.label, t.created_at, t.expires_at, t.last_used_at, t.token_ciphertext, t.token_iv, u.email AS created_by_email FROM agent_board_tokens t LEFT JOIN auth_user u ON u.id = t.created_by WHERE t.revoked_at IS NULL ORDER BY t.created_at DESC`,
      );
      return respond(c, {
        agents: [...BOARD_AGENTS],
        encryptionConfigured: tokenEncryptionConfigured(c.env.TOKEN_ENCRYPTION_KEY),
        tokens: rows.map((row) => ({
          id: row.id,
          agent: row.agent,
          label: row.label,
          createdAt: row.created_at,
          expiresAt: row.expires_at,
          lastUsedAt: row.last_used_at,
          createdBy: row.created_by_email,
          copyable: Boolean(row.token_ciphertext && row.token_iv),
        })),
      });
    } catch (error) {
      return fail(c, error);
    }
  });

  app.post("/api/account/tokens", async (c) => {
    try {
      const principal = session(c);
      requireRole(principal, ["owner", "admin"]);
      const body = await readBody(c, CREDENTIAL_BODY_LIMIT);
      const agent = boardAgentKey(String(body.agent ?? ""));
      if (!agent) throw new HttpError(400, "unknown agent");
      const days = body.expiresInDays == null ? null : Number(body.expiresInDays);
      if (days !== null && (!Number.isInteger(days) || days < 1 || days > 3650)) {
        throw new HttpError(400, "expiresInDays must be 1-3650 or omitted");
      }
      const label = typeof body.label === "string" && body.label.trim() ? body.label.trim().slice(0, 80) : null;
      const token = newBoardToken();
      const id = crypto.randomUUID();
      const expiresAt = days === null ? null : new Date(Date.now() + days * 86_400_000).toISOString();
      const sealed = tokenEncryptionConfigured(c.env.TOKEN_ENCRYPTION_KEY)
        ? await encryptBoardToken(c.env.TOKEN_ENCRYPTION_KEY, token)
        : null;
      await withAccount(principal.account, async () =>
        getSql(c.env.DATABASE_URL!)`INSERT INTO agent_board_tokens (id, agent, token_hash, created_by, expires_at, label, token_ciphertext, token_iv, token_enc_version)
          VALUES (${id}, ${agent}, ${await hashBoardToken(token)}, ${principal.userId}, ${expiresAt}::timestamptz, ${label}, ${sealed?.ciphertext ?? null}, ${sealed?.iv ?? null}, ${sealed?.version ?? null})`,
      );
      await audit(c, principal, principal.account, "token.create", agent, { tokenId: id, expiresAt, copyable: Boolean(sealed) });
      return respond(c, { id, agent, token, expiresAt, label, copyable: Boolean(sealed) }, 201);
    } catch (error) {
      return fail(c, error);
    }
  });

  app.post("/api/account/tokens/:id/reveal", async (c) => {
    try {
      const principal = session(c);
      requireRole(principal, ["owner"]);
      if (!tokenEncryptionConfigured(c.env.TOKEN_ENCRYPTION_KEY)) {
        throw new HttpError(503, "token encryption is not configured");
      }
      const rows = await withAccount(principal.account, () =>
        getSql(c.env.DATABASE_URL!)`SELECT id, agent, token_ciphertext, token_iv, token_enc_version
          FROM agent_board_tokens WHERE id = ${c.req.param("id")} AND revoked_at IS NULL`,
      );
      const row = rows[0];
      if (!row) throw new HttpError(404, "not found");
      if (!row.token_ciphertext || !row.token_iv) {
        throw new HttpError(409, "this token was stored as a hash only; rotate it to make it copyable");
      }
      const token = await decryptBoardToken(
        c.env.TOKEN_ENCRYPTION_KEY,
        String(row.token_ciphertext),
        String(row.token_iv),
        Number(row.token_enc_version ?? 1),
      );
      await audit(c, principal, principal.account, "token.reveal", String(row.id), { agent: row.agent });
      return respond(c, { id: row.id, agent: row.agent, token });
    } catch (error) {
      return fail(c, error);
    }
  });

  app.post("/api/account/tokens/:id/rotate", async (c) => {
    try {
      const principal = session(c);
      requireRole(principal, ["owner"]);
      if (!tokenEncryptionConfigured(c.env.TOKEN_ENCRYPTION_KEY)) {
        throw new HttpError(503, "token encryption is not configured");
      }
      const token = newBoardToken();
      const sealed = await encryptBoardToken(c.env.TOKEN_ENCRYPTION_KEY, token);
      const rows = await withAccount(principal.account, async () =>
        getSql(c.env.DATABASE_URL!)`UPDATE agent_board_tokens
          SET token_hash = ${await hashBoardToken(token)}, token_ciphertext = ${sealed.ciphertext},
              token_iv = ${sealed.iv}, token_enc_version = ${sealed.version}
          WHERE id = ${c.req.param("id")} AND revoked_at IS NULL
          RETURNING id, agent`,
      );
      if (!rows.length) throw new HttpError(404, "not found");
      await audit(c, principal, principal.account, "token.rotate", String(rows[0]!.id), { agent: rows[0]!.agent });
      return respond(c, { id: rows[0]!.id, agent: rows[0]!.agent, token, copyable: true });
    } catch (error) {
      return fail(c, error);
    }
  });

  app.delete("/api/account/tokens/:id", async (c) => {
    try {
      const principal = session(c);
      requireRole(principal, ["owner", "admin"]);
      const rows = await withAccount(principal.account, () =>
        getSql(c.env.DATABASE_URL!)`UPDATE agent_board_tokens SET revoked_at = now() WHERE id = ${c.req.param("id")} AND revoked_at IS NULL RETURNING id`,
      );
      if (!rows.length) throw new HttpError(404, "not found");
      await audit(c, principal, principal.account, "token.revoke", c.req.param("id"));
      return respond(c, { ok: true });
    } catch (error) {
      return fail(c, error);
    }
  });



  const CONVERTED_LABEL = "Converted legacy grant";
  // MCP credentials for this account (PRJ-1829). Owner-only throughout:
  // hash stays the auth path; ciphertext lets the owner copy an existing key
  // later instead of rotating. Legacy MCP_READ_GRANTS entries are hash-only
  // operator grants: listed for visibility, never copyable, revoked by the
  // operator editing the Worker secret.
  app.get("/api/account/mcp-credentials", async (c) => {
    try {
      const principal = session(c);
      requireRole(principal, ["owner"]);
      const { rows, projects } = await withAccount(principal.account, async () => {
        const sql = getSql(c.env.DATABASE_URL!);
        const rows = await sql`SELECT t.id, t.agent, t.label, t.project_ids, t.capabilities, t.scope_kind, t.created_at, t.expires_at, t.last_used_at, t.token_ciphertext, t.token_iv, u.email AS created_by_email FROM mcp_credentials t LEFT JOIN auth_user u ON u.id = t.created_by WHERE t.revoked_at IS NULL ORDER BY t.agent, t.created_at`;
        const projects = await sql`SELECT id, name FROM projects WHERE archived_at IS NULL ORDER BY name LIMIT 10000`;
        return { rows, projects };
      });
      const names = new Map(projects.map((project) => [String(project.id), String(project.name)]));
      // A converted operator grant keeps working (it lives in a Worker
      // secret), so it stays listed; flag it so the UI shows it as done.
      const convertedAgents = new Set(rows.filter((row) => row.label === CONVERTED_LABEL).map((row) => String(row.agent)));
      const describe = (ids: unknown) => (Array.isArray(ids) ? ids : []).map((id) => ({
        id: String(id), name: names.get(String(id)) ?? String(id),
      }));
      return respond(c, {
        enabled: c.env.MCP_ENABLED === "true",
        endpoint: "/api/mcp",
        agents: BOARD_AGENTS.filter((agent) => agent !== "humza"),
        encryptionConfigured: tokenEncryptionConfigured(c.env.TOKEN_ENCRYPTION_KEY),
        explicitScopesEnabled: c.env.MCP_EXPLICIT_SCOPES === "true",
        projects: projects.map((project) => ({ id: project.id, name: project.name })),
        credentials: [
          ...rows.map((row) => ({
            id: row.id, source: "account", agent: row.agent, label: row.label,
            projects: describe(row.project_ids), status: "active", scopeKind: row.scope_kind,
            capabilities: Array.isArray(row.capabilities) ? row.capabilities : ["read"],
            createdAt: row.created_at, expiresAt: row.expires_at,
            lastUsedAt: row.last_used_at, createdBy: row.created_by_email,
            copyable: Boolean(row.token_ciphertext && row.token_iv),
          })),
          ...legacyMcpGrants(c.env, principal.account).map((grant, index) => ({
            id: `legacy:${grant.agent}:${index}`, source: "operator", agent: grant.agent, label: null,
            projects: describe(grant.projectIds), status: "active", scopeKind: "legacy-unclassified", capabilities: grant.capabilities,
            createdAt: null, expiresAt: null, lastUsedAt: null, createdBy: null, copyable: false,
            superseded: convertedAgents.has(grant.agent),
          })),
        ],
      });
    } catch (error) {
      return fail(c, error);
    }
  });

  const mcpProjectIds = async (c: AppContext, account: string, value: unknown): Promise<string[]> => {
    if (!Array.isArray(value) || value.length < 1 ||
        value.some((id) => typeof id !== "string" || !id || id.length > 200) || new Set(value).size !== value.length) {
      throw new HttpError(400, "choose at least one project for this credential");
    }
    const ids = value as string[];
    const found = await withAccount(account, () =>
      getSql(c.env.DATABASE_URL!)`SELECT id FROM projects WHERE archived_at IS NULL
        AND id IN (SELECT jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb))`);
    if (found.length !== ids.length) throw new HttpError(400, "one of those projects is not in this account");
    return ids;
  };

  const explicitScopeKind = (c: AppContext, principal: SessionPrincipal, value: unknown): McpScopeKind | null => {
    if (value === undefined) return null;
    if (principal.sessionId === "mcp") throw new HttpError(403, "a signed-in owner session is required");
    if (c.env.MCP_EXPLICIT_SCOPES !== "true") throw new HttpError(503, "explicit MCP scope selection is not enabled");
    const kind = mcpScopeKind(value);
    if (kind !== "account-wide" && kind !== "project-list") {
      throw new HttpError(400, "scopeKind must be account-wide or project-list");
    }
    return kind;
  };

  const selectedMcpProjects = async (c: AppContext, principal: SessionPrincipal, kind: McpScopeKind | null, value: unknown) => {
    if (kind !== "account-wide") return mcpProjectIds(c, principal.account, value);
    if (value !== undefined) throw new HttpError(400, "omit projectIds for an explicit account-wide credential");
    const projects = await withAccount(principal.account, () =>
      getSql(c.env.DATABASE_URL!)`SELECT id FROM projects WHERE archived_at IS NULL ORDER BY name LIMIT 10000`);
    const ids = projects.map((project) => String(project.id));
    if (!ids.length) throw new HttpError(400, "this account has no projects to grant");
    return ids;
  };

  const ALL_CAPABILITIES = ["read", "write", "admin", "super_admin"];
  const parseCapabilities = (value: unknown): string[] => {
    if (value === undefined) return [...ALL_CAPABILITIES];
    if (!Array.isArray(value) || value.length < 1 ||
        value.some((cap) => typeof cap !== "string" || !ALL_CAPABILITIES.includes(cap))) {
      throw new HttpError(400, "capabilities must be a non-empty subset of read, write, admin, super_admin");
    }
    return [...new Set(value as string[])];
  };

  app.post("/api/account/mcp-credentials", async (c) => {
    try {
      const principal = session(c);
      requireRole(principal, ["owner"]);
      if (!tokenEncryptionConfigured(c.env.TOKEN_ENCRYPTION_KEY)) {
        throw new HttpError(503, "token encryption is not configured, so a new key could not be copied later");
      }
      const body = await readBody(c, CREDENTIAL_BODY_LIMIT);
      const agent = boardAgentKey(String(body.agent ?? ""));
      if (!agent || agent === "humza") throw new HttpError(400, "unknown agent");
      const days = body.expiresInDays == null ? null : Number(body.expiresInDays);
      if (days !== null && (!Number.isInteger(days) || days < 1 || days > 3650)) {
        throw new HttpError(400, "expiresInDays must be 1-3650 or omitted");
      }
      const label = typeof body.label === "string" && body.label.trim() ? body.label.trim().slice(0, 80) : null;
      const scopeKind = explicitScopeKind(c, principal, body.scopeKind) ?? "legacy-unclassified";
      const projectIds = await selectedMcpProjects(c, principal, scopeKind, body.projectIds);
      const capabilities = parseCapabilities(body.capabilities);
      const token = newMcpToken();
      const id = crypto.randomUUID();
      const expiresAt = days === null ? null : new Date(Date.now() + days * 86_400_000).toISOString();
      const sealed = await encryptBoardToken(c.env.TOKEN_ENCRYPTION_KEY, token);
      await withAccount(principal.account, async () =>
        getSql(c.env.DATABASE_URL!)`INSERT INTO mcp_credentials (id, agent, label, token_hash, token_ciphertext, token_iv, token_enc_version, project_ids, capabilities, scope_kind, created_by, expires_at)
          VALUES (${id}, ${agent}, ${label}, ${await hashBoardToken(token)}, ${sealed.ciphertext}, ${sealed.iv}, ${sealed.version}, ${JSON.stringify(projectIds)}::jsonb, ${JSON.stringify(capabilities)}::jsonb, ${scopeKind}, ${principal.userId}, ${expiresAt}::timestamptz)`,
      );
      await audit(c, principal, principal.account, "mcp.create", agent, { credentialId: id, projectCount: projectIds.length, capabilities, scopeKind, expiresAt });
      return respond(c, { id, agent, token, label, projectIds, capabilities, scopeKind, expiresAt, copyable: true }, 201);
    } catch (error) {
      return fail(c, error);
    }
  });

  const convertedAgentSet = async (c: AppContext, account: string): Promise<Set<string>> => {
    const rows = await withAccount(account, () =>
      getSql(c.env.DATABASE_URL!)`SELECT DISTINCT agent FROM mcp_credentials WHERE revoked_at IS NULL AND label = ${CONVERTED_LABEL}`);
    return new Set(rows.map((row) => String(row.agent)));
  };

  // Shared by legacy conversion and the bulk grant-all-access action:
  // mint a copyable DB key with every capability and every project.
  const issueAllAccessMcpKey = async (
    c: AppContext, principal: SessionPrincipal, agent: string, label: string,
  ) => {
    if (!tokenEncryptionConfigured(c.env.TOKEN_ENCRYPTION_KEY)) {
      throw new HttpError(503, "token encryption is not configured, so a new key could not be copied later");
    }
    const projects = await withAccount(principal.account, () =>
      getSql(c.env.DATABASE_URL!)`SELECT id FROM projects WHERE archived_at IS NULL ORDER BY name LIMIT 10000`);
    const projectIds = projects.map((project) => String(project.id));
    const scopeKind = c.env.MCP_EXPLICIT_SCOPES === "true"
      ? explicitScopeKind(c, principal, "account-wide")! : "legacy-unclassified";
    if (!projectIds.length) throw new HttpError(400, "this account has no projects to grant");
    const token = newMcpToken();
    const id = crypto.randomUUID();
    const sealed = await encryptBoardToken(c.env.TOKEN_ENCRYPTION_KEY, token);
    await withAccount(principal.account, async () =>
      getSql(c.env.DATABASE_URL!)`INSERT INTO mcp_credentials (id, agent, label, token_hash, token_ciphertext, token_iv, token_enc_version, project_ids, capabilities, scope_kind, created_by, expires_at)
        VALUES (${id}, ${agent}, ${label}, ${await hashBoardToken(token)}, ${sealed.ciphertext}, ${sealed.iv}, ${sealed.version}, ${JSON.stringify(projectIds)}::jsonb, ${JSON.stringify(ALL_CAPABILITIES)}::jsonb, ${scopeKind}, ${principal.userId}, NULL)`,
    );
    return { id, agent, token, label, projectIds, capabilities: [...ALL_CAPABILITIES], scopeKind, expiresAt: null, copyable: true };
  };

  // One-tap convert a legacy operator grant (hash-only, read-only, not
  // editable) into a copyable DB key for the same agent with all access.
  // The old operator grant keeps working until the operator removes it
  // from the Worker secret; the owner updates the agent's credential
  // store with the new key returned here.
  app.post("/api/account/mcp-credentials/legacy/convert", async (c) => {
    try {
      const principal = session(c);
      requireRole(principal, ["owner"]);
      if (!tokenEncryptionConfigured(c.env.TOKEN_ENCRYPTION_KEY)) {
        throw new HttpError(503, "token encryption is not configured, so a converted key could not be copied later");
      }
      const body = await readBody(c);
      const legacyId = String(body.legacyId ?? "");
      const match = /^legacy:([a-z][a-z0-9-]{0,63}):(\d+)$/.exec(legacyId);
      const grants = legacyMcpGrants(c.env, principal.account);
      const grant = match ? grants[Number(match[2])] : undefined;
      if (!match || !grant || grant.agent !== match[1]) throw new HttpError(404, "legacy grant not found");
      if ((await convertedAgentSet(c, principal.account)).has(grant.agent)) {
        throw new HttpError(409, "this grant was already converted — copy the converted key from the list");
      }
      const issued = await issueAllAccessMcpKey(c, principal, grant.agent, CONVERTED_LABEL);
      await audit(c, principal, principal.account, "mcp.legacy_convert", grant.agent,
        { credentialId: issued.id, projectCount: issued.projectIds.length, capabilities: issued.capabilities });
      return respond(c, issued, 201);
    } catch (error) {
      return fail(c, error);
    }
  });

  // Bulk option (owner taps it; nothing changes until then): grant every
  // existing key for a product's agents all capabilities, every project
  // and no expiry. Legacy operator grants for those agents are converted
  // to copyable all-access DB keys and returned for the owner to copy.
  app.post("/api/account/mcp-credentials/grant-all-access", async (c) => {
    try {
      const principal = session(c);
      requireRole(principal, ["owner"]);
      const body = await readBody(c);
      const product = typeof body.product === "string" ? body.product : "";
      const agents = agentKeysForProduct(product).filter((agent) =>
        (BOARD_AGENTS as readonly string[]).includes(agent));
      if (!agents.length) throw new HttpError(400, "unknown agent product");
      const alreadyConverted = await convertedAgentSet(c, principal.account);
      const legacy = legacyMcpGrants(c.env, principal.account)
        .filter((grant) => agents.includes(grant.agent) && !alreadyConverted.has(grant.agent));
      if (legacy.length && !tokenEncryptionConfigured(c.env.TOKEN_ENCRYPTION_KEY)) {
        throw new HttpError(503, "token encryption is not configured, so legacy grants could not be converted copyably");
      }
      const allScope = c.env.MCP_EXPLICIT_SCOPES === "true"
        ? explicitScopeKind(c, principal, "account-wide") : null;
      const { updated, projectCount } = await withAccount(principal.account, async () => {
        const sql = getSql(c.env.DATABASE_URL!);
        const projects = await sql`SELECT id FROM projects WHERE archived_at IS NULL ORDER BY name LIMIT 10000`;
        const projectIds = projects.map((project) => String(project.id));
        if (!projectIds.length) throw new HttpError(400, "this account has no projects to grant");
        const updated = await sql`UPDATE mcp_credentials
          SET capabilities = ${JSON.stringify(ALL_CAPABILITIES)}::jsonb,
              project_ids = ${JSON.stringify(projectIds)}::jsonb,
              scope_kind = coalesce(${allScope}, scope_kind),
              expires_at = NULL
          WHERE revoked_at IS NULL
            AND agent IN (SELECT jsonb_array_elements_text(${JSON.stringify(agents)}::jsonb))
          RETURNING id, agent`;
        return { updated, projectCount: projectIds.length };
      });
      const converted = [];
      for (const grant of legacy) {
        converted.push(await issueAllAccessMcpKey(c, principal, grant.agent, CONVERTED_LABEL));
      }
      await audit(c, principal, principal.account, "mcp.grant_all_access", product,
        { agents, updated: updated.length, converted: converted.length, projectCount, scopeKind: allScope });
      return respond(c, {
        product, agents, projectCount,
        updated: updated.map((row) => ({ id: row.id, agent: row.agent })),
        converted,
      });
    } catch (error) {
      return fail(c, error);
    }
  });

  app.post("/api/account/mcp-credentials/:id/reveal", async (c) => {
    try {
      const principal = session(c);
      requireRole(principal, ["owner"]);
      if (!tokenEncryptionConfigured(c.env.TOKEN_ENCRYPTION_KEY)) {
        throw new HttpError(503, "token encryption is not configured");
      }
      const rows = await withAccount(principal.account, () =>
        getSql(c.env.DATABASE_URL!)`SELECT id, agent, token_ciphertext, token_iv, token_enc_version
          FROM mcp_credentials WHERE id = ${c.req.param("id")} AND revoked_at IS NULL`,
      );
      const row = rows[0];
      if (!row) throw new HttpError(404, "not found");
      if (!row.token_ciphertext || !row.token_iv) {
        throw new HttpError(409, "this key was stored as a hash only; rotate it once to make it copyable");
      }
      const token = await decryptBoardToken(
        c.env.TOKEN_ENCRYPTION_KEY, String(row.token_ciphertext), String(row.token_iv),
        Number(row.token_enc_version ?? 1),
      );
      await audit(c, principal, principal.account, "mcp.reveal", String(row.id), { agent: row.agent });
      return respond(c, { id: row.id, agent: row.agent, token });
    } catch (error) {
      return fail(c, error);
    }
  });

  app.post("/api/account/mcp-credentials/:id/rotate", async (c) => {
    try {
      const principal = session(c);
      requireRole(principal, ["owner"]);
      if (!tokenEncryptionConfigured(c.env.TOKEN_ENCRYPTION_KEY)) {
        throw new HttpError(503, "token encryption is not configured");
      }
      const token = newMcpToken();
      const sealed = await encryptBoardToken(c.env.TOKEN_ENCRYPTION_KEY, token);
      const rows = await withAccount(principal.account, async () =>
        getSql(c.env.DATABASE_URL!)`UPDATE mcp_credentials
          SET token_hash = ${await hashBoardToken(token)}, token_ciphertext = ${sealed.ciphertext},
              token_iv = ${sealed.iv}, token_enc_version = ${sealed.version}
          WHERE id = ${c.req.param("id")} AND revoked_at IS NULL
          RETURNING id, agent`,
      );
      if (!rows.length) throw new HttpError(404, "not found");
      await audit(c, principal, principal.account, "mcp.rotate", String(rows[0]!.id), { agent: rows[0]!.agent });
      return respond(c, { id: rows[0]!.id, agent: rows[0]!.agent, token, copyable: true });
    } catch (error) {
      return fail(c, error);
    }
  });

  app.patch("/api/account/mcp-credentials/:id", async (c) => {
    try {
      const principal = session(c);
      requireRole(principal, ["owner"]);
      const body = await readBody(c, CREDENTIAL_BODY_LIMIT);
      const scopeKind = explicitScopeKind(c, principal, body.scopeKind);
      const projectIds = scopeKind !== null || body.projectIds !== undefined
        ? await selectedMcpProjects(c, principal, scopeKind, body.projectIds) : null;
      if (projectIds !== null && scopeKind === null) {
        const existing = await withAccount(principal.account, () =>
          getSql(c.env.DATABASE_URL!)`SELECT scope_kind FROM mcp_credentials WHERE id = ${c.req.param("id")} AND revoked_at IS NULL`);
        if (!existing.length) throw new HttpError(404, "not found");
        if (existing[0]?.scope_kind === "account-wide") {
          throw new HttpError(409, "choose project-list explicitly to narrow an account-wide key");
        }
      }
      const capabilities = body.capabilities === undefined ? null : parseCapabilities(body.capabilities);
      const label = body.label === undefined ? undefined
        : typeof body.label === "string" && body.label.trim() ? body.label.trim().slice(0, 80) : null;
      const expiryDays = body.expiresInDays === undefined ? undefined
        : body.expiresInDays === null ? null : Number(body.expiresInDays);
      if (expiryDays !== undefined && expiryDays !== null &&
          (!Number.isInteger(expiryDays) || expiryDays < 1 || expiryDays > 3650)) {
        throw new HttpError(400, "expiresInDays must be 1-3650, null for no expiry, or omitted");
      }
      const expiresAt = expiryDays === undefined ? undefined
        : expiryDays === null ? null : new Date(Date.now() + expiryDays * 86_400_000).toISOString();
      const rows = await withAccount(principal.account, () =>
        getSql(c.env.DATABASE_URL!)`UPDATE mcp_credentials
          SET project_ids = coalesce(${projectIds ? JSON.stringify(projectIds) : null}::jsonb, project_ids),
              scope_kind = coalesce(${scopeKind}, scope_kind),
              capabilities = coalesce(${capabilities ? JSON.stringify(capabilities) : null}::jsonb, capabilities),
              label = CASE WHEN ${label !== undefined} THEN ${label ?? null} ELSE label END,
              expires_at = CASE WHEN ${expiresAt !== undefined} THEN ${expiresAt ?? null}::timestamptz ELSE expires_at END
          WHERE id = ${c.req.param("id")} AND revoked_at IS NULL
            AND (${scopeKind !== null || projectIds === null} OR scope_kind <> 'account-wide')
          RETURNING id, agent, label, project_ids, capabilities, scope_kind, expires_at`,
      );
      if (!rows.length) throw new HttpError(404, "not found");
      await audit(c, principal, principal.account, "mcp.update", String(rows[0]!.id),
        { agent: rows[0]!.agent, projectCount: Array.isArray(rows[0]!.project_ids) ? rows[0]!.project_ids.length : null, scopeKind: rows[0]!.scope_kind });
      return respond(c, { id: rows[0]!.id, agent: rows[0]!.agent, label: rows[0]!.label, projectIds: rows[0]!.project_ids, capabilities: rows[0]!.capabilities, scopeKind: rows[0]!.scope_kind, expiresAt: rows[0]!.expires_at });
    } catch (error) {
      return fail(c, error);
    }
  });

  app.delete("/api/account/mcp-credentials/:id", async (c) => {
    try {
      const principal = session(c);
      requireRole(principal, ["owner"]);
      const rows = await withAccount(principal.account, () =>
        getSql(c.env.DATABASE_URL!)`UPDATE mcp_credentials SET revoked_at = now()
          WHERE id = ${c.req.param("id")} AND revoked_at IS NULL RETURNING id, agent`,
      );
      if (!rows.length) throw new HttpError(404, "not found");
      await audit(c, principal, principal.account, "mcp.revoke", String(rows[0]!.id), { agent: rows[0]!.agent });
      return respond(c, { ok: true });
    } catch (error) {
      return fail(c, error);
    }
  });

  // ------------------------------------------------- connections (PRJ-770)
  app.get("/api/account/connections", async (c) => {
    try {
      const principal = session(c);
      requireRole(principal, ["owner", "admin"]);
      const connections = await withAccount(principal.account, () => listConnections(getSql(c.env.DATABASE_URL!)));
      return respond(c, { connections });
    } catch (error) {
      return fail(c, error);
    }
  });

  app.post("/api/account/connections", async (c) => {
    try {
      const principal = session(c);
      requireRole(principal, ["owner", "admin"]);
      if (!c.env.AUTH_SECRET) throw new HttpError(503, "connections are not configured on this deployment");
      const body = await readBody(c);
      const provider = body.provider === "linear" || body.provider === "github" ? body.provider as ConnectionProvider : null;
      const secret = typeof body.secret === "string" ? body.secret.trim() : "";
      if (!provider) throw new HttpError(400, "provider must be linear or github");
      if (secret.length < 8 || secret.length > 512) throw new HttpError(400, "secret must be 8-512 characters");
      const label = typeof body.label === "string" && body.label.trim() ? body.label.trim().slice(0, 80) : null;
      const config: Record<string, unknown> = {};
      if (provider === "github" && typeof body.sources === "string" && body.sources.trim()) {
        config.sources = body.sources.trim().slice(0, 2000);
      }
      const { ciphertext, iv } = await encryptCredential(c.env.AUTH_SECRET, secret);
      await withAccount(principal.account, () =>
        upsertConnection(getSql(c.env.DATABASE_URL!), principal.account, provider, {
          label, config, ciphertext, iv, createdBy: principal.email,
        }));
      await audit(c, principal, principal.account, "connection.save", provider, { label });
      return respond(c, { ok: true, provider });
    } catch (error) {
      return fail(c, error);
    }
  });

  app.delete("/api/account/connections/:provider", async (c) => {
    try {
      const principal = session(c);
      requireRole(principal, ["owner", "admin"]);
      const provider = c.req.param("provider");
      if (provider !== "linear" && provider !== "github") throw new HttpError(400, "provider must be linear or github");
      const removed = await withAccount(principal.account, () =>
        deleteConnection(getSql(c.env.DATABASE_URL!), provider));
      if (!removed) throw new HttpError(404, "no such connection");
      await audit(c, principal, principal.account, "connection.delete", provider);
      return respond(c, { ok: true });
    } catch (error) {
      return fail(c, error);
    }
  });

  // ------------------------------------------------- audit, export, delete (PRJ-724/772)
  app.get("/api/account/audit", async (c) => {
    try {
      const principal = session(c);
      requireRole(principal, ["owner", "admin"]);
      const rows = await getSystemSql(c.env.DATABASE_URL!)`SELECT id, actor_email, action, target, detail, created_at
        FROM account_audit WHERE account_id = ${principal.account}::uuid
        ORDER BY created_at DESC LIMIT 200`;
      return respond(c, { entries: rows.map((row) => ({
        id: row.id, actor: row.actor_email, action: row.action, target: row.target,
        detail: row.detail, createdAt: row.created_at,
      })) });
    } catch (error) {
      return fail(c, error);
    }
  });

  app.get("/api/account/export", async (c) => {
    try {
      const principal = session(c);
      const sql = getSql(c.env.DATABASE_URL!);
      const tables: Record<string, { rows: unknown[]; truncated: boolean }> = {};
      for (const table of ARCHIVE_TABLES) {
        const rows = await withAccount(principal.account, () =>
          sql.query(`SELECT * FROM ${table} LIMIT 1001`)).catch(() => []);
        tables[table] = { rows: rows.slice(0, 1000), truncated: rows.length > 1000 };
      }
      await audit(c, principal, principal.account, "account.export", principal.account);
      return respond(c, {
        exportedAt: new Date().toISOString(),
        user: { id: principal.userId, email: principal.email, name: principal.name },
        account: principal.accounts.find((a) => a.id === principal.account),
        accounts: principal.accounts,
        note: "Rows are scoped to the current account by row-level security; each table is capped at 1000 rows (truncated flag). Tokens, sessions and other accounts are never included.",
        tables,
      });
    } catch (error) {
      return fail(c, error);
    }
  });

  app.delete("/api/account", async (c) => {
    try {
      const principal = anySession(c);
      const body = await readBody(c);
      if (normalEmail(body.confirmEmail) !== principal.email) {
        throw new HttpError(400, "type your email address to confirm account deletion");
      }
      const sql = getSystemSql(c.env.DATABASE_URL!);
      if (await isSiteAdmin(sql, principal.userId)) {
        throw new HttpError(403, "the site owner account cannot be self-deleted");
      }
      const memberships = await sql`SELECT m.account_id, m.role,
          (SELECT count(*) FROM account_members x WHERE x.account_id = m.account_id) AS members
        FROM account_members m WHERE m.user_id = ${principal.userId}`;
      for (const m of memberships) {
        if (m.role === "owner" && Number(m.members) > 1) {
          throw new HttpError(409, "you own an account with other members; remove them or transfer ownership first");
        }
      }
      // Sole-owner accounts: delete their data (RLS-scoped), then the account.
      for (const m of memberships) {
        if (m.role !== "owner") continue;
        const account = String(m.account_id);
        for (const table of [...ARCHIVE_TABLES, "agent_board_tokens", "account_counters", "category_projects", "category_audit"]) {
          await withAccount(account, () =>
            getSql(c.env.DATABASE_URL!).query(`DELETE FROM ${table}`)).catch(() => undefined);
        }
        await sql`DELETE FROM accounts WHERE id = ${account}::uuid`;
      }
      await sql.transaction([
        sql`DELETE FROM account_members WHERE user_id = ${principal.userId}`,
        sql`DELETE FROM account_invitations WHERE email = ${principal.email}`,
        sql`DELETE FROM auth_session WHERE "userId" = ${principal.userId}`,
        sql`DELETE FROM auth_identity WHERE "userId" = ${principal.userId}`,
        sql`DELETE FROM auth_user WHERE id = ${principal.userId}`,
      ]);
      return respond(c, { ok: true, deleted: true }, 200, [clearAccountCookie(c)]);
    } catch (error) {
      return fail(c, error);
    }
  });

  // ------------------------------------------------- site (owner of the original account)
  const siteAdmin = async (c: AppContext) => {
    const principal = principalOf(c.req.raw);
    const userId = principal?.kind === "session" || principal?.kind === "session-without-account" ? principal.userId : null;
    if (!userId || !(await isSiteAdmin(getSystemSql(c.env.DATABASE_URL!), userId))) throw new HttpError(403, "site admin only");
    return userId;
  };

  app.get("/api/site/invitations", async (c) => {
    try {
      await siteAdmin(c);
      const rows = await getSystemSql(c.env.DATABASE_URL!)`SELECT i.id, i.email, i.created_at, i.expires_at, i.accepted_at, i.revoked_at,
          EXISTS (SELECT 1 FROM account_suspensions s WHERE s.email = i.email) AS suspended
        FROM account_invitations i WHERE i.account_id IS NULL ORDER BY i.created_at DESC LIMIT 200`;
      return respond(c, {
        invitations: rows.map((row) => ({
          id: row.id, email: row.email, createdAt: row.created_at, expiresAt: row.expires_at,
          acceptedAt: row.accepted_at, revokedAt: row.revoked_at, suspended: row.suspended === true,
        })),
      });
    } catch (error) {
      return fail(c, error);
    }
  });

  app.post("/api/site/invitations", async (c) => {
    try {
      const userId = await siteAdmin(c);
      const email = normalEmail((await readBody(c)).email);
      if (!email) throw new HttpError(400, "enter a valid email address");
      const sql = getSystemSql(c.env.DATABASE_URL!);
      const rows = await sql`INSERT INTO account_invitations (email, account_id, invited_by) VALUES (${email}, NULL, ${userId})
        ON CONFLICT (email, coalesce(account_id, '00000000-0000-0000-0000-000000000000'::uuid))
          WHERE accepted_at IS NULL AND revoked_at IS NULL
        DO UPDATE SET expires_at = now() + interval '7 days'
        RETURNING id, expires_at`;
      const emailed = await sendInvite(c.env, email, "Projects");
      const me = await sql`SELECT email FROM auth_user WHERE id = ${userId}`;
      await audit(c, { userId, email: String(me[0]?.email ?? "") }, null, "site.invitation.create", email);
      return respond(c, { ok: true, id: rows[0]!.id, expiresAt: rows[0]!.expires_at, emailed }, 201);
    } catch (error) {
      return fail(c, error);
    }
  });

  app.delete("/api/site/invitations/:id", async (c) => {
    try {
      const userId = await siteAdmin(c);
      const rows = await getSystemSql(c.env.DATABASE_URL!)`UPDATE account_invitations SET revoked_at = now()
        WHERE id::text = ${c.req.param("id")} AND account_id IS NULL AND accepted_at IS NULL AND revoked_at IS NULL RETURNING id`;
      if (!rows.length) throw new HttpError(404, "not found");
      await audit(c, { userId, email: principalOf(c.req.raw)?.kind === "session" ? (principalOf(c.req.raw) as SessionPrincipal).email : "" }, null, "site.invitation.revoke", c.req.param("id"));
      return respond(c, { ok: true });
    } catch (error) {
      return fail(c, error);
    }
  });

  app.post("/api/site/suspend", async (c) => {
    try {
      const userId = await siteAdmin(c);
      const email = normalEmail((await readBody(c)).email);
      if (!email) throw new HttpError(400, "enter a valid email address");
      const sql = getSystemSql(c.env.DATABASE_URL!);
      const me = await sql`SELECT email FROM auth_user WHERE id = ${userId}`;
      if (me[0]?.email === email) throw new HttpError(400, "you cannot suspend yourself");
      const targets = await sql`SELECT id FROM auth_user WHERE email = ${email}`;
      await sql.transaction([
        sql`INSERT INTO account_suspensions (email, suspended_by) VALUES (${email}, ${userId}) ON CONFLICT DO NOTHING`,
        sql`DELETE FROM auth_session WHERE "userId" IN (SELECT id FROM auth_user WHERE email = ${email})`,
      ]);
      let tokensRevoked = 0;
      for (const target of targets) {
        const rows = await sql`SELECT revoke_tokens_by_creator(${String(target.id)}) AS n`;
        tokensRevoked += Number(rows[0]?.n ?? 0);
      }
      await audit(c, { userId, email: String(me[0]?.email ?? "") }, null, "site.suspend", email, { tokensRevoked });
      return respond(c, { ok: true, tokensRevoked });
    } catch (error) {
      return fail(c, error);
    }
  });

  app.post("/api/site/restore", async (c) => {
    try {
      const userId = await siteAdmin(c);
      const email = normalEmail((await readBody(c)).email);
      if (!email) throw new HttpError(400, "enter a valid email address");
      await getSystemSql(c.env.DATABASE_URL!)`DELETE FROM account_suspensions WHERE email = ${email}`;
      await audit(c, { userId, email: "" }, null, "site.restore", email);
      return respond(c, { ok: true });
    } catch (error) {
      return fail(c, error);
    }
  });
}
