import { pushPreference } from "@/lib/preferences-sync";

export type Density = "comfortable" | "compact";
export type AccentId = "violet" | "blue" | "teal" | "rose" | "amber";

export const DENSITY_KEY = "pm-density";
export const ACCENT_KEY = "pm-accent";
export const PAGE_EFFECTS_KEY = "pm-page-effects";
export const COLORBLIND_CHARTS_KEY = "pm-colorblind-charts";
export const OVERSEER_NAV_KEY = "pm-overseer-nav";
export const OVERSEER_NAV_EVENT = "pm-overseer-nav";

export function readDensity(): Density {
  try {
    const value = localStorage.getItem(DENSITY_KEY);
    return value === "compact" ? "compact" : "comfortable";
  } catch {
    return "comfortable";
  }
}

export function readAccent(): AccentId {
  try {
    const value = localStorage.getItem(ACCENT_KEY);
    if (value === "blue" || value === "teal" || value === "rose" || value === "amber" || value === "violet") {
      return value;
    }
  } catch {
    /* ignore */
  }
  return "violet";
}

export function readColorblindCharts(): boolean {
  try {
    return localStorage.getItem(COLORBLIND_CHARTS_KEY) === "1";
  } catch {
    return false;
  }
}

export function readPageEffectsEnabled(): boolean {
  try {
    return localStorage.getItem(PAGE_EFFECTS_KEY) !== "0";
  } catch {
    return true;
  }
}

export function readOverseerNav(): boolean {
  try {
    return localStorage.getItem(OVERSEER_NAV_KEY) !== "0";
  } catch {
    return true;
  }
}

export function applyThemePreferences(prefs?: {
  density?: Density;
  accent?: AccentId;
  pageEffects?: boolean;
  colorblindCharts?: boolean;
  overseerNav?: boolean;
}) {
  const density = prefs?.density ?? readDensity();
  const accent = prefs?.accent ?? readAccent();
  const pageEffects = prefs?.pageEffects ?? readPageEffectsEnabled();
  const colorblindCharts = prefs?.colorblindCharts ?? readColorblindCharts();
  const overseerNav = prefs?.overseerNav ?? readOverseerNav();
  const root = document.documentElement;
  root.dataset.density = density;
  root.dataset.accent = accent;
  root.dataset.pageEffects = pageEffects ? "on" : "off";
  root.dataset.colorblindCharts = colorblindCharts ? "on" : "off";
  root.dataset.overseerNav = overseerNav ? "on" : "off";
}

export function setDensity(density: Density) {
  localStorage.setItem(DENSITY_KEY, density);
  applyThemePreferences({ density });
  pushPreference("density", density);
}

export function setAccent(accent: AccentId) {
  localStorage.setItem(ACCENT_KEY, accent);
  applyThemePreferences({ accent });
  pushPreference("accent", accent);
}

export function setPageEffectsEnabled(enabled: boolean) {
  localStorage.setItem(PAGE_EFFECTS_KEY, enabled ? "1" : "0");
  applyThemePreferences({ pageEffects: enabled });
  pushPreference("pageEffects", enabled);
}

export function setColorblindCharts(enabled: boolean) {
  localStorage.setItem(COLORBLIND_CHARTS_KEY, enabled ? "1" : "0");
  applyThemePreferences({ colorblindCharts: enabled });
  pushPreference("colorblindCharts", enabled);
}

export function setOverseerNav(enabled: boolean) {
  localStorage.setItem(OVERSEER_NAV_KEY, enabled ? "1" : "0");
  applyThemePreferences({ overseerNav: enabled });
  pushPreference("overseerNav", enabled);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(OVERSEER_NAV_EVENT));
  }
}

export const ACCENT_OPTIONS: { id: AccentId; label: string; hue: number }[] = [
  { id: "violet", label: "Violet", hue: 265 },
  { id: "blue", label: "Blue", hue: 245 },
  { id: "teal", label: "Teal", hue: 175 },
  { id: "rose", label: "Rose", hue: 15 },
  { id: "amber", label: "Amber", hue: 75 },
];