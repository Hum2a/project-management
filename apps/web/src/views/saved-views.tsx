import { Link } from "react-router";
import { Page } from "@/components/page";
import { EmptyState, ErrorState, PageSkeleton } from "@/components/states";
import { useApi } from "@/lib/api";
import type { SavedView } from "@/lib/types";

export function SavedViewsPage() {
  const remote = useApi<{ views: SavedView[] }>("/api/saved-views");
  if (remote.loading) return <PageSkeleton />;
  if (remote.error) {
    return (
      <Page title="Saved views">
        <ErrorState message={remote.error} />
      </Page>
    );
  }
  const views = remote.data?.views ?? [];
  return (
    <Page title="Saved views" description="Issue filters stored for the archive. Opening one keeps that query in the URL.">
      {views.length === 0 ? (
        <EmptyState title="No saved views" description="On Issues, name the current filters and save them. Pinned ones also sit above the tab bar." />
      ) : (
        <div className="flex flex-col">
          {views.map((view) => (
            <Link key={view.id} to={view.query ? `/issues?${view.query}` : "/issues"} className="flex min-h-11 items-center gap-2 border-b text-sm">
              {view.icon ? <span aria-hidden="true">{view.icon}</span> : null}
              {view.name}
              {view.pinned ? <span className="text-xs text-muted-foreground">Pinned</span> : null}
            </Link>
          ))}
        </div>
      )}
    </Page>
  );
}
