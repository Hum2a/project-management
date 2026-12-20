import { Calendar, ExternalLink, Flag, Gauge, Kanban } from "@/components/animate-ui";
import { useMemo, useState } from "react";
import { Link, useParams } from "react-router";
import { ShieldAlert } from "lucide-react";
import { NarrativeCard } from "@/components/narrative-card";
import { ProjectBurndown } from "@/components/project-burndown";
import { ProjectForecast } from "@/components/project-forecast";
import { ProjectScope } from "@/components/project-scope";
import { AgentMark } from "@/components/agent-mark";
import { Markdown } from "@/components/markdown";
import { IssueMeta, IssueTitle } from "@/components/issue-row";
import { Page } from "@/components/page";
import { QuickAddTicket } from "@/components/quick-add-ticket";
import { BucketChart, TrendChart } from "@/components/series-chart";
import { ErrorState, PageSkeleton } from "@/components/states";
import { KpiCard } from "@/components/ui-kit";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { agentColor, agentLabel } from "@/lib/agents";
import { useLayoutMode } from "@/hooks/use-layout";
import { useApi, useSourcedApi } from "@/lib/api";
import { projectHealth } from "@pm/core";
import { toInsightIssues, useProjectInsights } from "@/lib/insights";
import { healthBadge } from "@/views/analytics/health";
import { formatWhen, percent, shortDay } from "@/lib/format";
import type { ProjectDetail } from "@/lib/types";

export function ProjectPage() {
  const mobile = useLayoutMode() === "mobile";
  const { id = "" } = useParams();
  const { data, error, loading } = useSourcedApi<ProjectDetail>(id ? `/api/projects/${encodeURIComponent(id)}` : null);
  const insights = useProjectInsights(id || null);
  const chartIssues = useMemo(() => toInsightIssues(insights.data?.issues), [insights.data]);
  const [refreshSummary, setRefreshSummary] = useState(false);
  const summary = useApi<{
    aiConfigured: boolean;
    structured: string;
    narrative: string | null;
    cached?: boolean;
    narrativePending?: boolean; limitedReason?: "account" | "site" | null;
    narrativeGeneratedAt?: string | null;
    citations: { id: string; identifier: string | null; title: string | null }[];
  }>(id ? `/api/projects/${encodeURIComponent(id)}/summary${refreshSummary ? "?refresh=1" : ""}` : null);
  if (loading) return <PageSkeleton />;
  if (error || !data) return <Page title="Project"><ErrorState message={error ?? "Not found"} /></Page>;
  const eta = data.eta.projectedDate
    ? formatWhen(data.eta.projectedDate)
    : data.eta.remaining === 0
      ? "Complete"
      : "No recent velocity";
  const maxContrib = Math.max(1, ...data.contributors.map((person) => person.done + person.inProgress));

  return (
    <Page
      title={data.name ?? "Project"}
      description={data.description ?? undefined}
      breadcrumbs={[{ label: "Projects", to: "/projects" }]}
      currentCrumb={data.name ?? id}
      actions={
        <>
          <Button size="sm" variant="outline" asChild>
            <Link to={`/issues?project=${encodeURIComponent(data.id)}`}>
              <Kanban className="size-3.5" />
              All tickets
            </Link>
          </Button>
          {data.url ? (
            <Button size="sm" variant="outline" asChild>
              <a href={data.url} target="_blank" rel="noreferrer">
                <ExternalLink className="size-3.5" />
                Open in Linear
              </a>
            </Button>
          ) : null}
          <QuickAddTicket projectId={data.id} projectName={data.name} />
        </>
      }
    >
      <div className="bits-stagger grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard
          compact
          label="Projected ETA"
          value={eta}
          hint={`${data.eta.remaining} remaining · ${data.eta.weeklyVelocity.toFixed(1)}/wk`}
          icon={<Gauge className="size-4" />}
          tone="info"
        />
        <KpiCard
          compact
          label="Target date"
          value={formatWhen(data.targetDate)}
          icon={<Calendar className="size-4" />}
        />
        <KpiCard
          compact
          label="State"
          value={data.state ?? "—"}
          icon={<Flag className="size-4" />}
          tone="success"
        />
        <KpiCard
          compact
          label="Blocked"
          value={data.blocked.length}
          hint={data.blocked.length === 0 ? "Clear path" : "Needs unblocking"}
          icon={<ShieldAlert className="size-4" />}
          tone={data.blocked.length > 0 ? "danger" : "neutral"}
        />
      </div>

      {insights.data ? (() => {
        const project = insights.data.project;
        if (!project || project.id !== data.id) return null;
        const health = projectHealth(project, chartIssues ?? [], insights.data.projectUpdates, new Date());
        return (
          <Card size="sm">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <span>Health assessment</span>
                {healthBadge(health.level, health.score)}
              </CardTitle>
            </CardHeader>
            <CardContent>
              <ul className="flex flex-wrap gap-2 text-xs text-muted-foreground">
                {health.reasons.map((reason) => (
                  <li key={reason} className="rounded-md border bg-muted/35 px-2.5 py-1">
                    {reason}
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        );
      })() : null}

      {summary.data?.structured ? (
        <NarrativeCard
          title="Project summary"
          structured={summary.data.structured}
          narrative={summary.data.narrative}
          aiConfigured={summary.data.aiConfigured}
          citations={summary.data.citations}
          cached={summary.data.cached}
          narrativePending={summary.data.narrativePending}
          narrativeLimited={summary.data.limitedReason ?? null}
          narrativeGeneratedAt={summary.data.narrativeGeneratedAt}
          onRefresh={() => setRefreshSummary(true)}
          refreshing={refreshSummary && summary.loading}
        />
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <span>Milestones</span>
            <Badge variant="secondary" className="tabular-nums">{data.milestones.length}</Badge>
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {data.milestones.length === 0 ? <p className="text-muted-foreground">No milestones.</p> : null}
          {data.milestones.map((milestone) => {
            const pct = percent(milestone.completedCount, milestone.issueCount);
            return (
              <div key={milestone.id} className="flex flex-col gap-1.5 rounded-lg border bg-muted/20 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Link to={`/issues?milestone=${milestone.id}`} className="font-medium hover:text-primary hover:underline">
                    {milestone.name}
                  </Link>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {milestone.completedCount}/{milestone.issueCount} ({pct}%)
                    {milestone.targetDate ? ` · ${formatWhen(milestone.targetDate)}` : ""}
                  </span>
                </div>
                <Progress value={pct} />
              </div>
            );
          })}
        </CardContent>
      </Card>

      <div className="bits-stagger grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Burn-up</CardTitle>
          </CardHeader>
          <CardContent>
            {mobile ? (
              <TrendChart
                tooltip="click"
                markers
                data={data.burnup.map((row) => ({ label: shortDay(row.week), completed: row.completed }))}
                config={{ completed: { label: "Completed", color: "var(--chart-2)" } }}
              />
            ) : (
              <TrendChart
                data={data.burnup.map((row) => ({ label: shortDay(row.week), scope: row.scope, completed: row.completed }))}
                config={{
                  scope: { label: "Scope", color: "var(--chart-1)" },
                  completed: { label: "Completed", color: "var(--chart-2)" },
                }}
              />
            )}
          </CardContent>
        </Card>
        <ProjectBurndown projectId={data.id} project={insights.data?.project} issues={chartIssues} />
        <ProjectForecast projectId={data.id} remaining={data.eta.remaining} issues={chartIssues} />
        <ProjectScope projectId={data.id} issues={chartIssues} />
        <Card>
          <CardHeader>
            <CardTitle>Commits per week</CardTitle>
          </CardHeader>
          <CardContent>
            {(data.commits ?? []).length === 0 ? <p className="text-muted-foreground">No mapped repository commits yet.</p> : (
              <TrendChart
                tooltip={mobile ? "click" : "hover"}
                markers={mobile}
                data={(data.commits ?? []).map((row) => ({ label: shortDay(row.week), commits: row.commits }))}
                config={{ commits: { label: "Commits", color: "var(--chart-3)" } }}
              />
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Status distribution</CardTitle>
          </CardHeader>
          <CardContent>
            <BucketChart
              tooltip={mobile ? "click" : "hover"}
              ticks={mobile ? "sparse" : "all"}
              data={data.status.map((row) => ({ label: row.stateName ?? "Unknown", count: row.count }))}
            />
          </CardContent>
        </Card>
      </div>

      <div className="bits-stagger grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Contributors</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {data.contributors.map((person) => {
              const share = Math.max(4, Math.round(((person.done + person.inProgress) / maxContrib) * 100));
              return (
                <div key={person.agentKey} className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between gap-3 text-sm">
                    <Link to={person.agentKey === "unassigned" ? "/issues" : `/agents/${encodeURIComponent(person.agentKey)}`} className="flex items-center gap-2 font-medium hover:underline">
                      <AgentMark agentKey={person.agentKey === "unassigned" ? null : person.agentKey} />
                      {agentLabel(person.agentKey === "unassigned" ? null : person.agentKey)}
                    </Link>
                    <span className="text-xs text-muted-foreground tabular-nums">{person.done} done · {person.inProgress} active</span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                    <div
                      className="h-full rounded-full"
                      style={{
                        width: `${share}%`,
                        background: person.agentKey === "unassigned" ? "var(--muted-foreground)" : agentColor(person.agentKey),
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <span>Blocked</span>
              <Badge variant={data.blocked.length > 0 ? "destructive" : "secondary"} className="tabular-nums">
                {data.blocked.length}
              </Badge>
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col divide-y">
            {data.blocked.length === 0 ? <p className="text-muted-foreground">Nothing blocked.</p> : null}
            {data.blocked.map((issue) => (
              <div key={issue.id} className="flex flex-col gap-1 py-2.5 first:pt-0 last:pb-0">
                <IssueTitle issue={issue} />
                <IssueMeta issue={issue} />
              </div>
            ))}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Activity</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {(data.activity ?? []).length === 0 ? <p className="text-muted-foreground">No project updates, documents, or completions yet.</p> : null}
          {(data.activity ?? []).map((item) => (
            <article key={`${item.kind}-${item.id}`} className="rounded-lg border bg-muted/20 p-3">
              <div className="mb-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <Badge variant="outline" className="capitalize">
                  {item.kind === "document" ? "Document" : item.kind === "milestone" ? "Milestone" : item.kind === "issue" ? "Completed" : "Update"}
                </Badge>
                {item.health ? <Badge variant="secondary">{item.health}</Badge> : null}
                {item.at ? <span className="tabular-nums">{formatWhen(item.at)}</span> : null}
              </div>
              {item.kind === "document" ? (
                <Link className="font-medium hover:underline" to={`/documents/${item.id}`}>{item.title ?? "Document"}</Link>
              ) : item.kind === "milestone" ? (
                <Link className="font-medium hover:underline" to={`/issues?milestone=${item.id}`}>{item.title ?? "Milestone"}</Link>
              ) : item.kind === "issue" ? (
                <Link className="font-medium hover:underline" to={`/issues/${item.identifier ?? item.id}`}>{item.identifier ? `${item.identifier} ` : ""}{item.title ?? "Issue"}</Link>
              ) : item.body ? (
                <Markdown value={item.body} />
              ) : null}
            </article>
          ))}
        </CardContent>
      </Card>
    </Page>
  );
}
