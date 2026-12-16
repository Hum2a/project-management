import { pushPreference } from "@/lib/preferences-sync";

export type OverviewCardId =
  | "stats-primary"
  | "stats-mini"
  | "weekly-chart"
  | "data-quality"
  | "live-activity"
  | "by-source"
  | "orphans"
  | "empty-hint";

const KEY = "pm-overview-layout";

const DEFAULT_ORDER: OverviewCardId[] = ["empty-hint", "live-activity", "stats-primary", "stats-mini", "by-source", "weekly-chart", "orphans", "data-quality"];

const DEFAULT_VISIBLE: Record<OverviewCardId, boolean> = {
  "empty-hint": true,
  "stats-primary": true,
  "stats-mini": true,
  "weekly-chart": true,
  "data-quality": true,
  "live-activity": true,
  "by-source": true,
  orphans: true,
};

export const OVERVIEW_CARD_LABELS: Record<OverviewCardId, string> = {
  "empty-hint": "Empty state hint",
  "stats-primary": "Primary stats",
  "stats-mini": "Mini metrics",
  "weekly-chart": "Weekly chart",
  "data-quality": "Data quality",
  "live-activity": "Live activity",
  "by-source": "Source breakdown",
  orphans: "Unlinked tickets and pull requests",
};

export interface OverviewLayout {
  order: OverviewCardId[];
  visible: Record<OverviewCardId, boolean>;
}

export function defaultOverviewLayout(): OverviewLayout {
  return { order: [...DEFAULT_ORDER], visible: { ...DEFAULT_VISIBLE } };
}

export function readOverviewLayout(): OverviewLayout {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "null") as OverviewLayout | null;
    if (!raw?.order || !raw.visible) return defaultOverviewLayout();
    const order = raw.order.filter((id): id is OverviewCardId => id in OVERVIEW_CARD_LABELS);
    const visible = { ...DEFAULT_VISIBLE, ...raw.visible };
    for (const id of DEFAULT_ORDER) {
      if (!order.includes(id)) order.push(id);
    }
    return { order, visible };
  } catch {
    return defaultOverviewLayout();
  }
}

export function saveOverviewLayout(layout: OverviewLayout) {
  localStorage.setItem(KEY, JSON.stringify(layout));
  pushPreference("overviewLayout", layout);
}

export function resetOverviewLayout() {
  localStorage.removeItem(KEY);
  pushPreference("overviewLayout", null);
}