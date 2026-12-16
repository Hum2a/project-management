/**
 * PR review-queue buckets (PRJ-624), shared by /pulls and Your desk. The
 * rules live in @pm/core so `GET /api/pulls?bucket=` and `checklist=1`
 * return exactly what this page shows.
 */
export {
  REVIEW_BUCKETS,
  bucketCounts,
  bucketPulls,
  ciTone,
  isOpenPull,
  reviewBucket as pullBucket,
  reviewChecklist,
  type ReviewBucket,
  type ReviewPull,
} from "@pm/core";

export function pullAgeLabel(createdAt: string | null, now = Date.now()): string {
  if (!createdAt) return "age unknown";
  const ms = now - new Date(createdAt).getTime();
  if (!Number.isFinite(ms) || ms < 0) return "just opened";
  const hours = Math.floor(ms / 3_600_000);
  if (hours < 1) return "under 1h old";
  if (hours < 48) return `${hours}h old`;
  return `${Math.floor(hours / 24)}d old`;
}
