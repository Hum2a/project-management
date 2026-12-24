import type { ReactNode } from "react";
import { useEffect } from "react";
import { useTheme } from "next-themes";
import { COMMAND_RECENT_EVENT } from "@/lib/command-recent";
import { PREFERENCES_EVENT, pullPreferences } from "@/lib/preferences-sync";
import { OVERSEER_NAV_EVENT, applyThemePreferences } from "@/lib/theme-preferences";

/**
 * Syncs local accent/density prefs and reapplies accent when light/dark
 * changes. Also pulls the workspace preferences from /api/preferences once,
 * so a change an agent made via the API shows up here.
 */
export function ThemePreferencesProvider({ children }: { children: ReactNode }) {
  const { resolvedTheme } = useTheme();

  useEffect(() => {
    const onPreferences = () => {
      applyThemePreferences();
      window.dispatchEvent(new Event(OVERSEER_NAV_EVENT));
      window.dispatchEvent(new Event(COMMAND_RECENT_EVENT));
    };
    window.addEventListener(PREFERENCES_EVENT, onPreferences);
    // Private-space rehearsal is outside the account-wide preference API.
    // Its standalone route uses only local appearance settings.
    if (window.location.pathname !== "/settings/spaces") void pullPreferences();
    return () => window.removeEventListener(PREFERENCES_EVENT, onPreferences);
  }, []);

  useEffect(() => {
    applyThemePreferences();
  }, [resolvedTheme]);

  return children;
}