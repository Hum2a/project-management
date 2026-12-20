import {
  agentDisplayName,
  agentIdentity,
  agentMatchesSearch,
  groupAgentsByProduct,
  type AgentIdentity,
  type AgentProductGroup,
} from "@pm/core";

export { agentMatchesSearch, groupAgentsByProduct };
export type { AgentIdentity, AgentProductGroup };

const KNOWN: Record<string, string> = {
  grok: "oklch(0.72 0.14 255)",
  muse: "oklch(0.74 0.14 320)",
  dot: "oklch(0.78 0.14 85)",
  claude: "oklch(0.74 0.12 55)",
  antigravity: "oklch(0.7 0.14 200)",
  masterb8er: "oklch(0.7 0.16 25)",
  bgr8m8: "oklch(0.68 0.14 145)",
  "lifesmart-junior": "oklch(0.72 0.12 165)",
  "adens-bot": "oklch(0.7 0.13 290)",
  slopbot: "oklch(0.68 0.1 30)",
  opencode: "oklch(0.74 0.1 220)",
  tepig: "oklch(0.72 0.16 40)",
  humza: "oklch(0.7 0.08 260)",
  "persona-bot": "oklch(0.72 0.15 350)",
};

/**
 * Display label everywhere an agent is named: `Nickname (Product)`
 * (e.g. `Turtwig (Muse)`, `Mudkip (Grokbot)`), or just the nickname when
 * product == nickname (`Claude`). The stable key is unchanged underneath.
 */
export function agentLabel(key: string | null | undefined): string {
  return agentDisplayName(key);
}

export function agentNicknameLabel(key: string | null | undefined): string {
  return agentIdentity(key)?.nickname ?? "Unassigned";
}

export function agentProductLabel(key: string | null | undefined): string | null {
  return agentIdentity(key)?.product ?? null;
}

export function agentColor(key: string | null | undefined): string {
  const name = (agentIdentity(key)?.key ?? "").toLowerCase();
  const known = KNOWN[name];
  if (known) return known;
  let hash = 0;
  for (const char of name) hash = (hash * 33 + char.charCodeAt(0)) % 360;
  return `oklch(0.72 0.12 ${hash})`;
}

export function agentInitials(key: string | null | undefined): string {
  return agentNicknameLabel(key).slice(0, 2).toUpperCase();
}

/** `<optgroup>`-ready options: product headings, nickname labels, key values. */
export function groupedAgentOptions(
  keys: readonly string[],
): { product: string; options: { value: string; label: string }[] }[] {
  return groupAgentsByProduct([...new Set(keys)], (key) => key).map((group) => ({
    product: group.product,
    options: group.agents.map((key) => ({ value: key, label: agentLabel(key) })),
  }));
}
