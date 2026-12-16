import type { SavedView } from "@/lib/types";

/**
 * Merge a freshly fetched saved-view list with local state without
 * dropping a view that was just created locally but is not in the
 * (possibly stale) fetch yet. Remote order wins; local-only rows keep
 * their local order at the end. Fixes the e2e race where saving a view
 * then clicking its link timed out because a late fetch overwrote it.
 */
export function mergeSavedViews(remote: readonly SavedView[], local: readonly SavedView[]): SavedView[] {
  const remoteIds = new Set(remote.map((view) => view.id));
  return [...remote, ...local.filter((view) => !remoteIds.has(view.id))];
}
