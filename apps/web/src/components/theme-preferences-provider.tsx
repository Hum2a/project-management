import type { ReactNode } from "react";
import { useEffect } from "react";
import { useTheme } from "next-themes";
import { applyThemePreferences } from "@/lib/theme-preferences";

/** Syncs local accent/density prefs and reapplies accent when light/dark changes. */
export function ThemePreferencesProvider({ children }: { children: ReactNode }) {
  const { resolvedTheme } = useTheme();

  useEffect(() => {
    applyThemePreferences();
  }, [resolvedTheme]);

  return children;
}