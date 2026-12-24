import type { Env } from "./env.ts";
import { matchesPrivateSpaceRoute } from "./routes-spaces.ts";

/**
 * Closed rehearsal mode, not a production/private-data migration. The whole
 * Worker is fenced (not just requests recognized as belonging to a protected
 * account): public projections, provider webhooks, admin tokens, direct
 * upload links, internal MCP calls and scheduled jobs otherwise bypass a
 * per-account allowlist. Default off, with no inferred grants.
 */
export function privateSpaceFenceEnabled(env: Env): boolean {
  return env.PRIVATE_SPACE_REHEARSAL_FENCE_ENABLED === "true";
}

// Deliberately enumerate methods as well as paths. New routes stay closed
// even if a developer categorizes them as public or account administration.
const SAFE_READS = new Set([
  "/api", "/api/health", "/api/version", "/api/openapi.json", "/api/agent-guide",
  "/api/auth/methods", "/api/auth/me", "/api/auth/callback/google",
  "/", "/login", "/settings/spaces", "/llms.txt", "/favicon.ico", "/robots.txt",
]);
const SIGN_IN_WRITES = new Set([
  "/api/auth/link", "/api/auth/magic", "/api/auth/code", "/api/auth/google",
  "/api/auth/logout", "/api/auth/logout-all", "/api/auth/switch",
]);

/** No implicit path-prefix grants. A substituted, encoded or ambiguous
 * separator is denied conservatively; the rehearsal uses canonical IDs. */
export function privateSpaceFenceAllows(method: string, path: string): boolean {
  if (!path.startsWith("/") || path.includes("//") || /[%\\\u0000-\u0020\u007f]/u.test(path)) return false;
  if (path.split("/").some((segment) => segment === "." || segment === "..")) return false;
  if (method === "GET" || method === "HEAD") {
    if (SAFE_READS.has(path)) return true;
    // The built static asset handler serves only the compiled bundle and
    // refuses SPA HTML masquerading as an immutable asset. No uploads,
    // user documents, library files, or arbitrary SPA paths are allowlisted.
    if (/^\/assets\/[A-Za-z0-9._-]+\.(?:js|mjs|css|woff2?|ttf|svg|png|jpe?g|webp|ico)$/i.test(path)) return true;
  }
  if (method === "POST" && SIGN_IN_WRITES.has(path)) return true;
  return matchesPrivateSpaceRoute(method, path);
}
