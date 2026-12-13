import { Link, useParams } from "react-router";
import { NarrativeCard } from "@/components/narrative-card";
import { Page } from "@/components/page";
import { ErrorState, PageSkeleton } from "@/components/states";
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
      {data.weeks.length === 0 ? <p className="text-sm text-muted-foreground">No weeks stored yet. The Monday job writes the previous week.</p> : null}
      <ul className="flex flex-col gap-2">
        {data.weeks.map((week) => (
          <li key={week.weekStart}>
            <Link className="text-sm hover:underline" to={`/digests/${week.weekStart}`}>
              Week of {week.weekStart}
              {week.hasNarrative ? " · AI-generated" : ""}
            </Link>
          </li>
        ))}
      </ul>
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
