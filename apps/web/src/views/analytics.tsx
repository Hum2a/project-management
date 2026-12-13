import { Page } from "@/components/page";
import { ErrorState, PageSkeleton } from "@/components/states";
import { useInsights } from "@/lib/insights";
import { LeaderboardSection } from "@/views/analytics/leaderboard";

export function AnalyticsPage() {
  const { data, error, loading } = useInsights();
  if (loading) return <PageSkeleton />;
  if (error || !data) {
    return (
      <Page title="Analytics">
        <ErrorState message={error ?? "No data"} />
      </Page>
    );
  }
  return (
    <Page title="Analytics" description="Leaderboards, comparisons and project health computed from the archive.">
      <LeaderboardSection data={data} />
    </Page>
  );
}
