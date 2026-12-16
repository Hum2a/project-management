/**
 * Sign-in helpers shared by the private Worker (apps/worker/src/private) and
 * the /spaces console. Pure: no I/O, no secrets.
 */

/** Magic links live 15 minutes and are consumed on first use (Better Auth). */
export const MAGIC_LINK_SECONDS = 900;
/** An unaccepted site invitation lasts 7 days (database default). */
export const SITE_INVITE_DAYS = 7;
/** Default workspace quota for an invited friend. */
export const DEFAULT_WORKSPACE_QUOTA = 1;
export const MAX_WORKSPACE_QUOTA = 20;

const NEXT_FALLBACK = "/spaces";

/**
 * Where to land after sign-in. Only same-origin paths under /spaces are
 * allowed: no scheme, host, protocol-relative `//`, backslashes or control
 * characters. Anything else falls back to /spaces.
 */
export function safeNext(value: unknown): string {
  if (typeof value !== "string" || value.length === 0 || value.length > 300) return NEXT_FALLBACK;
  if (!value.startsWith("/") || value.startsWith("//") || /[\\\u0000-\u001f\u007f]/.test(value)) return NEXT_FALLBACK;
  let parsed: URL;
  try {
    parsed = new URL(value, "https://origin.invalid");
  } catch {
    return NEXT_FALLBACK;
  }
  if (parsed.origin !== "https://origin.invalid") return NEXT_FALLBACK;
  if (parsed.pathname !== "/spaces" && !parsed.pathname.startsWith("/spaces/")) return NEXT_FALLBACK;
  return parsed.pathname + parsed.search;
}

/** Better Auth magic-link tokens are 32 ASCII letters. */
export const MAGIC_TOKEN = /^[A-Za-z]{32}$/;

/**
 * The emailed link carries the token in the URL fragment, which browsers never
 * send to the server or in Referer, and link scanners that fetch the page do
 * not consume it: the person must press "Continue" to spend the token.
 */
export function magicLinkUrl(origin: string, token: string, next?: string): string {
  if (!MAGIC_TOKEN.test(token)) throw new Error("invalid magic token");
  const fragment = new URLSearchParams({ magic: token });
  const landing = safeNext(next);
  if (landing !== NEXT_FALLBACK) fragment.set("next", landing);
  return `${origin}/spaces#${fragment.toString()}`;
}

export function parseMagicFragment(hash: string): { token: string; next: string } | null {
  const params = new URLSearchParams(hash.startsWith("#") ? hash.slice(1) : hash);
  const token = params.get("magic");
  if (!token || !MAGIC_TOKEN.test(token)) return null;
  return { token, next: safeNext(params.get("next")) };
}

export interface SignInMethods {
  /** Eight-digit email code (the existing owner path via PRIVATE_MAIL). */
  code: boolean;
  /** Passwordless magic link (PRIVATE_LINK_MAIL). */
  link: boolean;
  /** Continue with Google (PRIVATE_GOOGLE_CLIENT_ID + SECRET). */
  google: boolean;
}

export function signInMethods(env: {
  PRIVATE_MAIL?: { deliver?: unknown } | undefined;
  PRIVATE_LINK_MAIL?: { link?: unknown } | undefined;
  PRIVATE_GOOGLE_CLIENT_ID?: string | undefined;
  PRIVATE_GOOGLE_CLIENT_SECRET?: string | undefined;
}): SignInMethods {
  return {
    code: typeof env.PRIVATE_MAIL?.deliver === "function",
    link: typeof env.PRIVATE_LINK_MAIL?.link === "function",
    google: Boolean(env.PRIVATE_GOOGLE_CLIENT_ID?.trim() && (env.PRIVATE_GOOGLE_CLIENT_SECRET?.trim().length ?? 0) >= 16),
  };
}

/** Workspace and space names: 1-100 visible characters. */
export function workspaceName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = value.replace(/\s+/g, " ").trim();
  if (name.length < 1 || name.length > 100 || /[\u0000-\u001f\u007f]/.test(name)) return null;
  return name;
}
