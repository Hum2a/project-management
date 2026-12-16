import { betterAuth } from "better-auth";
import { emailOTP } from "better-auth/plugins/email-otp";
import { magicLink } from "better-auth/plugins/magic-link";
import { apiKey } from "@better-auth/api-key";
import { MAGIC_LINK_SECONDS, magicLinkUrl, safeNext, signInMethods } from "@pm/core";
import type pg from "pg";
import type { Env } from "../env.ts";

type Queryable = Pick<pg.Pool, "query"> | Pick<pg.ClientBase, "query">;

/**
 * Who may hold a session at all. A suspended site_access row wins over
 * everything. Otherwise: live site invitation or active site access, a live
 * workspace invitation addressed to this exact email, or existing workspace
 * membership. Signing in never grants workspace content by itself.
 */
export async function eligible(db: Queryable, email: string): Promise<boolean> {
  const address = email.trim().toLowerCase();
  const { rowCount } = await db.query(
    `select 1 where not exists (select 1 from site_access where email=$1 and status='suspended') and (
       exists (select 1 from site_access where email=$1 and (status='active' or (status='invited' and expires>now())))
       or exists (select 1 from invitations where email=$1 and expires>now())
       or exists (select 1 from people p join "user" u on p.person=u.id where u.email=$1 and u."emailVerified"))`,
    [address],
  );
  return Boolean(rowCount);
}

export function makeAuth(env: Env, pool: pg.Pool) {
  const origin = env.PRIVATE_ORIGIN!;
  const secure = origin.startsWith("https:");
  const methods = signInMethods(env);
  return betterAuth({
    database: pool,
    baseURL: origin,
    basePath: "/api/v2/auth",
    secret: env.PRIVATE_AUTH_SECRET,
    trustedOrigins: [origin],
    logger: { disabled: true },
    onAPIError: { errorURL: `${origin}/spaces?signin=failed` },
    account: {
      // Link a Google login to an existing person only when Google says the
      // address is verified, the local account was verified by mailbox proof,
      // and the addresses match exactly. No provider is trusted blindly.
      accountLinking: {
        enabled: true,
        trustedProviders: [],
        requireLocalEmailVerified: true,
        allowDifferentEmails: false,
        updateUserInfoOnLink: false,
      },
      // Projects never calls Google APIs; whatever tokens Google returns are encrypted at rest.
      encryptOAuthTokens: true,
    },
    session: { expiresIn: 28800, disableSessionRefresh: true, cookieCache: { enabled: false } },
    advanced: {
      cookiePrefix: "pm-private",
      useSecureCookies: secure,
      defaultCookieAttributes: { httpOnly: true, secure, sameSite: "strict", path: "/api/v2" },
      // The OAuth state cookie must survive the top-level return from Google,
      // which Strict would drop. It is signed, short-lived and single-purpose.
      cookies: { state: { attributes: { sameSite: "lax" } } },
    },
    socialProviders: methods.google ? {
      google: {
        clientId: env.PRIVATE_GOOGLE_CLIENT_ID!.trim(),
        clientSecret: env.PRIVATE_GOOGLE_CLIENT_SECRET!.trim(),
        prompt: "select_account",
      },
    } : {},
    databaseHooks: {
      user: {
        create: {
          // Every sign-in method creates people through here. Unverified or
          // uninvited addresses never get a user row.
          async before(user) {
            if (!user.emailVerified || !(await eligible(pool, user.email))) return false;
            return { data: { ...user, email: user.email.toLowerCase() } };
          },
        },
      },
      session: {
        create: {
          // Re-check on every new session so suspension and expiry apply to
          // returning people and to every method, including Google.
          async before(session) {
            const { rows } = await pool.query(`select email,"emailVerified" from "user" where id=$1`, [session.userId]);
            if (!rows[0]?.emailVerified || !(await eligible(pool, rows[0].email))) return false;
            return { data: session };
          },
          async after(session) {
            await pool.query(
              `update site_access set status='active', person=$1, accepted=now()
                where email=(select email from "user" where id=$1) and status='invited' and expires>now()
                  and (person is null or person=$1)`,
              [session.userId],
            );
          },
        },
      },
    },
    plugins: [
      emailOTP({
        otpLength: 8, expiresIn: 300, allowedAttempts: 3, storeOTP: "hashed",
        async sendVerificationOTP({ email, otp }) {
          if (!env.PRIVATE_MAIL) throw new Error("mail unavailable");
          await env.PRIVATE_MAIL.deliver(email, otp);
        },
      }),
      magicLink({
        expiresIn: MAGIC_LINK_SECONDS,
        storeToken: "hashed",
        async sendMagicLink({ email, token, metadata }) {
          if (!env.PRIVATE_LINK_MAIL) throw new Error("mail unavailable");
          const next = metadata && typeof metadata.next === "string" ? safeNext(metadata.next) : undefined;
          await env.PRIVATE_LINK_MAIL.link(email, magicLinkUrl(origin, token, next));
        },
      }),
      apiKey({
        configId: "projects", defaultPrefix: "pm2_", enableSessionForAPIKeys: false,
        disableKeyHashing: false, enableMetadata: false,
        rateLimit: { enabled: true, timeWindow: 60000, maxRequests: 120 },
      }),
    ],
  });
}
export type Auth = ReturnType<typeof makeAuth>;
export type Actor = { id: string; email: string; key: null } | { id: string; key: string };

export async function identify(auth: Auth, headers: Headers): Promise<Actor | null> {
  const token = headers.get("authorization");
  if (token !== null) {
    if (headers.has("cookie") || !/^Bearer pm2_[A-Za-z0-9_-]{24,128}$/.test(token)) return null;
    const result = await auth.api.verifyApiKey({ body: { configId: "projects", key: token.slice(7) } });
    if (!result.valid || !result.key || result.key.configId !== "projects") return null;
    return { id: result.key.referenceId, key: result.key.id };
  }
  const session = await auth.api.getSession({ headers });
  return session?.user.emailVerified ? { id: session.user.id, email: session.user.email, key: null } : null;
}
