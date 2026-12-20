import { betterAuth } from "better-auth";
import { magicLink } from "better-auth/plugins/magic-link";
import { emailOTP } from "better-auth/plugins/email-otp";
import { MAGIC_LINK_SECONDS, SESSION_COOKIE_PREFIX, SESSION_SECONDS, SESSION_UPDATE_SECONDS, magicLinkUrl, safeNext, signInMethods } from "@pm/core";
import type pg from "pg";
import { OWNER_ACCOUNT } from "../account-scope.ts";
import type { Env } from "../env.ts";

/** Test/route hooks for the two pieces of one combined sign-in email. */
export interface AuthMailHooks {
  onMagicLink?: (email: string, url: string) => Promise<void>;
  onSignInCode?: (email: string, code: string) => Promise<void>;
}

/** Hashes a 6-digit code with the installation secret before it is stored. */
async function hashCode(secret: string, code: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`sign-in-code:${code}`));
  return [...new Uint8Array(signature)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

type Queryable = Pick<pg.Pool, "query"> | Pick<pg.ClientBase, "query">;

export function ownerEmail(env: Env): string | null {
  const value = env.OWNER_EMAIL?.trim().toLowerCase();
  return value ? value : null;
}

/**
 * Who may hold a session at all. A suspension wins over everything.
 * Otherwise: the owner's configured address, an open invitation addressed to
 * this exact email, or existing account membership. Signing in never grants
 * access to an account by itself: membership comes only from an invitation
 * (or, for the owner's address, the original account).
 */
export async function eligible(db: Queryable, env: Env, email: string): Promise<boolean> {
  const address = email.trim().toLowerCase();
  const { rowCount } = await db.query(
    `SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM account_suspensions WHERE email = $1) AND (
       $1 = $2
       OR EXISTS (SELECT 1 FROM account_invitations WHERE email = $1 AND accepted_at IS NULL
                  AND revoked_at IS NULL AND expires_at > now())
       OR EXISTS (SELECT 1 FROM account_members m JOIN auth_user u ON u.id = m.user_id
                  WHERE u.email = $1 AND u."emailVerified"))`,
    [address, ownerEmail(env) ?? ""],
  );
  return Boolean(rowCount);
}

/**
 * Turn open invitations into membership on sign-in. A site invitation creates
 * a brand-new, empty account owned by this person. An account invitation adds
 * them to that account. The owner's address joins the original account.
 */
export async function acceptInvitations(db: pg.PoolClient, env: Env, userId: string): Promise<void> {
  await db.query("BEGIN");
  try {
    const { rows } = await db.query(`SELECT email, name FROM auth_user WHERE id = $1 AND "emailVerified"`, [userId]);
    const user = rows[0] as { email: string; name: string } | undefined;
    if (!user) {
      await db.query("ROLLBACK");
      return;
    }
    if (user.email === ownerEmail(env)) {
      await db.query(
        `INSERT INTO account_members (account_id, user_id, role) VALUES ($1, $2, 'owner') ON CONFLICT DO NOTHING`,
        [OWNER_ACCOUNT, userId],
      );
      await db.query(`UPDATE accounts SET owner_user = $2 WHERE id = $1 AND owner_user IS NULL`, [OWNER_ACCOUNT, userId]);
    }
    const invites = await db.query(
      `SELECT id, account_id, role FROM account_invitations
        WHERE email = $1 AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > now()
        ORDER BY created_at FOR UPDATE`,
      [user.email],
    );
    for (const invite of invites.rows as { id: string; account_id: string | null; role: string }[]) {
      if (invite.account_id === null) {
        const label = (user.name || user.email.split("@")[0] || "My").slice(0, 80);
        const created = await db.query(`INSERT INTO accounts (name, owner_user) VALUES ($1, $2) RETURNING id`, [
          `${label}'s projects`,
          userId,
        ]);
        await db.query(`INSERT INTO account_members (account_id, user_id, role) VALUES ($1, $2, 'owner')`, [
          created.rows[0].id,
          userId,
        ]);
      } else {
        await db.query(
          `INSERT INTO account_members (account_id, user_id, role) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
          [invite.account_id, userId, invite.role],
        );
      }
      await db.query(`UPDATE account_invitations SET accepted_at = now() WHERE id = $1`, [invite.id]);
    }
    await db.query("COMMIT");
  } catch (error) {
    await db.query("ROLLBACK").catch(() => undefined);
    throw error;
  }
}

export function makeAuth(env: Env, pool: pg.Pool, hooks: AuthMailHooks = {}) {
  const origin = env.SITE_ORIGIN!;
  const secure = origin.startsWith("https:");
  const methods = signInMethods(env);
  const codeSecret = env.AUTH_SECRET ?? "";
  return betterAuth({
    database: pool,
    baseURL: origin,
    basePath: "/api/auth",
    secret: env.AUTH_SECRET,
    trustedOrigins: [origin],
    logger: { disabled: true },
    onAPIError: { errorURL: `${origin}/login?signin=failed` },
    user: { modelName: "auth_user" },
    session: {
      modelName: "auth_session",
      expiresIn: SESSION_SECONDS,
      updateAge: SESSION_UPDATE_SECONDS,
      cookieCache: { enabled: false },
    },
    verification: { modelName: "auth_verification" },
    account: {
      modelName: "auth_identity",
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
    advanced: {
      cookiePrefix: SESSION_COOKIE_PREFIX,
      useSecureCookies: secure,
      defaultCookieAttributes: { httpOnly: true, secure, sameSite: "strict", path: "/" },
      // The OAuth state cookie must survive the top-level return from Google,
      // which Strict would drop. It is signed, short-lived and single-purpose.
      cookies: { state: { attributes: { sameSite: "lax" } } },
    },
    socialProviders: methods.google
      ? {
          google: {
            clientId: env.GOOGLE_CLIENT_ID!.trim(),
            clientSecret: env.GOOGLE_CLIENT_SECRET!.trim(),
            prompt: "select_account",
          },
        }
      : {},
    databaseHooks: {
      user: {
        create: {
          // Every sign-in method creates people through here. Unverified or
          // uninvited addresses never get a user row.
          async before(user) {
            if (!user.emailVerified || !(await eligible(pool, env, user.email))) return false;
            return { data: { ...user, email: user.email.toLowerCase() } };
          },
        },
      },
      session: {
        create: {
          // Re-check on every new session so suspension and expiry apply to
          // returning people and to every method, including Google.
          async before(session) {
            const { rows } = await pool.query(`SELECT email, "emailVerified" FROM auth_user WHERE id = $1`, [session.userId]);
            if (!rows[0]?.emailVerified || !(await eligible(pool, env, rows[0].email))) return false;
            return { data: session };
          },
          async after(session) {
            const client = await pool.connect();
            try {
              await acceptInvitations(client, env, session.userId);
            } finally {
              client.release();
            }
          },
        },
      },
    },
    plugins: [
      magicLink({
        expiresIn: MAGIC_LINK_SECONDS,
        storeToken: "hashed",
        async sendMagicLink({ email, token, metadata }) {
          const next = metadata && typeof metadata.next === "string" ? safeNext(metadata.next) : undefined;
          const url = magicLinkUrl(origin, token, next);
          if (hooks.onMagicLink) {
            await hooks.onMagicLink(email, url);
            return;
          }
          // A bare magic-link call (outside /api/auth/link) is not a route we expose.
          throw new Error("sign-in mail unavailable");
        },
      }),
      emailOTP({
        otpLength: 6,
        expiresIn: MAGIC_LINK_SECONDS,
        allowedAttempts: 5,
        storeOTP: { hash: (otp) => hashCode(codeSecret, otp) },
        resendStrategy: "rotate",
        async sendVerificationOTP({ email, otp, type }) {
          if (type !== "sign-in") throw new Error("unsupported sign-in code type");
          if (!hooks.onSignInCode) throw new Error("sign-in mail unavailable");
          await hooks.onSignInCode(email, otp);
        },
      }),
    ],
  });
}

export type Auth = ReturnType<typeof makeAuth>;
