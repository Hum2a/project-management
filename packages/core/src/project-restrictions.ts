import { boardAgentKey } from "./board.ts";

/**
 * Per-project agent write restrictions (PRJ-598, deferred from PRJ-204).
 *
 * Opt-in per project: when no restriction is set or `allowedAgents` is empty,
 * every authenticated agent can write as before. When `allowedAgents` is
 * non-empty, only listed canonical agent keys plus `humza` can mutate
 * tickets/comments in that project. Reads are never gated.
 */

export const PROJECT_RESTRICTION_MANAGERS: ReadonlySet<string> = new Set([
  "humza",
  "muse",
  "grok",
]);

export const PROJECT_RESTRICTION_LIMITS = {
  maxAllowedAgents: 50,
  maxSlugLength: 120,
  recentDenialsLimit: 20,
} as const;

export interface ProjectRestrictionDraft {
  allowedAgents: string[];
}

export type ProjectRestrictionParseResult =
  | { ok: true; value: ProjectRestrictionDraft }
  | { ok: false; status: 400; error: string };

const PROJECT_SLUG_PATTERN = /^[a-z0-9][a-z0-9._:-]{0,119}$/;

/** Normalise a project slug/identifier parameter for restriction lookup/storage. */
export function normalizeProjectRestrictionSlug(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const normalized = raw.trim().toLowerCase();
  if (!normalized || normalized.length > PROJECT_RESTRICTION_LIMITS.maxSlugLength) return null;
  if (!PROJECT_SLUG_PATTERN.test(normalized)) return null;
  return normalized;
}

/** Only humza and the Projects co-maintainers (muse, grok) can manage restrictions via agent auth. */
export function canManageProjectRestrictions(agent: string | null | undefined): boolean {
  const key = boardAgentKey(agent) ?? (typeof agent === "string" ? agent.trim().toLowerCase() : "");
  return PROJECT_RESTRICTION_MANAGERS.has(key);
}

/**
 * Validate and normalise `PUT /api/projects/:slug/restrictions` payload.
 * Accepts `{ allowedAgents: string[] }` — valid agent keys (aliases normalized
 * to canonical lowercase keys), deduped in order. Empty array clears the restriction.
 */
export function parseProjectRestrictionBody(body: unknown): ProjectRestrictionParseResult {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, status: 400, error: "body must be a JSON object" };
  }
  const raw = (body as Record<string, unknown>).allowedAgents;
  if (!Array.isArray(raw)) {
    return { ok: false, status: 400, error: "allowedAgents must be an array of agent keys" };
  }
  if (raw.length > PROJECT_RESTRICTION_LIMITS.maxAllowedAgents) {
    return {
      ok: false,
      status: 400,
      error: `allowedAgents may contain at most ${PROJECT_RESTRICTION_LIMITS.maxAllowedAgents} entries`,
    };
  }
  const allowedAgents: string[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    if (typeof entry !== "string" || !entry.trim()) {
      return { ok: false, status: 400, error: "every allowedAgents entry must be a non-empty agent key" };
    }
    const key = boardAgentKey(entry);
    if (!key) {
      return { ok: false, status: 400, error: `unknown agent key: ${entry.trim()}` };
    }
    if (!seen.has(key)) {
      seen.add(key);
      allowedAgents.push(key);
    }
  }
  return { ok: true, value: { allowedAgents } };
}

/**
 * Check whether an agent may mutate tickets/comments in a project.
 * - `humza` is always allowed.
 * - Empty or null/undefined `allowedAgents` means the project is unrestricted.
 * - Otherwise the agent's canonical lowercase key must be in `allowedAgents`.
 */
export function isAgentAllowedForProject(
  allowedAgents: readonly string[] | null | undefined,
  agent: string,
): boolean {
  const normalizedAgent = boardAgentKey(agent) ?? agent.trim().toLowerCase();
  if (normalizedAgent === "humza") return true;
  if (!allowedAgents || allowedAgents.length === 0) return true;
  if (!normalizedAgent) return false;
  return allowedAgents.some((entry) => {
    const normalizedEntry = boardAgentKey(entry) ?? entry.trim().toLowerCase();
    return normalizedEntry === normalizedAgent;
  });
}
