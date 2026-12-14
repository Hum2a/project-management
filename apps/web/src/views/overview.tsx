import { useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router";
import { HistoricalOverview } from "@/components/historical";
import { TimeTravelBar } from "@/components/time-travel-bar";
import { AnimatedNumber } from "@/components/animated-number";
import { CaptureCard } from "@/components/export-png";
import { LiveActivityTicker } from "@/components/live-activity-ticker";
import { WorkspaceHeatmap } from "@/components/workspace-heatmap";
import { MobileOverview } from "@/components/mobile/overview";
import { OverviewLayoutDialog } from "@/components/overview-layout-dialog";
import { Page } from "@/components/page";
import { useLayoutMode } from "@/hooks/use-layout";
import { TrendChart } from "@/components/series-chart";
import { EmptyState, ErrorState, PageSkeleton } from "@/components/states";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useApi, useSourcedApi } from "@/lib/api";
import { scopeQuery } from "@/lib/scope";
import { delta, shortDay } from "@/lib/format";
import { readOverviewLayout, type OverviewCardId } from "@/lib/overview-layout";
import type { OverviewResponse } from "@/lib/types";
import { IssueMeta, IssueTitle } from "@/components/issue-row";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

const HINTS = {
  cycle: "Median time from pickup comment to done. Issues with no pickup are left out.",
  lead: "Median time from creation to done, excluding deleted issues.",
  stale: "In progress, not in review, with no update for 7 days.",
  streak: "Consecutive Europe/London days with a completion, through today or yesterday.",
  review: "Started issues whose state name contains review.",
} as const;

export function OverviewPage() {
  const [params] = useSearchParams();
  const at = params.get("at");
  const [layout, setLayout] = useState(readOverviewLayout);
  const [layoutOpen, setLayoutOpen] = useState(false);
  const mode = useLayoutMode();
  const query = scopeQuery(params);
  const { data, error, loading } = useSourcedApi<OverviewResponse>(at ? null : "/api/overview");
  const quality = useApi<{
    completedUnattributed: number;
    completedNoPickup: number;
    unknownAgent: number;
    noProject: number;
  }>(at ? null : `/api/quality${query}`);
  if (at) return <HistoricalOverview />;
  if (loading) return <PageSkeleton />;
  if (error || !data) return <Page title="Overview"><ErrorState message={error ?? "No data"} /></Page>;
  if (mode === "mobile") {
    return <MobileOverview data={data} top={<TimeTravelBar />} />;
  }
  const weeks = data.weeks.map((week) => ({ label: shortDay(week.week), created: week.created, completed: week.completed }));

  const sections: Record<OverviewCardId, ReactNode> = {
    "empty-hint":
      data.totals.created === 0 ? (
        <EmptyState
          title="No issues archived yet"
          description="Run a sync after the database migration. Sample rows stay out of production."
        />
      ) : null,
    "live-activity": <LiveActivityTicker />,
    "stats-primary": (
      <CaptureCard filename="overview-stats.png">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Issues" value={data.totals.created} hint={`${data.totals.archived} archived · ${data.totals.deleted} deleted`} />
        <Stat label="Done" value={data.totals.completed} hint={`${delta(data.compare.thisCompleted, data.compare.lastCompleted)} vs last week`} />
        <Stat label="In flight" value={data.totals.inFlight} hint={`${data.totals.inProgress} in progress · ${data.totals.inReview} in review`} />
        <Stat label="Completion streak" value={`${data.streak.currentDays}d`} hint={`Longest ${data.streak.longestDays}d`} tip={HINTS.streak} />
      </div>
      </CaptureCard>
    ),
    "stats-mini": (
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4 xl:grid-cols-7">
        <Mini label="Created this week" value={data.compare.thisCreated} hint={delta(data.compare.thisCreated, data.compare.lastCreated)} />
        <Mini label="Blocked" value={data.totals.blocked} href="/issues?blocked=1" />
        <Mini label="Stale" value={data.totals.stale} href="/issues?stale=1" tip={HINTS.stale} />
        <Mini label="Canceled" value={data.totals.canceled} />
        <Mini label="GitHub pending" value={data.github.pending} hint={data.github.status} />
        <Mini label="Linked PRs" value={data.github.linkedPullRequests} />
        <Mini label="PRs merged" value={data.prsMerged ?? 0} />
      </div>
    ),
    "by-source": data.bySource && data.bySource.length > 0 ? (
      <div className="flex flex-wrap gap-2 text-sm text-muted-foreground">
        {data.bySource.map((row) => (
          <span key={row.sourceKind}>{row.sourceKind}: {row.count}</span>
        ))}
      </div>
    ) : null,
    "weekly-chart": (
      <CaptureCard filename="overview-weekly.png">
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
      </CaptureCard>
    ),
    orphans: (
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <OrphanList title="Tickets with no pull request" issues={data.ticketsWithoutPr ?? []} />
        <OrphanList title="Pull requests with no ticket" issues={data.prsWithoutTicket ?? []} />
      </div>
    ),
    "data-quality": quality.data ? (
      <Card>
        <CardHeader>
          <CardTitle>Data quality</CardTitle>
          <CardDescription>Counts link to the matching issue list. Known agents are grok, muse, dot, claude, antigravity, masterb8er, bgr8m8, lifesmart-junior, adens-bot, slopbot, opencode, and humza. Legacy mudkip and turtwig labels count as grok and muse.</CardDescription>
        </CardHeader>
        <CardContent className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-2 lg:grid-cols-4">
          <Link className="underline" to="/issues?noagent=1">
            Completed with no agent: {quality.data.completedUnattributed}
          </Link>
          <Link className="underline" to="/issues?nopickup=1">
            Completed with no pickup: {quality.data.completedNoPickup}
          </Link>
          <Link className="underline" to="/issues?unknownagent=1">
            Unknown agent: {quality.data.unknownAgent}
          </Link>
          <Link className="underline" to="/issues?noproject=1">
            No project: {quality.data.noProject}
          </Link>
        </CardContent>
      </Card>
    ) : null,
  };

  return (
    <Page
      title="Overview"
      description="Everything Linear has sent, including archived and deleted issues."
      actions={
        <Button size="sm" variant="outline" onClick={() => setLayoutOpen(true)}>
          Customize layout
        </Button>
      }
    >
      <TimeTravelBar />
      <OverviewLayoutDialog open={layoutOpen} onOpenChange={setLayoutOpen} onSave={setLayout} />
      <div className="flex flex-col" style={{ gap: "var(--layout-gap)" }}>
        <WorkspaceHeatmap />
        {layout.order.map((id) => {
          if (!layout.visible[id]) return null;
          const section = sections[id];
          return section ? <section key={id}>{section}</section> : null;
        })}
      </div>
    </Page>
  );
}

function Stat({ label, value, hint, tip }: { label: string; value: string | number; hint?: string; tip?: string }) {
  return (
    <Card className="h-full">
      <CardHeader className="gap-1.5 pb-2">
        <CardDescription className="text-xs font-medium tracking-wide uppercase">
          {tip ? <Tip label={label} tip={tip} /> : label}
        </CardDescription>
        <CardTitle className="text-3xl leading-9 font-semibold tracking-tight tabular-nums">
          {typeof value === "number" ? <AnimatedNumber value={value} /> : value}
        </CardTitle>
      </CardHeader>
      {hint ? <CardContent className="mt-auto text-sm text-muted-foreground">{hint}</CardContent> : null}
    </Card>
  );
}

function Tip({ label, tip }: { label: string; tip: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="cursor-help underline decoration-dotted">{label}</span>
      </TooltipTrigger>
      <TooltipContent>{tip}</TooltipContent>
    </Tooltip>
  );
}

function OrphanList({ title, issues }: { title: string; issues: NonNullable<OverviewResponse["ticketsWithoutPr"]> }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {issues.length === 0 ? <p className="text-muted-foreground">None in this filter.</p> : null}
        {issues.map((issue) => (
          <div key={issue.id} className="flex flex-col gap-1">
            <IssueTitle issue={issue} />
            <IssueMeta issue={issue} />
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

function Mini({ label, value, hint, href, tip }: { label: string; value: number; hint?: string; href?: string; tip?: string }) {
  const body = (
    <Card className="h-full">
      <CardHeader className="gap-1 pb-1">
        <CardDescription className="truncate text-xs font-medium tracking-wide uppercase">
          {tip ? <Tip label={label} tip={tip} /> : label}
        </CardDescription>
        <CardTitle className="text-xl leading-7 font-semibold tabular-nums">
          <AnimatedNumber value={value} />
        </CardTitle>
      </CardHeader>
      {hint ? <CardContent className="mt-auto truncate text-xs text-muted-foreground">{hint}</CardContent> : null}
    </Card>
  );
  return href ? <Link to={href}>{body}</Link> : body;
}