import { ChevronRight, Kanban, Pin, Sparkles } from "@/components/animate-ui";
import { useState } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import { Page } from "@/components/page";
import { EmptyState, ErrorState, PageSkeleton } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ApiError, api, savedViewHeaders, useApi } from "@/lib/api";
import { useRefresh } from "@/lib/refresh";
import type { SavedView } from "@/lib/types";

interface StarterSeedResponse {
  created: SavedView[];
  skipped: { name: string; query: string; reason: string }[];
  views: SavedView[];
}

export function SavedViewsPage() {
  const remote = useApi<{ views: SavedView[] }>("/api/saved-views");
  const { refresh } = useRefresh();
  const [seeding, setSeeding] = useState(false);

  async function addStarters() {
    setSeeding(true);
    try {
      const result = await api<StarterSeedResponse>("/api/saved-views/starters", {
        method: "POST",
        headers: savedViewHeaders(),
        body: "{}",
      });
      window.dispatchEvent(new Event("pm-saved-views"));
      refresh();
      if (result.created.length > 0) {
        const skipped = result.skipped.length ? ` ${result.skipped.length} already existed and were left unchanged.` : "";
        toast.success(`Added ${result.created.length} starter view${result.created.length === 1 ? "" : "s"}.${skipped}`);
      } else {
        toast.success("Starter views already exist; existing views were left unchanged.");
      }
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        toast.error("Sign in to add saved views: set an admin token or an agent token first.");
      } else {
        toast.error(error instanceof Error ? error.message : "Could not add starter views");
      }
    } finally {
      setSeeding(false);
    }
  }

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
        <>
          {views.length > 0 ? (
            <Button size="sm" variant="outline" disabled={seeding} onClick={() => void addStarters()}>
              <Sparkles className="size-3.5" />
              {seeding ? "Adding..." : "Add starter views"}
            </Button>
          ) : null}
          <Button size="sm" variant="outline" asChild>
            <Link to="/issues">
              <Kanban className="size-3.5" />
              Open issues
            </Link>
          </Button>
        </>
      }
    >
      {views.length === 0 ? (
        <EmptyState
          title="No saved views"
          description="Start with a curated set of triage views, or save your own from Issues. Pinned views also sit in the sidebar."
          action={
            <Button size="sm" disabled={seeding} onClick={() => void addStarters()}>
              <Sparkles className="size-3.5" />
              {seeding ? "Adding..." : "Create starter views"}
            </Button>
          }
        />
      ) : (
        <div className="bits-stagger grid max-w-4xl grid-cols-1 gap-3 sm:grid-cols-2">
          {views.map((view) => {
            const entries = [...new URLSearchParams(view.query ?? "").entries()];
            return (
              <Link
                key={view.id}
                data-motion-card=""
                to={view.query ? `/issues?${view.query}` : "/issues"}
                className="surface-card group flex flex-col gap-2 rounded-xl border bg-card p-4 text-sm transition-all duration-200 hover:bg-accent/40 hover:ring-ring/40"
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
