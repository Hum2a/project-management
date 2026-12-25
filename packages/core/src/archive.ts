/** Full-archive JSONL helpers. Restore refuses anything that is not an explicit Neon branch. */

export const ARCHIVE_RETENTION_DAYS = 30;

const TABLE_NAME = /^[a-z_][a-z0-9_]*$/;

export function archiveObjectKey(day: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error("invalid archive day");
  return `archive/${day}.jsonl`;
}

export function expiredArchiveKeys(
  objects: { key: string; uploadedAt: string }[],
  now: Date,
  days = ARCHIVE_RETENTION_DAYS,
): string[] {
  const cutoff = now.getTime() - days * 24 * 60 * 60 * 1000;
  return objects
    .filter((object) => object.key.startsWith("archive/") && Date.parse(object.uploadedAt) < cutoff)
    .map((object) => object.key);
}

/** Days between full exports. Each one reads the whole archive out of Neon, which meters data sent. */
export const ARCHIVE_INTERVAL_DAYS = 7;

/** True when no archive was written in the last interval; a failed week is retried the next night. */
export function archiveDue(objects: { key: string; uploadedAt: string }[], now: Date): boolean {
  // Half a day of slack so a run that starts slightly early still counts as a week later.
  const cutoff = now.getTime() - (ARCHIVE_INTERVAL_DAYS - 0.5) * 24 * 60 * 60 * 1000;
  return !objects.some((object) => object.key.startsWith("archive/") && Date.parse(object.uploadedAt) > cutoff);
}

export function archiveLine(table: string, row: Record<string, unknown>): string {
  if (!TABLE_NAME.test(table)) throw new Error("invalid table");
  return JSON.stringify({ table, row });
}

export function parseArchiveLine(line: string): { table: string; row: Record<string, unknown> } | null {
  const trimmed = line.trim();
  if (!trimmed) return null;
  const parsed = JSON.parse(trimmed) as { table?: unknown; row?: unknown };
  if (typeof parsed.table !== "string" || !TABLE_NAME.test(parsed.table)) throw new Error("invalid archive table");
  if (!parsed.row || typeof parsed.row !== "object" || Array.isArray(parsed.row)) throw new Error("invalid archive row");
  return { table: parsed.table, row: parsed.row as Record<string, unknown> };
}

export interface RestoreDecision {
  ok: boolean;
  reason: string | null;
}

/**
 * Restore is allowed only when the operator sets RESTORE_TARGET=neon-branch
 * and the URL is a Neon host that is not the production host.
 */
export function restoreAllowed(
  databaseUrl: string | undefined,
  target: string | undefined,
  productionHost?: string,
): RestoreDecision {
  if (!databaseUrl) return { ok: false, reason: "DATABASE_URL is required." };
  if (target !== "neon-branch" && target !== "local-rehearsal") {
    return { ok: false, reason: "Set RESTORE_TARGET=neon-branch (or local-rehearsal for localhost). Restore refuses production." };
  }
  let host = "";
  try {
    host = new URL(databaseUrl).hostname;
  } catch {
    return { ok: false, reason: "DATABASE_URL is not a URL." };
  }
  if (target === "local-rehearsal") {
    if (host !== "localhost" && host !== "127.0.0.1") {
      return { ok: false, reason: "RESTORE_TARGET=local-rehearsal only runs against localhost." };
    }
  } else if (!host.endsWith(".neon.tech")) {
    return { ok: false, reason: "Restore only runs against a Neon host." };
  }
  if (productionHost && host === productionHost) {
    return { ok: false, reason: "Refusing the production database host." };
  }
  return { ok: true, reason: null };
}
