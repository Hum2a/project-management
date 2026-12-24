/** Browser-side agent write auth: board token or GitHub token + X-Agent. */

export const TICKET_AGENTS = [
  "grok",
  "muse",
  "dot",
  "claude",
  "antigravity",
  "masterb8er",
  "bgr8m8",
  "adens-bot",
  "slopbot",
  "lifesmart-junior",
  "persona-bot",
  "humza",
  "opencode",
  "tepig",
] as const;

export const TICKET_STATUSES = [
  { value: "backlog", label: "Backlog" },
  { value: "todo", label: "Todo" },
  { value: "in_progress", label: "In Progress" },
  { value: "in_review", label: "In Review" },
  { value: "done", label: "Done" },
  { value: "cancelled", label: "Cancelled" },
] as const;

export const TICKET_PRIORITIES = [
  { value: "0", label: "None" },
  { value: "1", label: "Urgent" },
  { value: "2", label: "High" },
  { value: "3", label: "Medium" },
  { value: "4", label: "Low" },
] as const;

const TOKEN_KEY = "pm-agent-token";
const AGENT_KEY = "pm-agent-key";
const REMEMBER_KEY = "pm-agent-remember";

/** The agent seat a signed-in person writes as (matches the Worker). */
export const SESSION_AGENT = "humza";

export interface WriteIdentity {
  agent: string | null;
  login: string | null;
  via: string | null;
  admin: boolean;
}

/**
 * Identity for a signed-in account session: the Worker attributes writes to
 * the human seat (`humza`) inside the selected account, with the person's
 * email as login. No agent token is minted, copied or exposed.
 */
export function writeIdentityForSession(session: {
  user: { email: string };
  account: { role: string };
}): WriteIdentity {
  return {
    agent: SESSION_AGENT,
    login: session.user.email,
    via: "session",
    admin: false,
  };
}

function read(storage: "session" | "local", key: string): string {
  try {
    return (storage === "session" ? sessionStorage : localStorage).getItem(key) ?? "";
  } catch {
    return "";
  }
}

export function rememberedOnDevice(): boolean {
  return read("local", REMEMBER_KEY) === "1" && Boolean(read("local", TOKEN_KEY));
}

export function storedAgentToken(): string {
  return read("session", TOKEN_KEY) || read("local", TOKEN_KEY);
}

export function storedAgentKey(): string {
  return read("session", AGENT_KEY) || read("local", AGENT_KEY);
}

/**
 * Store write credentials. Default is this tab only (sessionStorage).
 * `remember` is an explicit opt-in that also persists to localStorage so
 * future tabs on this device stay signed in; signing out clears both.
 */
export function storeAgentAuth(token: string, agentKey: string, remember = rememberedOnDevice()) {
  try {
    if (token) sessionStorage.setItem(TOKEN_KEY, token);
    else sessionStorage.removeItem(TOKEN_KEY);
    if (agentKey) sessionStorage.setItem(AGENT_KEY, agentKey);
    else sessionStorage.removeItem(AGENT_KEY);
    if (remember && token) {
      localStorage.setItem(TOKEN_KEY, token);
      if (agentKey) localStorage.setItem(AGENT_KEY, agentKey);
      else localStorage.removeItem(AGENT_KEY);
      localStorage.setItem(REMEMBER_KEY, "1");
    } else {
      localStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(AGENT_KEY);
      localStorage.removeItem(REMEMBER_KEY);
    }
  } catch {
    // Storage unavailable; the token still works for this submit.
  }
}

export function clearAgentAuth() {
  storeAgentAuth("", "", false);
}

export function agentWriteHeaders(token: string, agentKey: string): HeadersInit {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (token) headers.authorization = `Bearer ${token}`;
  if (agentKey) headers["x-agent"] = agentKey;
  return headers;
}

/** Parse a GET /api/whoami body; null when it does not authenticate. */
export function parseWhoami(body: unknown): WriteIdentity | null {
  if (!body || typeof body !== "object") return null;
  const row = body as Record<string, unknown>;
  if (row.authenticated !== true) return null;
  const agent = typeof row.agent === "string" && row.agent ? row.agent : null;
  const admin = row.admin === true;
  if (!agent && !admin) return null;
  return {
    agent,
    login: typeof row.login === "string" ? row.login : null,
    via: typeof row.via === "string" ? row.via : null,
    admin,
  };
}

export function writeAuthError(status: number | null, fallback?: string): string {
  if (status === 401 || status === 403) {
    return "Your sign-in or token was not accepted for that write. Sign in again, or check the account permissions for this action.";
  }
  return fallback ?? "Request failed. Check your connection and try again.";
}
