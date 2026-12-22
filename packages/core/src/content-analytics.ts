/**
 * Analytics (PRJ-1847, epic PRJ-1834): numbers per post, typed in by hand.
 *
 * No scraping and no automation against platform terms: a person or agent
 * reads the numbers off the platform's own dashboard and records a snapshot.
 * One snapshot per post per day; a later one that day replaces it. Numbers are
 * only recorded for a platform once the post itself is recorded (phase 7).
 */
type Parse<T> = { ok: true; value: T } | { ok: false; error: string };

export const METRIC_FIELDS = ["views", "likes", "comments", "shares", "saves", "followersGained", "watchSeconds"] as const;
export type MetricField = (typeof METRIC_FIELDS)[number];
export const METRIC_LABELS: Record<MetricField, string> = {
  views: "Views", likes: "Likes", comments: "Comments", shares: "Shares", saves: "Saves", followersGained: "Followers gained", watchSeconds: "Watch time (seconds)",
};
export type Metrics = Record<MetricField, number | null>;

export interface MetricsInput extends Metrics { capturedOn: string; note: string | null }

const MAX = 10_000_000_000;

export function parseMetrics(input: unknown, today = new Date().toISOString().slice(0, 10)): Parse<MetricsInput> {
  if (!input || typeof input !== "object" || Array.isArray(input)) return { ok: false, error: "send a JSON object" };
  const body = input as Record<string, unknown>;
  const extra = Object.keys(body).find((k) => !(METRIC_FIELDS as readonly string[]).includes(k) && k !== "capturedOn" && k !== "note");
  if (extra) return { ok: false, error: `unknown field ${extra}` };
  const out = { capturedOn: today, note: null } as MetricsInput;
  let any = false;
  for (const f of METRIC_FIELDS) {
    const v = body[f];
    if (v == null) { out[f] = null; continue; }
    if (typeof v !== "number" || !Number.isInteger(v) || v < 0 || v > MAX) return { ok: false, error: `${f} must be a whole number, 0 or more` };
    out[f] = v;
    any = true;
  }
  if (!any) return { ok: false, error: `give at least one number: ${METRIC_FIELDS.join(", ")}` };
  if (body.capturedOn != null) {
    const d = String(body.capturedOn);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || Number.isNaN(Date.parse(`${d}T00:00:00Z`))) return { ok: false, error: "capturedOn must be a date like 2027-01-31" };
    if (d > today) return { ok: false, error: "capturedOn is in the future" };
    out.capturedOn = d;
  }
  if (body.note != null) {
    if (typeof body.note !== "string" || body.note.length > 1000) return { ok: false, error: "note is text of at most 1000 characters" };
    out.note = body.note.trim() || null;
  }
  return { ok: true, value: out };
}

/** Likes, comments, shares and saves as a share of views, to one decimal place; null without views. */
export function engagementRate(m: Partial<Metrics>): number | null {
  if (!m.views) return null;
  const engaged = (m.likes ?? 0) + (m.comments ?? 0) + (m.shares ?? 0) + (m.saves ?? 0);
  return Math.round((engaged / m.views) * 1000) / 10;
}

export interface Snapshot extends Metrics { itemId: string; platformAccount: string; capturedOn: string }

/** The newest snapshot for each item and platform. */
export function latestSnapshots<T extends Snapshot>(rows: T[]): T[] {
  const best = new Map<string, T>();
  for (const r of rows) {
    const key = `${r.itemId}\u0000${r.platformAccount}`;
    const cur = best.get(key);
    if (!cur || r.capturedOn > cur.capturedOn) best.set(key, r);
  }
  return [...best.values()];
}

export interface MetricTotals extends Metrics { posts: number; engagementRate: number | null }

/** Sums of the newest numbers per post. A field nobody recorded stays null rather than 0. */
export function totalMetrics(rows: Partial<Metrics>[]): MetricTotals {
  const out = { posts: rows.length } as MetricTotals;
  for (const f of METRIC_FIELDS) {
    const vals = rows.map((r) => r[f]).filter((v): v is number => typeof v === "number");
    out[f] = vals.length ? vals.reduce((a, b) => a + b, 0) : null;
  }
  out.engagementRate = engagementRate(out);
  return out;
}

/** Group the newest snapshots by a label (platform, series, type) and total each group, biggest audience first. */
export function groupMetrics<T extends Partial<Metrics>>(rows: T[], label: (row: T) => string | null): { label: string; totals: MetricTotals }[] {
  const groups = new Map<string, T[]>();
  for (const r of rows) {
    const k = label(r) ?? "None";
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  return [...groups].map(([k, rs]) => ({ label: k, totals: totalMetrics(rs) }))
    .sort((a, b) => (b.totals.views ?? -1) - (a.totals.views ?? -1) || (a.label < b.label ? -1 : 1));
}

export function parseAnalyticsRange(from: string | null, to: string | null, today = new Date().toISOString().slice(0, 10)): Parse<{ from: string; to: string }> {
  const valid = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`));
  const end = to ?? today;
  const start = from ?? new Date(Date.parse(`${end}T00:00:00Z`) - 29 * 86_400_000).toISOString().slice(0, 10);
  if (!valid(start) || !valid(end)) return { ok: false, error: "from and to must be dates like 2027-01-31" };
  if (start > end) return { ok: false, error: "from must be on or before to" };
  if (Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`) > 366 * 86_400_000) return { ok: false, error: "at most a year at a time" };
  return { ok: true, value: { from: start, to: end } };
}
