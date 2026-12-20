import { ArrowLeft, Calendar, ChevronRight, Sparkles } from "@/components/animate-ui";
import { Link, useParams } from "react-router";
import { NarrativeCard } from "@/components/narrative-card";
import { Page } from "@/components/page";
import { EmptyState, ErrorState, PageSkeleton } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useApi } from "@/lib/api";

interface WeekRow {
  weekStart: string | null;
  generatedAt: string | null;
  hasNarrative: boolean;
}

interface DigestView {
  stored: boolean;
  aiConfigured: boolean;
  narrative: string | null;
  structured: string;
  digest: { weekStart: string; weekEnd: string; counts: Record<string, number> };
}

export function DigestsPage() {
  const { data, error, loading } = useApi<{ weeks: WeekRow[] }>("/api/digests");
  if (loading) return <PageSkeleton />;
  if (error || !data) return <Page title="Digests"><ErrorState message={error ?? "No digests"} /></Page>;
  return (
    <Page
      title="Digests"
      description="Weekly summaries stored in the archive. Generating or opening one sends nothing."
      actions={
        <Button size="sm" variant="outline" asChild>
          <Link to="/digest">Preview current digest</Link>
        </Button>
      }
    >
      {data.weeks.length === 0 ? (
        <EmptyState title="No weeks stored yet" description="The Monday job writes the previous week." />
      ) : (
        <ul className="bits-stagger grid max-w-3xl grid-cols-1 gap-2.5 sm:grid-cols-2">
          {data.weeks.map((week) => (
            <li key={week.weekStart}>
              <Link
                data-motion-card=""
                className="surface-card group flex items-center justify-between gap-3 rounded-xl border bg-card px-4 py-3.5 text-sm transition-all duration-200 hover:bg-accent/40 hover:ring-ring/40"
                to={`/digests/${week.weekStart}`}
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                    <Calendar className="size-4" />
                  </span>
                  <div className="min-w-0">
                    <p className="truncate font-medium group-hover:text-primary">Week of {week.weekStart}</p>
                    {week.hasNarrative ? (
                      <Badge variant="secondary" className="mt-1 gap-1 text-[10px]">
                        <Sparkles className="size-2.5" />
                        AI-generated
                      </Badge>
                    ) : null}
                  </div>
                </div>
                <ChevronRight className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Page>
  );
}

export function DigestWeekPage() {
  const { week = "" } = useParams();
  const { data, error, loading } = useApi<DigestView>(week ? `/api/digests/${encodeURIComponent(week)}` : null);
  if (loading) return <PageSkeleton />;
  if (error || !data) return <Page title="Digest"><ErrorState message={error ?? "Not found"} /></Page>;
  return (
    <Page
      title={`Week of ${data.digest.weekStart}`}
      description={data.stored ? "Stored weekly digest" : "Computed from the archive"}
      actions={
        <Button size="sm" variant="outline" asChild>
          <Link to="/digests">
            <ArrowLeft className="size-3.5" />
            All weeks
          </Link>
        </Button>
      }
    >
      <div className="max-w-4xl">
        <NarrativeCard
          title="Weekly report"
          structured={data.structured}
          narrative={data.aiConfigured ? data.narrative : null}
          aiConfigured={data.aiConfigured}
        />
      </div>
    </Page>
  );
}
