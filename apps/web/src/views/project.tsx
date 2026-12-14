import { Link, useParams } from "react-router";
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
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { agentLabel } from "@/lib/agents";
import { useLayoutMode } from "@/hooks/use-layout";
import { useApi, useSourcedApi } from "@/lib/api";
import { projectHealth } from "@pm/core";
import { useInsights } from "@/lib/insights";

import { healthBadge } from "@/views/analytics/health";
import { formatWhen, percent, shortDay } from "@/lib/format";
import type { ProjectDetail } from "@/lib/types";

export function ProjectPage() {
  const mobile = useLayoutMode() === "mobile";
  const { id = "" } = useParams();
  const { data, error, loading } = useSourcedApi<ProjectDetail>(id ? `/api/projects/${encodeURIComponent(id)}` : null);
  const insights = useInsights();
  const summary = useApi<{
    aiConfigured: boolean;
    structured: string;
    narrative: string | null;
    citations: { id: string; identifier: string | null; title: string | null }[];
  }>(id ? `/api/projects/${encodeURIComponent(id)}/summary` : null);
  if (loading) return <PageSkeleton />;
  if (error || !data) return <Page title="Project"><ErrorState message={error ?? "Not found"} /></Page>;
  const eta = data.eta.projectedDate
    ? formatWhen(data.eta.projectedDate)
    : data.eta.remaining === 0
      ? "Complete"
      : "No recent velocity";
  return (
    <Page
      title={data.name ?? "Project"}
      description={data.description ?? undefined}
      actions={
        <div className="flex items-center gap-3">
          <Link className="text-sm text-primary hover:underline" to={`/issues?project=${encodeURIComponent(data.id)}`}>
            All tickets
          </Link>
          {data.url ? <a className="text-sm text-primary hover:underline" href={data.url}>Open in Linear</a> : null}
          <QuickAddTicket projectId={data.id} projectName={data.name} />
        </div>
      }
    >
      {insights.data ? (() => {
        const project = insights.data.projects.find((row) => row.id === data.id);
        if (!project) return null;
        const health = projectHealth(project, insights.data.issues, insights.data.projectUpdates, new Date());
        return (
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">Health {healthBadge(health.level, health.score)}</CardTitle>
            </CardHeader>
            <CardContent>
              <ul className="list-inside list-disc text-sm text-muted-foreground">
                {health.reasons.map((reason) => (
                  <li key={reason}>{reason}</li>
                ))}
              </ul>
            </CardContent>
          </Card>
        );
      })() : null}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">ETA</CardTitle>
          </CardHeader>
          <CardContent className="text-muted-foreground">
            {data.eta.remaining} remaining · {data.eta.weeklyVelocity.toFixed(1)} / week · {eta}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Target</CardTitle>
          </CardHeader>
          <CardContent>{formatWhen(data.targetDate)}</CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-base">State</CardTitle>
          </CardHeader>
          <CardContent>{data.state ?? "—"}</CardContent>
        </Card>
      </div>
      {summary.data?.structured ? (
        <NarrativeCard
          title="Project summary"
          structured={summary.data.structured}
          narrative={summary.data.narrative}
          aiConfigured={summary.data.aiConfigured}
          citations={summary.data.citations}
        />
      ) : null}
      <Card>
        <CardHeader>
          <CardTitle>Milestones</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {data.milestones.length === 0 ? <p className="text-muted-foreground">No milestones.</p> : null}
          {data.milestones.map((milestone) => (
            <div key={milestone.id} className="flex flex-col gap-1">
              <div className="flex justify-between gap-3">
                <Link to={`/issues?milestone=${milestone.id}`} className="hover:underline">{milestone.name}</Link>
                <span className="text-muted-foreground tabular-nums">
                  {milestone.completedCount}/{milestone.issueCount}
                  {milestone.targetDate ? ` · ${formatWhen(milestone.targetDate)}` : ""}
                </span>
              </div>
              <Progress value={percent(milestone.completedCount, milestone.issueCount)} />
            </div>
          ))}
        </CardContent>
      </Card>
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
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
        <ProjectBurndown projectId={data.id} />
        <ProjectForecast projectId={data.id} remaining={data.eta.remaining} />
        <ProjectScope projectId={data.id} />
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
            <CardTitle>Status</CardTitle>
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
      <Card>
        <CardHeader>
          <CardTitle>Who worked</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-2">
          {data.contributors.map((person) => (
            <div key={person.agentKey} className="flex items-center justify-between gap-3">
              <Link to={person.agentKey === "unassigned" ? "/issues" : `/agents/${encodeURIComponent(person.agentKey)}`} className="flex items-center gap-2 hover:underline">
                <AgentMark agentKey={person.agentKey === "unassigned" ? null : person.agentKey} />
                {agentLabel(person.agentKey === "unassigned" ? null : person.agentKey)}
              </Link>
              <span className="text-muted-foreground tabular-nums">{person.done} done · {person.inProgress} active</span>
            </div>
          ))}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Activity</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {(data.activity ?? []).length === 0 ? <p className="text-muted-foreground">No project updates, documents, or completions yet.</p> : null}
          {(data.activity ?? []).map((item) => (
            <article key={`${item.kind}-${item.id}`} className="border-b pb-3">
              <p className="text-xs text-muted-foreground">
                {item.kind === "document" ? "Document" : item.kind === "milestone" ? "Milestone complete" : item.kind === "issue" ? "Completed" : "Update"}
                {item.health ? ` · ${item.health}` : ""}
                {item.at ? ` · ${formatWhen(item.at)}` : ""}
              </p>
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
      <Card>
        <CardHeader>
          <CardTitle>Blocked</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {data.blocked.length === 0 ? <p className="text-muted-foreground">Nothing blocked.</p> : null}
          {data.blocked.map((issue) => (
            <div key={issue.id} className="flex flex-col gap-1">
              <IssueTitle issue={issue} />
              <IssueMeta issue={issue} />
            </div>
          ))}
        </CardContent>
      </Card>
    </Page>
  );
}
