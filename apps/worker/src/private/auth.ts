import { betterAuth } from "better-auth";
import { emailOTP } from "better-auth/plugins/email-otp";
import { apiKey } from "@better-auth/api-key";
import type pg from "pg";
import type { Env } from "../env.ts";

export function makeAuth(env: Env, pool: pg.Pool) {
  const secure = env.PRIVATE_ORIGIN!.startsWith("https:");
  return betterAuth({
    database: pool,
    baseURL: env.PRIVATE_ORIGIN,
    basePath: "/api/v2/auth",
    secret: env.PRIVATE_AUTH_SECRET,
    trustedOrigins: [env.PRIVATE_ORIGIN!],
    logger: { disabled: true },
    account: { accountLinking: { enabled: false } },
    session: { expiresIn: 28800, disableSessionRefresh: true, cookieCache: { enabled: false } },
    advanced: {
      cookiePrefix: "pm-private",
      useSecureCookies: secure,
      defaultCookieAttributes: { httpOnly: true, secure, sameSite: "strict", path: "/api/v2" },
    },
    plugins: [
      emailOTP({
        otpLength: 8, expiresIn: 300, allowedAttempts: 3, storeOTP: "hashed",
        async sendVerificationOTP({ email, otp }) {
          if (!env.PRIVATE_MAIL) throw new Error("mail unavailable");
          await env.PRIVATE_MAIL.deliver(email, otp);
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
