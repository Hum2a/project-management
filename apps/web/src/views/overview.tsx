import { Link } from "react-router";
import { Page } from "@/components/page";
import { TrendChart } from "@/components/series-chart";
import { EmptyState, ErrorState, PageSkeleton } from "@/components/states";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useApi } from "@/lib/api";
import { delta, shortDay } from "@/lib/format";
import type { OverviewResponse } from "@/lib/types";

export function OverviewPage() {
  const { data, error, loading } = useApi<OverviewResponse>("/api/overview");
  if (loading) return <PageSkeleton />;
  if (error || !data) return <Page title="Overview"><ErrorState message={error ?? "No data"} /></Page>;
  const weeks = data.weeks.map((week) => ({ label: shortDay(week.week), created: week.created, completed: week.completed }));
  return (
    <Page title="Overview" description="Everything Linear has sent, including archived and deleted issues.">
      {data.totals.created === 0 ? (
        <EmptyState
          title="No issues archived yet"
          description="Run a sync after the database migration. Sample rows stay out of production."
        />
      ) : null}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Issues" value={data.totals.created} hint={`${data.totals.archived} archived · ${data.totals.deleted} deleted`} />
        <Stat label="Done" value={data.totals.completed} hint={`${delta(data.compare.thisCompleted, data.compare.lastCompleted)} vs last week`} />
        <Stat label="In flight" value={data.totals.inFlight} hint={`${data.totals.inProgress} in progress · ${data.totals.inReview} in review`} />
        <Stat label="Completion streak" value={`${data.streak.currentDays}d`} hint={`Longest ${data.streak.longestDays}d`} />
      </div>
      <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <Mini label="Created this week" value={data.compare.thisCreated} hint={delta(data.compare.thisCreated, data.compare.lastCreated)} />
        <Mini label="Blocked" value={data.totals.blocked} href="/issues?blocked=1" />
        <Mini label="Stale" value={data.totals.stale} href="/issues?stale=1" />
        <Mini label="Canceled" value={data.totals.canceled} />
        <Mini label="GitHub pending" value={data.github.pending} hint={data.github.status} />
        <Mini label="Linked PRs" value={data.github.linkedPullRequests} />
      </div>
      <Card>
        <CardHeader>
          <CardTitle>Created and completed</CardTitle>
          <CardDescription>Weekly counts across the whole archive. Sync phase: {data.sync.phase}.</CardDescription>
        </CardHeader>
        <CardContent>
          {weeks.length === 0 ? (
            <EmptyState title="No weekly history" description="Completions and creates will show up here after the first sync." />
          ) : (
            <TrendChart
              data={weeks}
              config={{
                created: { label: "Created", color: "var(--chart-1)" },
                completed: { label: "Completed", color: "var(--chart-2)" },
              }}
            />
          )}
          {data.sync.lastError ? <p className="mt-3 text-destructive">Last sync error: {data.sync.lastError}</p> : null}
        </CardContent>
      </Card>
    </Page>
  );
}

function Stat({ label, value, hint }: { label: string; value: string | number; hint?: string }) {
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardDescription>{label}</CardDescription>
        <CardTitle className="text-3xl font-semibold tracking-tight tabular-nums">{value}</CardTitle>
      </CardHeader>
      {hint ? <CardContent className="text-muted-foreground">{hint}</CardContent> : null}
    </Card>
  );
}

function Mini({ label, value, hint, href }: { label: string; value: number; hint?: string; href?: string }) {
  const body = (
    <Card className="h-full">
      <CardHeader className="pb-1">
        <CardDescription>{label}</CardDescription>
        <CardTitle className="text-xl tabular-nums">{value}</CardTitle>
      </CardHeader>
      {hint ? <CardContent className="text-xs text-muted-foreground">{hint}</CardContent> : null}
    </Card>
  );
  return href ? <Link to={href}>{body}</Link> : body;
}
