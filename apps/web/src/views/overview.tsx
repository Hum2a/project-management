import {
  Activity,
  TriangleAlert as AlertTriangle,
  CircleCheckBig as CheckCircle2,
  Clock,
  Flame,
  Mail as Inbox,
  Layers,
  SlidersHorizontal,
  Sparkles,
} from "@/components/animate-ui";
import { useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router";
import { ArrowUpRight, Ban, GitPullRequest } from "lucide-react";
import { HistoricalOverview } from "@/components/historical";
import { TimeTravelBar } from "@/components/time-travel-bar";
import { CaptureCard } from "@/components/export-png";
import { LiveActivityTicker } from "@/components/live-activity-ticker";
import { WorkspaceHeatmap } from "@/components/workspace-heatmap";
import { MobileOverview } from "@/components/mobile/overview";
import { OverviewLayoutDialog } from "@/components/overview-layout-dialog";
import { Page } from "@/components/page";
import { OPEN_APPROVAL_TICKETS } from "@/lib/ticket-workflows";
import { QuickAddTicket } from "@/components/quick-add-ticket";
import { SourceBadge } from "@/components/source-badge";
import { DeltaPill, KpiCard, StatusDot } from "@/components/ui-kit";
import { useLayoutMode } from "@/hooks/use-layout";
import { TrendChart } from "@/components/series-chart";
import { EmptyState, ErrorState, PageSkeleton } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useApi, useSourcedApi } from "@/lib/api";
import { scopeQuery } from "@/lib/scope";
import { delta, shortDay } from "@/lib/format";
import { readOverviewLayout, type OverviewCardId } from "@/lib/overview-layout";
import { usePreferenceRefresh } from "@/lib/preferences-sync";
import type { OverviewResponse } from "@/lib/types";
import { IssueMeta, IssueTitle } from "@/components/issue-row";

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
  usePreferenceRefresh("overviewLayout", () => setLayout(readOverviewLayout()));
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
  if (error || !data)
    return (
      <Page title="Overview">
        <ErrorState message={error ?? "No data"} />
      </Page>
    );
  const approvalLink = (
    <Button size="sm" variant="outline" asChild>
      <Link to={OPEN_APPROVAL_TICKETS}>Open approvals</Link>
    </Button>
  );
  if (mode === "mobile") {
    return (
      <MobileOverview
        data={data}
        top={
          <>
            <TimeTravelBar />
            {approvalLink}
          </>
        }
      />
    );
  }
  const weeks = data.weeks.map((week) => ({ label: shortDay(week.week), created: week.created, completed: week.completed }));
  const weekDelta = delta(data.compare.thisCompleted, data.compare.lastCompleted);
  const createdDelta = delta(data.compare.thisCreated, data.compare.lastCreated);
  const needsAttention = data.totals.blocked > 0 || data.totals.stale > 0 || data.github.pending > 0;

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
        <div className="bits-stagger grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <KpiCard
            label="Issues"
            value={data.totals.created}
            hint={`${data.totals.archived} archived · ${data.totals.deleted} deleted`}
            icon={<Layers className="size-4" />}
            tone="info"
            href="/issues"
          />
          <KpiCard
            label="Done"
            value={data.totals.completed}
            hint={
              <span className="inline-flex items-center gap-1.5">
                <DeltaPill value={weekDelta} />
                <span>vs last week</span>
              </span>
            }
            icon={<CheckCircle2 className="size-4" />}
            tone="success"
            href="/issues?state=Done"
          />
          <KpiCard
            label="In flight"
            value={data.totals.inFlight}
            hint={`${data.totals.inProgress} in progress · ${data.totals.inReview} in review`}
            icon={<Activity className="size-4" />}
            tone="warning"
            href="/flow"
          />
          <KpiCard
            label="Completion streak"
            value={`${data.streak.currentDays}d`}
            hint={`Longest ${data.streak.longestDays}d`}
            tip={HINTS.streak}
            icon={<Flame className="size-4" />}
            tone={data.streak.currentDays > 0 ? "success" : "neutral"}
          />
        </div>
      </CaptureCard>
    ),
    "stats-mini": (
      <div className="bits-stagger grid grid-cols-2 gap-3 lg:grid-cols-4 xl:grid-cols-7">
        <KpiCard compact label="Created this week" value={data.compare.thisCreated} hint={<DeltaPill value={createdDelta} />} />
        <KpiCard
          compact
          label="Blocked"
          value={data.totals.blocked}
          href="/issues?blocked=1"
          tone={data.totals.blocked > 0 ? "danger" : "neutral"}
        />
        <KpiCard
          compact
          label="Stale"
          value={data.totals.stale}
          href="/issues?stale=1"
          tip={HINTS.stale}
          tone={data.totals.stale > 0 ? "warning" : "neutral"}
        />
        <KpiCard compact label="Canceled" value={data.totals.canceled} />
        <KpiCard
          compact
          label="GitHub pending"
          value={data.github.pending}
          hint={data.github.status}
          href="/pending"
          tone={data.github.pending > 0 ? "info" : "neutral"}
        />
        <KpiCard compact label="Linked PRs" value={data.github.linkedPullRequests} href="/pulls" />
        <KpiCard compact label="PRs merged" value={data.prsMerged ?? 0} href="/pulls?state=merged" tone="success" />
      </div>
    ),
    "by-source":
      data.bySource && data.bySource.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium tracking-wide uppercase text-muted-foreground">Sources</span>
          {data.bySource.map((row) => (
            <Link
              key={row.sourceKind}
              to={`/issues?source=${encodeURIComponent(row.sourceKind)}`}
              className="inline-flex items-center gap-2 rounded-full border bg-card px-2.5 py-1 text-xs transition-all duration-200 hover:bg-accent/50"
            >
              <SourceBadge kind={row.sourceKind} />
              <span className="font-medium tabular-nums">{row.count}</span>
            </Link>
          ))}
        </div>
      ) : null,
    "weekly-chart": (
      <CaptureCard filename="overview-weekly.png">
        <Card>
          <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2">
            <div>
              <CardTitle>Created and completed</CardTitle>
              <CardDescription>Weekly counts across the whole archive. Sync phase: {data.sync.phase}.</CardDescription>
            </div>
            <Button size="sm" variant="ghost" asChild>
              <Link to="/flow" className="gap-1 text-xs">
                Open flow
                <ArrowUpRight className="size-3.5" />
              </Link>
            </Button>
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
            {data.sync.lastError ? (
              <div className="mt-3 flex items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                <AlertTriangle className="size-3.5 shrink-0" />
                <span>Last sync error: {data.sync.lastError}</span>
              </div>
            ) : null}
          </CardContent>
        </Card>
      </CaptureCard>
    ),
    orphans: (
      <div className="bits-stagger grid grid-cols-1 gap-4 lg:grid-cols-2">
        <OrphanList title="Tickets with no pull request" issues={data.ticketsWithoutPr ?? []} href="/issues?hasPr=0" />
        <OrphanList title="Pull requests with no ticket" issues={data.prsWithoutTicket ?? []} href="/pulls" />
      </div>
    ),
    "data-quality": quality.data ? (
      <Card>
        <CardHeader>
          <CardTitle>Data quality</CardTitle>
          <CardDescription>
            Click any metric to inspect matching tickets. Known agents include grok, muse, dot, claude, antigravity, masterb8er, bgr8m8,
            lifesmart-junior, adens-bot, slopbot, opencode, tepig, and humza.
          </CardDescription>
        </CardHeader>
        <CardContent className="bits-stagger grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
          <QualityTile label="Completed with no agent" value={quality.data.completedUnattributed} to="/issues?noagent=1" />
          <QualityTile label="Completed with no pickup" value={quality.data.completedNoPickup} to="/issues?nopickup=1" />
          <QualityTile label="Unknown agent" value={quality.data.unknownAgent} to="/issues?unknownagent=1" />
          <QualityTile label="No project" value={quality.data.noProject} to="/issues?noproject=1" />
        </CardContent>
      </Card>
    ) : null,
  };

  return (
    <Page
      title="Overview"
      description="Command center across Linear, GitHub, and native project tickets."
      actions={
        <>
          <Button size="sm" variant="outline" asChild>
            <Link to="/ask">
              <Sparkles className="size-3.5" />
              Ask archive
            </Link>
          </Button>
          <Button size="sm" variant="outline" onClick={() => setLayoutOpen(true)}>
            <SlidersHorizontal className="size-3.5" />
            Customize layout
          </Button>
          {approvalLink}
          <QuickAddTicket />
        </>
      }
    >
      <TimeTravelBar />
      <OverviewLayoutDialog open={layoutOpen} onOpenChange={setLayoutOpen} onSave={setLayout} />
      {needsAttention ? (
        <div className="surface-card flex flex-wrap items-center gap-2 rounded-xl border bg-card px-3.5 py-2.5 text-sm">
          <span className="inline-flex items-center gap-2 text-xs font-medium tracking-wide uppercase text-muted-foreground">
            <StatusDot tone={data.totals.blocked > 0 ? "danger" : "warning"} />
            Attention
          </span>
          {data.totals.blocked > 0 ? (
            <Button size="xs" variant="outline" asChild className="rounded-full">
              <Link to="/blockers">
                <Ban className="size-3 text-destructive" />
                {data.totals.blocked} blocked
              </Link>
            </Button>
          ) : null}
          {data.totals.stale > 0 ? (
            <Button size="xs" variant="outline" asChild className="rounded-full">
              <Link to="/issues?stale=1">
                <Clock className="size-3 text-[var(--status-warning)]" />
                {data.totals.stale} stale
              </Link>
            </Button>
          ) : null}
          {data.github.pending > 0 ? (
            <Button size="xs" variant="outline" asChild className="rounded-full">
              <Link to="/pending">
                <Inbox className="size-3 text-[var(--status-info)]" />
                {data.github.pending} pending sync
              </Link>
            </Button>
          ) : null}
          <Button size="xs" variant="ghost" asChild className="ml-auto rounded-full text-xs text-muted-foreground">
            <Link to="/pulls">
              <GitPullRequest className="size-3" />
              View PRs
            </Link>
          </Button>
        </div>
      ) : null}
      <div className="bits-stagger flex flex-col" style={{ gap: "var(--layout-gap)" }}>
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

function QualityTile({ label, value, to }: { label: string; value: number; to: string }) {
  return (
    <Link
      to={to}
      data-motion-card=""
      className="group flex items-center justify-between gap-3 rounded-lg border bg-muted/25 px-3 py-2.5 transition-all duration-200 hover:bg-accent/50"
    >
      <span className="min-w-0 truncate text-xs text-muted-foreground group-hover:text-foreground">{label}</span>
      <Badge variant={value > 0 ? "secondary" : "outline"} className="shrink-0 tabular-nums">
        {value}
      </Badge>
    </Link>
  );
}

function OrphanList({ title, issues, href }: { title: string; issues: NonNullable<OverviewResponse["ticketsWithoutPr"]>; href: string }) {
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <CardTitle className="flex items-center gap-2">
          <span>{title}</span>
          <Badge variant="secondary" className="tabular-nums">
            {issues.length}
          </Badge>
        </CardTitle>
        <Button size="xs" variant="ghost" asChild>
          <Link to={href} className="gap-1 text-xs text-muted-foreground">
            View all
            <ArrowUpRight className="size-3" />
          </Link>
        </Button>
      </CardHeader>
      <CardContent className="bits-stagger flex flex-col divide-y">
        {issues.length === 0 ? <p className="py-1 text-muted-foreground">None in this filter.</p> : null}
        {issues.map((issue) => (
          <div key={issue.id} className="flex flex-col gap-1 py-2.5 first:pt-0 last:pb-0">
            <IssueTitle issue={issue} />
            <IssueMeta issue={issue} />
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
