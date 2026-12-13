import type { AgentAttribution, LabelRef } from "./types.ts";

const AGENT_NAME = /^agent:[a-z0-9][a-z0-9_-]*$/i;

/**
 * Loose Linear labels that predate the Agent group.
 * Checked against the live archive on 2026-12-13: 15 issues stored as
 * `mudkip` and 2 as `turtwig`, alongside grok and muse.
 */
export const AGENT_ALIASES: Readonly<Record<string, string>> = {
  mudkip: "grok",
  turtwig: "muse",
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
  "humza",
] as const;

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
