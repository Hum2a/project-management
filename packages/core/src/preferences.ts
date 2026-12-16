/**
 * Workspace preferences: the settings the web app used to keep only in
 * localStorage (project favourites, issue columns, overview layout,
 * appearance, command recents). Stored server-side so an agent can read and
 * change every one of them through `GET/PATCH /api/preferences`.
 *
 * The workspace has one shared set, like saved views and notification rules.
 */

export const DENSITIES = ["comfortable", "compact"] as const;
export const ACCENTS = ["violet", "blue", "teal", "rose", "amber"] as const;
export const ISSUE_COLUMNS = ["identifier", "title", "state", "agent", "project", "priority", "estimate", "created", "updated", "completed", "cycle"] as const;
export const OVERVIEW_CARDS = [
  "empty-hint",
  "live-activity",
  "stats-primary",
  "stats-mini",
  "by-source",
  "weekly-chart",
  "orphans",
  "data-quality",
] as const;

export interface OverviewLayoutPreference {
  order: string[];
  visible: Record<string, boolean>;
}

export interface CommandRecentPreference {
  label: string;
  path: string;
  group: string;
}

export interface Preferences {
  projectFavourites?: string[];
  issueColumns?: string[];
  overviewLayout?: OverviewLayoutPreference;
  density?: (typeof DENSITIES)[number];
  accent?: (typeof ACCENTS)[number];
  pageEffects?: boolean;
  colorblindCharts?: boolean;
  overseerNav?: boolean;
  commandRecent?: CommandRecentPreference[];
}

export type PreferenceKey = keyof Preferences;

export const PREFERENCE_KEYS: readonly PreferenceKey[] = [
  "projectFavourites",
  "issueColumns",
  "overviewLayout",
  "density",
  "accent",
  "pageEffects",
  "colorblindCharts",
  "overseerNav",
  "commandRecent",
];

/** Defaults the web app uses when a key was never set. */
export const PREFERENCE_DEFAULTS: Required<Pick<Preferences, "density" | "accent" | "pageEffects" | "colorblindCharts" | "overseerNav">> & {
  projectFavourites: string[];
  commandRecent: CommandRecentPreference[];
} = {
  projectFavourites: [],
  density: "comfortable",
  accent: "violet",
  pageEffects: true,
  colorblindCharts: false,
  overseerNav: true,
  commandRecent: [],
};

/** A patch: a value sets the key, `null` resets it to the default. */
export type PreferencesPatch = { [K in PreferenceKey]?: Preferences[K] | null };

type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

const SAFE_TEXT = /^[^\u0000-\u001f]*$/;

function stringList(value: unknown, key: string, max: number, maxLength: number, allowed?: readonly string[]): Parsed<string[]> {
  if (!Array.isArray(value)) return { ok: false, error: `${key} must be an array of strings` };
  if (value.length > max) return { ok: false, error: `${key} allows at most ${max} entries` };
  const out: string[] = [];
  for (const entry of value) {
    if (typeof entry !== "string" || !entry.trim() || entry.length > maxLength || !SAFE_TEXT.test(entry)) {
      return { ok: false, error: `${key} entries must be non-empty strings of at most ${maxLength} characters` };
    }
    const trimmed = entry.trim();
    if (allowed && !allowed.includes(trimmed)) return { ok: false, error: `${key} entry "${trimmed}" is not one of ${allowed.join(", ")}` };
    if (!out.includes(trimmed)) out.push(trimmed);
  }
  return { ok: true, value: out };
}

function oneOf<T extends string>(value: unknown, key: string, allowed: readonly T[]): Parsed<T> {
  return typeof value === "string" && (allowed as readonly string[]).includes(value)
    ? { ok: true, value: value as T }
    : { ok: false, error: `${key} must be one of ${allowed.join(", ")}` };
}

function bool(value: unknown, key: string): Parsed<boolean> {
  return typeof value === "boolean" ? { ok: true, value } : { ok: false, error: `${key} must be true or false` };
}

function overviewLayout(value: unknown): Parsed<OverviewLayoutPreference> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { ok: false, error: "overviewLayout must be an object with order and visible" };
  }
  const record = value as Record<string, unknown>;
  const order = stringList(record.order ?? [], "overviewLayout.order", OVERVIEW_CARDS.length, 40, OVERVIEW_CARDS);
  if (!order.ok) return order;
  const visibleRaw = record.visible ?? {};
  if (!visibleRaw || typeof visibleRaw !== "object" || Array.isArray(visibleRaw)) {
    return { ok: false, error: "overviewLayout.visible must be an object of card id to boolean" };
  }
  const visible: Record<string, boolean> = {};
  for (const [card, shown] of Object.entries(visibleRaw as Record<string, unknown>)) {
    if (!(OVERVIEW_CARDS as readonly string[]).includes(card)) {
      return { ok: false, error: `overviewLayout.visible key "${card}" is not one of ${OVERVIEW_CARDS.join(", ")}` };
    }
    if (typeof shown !== "boolean") return { ok: false, error: `overviewLayout.visible.${card} must be true or false` };
    visible[card] = shown;
  }
  return { ok: true, value: { order: order.value, visible } };
}

function commandRecent(value: unknown): Parsed<CommandRecentPreference[]> {
  if (!Array.isArray(value)) return { ok: false, error: "commandRecent must be an array" };
  if (value.length > 8) return { ok: false, error: "commandRecent allows at most 8 entries" };
  const out: CommandRecentPreference[] = [];
  for (const entry of value) {
    const row = (entry ?? {}) as Record<string, unknown>;
    const fields = ["label", "path", "group"] as const;
    for (const field of fields) {
      const text = row[field];
      if (typeof text !== "string" || !text || text.length > 300 || !SAFE_TEXT.test(text)) {
        return { ok: false, error: `commandRecent entries need label, path and group strings (at most 300 characters)` };
      }
    }
    if (!(row.path as string).startsWith("/")) return { ok: false, error: "commandRecent paths must start with /" };
    out.push({ label: row.label as string, path: row.path as string, group: row.group as string });
  }
  return { ok: true, value: out };
}

/** Validate a PATCH body. Unknown keys are rejected so typos never silently vanish. */
export function parsePreferencesPatch(body: Record<string, unknown>): Parsed<PreferencesPatch> {
  const patch: PreferencesPatch = {};
  for (const [key, value] of Object.entries(body)) {
    if (!(PREFERENCE_KEYS as readonly string[]).includes(key)) {
      return { ok: false, error: `unknown preference "${key}"; valid keys: ${PREFERENCE_KEYS.join(", ")}` };
    }
    const name = key as PreferenceKey;
    if (value === null) {
      patch[name] = null;
      continue;
    }
    let parsed: Parsed<unknown>;
    switch (name) {
      case "projectFavourites":
        parsed = stringList(value, name, 200, 200);
        break;
      case "issueColumns":
        parsed = stringList(value, name, ISSUE_COLUMNS.length, 40, ISSUE_COLUMNS);
        if (parsed.ok && (parsed.value as string[]).length === 0) parsed = { ok: false, error: "issueColumns needs at least one column" };
        break;
      case "overviewLayout":
        parsed = overviewLayout(value);
        break;
      case "density":
        parsed = oneOf(value, name, DENSITIES);
        break;
      case "accent":
        parsed = oneOf(value, name, ACCENTS);
        break;
      case "pageEffects":
      case "colorblindCharts":
      case "overseerNav":
        parsed = bool(value, name);
        break;
      case "commandRecent":
        parsed = commandRecent(value);
        break;
    }
    if (!parsed.ok) return parsed;
    (patch as Record<string, unknown>)[name] = parsed.value;
  }
  if (Object.keys(patch).length === 0) return { ok: false, error: `nothing to update; valid keys: ${PREFERENCE_KEYS.join(", ")}` };
  return { ok: true, value: patch };
}

/** Rows from storage, filtered to known keys; anything stale or invalid is dropped. */
export function preferencesFromRows(rows: readonly { key: unknown; value: unknown }[]): Preferences {
  const out: Preferences = {};
  for (const row of rows) {
    if (typeof row.key !== "string") continue;
    const parsed = parsePreferencesPatch({ [row.key]: row.value });
    if (parsed.ok) Object.assign(out, parsed.value);
  }
  return out;
}

/** Add or remove one project id from the favourites list. */
export function toggleFavourite(current: readonly string[] | undefined, id: string, favourite: boolean): string[] {
  const rest = (current ?? []).filter((entry) => entry !== id);
  return favourite ? [...rest, id] : rest;
}
