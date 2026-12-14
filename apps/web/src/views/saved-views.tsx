import { Link } from "react-router";
import { ChevronRight, Kanban, Pin } from "lucide-react";
import { Page } from "@/components/page";
import { EmptyState, ErrorState, PageSkeleton } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
    <Page
      title="Saved views"
      description="Reusable issue filters stored for the archive. Opening one loads its exact URL query."
      actions={
        <Button size="sm" variant="outline" asChild>
          <Link to="/issues">
            <Kanban className="size-3.5" />
            Open issues
          </Link>
        </Button>
      }
    >
      {views.length === 0 ? (
        <EmptyState title="No saved views" description="On Issues, name the current filters and save them. Pinned ones also sit in the sidebar." />
      ) : (
        <div className="grid max-w-4xl grid-cols-1 gap-3 sm:grid-cols-2">
          {views.map((view) => {
            const entries = [...new URLSearchParams(view.query ?? "").entries()];
            return (
              <Link
                key={view.id}
                to={view.query ? `/issues?${view.query}` : "/issues"}
                className="surface-card group flex flex-col gap-2 rounded-xl border bg-card p-4 text-sm transition-all hover:bg-accent/40 hover:ring-ring/40"
              >
                <div className="flex items-center gap-2">
                  <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-muted text-sm">
                    {view.icon ? <span aria-hidden="true">{view.icon}</span> : <Kanban className="size-3.5 text-muted-foreground" />}
                  </span>
                  <span className="min-w-0 flex-1 truncate font-medium group-hover:text-primary">{view.name}</span>
                  {view.pinned ? (
                    <Badge variant="secondary" className="gap-1 text-[10px]">
                      <Pin className="size-2.5" />
                      Pinned
                    </Badge>
                  ) : null}
                  <ChevronRight className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
                </div>
                {entries.length > 0 ? (
                  <div className="flex flex-wrap gap-1">
                    {entries.slice(0, 5).map(([k, v]) => (
                      <Badge key={`${k}=${v}`} variant="outline" className="font-mono text-[10px]">
                        {k}:{v}
                      </Badge>
                    ))}
                  </div>
                ) : (
                  <span className="text-xs text-muted-foreground">All issues</span>
                )}
              </Link>
            );
          })}
        </div>
      )}
    </Page>
  );
}
