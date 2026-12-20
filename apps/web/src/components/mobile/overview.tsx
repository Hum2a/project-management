import { Layers, CircleCheck, Activity, Flame, ChartColumn, ArrowRight } from "@/components/animate-ui";
import { KpiCard } from "@/components/ui-kit";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { MobileFrame } from "@/components/mobile-frame";
import { TrendChart } from "@/components/series-chart";
import { WorkspaceHeatmap } from "@/components/workspace-heatmap";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { delta, shortDay } from "@/lib/format";
import type { OverviewResponse } from "@/lib/types";

export function MobileOverview({ data, top }: { data: OverviewResponse; top?: ReactNode }) {
  const weeks = data.weeks.map((week) => ({ label: shortDay(week.week), completed: week.completed }));
  const stats = [
    { icon: Layers, tone: "info", label: "Issues", value: data.totals.created, hint: `${data.totals.archived} archived` },
    { icon: CircleCheck, tone: "success", label: "Done", value: data.totals.completed, hint: `${delta(data.compare.thisCompleted, data.compare.lastCompleted)} vs last week` },
    { icon: Activity, tone: "warning", label: "In flight", value: data.totals.inFlight, hint: `${data.totals.inReview} in review` },
    { icon: Flame, tone: "neutral", label: "Streak", value: `${data.streak.currentDays}d`, hint: `Longest ${data.streak.longestDays}d` },
  ] as const;
  return (
    <MobileFrame title="Overview" description={`Sync ${data.sync.phase}`}>
      {top ? <div className="mb-3">{top}</div> : null}
      <div className="bits-stagger grid grid-cols-2 gap-3">
        {stats.map((stat) => (
          <KpiCard key={stat.label} {...stat} icon={<stat.icon className="size-4" />} />
        ))}
      </div>
      <Card className="mt-4">
        <CardHeader>
          <CardTitle data-motion-target="" className="flex items-center gap-2"><ChartColumn className="size-4 text-primary" />Completed</CardTitle>
          <CardDescription>Weekly. Tap a point to inspect it.</CardDescription>
        </CardHeader>
        <CardContent>
          <TrendChart
            data={weeks}
            tooltip="click"
            markers
            className="aspect-auto h-44 w-full"
            config={{ completed: { label: "Completed", color: "var(--chart-2)" } }}
          />
        </CardContent>
      </Card>
      <div className="mt-4">
        <WorkspaceHeatmap />
      </div>
      <div className="bits-stagger mt-4 flex flex-col gap-2">
        <Jump to="/desk" label="Your desk" value={data.totals.blocked + data.totals.stale} hint="needs you" />
        <Jump to="/issues?blocked=1" label="Blocked" value={data.totals.blocked} />
        <Jump to="/issues?stale=1" label="Stale" value={data.totals.stale} />
        <Jump to="/flow" label="Flow" value={data.compare.thisCreated} hint="created this week" />
        <Jump to="/activity" label="Activity" value={data.github.linkedPullRequests} hint="linked pull requests" />
      </div>
    </MobileFrame>
  );
}

function Jump({ to, label, value, hint }: { to: string; label: string; value: number; hint?: string }) {
  return (
    <Link to={to} data-motion-card="" className="flex min-h-14 items-center justify-between rounded-xl border px-4">
      <span className="flex items-center gap-2 font-medium"><ArrowRight />{label}</span>
      <span className="text-muted-foreground tabular-nums">
        {value}
        {hint ? ` · ${hint}` : ""}
      </span>
    </Link>
  );
}
