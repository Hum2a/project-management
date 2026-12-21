/** Calendar, series, campaigns and templates on the web (PRJ-1842). Planning is never approval. */
export type CalendarKind = "due" | "planned" | "posted" | "series_due";
export interface CalendarEntry { date: string; at: string | null; kind: CalendarKind; itemId: string | null; title: string; platformAccount: string | null; stage: string | null; series: string | null; url: string | null }
export interface ContentCalendar { from: string; to: string; entries: CalendarEntry[] }
export interface Series { id: string; name: string; description: string | null; cadenceDays: number | null; defaultType: string | null; defaultTargets: string[]; owner: string | null; itemCount: number; publishedCount: number; lastPostedAt: string | null; nextDueOn: string | null; overdue: boolean; daysLate: number; archivedAt: string | null }
export interface Progress { total: number; done: number; blocked: number; percent: number; byStage: { stage: string; label: string; count: number }[] }
export interface Campaign { id: string; name: string; goal: string | null; startsOn: string | null; endsOn: string | null; owner: string | null; progress: Progress; archivedAt: string | null }
export interface CampaignDetail { campaign: Campaign; items: { id: string; title: string; type: string; stage: string; dueAt: string | null; posts: { platformAccount: string; postUrl: string; postedAt: string | null }[] }[] }
export interface Template { id: string; name: string; type: string; summary: string | null; series: string | null; tags: string[]; targets: string[]; captions: Record<string, { text: string; hashtags: string[] }>; archivedAt: string | null }

export const KIND_LABEL: Record<CalendarKind, string> = { due: "Due", planned: "Planned to post", posted: "Posted", series_due: "Series due" };
export const KIND_TONE: Record<CalendarKind, string> = {
  due: "bg-sky-500/15 text-sky-700 dark:text-sky-300", planned: "bg-violet-500/15 text-violet-700 dark:text-violet-300",
  posted: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300", series_due: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
};

/** The first and last day of the month holding `month` (YYYY-MM), and its neighbours. */
export function monthRange(month: string): { from: string; to: string; prev: string; next: string; label: string } {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const first = new Date(Date.UTC(y, m - 1, 1));
  const last = new Date(Date.UTC(y, m, 0));
  const shift = (n: number) => new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
  return { from: first.toISOString().slice(0, 10), to: last.toISOString().slice(0, 10), prev: shift(-1), next: shift(1),
    label: first.toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }) };
}

export function thisMonth(now = new Date()): string {
  return now.toISOString().slice(0, 7);
}

/** Entries grouped by day, in order. */
export function byDay(entries: CalendarEntry[]): { date: string; label: string; entries: CalendarEntry[] }[] {
  const groups = new Map<string, CalendarEntry[]>();
  for (const e of entries) groups.set(e.date, [...(groups.get(e.date) ?? []), e]);
  return [...groups.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([date, list]) => ({
    date, label: new Date(`${date}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }), entries: list,
  }));
}

export function cadenceLine(s: Pick<Series, "cadenceDays" | "nextDueOn" | "overdue" | "daysLate">): string {
  if (!s.cadenceDays) return "No regular schedule";
  const every = s.cadenceDays === 1 ? "Every day" : s.cadenceDays === 7 ? "Every week" : `Every ${s.cadenceDays} days`;
  if (s.overdue) return `${every} · ${s.daysLate} ${s.daysLate === 1 ? "day" : "days"} late`;
  return s.nextDueOn ? `${every} · next due ${new Date(`${s.nextDueOn}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" })}` : every;
}
