/**
 * Keeps the browser's preference keys in step with `/api/preferences`, so
 * every setting a person changes here an agent can read or change too.
 *
 * localStorage stays the synchronous cache the UI reads from. On load the
 * server copy wins (pullPreferences); every local change is pushed back
 * (pushPreference). A read-only visitor's change stays in this browser only:
 * pushes are skipped until they sign in, rather than failing with 401s.
 */
import { useEffect } from "react";
import type { PreferenceKey, Preferences } from "@pm/core";
import { agentOrAdminHeaders } from "@/lib/api";

export const PREFERENCES_EVENT = "pm-preferences";

type Codec = { storageKey: string; encode: (value: unknown) => string; decode: (raw: string) => unknown };

const json = (storageKey: string): Codec => ({
  storageKey,
  encode: (value) => JSON.stringify(value),
  decode: (raw) => JSON.parse(raw) as unknown,
});
const text = (storageKey: string): Codec => ({ storageKey, encode: (value) => String(value), decode: (raw) => raw });
const flag = (storageKey: string): Codec => ({
  storageKey,
  encode: (value) => (value ? "1" : "0"),
  decode: (raw) => raw !== "0",
});

/** Server preference key ↔ the localStorage key the UI already reads. */
export const PREFERENCE_STORAGE: Record<PreferenceKey, Codec> = {
  projectFavourites: json("pm-project-favourites"),
  issueColumns: json("pm-issue-columns"),
  overviewLayout: json("pm-overview-layout"),
  density: text("pm-density"),
  accent: text("pm-accent"),
  pageEffects: flag("pm-page-effects"),
  colorblindCharts: { ...flag("pm-colorblind-charts"), decode: (raw) => raw === "1" },
  overseerNav: flag("pm-overseer-nav"),
  commandRecent: json("pm-command-recent"),
};

/** Write server preferences into localStorage; keys the server lacks are left alone. */
export function applyServerPreferences(preferences: Preferences, storage: Pick<Storage, "setItem">): PreferenceKey[] {
  const changed: PreferenceKey[] = [];
  for (const [key, value] of Object.entries(preferences) as [PreferenceKey, unknown][]) {
    const codec = PREFERENCE_STORAGE[key];
    if (!codec || value === undefined) continue;
    const stored = key === "commandRecent" && Array.isArray(value)
      ? value.map((item: { group: string; path: string }) => ({ ...item, id: `${item.group}:${item.path}` }))
      : value;
    storage.setItem(codec.storageKey, codec.encode(stored));
    changed.push(key);
  }
  return changed;
}

/** Read the server copy once and notify mounted views. */
export async function pullPreferences(): Promise<void> {
  try {
    const response = await fetch("/api/preferences", { headers: { accept: "application/json" } });
    if (!response.ok) return;
    const body = (await response.json()) as { preferences?: Preferences };
    if (!body.preferences) return;
    const changed = applyServerPreferences(body.preferences, localStorage);
    if (changed.length > 0) window.dispatchEvent(new CustomEvent(PREFERENCES_EVENT, { detail: changed }));
  } catch {
    // Offline or storage unavailable: the local copy keeps working.
  }
}

/** Re-read local state when server preferences arrive (e.g. an agent changed them). */
export function usePreferenceRefresh(key: PreferenceKey, reload: () => void): void {
  useEffect(() => {
    const onChange = (event: Event) => {
      const keys = (event as CustomEvent<PreferenceKey[]>).detail;
      if (!Array.isArray(keys) || keys.includes(key)) reload();
    };
    window.addEventListener(PREFERENCES_EVENT, onChange);
    return () => window.removeEventListener(PREFERENCES_EVENT, onChange);
    // reload is a state setter wrapper; re-binding on every render is unnecessary.
    // Deliberately partial deps (see Biome useExhaustiveDependencies warning): re-running on every identity change would loop/refetch.
  }, [key]);
}

/** Save one preference for this workspace (null resets it). Fire-and-forget. */
export function pushPreference<K extends PreferenceKey>(key: K, value: Preferences[K] | null): void {
  if (typeof fetch === "undefined") return;
  const headers = agentOrAdminHeaders() as Record<string, string>;
  if (!headers.authorization) return;
  const body = key === "commandRecent" && Array.isArray(value)
    ? (value as { label: string; path: string; group: string }[]).map(({ label, path, group }) => ({ label, path, group }))
    : value;
  void fetch("/api/preferences", {
    method: "PATCH",
    headers,
    body: JSON.stringify({ [key]: body }),
  }).catch(() => undefined);
}
