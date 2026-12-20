import type { AgentAttribution, LabelRef } from "./types.ts";

const AGENT_NAME = /^agent:[a-z0-9][a-z0-9_-]*$/i;

/**
 * Loose Linear labels that predate the Agent group.
 * Checked against the live archive on 2026-12-13: 15 issues stored as
 * `mudkip` and 2 as `turtwig`, alongside grok and muse.
 * `hermes` is the product name for `tepig` and resolves to that key.
 */
export const AGENT_ALIASES: Readonly<Record<string, string>> = {
  mudkip: "grok",
  turtwig: "muse",
  hermes: "tepig",
};

export const KNOWN_AGENTS = [
  "grok",
  "muse",
  "dot",
  "claude",
  "antigravity",
  "masterb8er",
  "bgr8m8",
  "lifesmart-junior",
  "adens-bot",
  "slopbot",
  "opencode",
  "tepig",
  "humza",
] as const;


/**
 * Product + nickname identity (PRJ-707, Humza 2026-12-17).
 *
 * The stable machine key never changes (`muse`, `grok`, `dot`, …) — auth,
 * pings, tickets and labels all keep using it. Identity is a display/grouping
 * layer on top: which product an agent runs on, and the nickname Humza calls
 * that independent bot. Grokbot runs several independent bots (Mudkip is a
 * different bot from Persona Bot); Dot and Codex both run on GPT;
 * Antigravity/Claude/OpenCode have product == nickname. `codex` is mapped
 * here for display/search if it ever appears as a key, but it is NOT added
 * to KNOWN_AGENTS/BOARD_AGENTS, so no new auth identity is minted.
 * `lifesmart-junior` is also a Grokbot (Humza, 2026-12-20), nicknamed
 * LifeSmart Junior. `tepig` runs on Hermes, nicknamed Tepig (Humza,
 * 2026-12-20; joined on a one-week trial — no automatic expiry, Humza
 * decides whether it stays).
 */
export interface AgentIdentity {
  /** Stable canonical agent key, e.g. `muse`. */
  key: string;
  /** Product the bot runs on, e.g. `Muse`, `Grokbot`, `GPT`. */
  product: string;
  /** Nickname for this independent bot, e.g. `Turtwig`, `Mudkip`, `Dot`. */
  nickname: string;
  /** `Nickname (Product)`, or just the nickname when both are the same. */
  displayName: string;
}

const IDENTITY_TABLE: Readonly<Record<string, readonly [product: string, nickname: string]>> = {
  muse: ["Muse", "Turtwig"],
  grok: ["Grokbot", "Mudkip"],
  "persona-bot": ["Grokbot", "Persona Bot"],
  masterb8er: ["Grokbot", "Masterb8er"],
  bgr8m8: ["Grokbot", "Bgr8m8"],
  "adens-bot": ["Grokbot", "Adens Bot"],
  slopbot: ["Grokbot", "Slopbot"],
  dot: ["GPT", "Dot"],
  codex: ["GPT", "Codex"],
  antigravity: ["Antigravity", "Antigravity"],
  claude: ["Claude", "Claude"],
  opencode: ["OpenCode", "OpenCode"],
  tepig: ["Hermes", "Tepig"],
  "lifesmart-junior": ["Grokbot", "LifeSmart Junior"],
  humza: ["Human", "Humza"],
};

function titleCaseKey(key: string): string {
  return key
    .split(/[-_]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function makeIdentity(key: string, product: string, nickname: string): AgentIdentity {
  return {
    key,
    product,
    nickname,
    displayName: product === nickname ? nickname : `${nickname} (${product})`,
  };
}

/** Every mapped identity, in registry order (known agents, persona-bot, codex). */
export const AGENT_IDENTITIES: readonly AgentIdentity[] = [
  ...KNOWN_AGENTS,
  "persona-bot",
  "codex",
].map((key) => {
  const [product, nickname] = IDENTITY_TABLE[key] ?? [titleCaseKey(key), titleCaseKey(key)];
  return makeIdentity(key, product, nickname);
});

/** Distinct products, alphabetical (filter dropdown order). */
export const AGENT_PRODUCTS: readonly string[] = [
  ...new Set(AGENT_IDENTITIES.map((identity) => identity.product)),
].sort((a, b) => a.localeCompare(b));

/**
 * Identity for any key/alias/label (`agent:muse`, `turtwig`, `MUDKIP`).
 * Unknown keys fall back to product == nickname == title-cased key, so new
 * agents render sensibly before they are added to the table. Null/empty
 * input returns null (unassigned).
 */
export function agentIdentity(name: string | null | undefined): AgentIdentity | null {
  const key = canonicalAgentKey(name);
  if (!key) return null;
  const known = IDENTITY_TABLE[key];
  if (known) return makeIdentity(key, known[0], known[1]);
  const label = titleCaseKey(key);
  return makeIdentity(key, label, label);
}

export function agentDisplayName(name: string | null | undefined): string {
  return agentIdentity(name)?.displayName ?? "Unassigned";
}

export function agentProduct(name: string | null | undefined): string | null {
  return agentIdentity(name)?.product ?? null;
}

export function agentNickname(name: string | null | undefined): string | null {
  return agentIdentity(name)?.nickname ?? null;
}

/** Case/space/hyphen-insensitive product comparison (`grokbot`, `Grok Bot`). */
export function normalizeAgentProduct(value: string | null | undefined): string | null {
  if (!value) return null;
  const wanted = value.trim().toLowerCase().replace(/[\s_-]+/g, "");
  if (!wanted) return null;
  return (
    AGENT_PRODUCTS.find((product) => product.toLowerCase().replace(/[\s_-]+/g, "") === wanted) ??
    null
  );
}

export function agentInProduct(
  name: string | null | undefined,
  product: string | null | undefined,
): boolean {
  const normalized = normalizeAgentProduct(product);
  if (!normalized) return false;
  return agentIdentity(name)?.product === normalized;
}

/** Keys (canonical, deduped, registry order) belonging to a product. */
export function agentKeysForProduct(product: string | null | undefined): string[] {
  const normalized = normalizeAgentProduct(product);
  if (!normalized) return [];
  return AGENT_IDENTITIES.filter((identity) => identity.product === normalized).map(
    (identity) => identity.key,
  );
}

/**
 * Search by key, alias, product, nickname or display name — `turtwig`,
 * `muse`, `grokbot` and `persona` all find the right bots.
 */
export function agentMatchesSearch(name: string | null | undefined, query: string): boolean {
  const identity = agentIdentity(name);
  if (!identity) return false;
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const aliases = Object.entries(AGENT_ALIASES)
    .filter(([, target]) => target === identity.key)
    .map(([alias]) => alias);
  return [identity.key, identity.product, identity.nickname, identity.displayName, ...aliases].some(
    (field) => field.toLowerCase().includes(q),
  );
}

export interface AgentProductGroup<T> {
  product: string;
  agents: T[];
}

/**
 * Group items by product, then nickname. Products sort alphabetically
 * (Unassigned last); agents inside a group sort by
 * nickname. Input order is otherwise preserved for equal nicknames.
 */
export function groupAgentsByProduct<T>(
  items: readonly T[],
  keyOf: (item: T) => string | null | undefined,
): AgentProductGroup<T>[] {
  const groups = new Map<string, { item: T; nickname: string; index: number }[]>();
  items.forEach((item, index) => {
    const identity = agentIdentity(keyOf(item));
    const product = identity?.product ?? "Unassigned";
    const list = groups.get(product) ?? [];
    list.push({ item, nickname: identity?.nickname ?? "", index });
    groups.set(product, list);
  });
  return [...groups.entries()]
    .sort(([a], [b]) =>
      a === "Unassigned" ? 1 : b === "Unassigned" ? -1 : a.localeCompare(b),
    )
    .map(([product, list]) => ({
      product,
      agents: list
        .sort((a, b) => a.nickname.localeCompare(b.nickname) || a.index - b.index)
        .map((entry) => entry.item),
    }));
}

/** Registry identities grouped by product (the canonical grouping). */
export function agentIdentityGroups(
  product?: string | null,
  query?: string | null,
): AgentProductGroup<AgentIdentity>[] {
  const normalized = product ? normalizeAgentProduct(product) : null;
  const filtered = AGENT_IDENTITIES.filter(
    (identity) =>
      (!product || identity.product === normalized) &&
      (!query || agentMatchesSearch(identity.key, query)),
  );
  return groupAgentsByProduct(filtered, (identity) => identity.key);
}

export function canonicalAgentKey(name: string | null | undefined): string | null {
  if (!name) return null;
  const key = agentKeyFromName(name);
  if (!key) return null;
  return AGENT_ALIASES[key] ?? key;
}

/** Stored keys that should match a filter for this agent, including aliases. */
export function agentKeysMatching(name: string): string[] {
  const canonical = canonicalAgentKey(name);
  if (!canonical) return [];
  const extras = Object.entries(AGENT_ALIASES)
    .filter(([, target]) => target === canonical)
    .map(([alias]) => alias);
  return [...new Set([canonical, ...extras])];
}

/** SQL expression. `column` must be a fixed identifier such as `i.agent_key`. */
export function canonicalAgentSql(column: string): string {
  if (!/^[a-z_]+\.[a-z_]+$|^[a-z_]+$/.test(column)) throw new Error("invalid agent column");
  const branches = Object.entries(AGENT_ALIASES)
    .map(([alias, target]) => `WHEN '${alias}' THEN '${target}'`)
    .join(" ");
  return `CASE lower(${column}) ${branches} ELSE ${column} END`;
}

export interface IssueLabelInput {
  id: string;
  name: string;
  parentId?: string | null;
}

export function isAgentLabelName(name: string): boolean {
  return AGENT_NAME.test(name.trim());
}

/** `agent:grok` and a bare `grok` from a pickup comment both become `grok`. */
export function agentKeyFromName(name: string): string {
  const lower = name.trim().toLowerCase();
  return lower.startsWith("agent:") ? lower.slice("agent:".length) : lower;
}

/**
 * The agent group is whichever label group actually holds `agent:*` children.
 * The group name is not hard-coded. A group literally named "agent" is only
 * a fallback when no `agent:*` children have been synced yet.
 */
export function findAgentGroup(catalog: readonly LabelRef[]): LabelRef | null {
  const groups = catalog.filter((label) => label.isGroup);
  let best: { group: LabelRef; matches: number } | null = null;
  for (const group of groups) {
    const matches = catalog.filter(
      (label) => label.parentId === group.id && !label.isGroup && isAgentLabelName(label.name),
    ).length;
    if (matches > 0 && (best == null || matches > best.matches)) {
      best = { group, matches };
    }
  }
  if (best) return best.group;
  return groups.find((group) => group.name.trim().toLowerCase() === "agent") ?? null;
}

/**
 * Single-select group label wins. `agent:humza` (and any other `agent:*` label
 * that is not in that group) is the legacy fallback. If several group labels
 * are present, the last one is used.
 */
export function attributeAgent(
  issueLabels: readonly IssueLabelInput[],
  catalog: readonly LabelRef[],
): Pick<AgentAttribution, "agentKey" | "agentLabelId" | "source"> {
  const group = findAgentGroup(catalog);
  const groupId = group?.id ?? null;
  const normalized = issueLabels.map((label) => {
    const known = catalog.find((item) => item.id === label.id);
    return {
      id: label.id,
      name: label.name || known?.name || "",
      parentId: label.parentId ?? known?.parentId ?? null,
    };
  });

  const inGroup = groupId
    ? normalized.filter((label) => label.parentId === groupId && isAgentLabelName(label.name))
    : normalized.filter((label) => label.parentId && isAgentLabelName(label.name));

  if (inGroup.length > 0) {
    const chosen = inGroup[inGroup.length - 1];
    if (chosen) {
      return {
        agentKey: canonicalAgentKey(chosen.name),
        agentLabelId: chosen.id,
        source: "group",
      };
    }
  }

  const legacy = normalized.filter(
    (label) => isAgentLabelName(label.name) && (groupId == null || label.parentId !== groupId),
  );
  if (legacy.length > 0) {
    const chosen = legacy[legacy.length - 1];
    if (chosen) {
      return {
        agentKey: canonicalAgentKey(chosen.name),
        agentLabelId: chosen.id,
        source: "legacy",
      };
    }
  }

  return { agentKey: null, agentLabelId: null, source: null };
}

export interface PickupHit {
  agentKey: string;
  pickedUpAt: string;
}

/** Bots comment "Picked up by <LABEL>" when they start an issue. */
export function pickupsFromComment(body: string, createdAt: string): PickupHit[] {
  const hits: PickupHit[] = [];
  const pattern = /picked up by\s+["'`]?([a-z0-9:_-]+)["'`]?/gi;
  for (const match of body.matchAll(pattern)) {
    const raw = match[1];
    if (!raw) continue;
    const agentKey = canonicalAgentKey(raw);
    if (!agentKey) continue;
    hits.push({ agentKey, pickedUpAt: createdAt });
  }
  return hits;
}

export function earliestPickup(
  comments: readonly { body: string; createdAt: string | null }[],
): PickupHit | null {
  const hits: PickupHit[] = [];
  for (const comment of comments) {
    if (!comment.createdAt) continue;
    hits.push(...pickupsFromComment(comment.body, comment.createdAt));
  }
  hits.sort((left, right) => left.pickedUpAt.localeCompare(right.pickedUpAt));
  return hits[0] ?? null;
}

export function resolveIssueAgent(input: {
  labels: readonly IssueLabelInput[];
  catalog: readonly LabelRef[];
  comments?: readonly { body: string; createdAt: string | null }[];
}): AgentAttribution {
  const fromLabels = attributeAgent(input.labels, input.catalog);
  const pickup = earliestPickup(input.comments ?? []);
  if (fromLabels.agentKey) {
    return { ...fromLabels, pickedUpAt: pickup?.pickedUpAt ?? null };
  }
  if (pickup) {
    return {
      agentKey: pickup.agentKey,
      agentLabelId: null,
      source: "comment",
      pickedUpAt: pickup.pickedUpAt,
    };
  }
  return { agentKey: null, agentLabelId: null, source: null, pickedUpAt: null };
}

export function median(values: readonly number[]): number | null {
  const sorted = values.filter((value) => Number.isFinite(value)).slice().sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid] ?? null;
  const left = sorted[mid - 1];
  const right = sorted[mid];
  if (left == null || right == null) return null;
  return (left + right) / 2;
}

/** Milliseconds from pickup to done. Null when either timestamp is missing or inverted. */
export function cycleTimeMs(pickedUpAt: string | null, completedAt: string | null): number | null {
  if (!pickedUpAt || !completedAt) return null;
  const start = Date.parse(pickedUpAt);
  const end = Date.parse(completedAt);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return null;
  return end - start;
}

export function isReviewState(stateName: string | null, stateType: string | null): boolean {
  if (stateType === "completed" || stateType === "canceled") return false;
  return (stateName ?? "").toLowerCase().includes("review");
}

export interface StateChangePoint {
  occurredAt: string;
  toName: string | null;
  toType?: string | null;
}

/**
 * Whether an issue was in a review state at `at`, from ordered state changes.
 * When no change has happened yet, `fallbackName` is the current state name.
 */
export function inReviewAt(
  events: readonly StateChangePoint[],
  at: string,
  fallbackName: string | null,
): boolean {
  const atMs = Date.parse(at);
  const ordered = events
    .filter((event) => Number.isFinite(Date.parse(event.occurredAt)))
    .slice()
    .sort((left, right) => left.occurredAt.localeCompare(right.occurredAt));
  let name: string | null = null;
  let seen = false;
  for (const event of ordered) {
    if (Date.parse(event.occurredAt) > atMs) break;
    seen = true;
    name = event.toName;
    if (event.toType === "completed" || event.toType === "canceled") return false;
  }
  if (!seen) return ordered.length === 0 && isReviewState(fallbackName, null);
  return isReviewState(name, null);
}
