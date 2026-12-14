import { Link, useParams } from "react-router";
import { NarrativeCard } from "@/components/narrative-card";
import { Page } from "@/components/page";
import { EmptyState, ErrorState, PageSkeleton } from "@/components/states";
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
    <Page title="Digests" description="Weekly summaries stored in the archive. Generating one sends nothing.">
      {data.weeks.length === 0 ? (
        <EmptyState title="No weeks stored yet" description="The Monday job writes the previous week." />
      ) : (
        <ul className="flex max-w-2xl flex-col gap-2">
          {data.weeks.map((week) => (
            <li key={week.weekStart}>
              <Link
                className="flex items-center justify-between gap-3 rounded-xl border bg-card px-4 py-3 text-sm transition-colors hover:bg-muted/40"
                to={`/digests/${week.weekStart}`}
              >
                <span className="font-medium">Week of {week.weekStart}</span>
                {week.hasNarrative ? <span className="text-xs text-muted-foreground">AI-generated</span> : null}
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
    <Page title={`Week of ${data.digest.weekStart}`} description={data.stored ? "Stored digest" : "Computed from the archive"}>
      <NarrativeCard
        title="Weekly report"
        structured={data.structured}
        narrative={data.aiConfigured ? data.narrative : null}
        aiConfigured={data.aiConfigured}
      />
    </Page>
  );
}
