import { Activity, CircleCheckBig as CheckCircle2, Clock, Kanban } from "@/components/animate-ui";
import { useState } from "react";
import { Link, useParams } from "react-router";
import { GitCompareArrows, GitMerge } from "lucide-react";
import { NarrativeCard } from "@/components/narrative-card";
import { MobileAgent } from "@/components/mobile/agent";
import { AgentMark } from "@/components/agent-mark";
import { useLayoutMode } from "@/hooks/use-layout";
import { Heatmap } from "@/components/heatmap";
import { IssueMeta, IssueTitle } from "@/components/issue-row";
import { Page } from "@/components/page";
import { BucketChart, TrendChart } from "@/components/series-chart";
import { ErrorState, PageSkeleton } from "@/components/states";
import { KpiCard } from "@/components/ui-kit";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { agentColor, agentLabel } from "@/lib/agents";
import { useApi, useSourcedApi } from "@/lib/api";
import { formatDuration, formatWhenTime, shortDay } from "@/lib/format";
import type { AgentProfile } from "@/lib/types";

export function AgentPage() {
  const mode = useLayoutMode();
  const { key = "" } = useParams();
  const { data, error, loading } = useSourcedApi<AgentProfile>(key ? `/api/agents/${encodeURIComponent(key)}` : null);
  const [refreshStandup, setRefreshStandup] = useState(false);
  const standup = useApi<{
    aiConfigured: boolean; structured: string; narrative: string | null;
    cached?: boolean; narrativePending?: boolean; limitedReason?: "account" | "site" | null; narrativeGeneratedAt?: string | null;
  }>(key ? `/api/agents/${encodeURIComponent(key)}/standup${refreshStandup ? "?refresh=1" : ""}` : null);
  if (loading) return <PageSkeleton />;
  if (error || !data) return <Page title="Agent"><ErrorState message={error ?? "No data"} /></Page>;
  const week = standup.data?.structured ? (
    <NarrativeCard
      title="This week"
      structured={standup.data.structured}
      narrative={standup.data.aiConfigured ? standup.data.narrative : null}
      aiConfigured
      cached={standup.data.cached}
      narrativePending={standup.data.narrativePending}
        narrativeLimited={standup.data.limitedReason ?? null}
      narrativeGeneratedAt={standup.data.narrativeGeneratedAt}
      onRefresh={() => setRefreshStandup(true)}
      refreshing={refreshStandup && standup.loading}
    />
  ) : null;
  if (mode === "mobile") return <MobileAgent data={data} summary={week} />;
  const maxProjectTotal = Math.max(1, ...data.projects.map((p) => p.done + p.inProgress + p.inReview));

  return (
    <Page
      title={agentLabel(data.agentKey)}
      description="Individual delivery pace, activity rhythm, active queue, and recent handoffs."
      breadcrumbs={[{ label: "Agents", to: "/agents" }]}
      currentCrumb={agentLabel(data.agentKey)}
      actions={
        <div className="flex items-center gap-2">
          <Button size="sm" variant="outline" asChild>
            <Link to={`/issues?agent=${encodeURIComponent(data.agentKey)}`}>
              <Kanban className="size-3.5" />
              View issues
            </Link>
          </Button>
          <Button size="sm" variant="outline" asChild>
            <Link to={`/agents/compare?a=${encodeURIComponent(data.agentKey)}`}>
              <GitCompareArrows className="size-3.5" />
              Compare
            </Link>
          </Button>
          <AgentMark agentKey={data.agentKey} className="size-8 text-xs" />
        </div>
      }
    >
      <div className="bits-stagger grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard compact label="Completed" value={data.done} icon={<CheckCircle2 className="size-4" />} tone="success" />
        <KpiCard compact label="In flight" value={data.wip} icon={<Activity className="size-4" />} tone="warning" />
        <KpiCard
          compact
          label="PRs merged"
          value={`${data.prsMerged ?? 0}/${data.prsOpened ?? 0}`}
          hint="Merged of opened"
          icon={<GitMerge className="size-4" />}
          tone="info"
        />
        <KpiCard compact label="Median cycle" value={formatDuration(data.medianCycleMs)} icon={<Clock className="size-4" />} />
      </div>

      {week}

      <Card>
        <CardHeader>
          <CardTitle>Activity</CardTitle>
        </CardHeader>
        <CardContent>
          <Heatmap cells={data.heatmap} />
        </CardContent>
      </Card>

      <div className="bits-stagger grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Throughput</CardTitle>
          </CardHeader>
          <CardContent>
            <TrendChart
              data={data.throughput.map((row) => ({ label: shortDay(row.week), done: row.done }))}
              config={{ done: { label: "Completed", color: "var(--chart-2)" } }}
            />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Cycle time</CardTitle>
          </CardHeader>
          <CardContent>
            <BucketChart data={data.cycleBuckets} />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Lead time</CardTitle>
          </CardHeader>
          <CardContent>
            <BucketChart data={data.leadBuckets} color="var(--chart-4)" />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Projects</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {data.projects.length === 0 ? <p className="text-muted-foreground">No project attribution yet.</p> : null}
            {data.projects.map((project) => {
              const total = project.done + project.inProgress + project.inReview;
              const share = Math.max(4, Math.round((total / maxProjectTotal) * 100));
              return (
                <div key={project.projectId ?? project.projectName} className="flex flex-col gap-1">
                  <div className="flex items-center justify-between gap-3 text-sm">
                    {project.projectId ? (
                      <Link to={`/projects/${project.projectId}`} className="truncate font-medium hover:text-primary hover:underline">
                        {project.projectName}
                      </Link>
                    ) : (
                      <span className="truncate">{project.projectName}</span>
                    )}
                    <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                      {project.done} done · {project.inProgress + project.inReview} active
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                    <div className="h-full rounded-full" style={{ width: `${share}%`, background: agentColor(data.agentKey) }} />
                  </div>
                </div>
              );
            })}
          </CardContent>
        </Card>
      </div>

      <div className="bits-stagger grid grid-cols-1 gap-4 lg:grid-cols-2">
        <IssueList title="Current work" issues={data.wipItems} />
        <IssueList title="Recent completions" issues={data.recentCompletions} />
      </div>

      <div className="bits-stagger grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <span>Handoffs</span>
              <Badge variant="secondary" className="tabular-nums">{data.handoffs.length}</Badge>
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col divide-y">
            {data.handoffs.length === 0 ? <p className="text-muted-foreground">No label swaps recorded.</p> : null}
            {data.handoffs.map((handoff, index) => (
              <div key={`${handoff.issueId}-${index}`} className="flex flex-col gap-0.5 py-2 first:pt-0 last:pb-0">
                <span className="text-xs text-muted-foreground tabular-nums">{formatWhenTime(handoff.occurredAt)}</span>
                <span className="text-sm">
                  <Badge variant="outline" className="mr-1.5">{handoff.direction === "in" ? "From" : "To"}</Badge>
                  <span className="font-medium">{agentLabel(handoff.direction === "in" ? handoff.from : handoff.to)}</span>
                  <span className="text-muted-foreground"> · {handoff.identifier} {handoff.title}</span>
                </span>
              </div>
            ))}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <span>Pull requests</span>
              <Badge variant="secondary" className="tabular-nums">{data.pullRequests.length}</Badge>
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col divide-y">
            {data.pullRequests.length === 0 ? <p className="text-muted-foreground">No linked GitHub pull requests.</p> : null}
            {data.pullRequests.map((pull) => (
              <a
                key={pull.url ?? pull.title}
                href={pull.url ?? undefined}
                className="truncate py-2 text-sm first:pt-0 last:pb-0 hover:text-primary hover:underline"
                target="_blank"
                rel="noreferrer"
              >
                <span className="font-mono text-xs text-muted-foreground">{pull.identifier}</span> · {pull.title ?? pull.url}
              </a>
            ))}
          </CardContent>
        </Card>
      </div>
    </Page>
  );
}

function IssueList({ title, issues }: { title: string; issues: AgentProfile["wipItems"] }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <span>{title}</span>
          <Badge variant="secondary" className="tabular-nums">{issues.length}</Badge>
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col divide-y">
        {issues.length === 0 ? <p className="text-muted-foreground">Nothing here.</p> : null}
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
