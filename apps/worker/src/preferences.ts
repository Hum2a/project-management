import { PREFERENCE_DEFAULTS, preferencesFromRows, toggleFavourite, type Preferences, type PreferencesPatch } from "@pm/core";
import type { Sql } from "./db.ts";

export interface PreferencesResponse {
  preferences: Preferences;
  defaults: typeof PREFERENCE_DEFAULTS;
}

export async function readPreferences(sql: Sql): Promise<PreferencesResponse> {
  const rows = await sql`SELECT key, value FROM preferences`;
  return { preferences: preferencesFromRows(rows as { key: unknown; value: unknown }[]), defaults: PREFERENCE_DEFAULTS };
}

/** Apply a validated patch: a value upserts the key, null deletes it (back to the default). */
export async function patchPreferences(sql: Sql, patch: PreferencesPatch): Promise<PreferencesResponse> {
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) {
      await sql`DELETE FROM preferences WHERE key = ${key}`;
    } else {
      await sql`INSERT INTO preferences (key, value, updated_at) VALUES (${key}, ${JSON.stringify(value)}::jsonb, now())
        ON CONFLICT (account_id, key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`;
    }
  }
  return readPreferences(sql);
}

/** Pin or unpin one project in the shared favourites list. */
export async function setProjectFavourite(sql: Sql, projectId: string, favourite: boolean) {
  const exists = await sql`SELECT id FROM projects WHERE id = ${projectId} OR slug = ${projectId} LIMIT 1`;
  const id = exists[0]?.id;
  if (typeof id !== "string") return null;
  const current = (await readPreferences(sql)).preferences.projectFavourites;
  const next = toggleFavourite(current, id, favourite);
  await patchPreferences(sql, { projectFavourites: next });
  return { projectId: id, favourite, projectFavourites: next };
}
