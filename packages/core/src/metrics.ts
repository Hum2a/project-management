/** In Progress issues with no update for this long are called stale. */
export const STALE_AFTER_MS = 7 * 24 * 60 * 60 * 1000;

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
 * Completion streak from UTC calendar days (`YYYY-MM-DD`).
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
