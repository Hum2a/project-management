/** Analytics on the web (PRJ-1847): numbers typed in by hand from each platform's own dashboard. */
export const METRIC_INPUTS = [
  { key: "views", label: "Views" }, { key: "likes", label: "Likes" }, { key: "comments", label: "Comments" },
  { key: "shares", label: "Shares" }, { key: "saves", label: "Saves" }, { key: "followersGained", label: "Followers gained" },
] as const;
export type MetricKey = (typeof METRIC_INPUTS)[number]["key"] | "watchSeconds";
export type Metrics = Record<MetricKey, number | null>;
export interface Snapshot extends Metrics { itemId: string; platformAccount: string; capturedOn: string; note: string | null; engagementRate: number | null }
export interface Totals extends Metrics { posts: number; engagementRate: number | null }
export interface PostRow { itemId: string; title: string; type: string; series: string | null; platformAccount: string; platform: string; postUrl: string; postedAt: string | null }
export interface Analytics { from: string; to: string; posts: number; measured: number; totals: Totals; byPlatform: { label: string; totals: Totals }[]; bySeries: { label: string; totals: Totals }[]; byType: { label: string; totals: Totals }[]; top: (PostRow & { latest: Snapshot | null })[]; needsNumbers: PostRow[] }

export const RANGES = [{ days: 30, label: "Last 30 days" }, { days: 90, label: "Last 90 days" }, { days: 365, label: "Last year" }] as const;

export function rangeFor(days: number, now = new Date()): { from: string; to: string } {
  const to = now.toISOString().slice(0, 10);
  const from = new Date(Date.parse(`${to}T00:00:00Z`) - (days - 1) * 86_400_000).toISOString().slice(0, 10);
  return { from, to };
}

/** 1234 → "1.2K", 2500000 → "2.5M"; null shows a dash, so a missing number never looks like zero. */
export function compact(n: number | null): string {
  if (n == null) return "—";
  if (n < 1000) return String(n);
  if (n < 1_000_000) return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0).replace(/\.0$/, "")}K`;
  return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
}

export function rate(r: number | null): string {
  return r == null ? "—" : `${r}%`;
}

/** The numbers a person typed into the form, dropping blanks; null if a box holds something that is not a whole number. */
export function readMetricForm(values: Record<string, string>): Partial<Metrics> | null {
  const out: Partial<Metrics> = {};
  for (const { key } of METRIC_INPUTS) {
    const t = (values[key] ?? "").replace(/[,\s]/g, "");
    if (!t) continue;
    if (!/^\d+$/.test(t)) return null;
    out[key] = Number(t);
  }
  return out;
}
