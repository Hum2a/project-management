import { Link } from "react-router";
import { Page } from "@/components/page";
import { ErrorState, PageSkeleton } from "@/components/states";
import { useInsights } from "@/lib/insights";
import { HealthSection } from "@/views/analytics/health";
import { HandoffsSection } from "@/views/analytics/handoffs";
import { ReworkSection } from "@/views/analytics/rework";
import { EffortSection } from "@/views/analytics/effort";
import { MilestonesSection } from "@/views/analytics/milestones";
import { LeaderboardSection } from "@/views/analytics/leaderboard";
import { ComparePeriodsSection, CyclesSection, SpecialisationSection, WorkTypesSection, WorkloadSection } from "@/views/analytics/workspace";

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
      <p className="text-sm"><Link className="text-primary hover:underline" to="/agents/compare">Compare agents side by side →</Link></p>
      <LeaderboardSection data={data} />
      <HealthSection data={data} />
      <HandoffsSection data={data} />
      <ReworkSection data={data} />
      <EffortSection data={data} />
      <MilestonesSection data={data} />
      <SpecialisationSection data={data} />
      <ComparePeriodsSection data={data} />
      <WorkTypesSection data={data} />
      <CyclesSection data={data} />
      <WorkloadSection data={data} />
    </Page>
  );
}
