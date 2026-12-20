import { boardAgentKey } from "./board.ts";

/**
 * GitHub sign-in for agent writes.
 *
 * A write can authenticate two ways:
 * - a per-agent board token (agent is taken from the token), or
 * - a GitHub token whose user has write access to Hum2a/project-management,
 *   with the agent stated in the `X-Agent` header.
 *
 * The worker does the GitHub API calls and caching; this module is the pure
 * decision logic so it can be unit tested without a network.
 */

export const GITHUB_AUTH_REPO = "Hum2a/project-management";

/** Collaborator permissions that may write. `read`/`triage`/`none` may not. */
const WRITE_PERMISSIONS = new Set(["admin", "maintain", "write", "push"]);

export function githubPermissionAllowsWrite(permission: string | null | undefined): boolean {
  if (!permission) return false;
  return WRITE_PERMISSIONS.has(permission.trim().toLowerCase());
}

export type AgentAuthVia = "board-token" | "github" | "import" | "session" | "mcp";

export interface AgentAuth {
  agent: string;
  via: AgentAuthVia;
  /** GitHub login when `via` is `github`, otherwise null. */
  login: string | null;
  /** The signed-in person when `via` is `session` (PRJ-771); agent seat stays `humza` for routing. */
  person?: { id: string; email: string; name: string } | null;
}

export type AgentAuthResult =
  | { ok: true; value: AgentAuth }
  | { ok: false; status: 400 | 401 | 403; error: string };

/**
 * Decide a write's agent from what the worker verified.
 * `boardTokenAgent` is set when the bearer token matched a board token.
 * Otherwise the GitHub fields describe the token's user and repo permission,
 * and `agentHeader` is the raw `X-Agent` header.
 */
export function decideAgentAuth(input: {
  boardTokenAgent: string | null;
  githubLogin: string | null;
  githubPermission: string | null;
  agentHeader: string | null;
}): AgentAuthResult {
  const headerRaw = input.agentHeader?.trim() ?? "";
  if (input.boardTokenAgent) {
    const agent = boardAgentKey(input.boardTokenAgent);
    if (!agent) return { ok: false, status: 401, error: "unauthorized" };
    if (headerRaw) {
      const stated = boardAgentKey(headerRaw);
      if (!stated) return { ok: false, status: 400, error: "unknown agent" };
      if (stated !== agent) return { ok: false, status: 403, error: "token cannot act as another agent" };
    }
    return { ok: true, value: { agent, via: "board-token", login: null } };
  }

  if (!input.githubLogin) return { ok: false, status: 401, error: "unauthorized" };
  if (!githubPermissionAllowsWrite(input.githubPermission)) {
    return { ok: false, status: 403, error: `github user ${input.githubLogin} does not have write access to ${GITHUB_AUTH_REPO}` };
  }
  if (!headerRaw) return { ok: false, status: 400, error: "X-Agent header is required with a github token" };
  const agent = boardAgentKey(headerRaw);
  if (!agent) return { ok: false, status: 400, error: "unknown agent" };
  return { ok: true, value: { agent, via: "github", login: input.githubLogin } };
}
