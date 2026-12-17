import { ChartColumn, Layers, Route, Users, ShieldCheck } from "@/components/animate-ui";
import { Link } from "react-router";
import { GitCompareArrows } from "lucide-react";
import { Page } from "@/components/page";
import { ErrorState, PageSkeleton } from "@/components/states";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useInsights } from "@/lib/insights";
import { HealthSection } from "@/views/analytics/health";
import { HandoffsSection } from "@/views/analytics/handoffs";
import { ReworkSection } from "@/views/analytics/rework";
import { EffortSection } from "@/views/analytics/effort";
import { MilestonesSection } from "@/views/analytics/milestones";
import { ComparePeriodsSection } from "@/views/analytics/compare-periods";
import { SpecialisationSection } from "@/views/analytics/specialisation";
import { WorkloadSection } from "@/views/analytics/workload";
import { LabelsSection } from "@/views/analytics/labels";
import { CyclesSection } from "@/views/analytics/cycles";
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
    <Page
      title="Analytics"
      description="Leaderboards, project health, delivery velocity, and team dynamics computed from the archive."
      actions={
        <Button size="sm" variant="outline" asChild>
          <Link to="/agents/compare">
            <GitCompareArrows className="size-3.5" />
            Compare agents
          </Link>
        </Button>
      }
    >
      <Tabs defaultValue="overview" className="flex flex-col gap-4">
        <div className="overflow-x-auto pb-1">
          <TabsList>
            <TabsTrigger value="overview"><ChartColumn /> Overview</TabsTrigger>
            <TabsTrigger value="delivery"><Route /> Delivery</TabsTrigger>
            <TabsTrigger value="team"><Users /> Team</TabsTrigger>
            <TabsTrigger value="quality"><ShieldCheck /> Quality & Labels</TabsTrigger>
            <TabsTrigger value="all"><Layers /> All sections</TabsTrigger>
          </TabsList>
        </div>

        <TabsContent value="overview" className="flex flex-col gap-4">
          <LeaderboardSection data={data} />
          <HealthSection data={data} />
          <ComparePeriodsSection data={data} />
        </TabsContent>

        <TabsContent value="delivery" className="flex flex-col gap-4">
          <MilestonesSection data={data} />
          <CyclesSection data={data} />
          <ComparePeriodsSection data={data} />
        </TabsContent>

        <TabsContent value="team" className="flex flex-col gap-4">
          <WorkloadSection data={data} />
          <SpecialisationSection data={data} />
          <HandoffsSection data={data} />
        </TabsContent>

        <TabsContent value="quality" className="flex flex-col gap-4">
          <ReworkSection data={data} />
          <EffortSection data={data} />
          <LabelsSection data={data} />
        </TabsContent>

        <TabsContent value="all" className="flex flex-col gap-4">
          <LeaderboardSection data={data} />
          <HealthSection data={data} />
          <HandoffsSection data={data} />
          <ReworkSection data={data} />
          <EffortSection data={data} />
          <MilestonesSection data={data} />
          <ComparePeriodsSection data={data} />
          <SpecialisationSection data={data} />
          <WorkloadSection data={data} />
          <LabelsSection data={data} />
          <CyclesSection data={data} />
        </TabsContent>
      </Tabs>
    </Page>
  );
}
