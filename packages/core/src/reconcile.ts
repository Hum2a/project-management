export interface Stamp {
  id: string;
  updatedAt: string | null;
}

export interface ArchiveDiff {
  missingIds: string[];
  staleIds: string[];
}

/** Compare one Linear page with the archive. Does not delete anything. */
export function diffArchive(linear: readonly Stamp[], archive: readonly Stamp[], sample = 20): ArchiveDiff {
  const local = new Map(archive.map((row) => [row.id, row.updatedAt]));
  const missingIds: string[] = [];
  const staleIds: string[] = [];
  for (const row of linear) {
    if (!local.has(row.id)) {
      if (missingIds.length < sample) missingIds.push(row.id);
      continue;
    }
    const stored = local.get(row.id) ?? null;
    if (!row.updatedAt || !stored) continue;
    if (Date.parse(row.updatedAt) > Date.parse(stored) + 1000 && staleIds.length < sample) staleIds.push(row.id);
  }
  return { missingIds, staleIds };
}
