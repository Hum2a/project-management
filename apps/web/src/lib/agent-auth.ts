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
] as const;

export const TICKET_STATUSES = [
  { value: "backlog", label: "Backlog" },
  { value: "todo", label: "Todo" },
  { value: "in_progress", label: "In Progress" },
  { value: "in_review", label: "In Review" },
  { value: "done", label: "Done" },
  { value: "cancelled", label: "Cancelled" },
] as const;

const TOKEN_KEY = "pm-agent-token";
const AGENT_KEY = "pm-agent-key";

export function storedAgentToken(): string {
  try {
    return sessionStorage.getItem(TOKEN_KEY) ?? "";
  } catch {
    return "";
  }
}

export function storedAgentKey(): string {
  try {
    return sessionStorage.getItem(AGENT_KEY) ?? "";
  } catch {
    return "";
  }
}

export function storeAgentAuth(token: string, agentKey: string) {
  try {
    if (token) sessionStorage.setItem(TOKEN_KEY, token);
    else sessionStorage.removeItem(TOKEN_KEY);
    if (agentKey) sessionStorage.setItem(AGENT_KEY, agentKey);
    else sessionStorage.removeItem(AGENT_KEY);
  } catch {
    // Session storage unavailable; the token still works for this submit.
  }
}

export function agentWriteHeaders(token: string, agentKey: string): HeadersInit {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (token) headers.authorization = `Bearer ${token}`;
  if (agentKey) headers["x-agent"] = agentKey;
  return headers;
}
