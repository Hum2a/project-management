/**
 * Sign-in helpers shared by the Worker and the web app. Pure: no I/O, no secrets.
 */

/** Magic links and sign-in codes live 15 minutes and are consumed on first use. */
export const MAGIC_LINK_SECONDS = 900;
/** The emailed sign-in code is six digits. */
export const SIGN_IN_CODE = /^\d{6}$/;
/** An unaccepted invitation lasts 7 days (database default). */
export const INVITE_DAYS = 7;
/** Sessions roll: 7 days from last refresh, refreshed after a day of activity (PRJ-773). */
export const SESSION_SECONDS = 7 * 24 * 60 * 60;
export const SESSION_UPDATE_SECONDS = 24 * 60 * 60;

/** The session cookie and the selected-account cookie. */
export const SESSION_COOKIE_PREFIX = "pm";
export const ACCOUNT_COOKIE = "pm_account";

const HOME = "/";

/**
 * Where to land after sign-in: a same-origin app path only. No scheme, host,
 * protocol-relative `//`, backslashes or control characters, and never back
 * to /login or into /api. Anything else lands on `/`.
 */
export function safeNext(value: unknown): string {
  if (typeof value !== "string" || value.length === 0 || value.length > 500) return HOME;
  if (!value.startsWith("/") || value.startsWith("//") || /[\\\u0000-\u001f\u007f]/.test(value)) return HOME;
  let parsed: URL;
  try {
    parsed = new URL(value, "https://origin.invalid");
  } catch {
    return HOME;
  }
  if (parsed.origin !== "https://origin.invalid") return HOME;
  const path = parsed.pathname;
  if (path === "/login" || path.startsWith("/login/") || path === "/api" || path.startsWith("/api/")) return HOME;
  return path + parsed.search + parsed.hash;
}

/** Better Auth magic-link tokens are 32 ASCII letters. */
export const MAGIC_TOKEN = /^[A-Za-z]{32}$/;

/**
 * The emailed link carries the token in the URL fragment, which browsers never
 * send to the server or in Referer, and link scanners that fetch the page do
 * not consume it: the person presses "Continue" to spend the token.
 */
export function magicLinkUrl(origin: string, token: string, next?: string): string {
  if (!MAGIC_TOKEN.test(token)) throw new Error("invalid magic token");
  const fragment = new URLSearchParams({ magic: token });
  const landing = safeNext(next);
  if (landing !== HOME) fragment.set("next", landing);
  return `${origin}/login#${fragment.toString()}`;
}

export function parseMagicFragment(hash: string): { token: string; next: string } | null {
  const params = new URLSearchParams(hash.startsWith("#") ? hash.slice(1) : hash);
  const token = params.get("magic");
  if (!token || !MAGIC_TOKEN.test(token)) return null;
  return { token, next: safeNext(params.get("next")) };
}

export interface SignInMethods {
  /** Passwordless email link (RESEND_API_KEY + SIGNIN_MAIL_FROM, or a LINK_MAIL test stub). */
  link: boolean;
  /** Continue with Google (GOOGLE_CLIENT_ID + GOOGLE_CLIENT_SECRET). */
  google: boolean;
}

export function signInMethods(env: {
  LINK_MAIL?: { link?: unknown } | undefined;
  RESEND_API_KEY?: string | undefined;
  SIGNIN_MAIL_FROM?: string | undefined;
  GOOGLE_CLIENT_ID?: string | undefined;
  GOOGLE_CLIENT_SECRET?: string | undefined;
}): SignInMethods {
  return {
    link: typeof env.LINK_MAIL?.link === "function" || Boolean(env.RESEND_API_KEY?.trim() && env.SIGNIN_MAIL_FROM?.trim()),
    google: Boolean(env.GOOGLE_CLIENT_ID?.trim() && (env.GOOGLE_CLIENT_SECRET?.trim().length ?? 0) >= 16),
  };
}

/** Account names: 1-100 visible characters. */
export function accountName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = value.replace(/\s+/g, " ").trim();
  if (name.length < 1 || name.length > 100 || /[\u0000-\u001f\u007f]/.test(name)) return null;
  return name;
}

/** A plausible, normalised email address, or null. */
export function normalEmail(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  if (email.length < 3 || email.length > 254) return null;
  if (!/^[^\s@<>()"',;:\\]+@[^\s@<>()"',;:\\]+\.[^\s@<>()"',;:\\]+$/.test(email)) return null;
  return email;
}

export type AccountRole = "owner" | "admin" | "member";

export interface AccountSummary {
  id: string;
  name: string;
  role: AccountRole;
}

export interface MeResponse {
  user: { id: string; email: string; name: string };
  account: AccountSummary;
  accounts: AccountSummary[];
  /** True when this person may invite friends to the site (owner of the original account). */
  siteAdmin: boolean;
}

/** API paths anyone may call, signed in or not, while sign-in is on. Every other `/api` path needs a token or a session. */
export const OPEN_API_PATHS: ReadonlySet<string> = new Set([
  "/api",
  "/api/health",
  "/api/version",
  "/api/openapi.json",
  "/api/agent-guide",
  "/api/agent-keys",
  "/api/whoami",
  "/api/auth/methods",
  "/api/auth/me",
  // Published videos for public sites such as moonpost.humza.website (PRJ-1849). Published only.
  "/api/public/content/videos",
]);

/** The sign-in flow itself, which has to work before anyone is signed in. */
export const SIGN_IN_API_PATH = /^\/api\/auth\/(link|magic|code|google|callback\/google|logout|logout-all)$/;

/** True when a request to this path needs no token or session (pages and docs outside `/api`, the open list, sign-in). */
export function isOpenPath(path: string): boolean {
  return !path.startsWith("/api") || OPEN_API_PATHS.has(path) || SIGN_IN_API_PATH.test(path);
}
