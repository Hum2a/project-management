import { MAGIC_TOKEN, safeNext, signInMethods } from "@pm/core";
import type pg from "pg";
import type { Env } from "../env.ts";
import { eligible, type Auth } from "./auth.ts";
import { email, type Input } from "./control.ts";
import { budget, Denied, field } from "./policy.ts";

/**
 * Sign-in routes under /api/v2/auth/. Better Auth is called through selected
 * server APIs only; there is still no generic auth handler mounted.
 *
 *   GET  methods                 which sign-in methods this installation offers
 *   POST code   {email}          8-digit code (owner path, PRIVATE_MAIL)
 *   POST verify {email,code}
 *   POST link   {email,next?}    magic link (PRIVATE_LINK_MAIL), 15 min, one use
 *   POST magic  {token}          spend a magic-link token from the URL fragment
 *   POST google {next?}          start Continue with Google, returns {url}
 *   GET  callback/google         Google redirect target, sets the session cookie
 *   POST logout                  end this session
 *   POST logout-all              end every session for this person
 *
 * Responses never say whether an address is invited: code and link always
 * return {ok:true}.
 */
export type SignInResult = { data: unknown; status?: number; cookies?: string[]; redirect?: string };

const hashed = async (value: string) =>
  Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))))
    .map((byte) => byte.toString(16).padStart(2, "0")).join("");

export function setCookies(headers: Headers): string[] {
  return "getAll" in headers ? (headers as unknown as { getAll(name: string): string[] }).getAll("Set-Cookie") :
    (headers as { getSetCookie(): string[] }).getSetCookie();
}

/** Only ever redirect back into this origin's /spaces. */
export function landing(origin: string, location: string | null): string {
  const failed = `${origin}/spaces?signin=failed`;
  if (!location) return failed;
  let url: URL;
  try { url = new URL(location, origin); } catch { return failed; }
  if (url.origin !== origin) return failed;
  if (url.searchParams.has("error")) return failed;
  return origin + safeNext(url.pathname + url.search);
}

export async function signIn(
  db: pg.PoolClient, auth: Auth, env: Env, path: string, method: string, headers: Headers, input: Input, url: URL,
): Promise<SignInResult> {
  const origin = env.PRIVATE_ORIGIN!;
  const methods = signInMethods(env);
  const route = method + " " + path.slice("auth/".length);
  if (route === "GET methods") return { data: methods };

  // Shared per-client limit for every auth route, in addition to per-address limits.
  const client = headers.get("cf-connecting-ip") ?? "unknown";
  await budget(db, "auth-ip:" + (await hashed(client)), 30);

  if (route === "GET callback/google") {
    if (!methods.google) return { data: null, redirect: `${origin}/spaces?signin=failed` };
    const result = await auth.api.callbackOAuth({
      params: { id: "google" }, query: Object.fromEntries(url.searchParams), headers, asResponse: true,
    });
    return { data: null, redirect: landing(origin, result.headers.get("location")), cookies: setCookies(result.headers) };
  }
  if (method !== "POST" || headers.has("authorization")) throw new Denied();

  if (route === "POST logout") {
    const result = await auth.api.signOut({ headers, asResponse: true });
    return { data: { ok: result.ok }, status: result.ok ? 200 : 401, cookies: setCookies(result.headers) };
  }
  if (route === "POST logout-all") {
    const session = await auth.api.getSession({ headers });
    if (!session) throw new Denied(401);
    await auth.api.revokeSessions({ headers });
    const result = await auth.api.signOut({ headers, asResponse: true });
    return { data: { ok: true }, cookies: setCookies(result.headers) };
  }
  if (route === "POST magic") {
    if (!methods.link) throw new Denied(503);
    const token = field(input.token, 64);
    if (!MAGIC_TOKEN.test(token)) throw new Denied(401);
    const result = await auth.api.magicLinkVerify({
      query: { token, callbackURL: "/spaces" }, headers, asResponse: true,
    });
    const location = result.headers.get("location");
    if (!location || landing(origin, location).endsWith("signin=failed")) throw new Denied(401);
    return { data: { ok: true }, cookies: setCookies(result.headers) };
  }
  if (route === "POST google") {
    if (!methods.google) throw new Denied(503);
    const next = safeNext(input.next);
    const result = await auth.api.signInSocial({
      body: {
        provider: "google", disableRedirect: true,
        callbackURL: origin + next, newUserCallbackURL: origin + next,
        errorCallbackURL: `${origin}/spaces?signin=failed`,
      },
      headers, asResponse: true,
    });
    const body = await result.json() as { url?: unknown };
    if (!result.ok || typeof body.url !== "string" || !body.url.startsWith("https://accounts.google.com/")) throw new Denied(503);
    return { data: { url: body.url }, cookies: setCookies(result.headers) };
  }

  if (route !== "POST code" && route !== "POST verify" && route !== "POST link") throw new Denied();
  const address = email(input.email);
  const key = await hashed(address);
  await budget(db, "otp:" + key, 8);
  await budget(db, "otp:" + key, 20, "hour");
  const allowed = await eligible(db, address);
  if (route === "POST code") {
    if (!methods.code) throw new Denied(503);
    if (allowed) await auth.api.sendVerificationOTP({ body: { email: address, type: "sign-in" } });
    return { data: { ok: true } };
  }
  if (route === "POST link") {
    if (!methods.link) throw new Denied(503);
    if (allowed) {
      await auth.api.signInMagicLink({ body: { email: address, metadata: { next: safeNext(input.next) } }, headers });
    }
    return { data: { ok: true } };
  }
  if (!methods.code) throw new Denied(503);
  if (!allowed) throw new Denied(401);
  const result = await auth.api.signInEmailOTP({ body: { email: address, otp: field(input.code, 8) }, asResponse: true });
  if (!result.ok) throw new Denied(401);
  return { data: { ok: true }, cookies: setCookies(result.headers) };
}
