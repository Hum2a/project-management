import {
  GITHUB_AUTH_REPO,
  bearerToken,
  decideAgentAuth,
  hashBoardToken,
  type AgentAuth,
  type AgentAuthResult,
} from "@pm/core";
import { principalOf } from "./accounts/session.ts";
import { findBoardTokenAgent } from "./board.ts";
import type { Sql } from "./db.ts";

/**
 * Authenticate an agent write.
 *
 * The bearer token is tried as a per-agent board token first (unchanged
 * behaviour). If it does not match one, it is treated as a GitHub token:
 * `GET /user`, then that user's permission on Hum2a/project-management.
 * Only write access may write, and the agent comes from `X-Agent`.
 *
 * The GitHub check is cached for five minutes keyed by the SHA-256 hash of
 * the token. The raw token is never stored or logged.
 */

export type { AgentAuth };

/** The agent roster key a signed-in person acts as (the human seat). */
export const SESSION_AGENT = "humza";

const CACHE_MS = 5 * 60_000;
const FAILURE_CACHE_MS = 60_000;

interface CachedGithubCheck {
  login: string | null;
  permission: string | null;
  expires: number;
}

const githubCache = new Map<string, CachedGithubCheck>();

async function githubCheck(token: string, fetchImpl: typeof fetch): Promise<CachedGithubCheck> {
  const hash = await hashBoardToken(token);
  const cached = githubCache.get(hash);
  if (cached && cached.expires > Date.now()) return cached;

  const headers = {
    authorization: `Bearer ${token}`,
    accept: "application/vnd.github+json",
    "x-github-api-version": "2022-11-28",
    "user-agent": "project-management",
  };
  let login: string | null = null;
  let permission: string | null = null;
  try {
    const userResponse = await fetchImpl("https://api.github.com/user", { headers, signal: AbortSignal.timeout(5_000) });
    if (userResponse.ok) {
      const user = (await userResponse.json().catch(() => null)) as { login?: unknown } | null;
      login = typeof user?.login === "string" && user.login ? user.login : null;
    }
    if (login) {
      const permissionResponse = await fetchImpl(
        `https://api.github.com/repos/${GITHUB_AUTH_REPO}/collaborators/${encodeURIComponent(login)}/permission`,
        { headers, signal: AbortSignal.timeout(5_000) },
      );
      if (permissionResponse.ok) {
        const body = (await permissionResponse.json().catch(() => null)) as {
          permission?: unknown;
          role_name?: unknown;
        } | null;
        permission =
          typeof body?.permission === "string"
            ? body.permission
            : typeof body?.role_name === "string"
              ? body.role_name
              : null;
      }
    }
  } catch {
    login = null;
    permission = null;
  }

  const entry: CachedGithubCheck = {
    login,
    permission,
    expires: Date.now() + (login ? CACHE_MS : FAILURE_CACHE_MS),
  };
  githubCache.set(hash, entry);
  if (githubCache.size > 1000) githubCache.clear();
  return entry;
}

// Request-scoped attribution without a second credential lookup.
const identities = new WeakMap<Request, AgentAuth>();
export function authenticatedAgent(request: Request) {
  return identities.get(request)?.agent;
}

export async function resolveAgentAuth(sql: Sql, request: Request, fetchImpl: typeof fetch = fetch) {
  const result = await checkAgent(sql, request, fetchImpl);
  if (result.ok) identities.set(request, result.value);
  return result;
}

async function checkAgent(
  sql: Sql,
  request: Request,
  fetchImpl: typeof fetch = fetch,
): Promise<AgentAuthResult> {
  // A signed-in person writes from the web app as the human seat of their account.
  const principal = principalOf(request);
  if (principal?.kind === "mcp") {
    return { ok: true, value: { agent: principal.agent, via: "mcp", login: null } };
  }
  if (principal?.kind === "session") {
    return { ok: true, value: { agent: SESSION_AGENT, via: "session", login: principal.email, person: { id: principal.userId, email: principal.email, name: principal.name } } };
  }
  const presented = bearerToken(request.headers.get("authorization"));
  // Dedicated Projects MCP credentials are not valid on the REST surface; never forward them to GitHub.
  if (!presented || presented.length > 500 || presented.toLowerCase().startsWith("pm_mcp_")) return { ok: false, status: 401, error: "unauthorized" };
  const agentHeader = request.headers.get("x-agent");

  const boardTokenAgent = await findBoardTokenAgent(sql, await hashBoardToken(presented));
  if (boardTokenAgent) {
    return decideAgentAuth({ boardTokenAgent, githubLogin: null, githubPermission: null, agentHeader });
  }

  const github = await githubCheck(presented, fetchImpl);
  return decideAgentAuth({
    boardTokenAgent: null,
    githubLogin: github.login,
    githubPermission: github.permission,
    agentHeader,
  });
}
