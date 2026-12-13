import { Link } from "react-router";
import { Page } from "@/components/page";
import { ErrorState, PageSkeleton } from "@/components/states";
import { useInsights } from "@/lib/insights";
import { HealthSection } from "@/views/analytics/health";
import { HandoffsSection } from "@/views/analytics/handoffs";
import { ReworkSection } from "@/views/analytics/rework";
import { EffortSection } from "@/views/analytics/effort";
import { MilestonesSection } from "@/views/analytics/milestones";
import { AgingSection } from "@/views/analytics/aging";
import { ComparePeriodsSection } from "@/views/analytics/compare-periods";
import { SpecialisationSection } from "@/views/analytics/specialisation";
import { WorkloadSection } from "@/views/analytics/workload";
import { LabelsSection } from "@/views/analytics/labels";
import { CyclesSection } from "@/views/analytics/cycles";
import { TimeTravelSection } from "@/views/analytics/time-travel";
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
      <p className="text-sm"><Link className="text-primary hover:underline" to="/agents/compare">Compare agents side by side →</Link></p>
      <LeaderboardSection data={data} />
      <HealthSection data={data} />
      <HandoffsSection data={data} />
      <ReworkSection data={data} />
      <EffortSection data={data} />
      <MilestonesSection data={data} />
      <AgingSection data={data} />
      <ComparePeriodsSection data={data} />
      <SpecialisationSection data={data} />
      <WorkloadSection data={data} />
      <LabelsSection data={data} />
      <CyclesSection data={data} />
      <TimeTravelSection data={data} />
    </Page>
  );
}
