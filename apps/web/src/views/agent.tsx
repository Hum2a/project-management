import { Link, useParams } from "react-router";
import { NarrativeCard } from "@/components/narrative-card";
import { MobileAgent } from "@/components/mobile/agent";
import { AgentMark } from "@/components/agent-mark";
import { useLayoutMode } from "@/hooks/use-layout";
import { Heatmap } from "@/components/heatmap";
import { IssueMeta, IssueTitle } from "@/components/issue-row";
import { Page } from "@/components/page";
import { BucketChart, TrendChart } from "@/components/series-chart";
import { ErrorState, PageSkeleton } from "@/components/states";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { agentLabel } from "@/lib/agents";
import { useApi, useSourcedApi } from "@/lib/api";
import { formatDuration, formatWhenTime, shortDay } from "@/lib/format";
import type { AgentProfile } from "@/lib/types";

export function AgentPage() {
  const mode = useLayoutMode();
  const { key = "" } = useParams();
  const { data, error, loading } = useSourcedApi<AgentProfile>(key ? `/api/agents/${encodeURIComponent(key)}` : null);
  const standup = useApi<{ aiConfigured: boolean; structured: string; narrative: string | null }>(
    key ? `/api/agents/${encodeURIComponent(key)}/standup` : null,
  );
  if (loading) return <PageSkeleton />;
  if (error || !data) return <Page title="Agent"><ErrorState message={error ?? "No data"} /></Page>;
  const week = standup.data?.structured ? (
    <NarrativeCard
      title="This week"
      structured={standup.data.structured}
      narrative={standup.data.aiConfigured ? standup.data.narrative : null}
      aiConfigured
    />
  ) : null;
  if (mode === "mobile") return <MobileAgent data={data} summary={week} />;
  return (
    <Page
      title={agentLabel(data.agentKey)}
      description={`${data.done} done · ${data.wip} in flight · ${data.prsMerged ?? 0} PRs merged of ${data.prsOpened ?? 0} opened · median cycle ${formatDuration(data.medianCycleMs)}`}
      actions={<AgentMark agentKey={data.agentKey} className="size-9 text-sm" />}
    >
      {week}
      <Card>
        <CardHeader>
          <CardTitle>Activity</CardTitle>
        </CardHeader>
        <CardContent>
          <Heatmap cells={data.heatmap} />
        </CardContent>
      </Card>
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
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
          <CardContent className="flex flex-col gap-2">
            {data.projects.map((project) => (
              <div key={project.projectId ?? project.projectName} className="flex items-center justify-between gap-3">
                {project.projectId ? (
                  <Link to={`/projects/${project.projectId}`} className="hover:underline">
                    {project.projectName}
                  </Link>
                ) : (
                  <span>{project.projectName}</span>
                )}
                <span className="text-muted-foreground tabular-nums">
                  {project.done} done · {project.inProgress + project.inReview} active
                </span>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <IssueList title="Current work" issues={data.wipItems} />
        <IssueList title="Recent completions" issues={data.recentCompletions} />
      </div>
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Handoffs</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-2">
            {data.handoffs.length === 0 ? <p className="text-muted-foreground">No label swaps recorded.</p> : null}
            {data.handoffs.map((handoff, index) => (
              <div key={`${handoff.issueId}-${index}`} className="flex flex-col gap-0.5">
                <span className="text-muted-foreground">{formatWhenTime(handoff.occurredAt)}</span>
                <span>
                  {handoff.direction === "in" ? "From" : "To"} {agentLabel(handoff.direction === "in" ? handoff.from : handoff.to)} · {handoff.identifier} {handoff.title}
                </span>
              </div>
            ))}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Pull requests</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-2">
            {data.pullRequests.length === 0 ? <p className="text-muted-foreground">No linked GitHub pull requests.</p> : null}
            {data.pullRequests.map((pull) => (
              <a key={pull.url ?? pull.title} href={pull.url ?? undefined} className="hover:underline" target="_blank" rel="noreferrer">
                {pull.identifier} · {pull.title ?? pull.url}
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
        <CardTitle>{title}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {issues.length === 0 ? <p className="text-muted-foreground">Nothing here.</p> : null}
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
