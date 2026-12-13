/** In Progress issues with no update for this long are called stale. */
export const STALE_AFTER_MS = 7 * 24 * 60 * 60 * 1000;

export const DEFAULT_TIME_ZONE = "Europe/London";

/** One-line definitions. UI tooltips and docs/metrics.md use these words. */
export const METRIC_DEFINITIONS = {
  cycleTime: "Median time from the earliest “Picked up by” comment to completion. Missing pickup is excluded.",
  leadTime: "Median time from issue creation to completion. Archived and deleted issues are excluded.",
  stale: "In progress, not in review, with no update for 7 days.",
  blocked: "Issue has a blocking relation still recorded on the row.",
  inReview: "Started, and the state name contains “review”. Historical flow uses state-change events.",
  streak: "Consecutive Europe/London days with at least one completion, ending today or yesterday.",
  eta: "Remaining open issues divided by the average weekly completions of the last four weeks.",
} as const;

export function resolveTimeZone(input: string | null | undefined): string {
  const candidate = (input ?? "").trim() || DEFAULT_TIME_ZONE;
  if (!/^[A-Za-z0-9_+\-/]{1,64}$/.test(candidate)) return DEFAULT_TIME_ZONE;
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: candidate }).format(0);
    return candidate;
  } catch {
    return DEFAULT_TIME_ZONE;
  }
}

/** Calendar date `YYYY-MM-DD` in an IANA timezone, DST-aware. */
export function calendarDay(date: Date, timeZone: string = DEFAULT_TIME_ZONE): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const year = parts.find((part) => part.type === "year")?.value;
  const month = parts.find((part) => part.type === "month")?.value;
  const day = parts.find((part) => part.type === "day")?.value;
  if (!year || !month || !day) return date.toISOString().slice(0, 10);
  return `${year}-${month}-${day}`;
}

export interface RateBucket {
  timestamps: number[];
}

/** Sliding window. Returns false when the caller should respond 429 before any database work. */
export function allowRequest(bucket: RateBucket, now: number, limit: number, windowMs: number): boolean {
  const cutoff = now - windowMs;
  bucket.timestamps = bucket.timestamps.filter((stamp) => stamp > cutoff);
  if (bucket.timestamps.length >= limit) return false;
  bucket.timestamps.push(now);
  return true;
}

export interface StreakSummary {
  currentDays: number;
  longestDays: number;
}

function shiftDay(isoDate: string, days: number): string {
  const date = new Date(`${isoDate}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/**
 * Completion streak from calendar days (`YYYY-MM-DD`) in the display timezone.
 * The current streak includes today, or yesterday when today has no completion yet.
 */
export function completionStreak(days: readonly string[], today: string): StreakSummary {
  const unique = [...new Set(days.filter((day) => /^\d{4}-\d{2}-\d{2}$/.test(day)))].sort();
  let longest = 0;
  let run = 0;
  let previous: string | null = null;
  for (const day of unique) {
    run = previous != null && shiftDay(previous, 1) === day ? run + 1 : 1;
    longest = Math.max(longest, run);
    previous = day;
  }
  const present = new Set(unique);
  let cursor = present.has(today) ? today : shiftDay(today, -1);
  let current = 0;
  while (present.has(cursor)) {
    current += 1;
    cursor = shiftDay(cursor, -1);
  }
  return { currentDays: current, longestDays: longest };
}

export const DURATION_BUCKETS: readonly { label: string; maxMs: number }[] = [
  { label: "< 1h", maxMs: 3_600_000 },
  { label: "1h–1d", maxMs: 86_400_000 },
  { label: "1–3d", maxMs: 3 * 86_400_000 },
  { label: "3–7d", maxMs: 7 * 86_400_000 },
  { label: "1–2w", maxMs: 14 * 86_400_000 },
  { label: "> 2w", maxMs: Number.POSITIVE_INFINITY },
];

export function bucketDurations(values: readonly number[]): { label: string; count: number }[] {
  const counts = DURATION_BUCKETS.map((bucket) => ({ label: bucket.label, count: 0 }));
  for (const value of values) {
    if (!Number.isFinite(value) || value < 0) continue;
    const index = DURATION_BUCKETS.findIndex((bucket) => value < bucket.maxMs);
    const slot = counts[index >= 0 ? index : counts.length - 1];
    if (slot) slot.count += 1;
  }
  return counts;
}

export interface EtaProjection {
  remaining: number;
  weeklyVelocity: number;
  weeks: number | null;
  projectedDate: string | null;
}

/** Remaining scope divided by the mean weekly completions of the last four weeks. */
export function projectEta(remaining: number, completedLast4Weeks: number, now: Date): EtaProjection {
  const weeklyVelocity = completedLast4Weeks / 4;
  if (remaining <= 0) {
    return { remaining: 0, weeklyVelocity, weeks: 0, projectedDate: now.toISOString() };
  }
  if (weeklyVelocity <= 0) {
    return { remaining, weeklyVelocity: 0, weeks: null, projectedDate: null };
  }
  const weeks = remaining / weeklyVelocity;
  const projected = new Date(now.getTime() + weeks * 7 * 86_400_000);
  return { remaining, weeklyVelocity, weeks, projectedDate: projected.toISOString() };
}

/** Linear interpolation, matching Postgres `percentile_cont`. */
export function percentileCont(values: readonly number[], percentile: number): number | null {
  const sorted = values.filter((value) => Number.isFinite(value)).slice().sort((left, right) => left - right);
  if (sorted.length === 0 || percentile < 0 || percentile > 1) return null;
  if (sorted.length === 1) return sorted[0] ?? null;
  const rank = percentile * (sorted.length - 1);
  const low = Math.floor(rank);
  const high = Math.ceil(rank);
  const left = sorted[low];
  const right = sorted[high];
  if (left == null || right == null) return null;
  return left + (right - left) * (rank - low);
}

/** Trailing mean. The first `window - 1` points stay null. */
export function rollingAverage(values: readonly number[], window = 4): (number | null)[] {
  return values.map((_, index) => {
    if (index + 1 < window) return null;
    const slice = values.slice(index + 1 - window, index + 1);
    return slice.reduce((sum, value) => sum + value, 0) / window;
  });
}
