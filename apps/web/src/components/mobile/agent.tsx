import type { ReactNode } from "react";
import { Link } from "react-router";
import { AgentMark } from "@/components/agent-mark";
import { Heatmap } from "@/components/heatmap";
import { IssueMeta, IssueTitle } from "@/components/issue-row";
import { MobileFrame } from "@/components/mobile-frame";
import { TrendChart } from "@/components/series-chart";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { agentLabel } from "@/lib/agents";
import { formatDuration, shortDay } from "@/lib/format";
import type { AgentProfile } from "@/lib/types";

export function MobileAgent({ data, summary }: { data: AgentProfile; summary?: ReactNode }) {
  return (
    <MobileFrame
      title={agentLabel(data.agentKey)}
      description={`${data.done} done · cycle ${formatDuration(data.medianCycleMs)}`}
      back
      breadcrumbs={[{ label: "Agents", to: "/agents" }]}
      currentCrumb={agentLabel(data.agentKey)}
    >
      <div className="mb-4 flex items-center gap-3">
        <AgentMark agentKey={data.agentKey} className="size-14 text-base" />
        <p className="text-sm text-muted-foreground">{data.wip} in flight · lead {formatDuration(data.medianLeadMs)}</p>
      </div>
      {summary}
      <Card>
        <CardHeader>
          <CardTitle>Activity</CardTitle>
        </CardHeader>
        <CardContent>
          <Heatmap cells={data.heatmap} windowWeeks={12} />
        </CardContent>
      </Card>
      <Card className="mt-4">
        <CardHeader>
          <CardTitle>Completed</CardTitle>
        </CardHeader>
        <CardContent>
          <TrendChart
            data={data.throughput.map((row) => ({ label: shortDay(row.week), done: row.done }))}
            config={{ done: { label: "Completed", color: "var(--chart-2)" } }}
            tooltip="click"
            markers
            className="aspect-auto h-40 w-full"
          />
        </CardContent>
      </Card>
      <section className="mt-4 flex flex-col gap-3">
        <h2 className="text-sm font-medium">Current work</h2>
        {data.wipItems.length === 0 ? <p className="text-muted-foreground">Nothing in flight.</p> : null}
        {data.wipItems.map((issue) => (
          <div key={issue.id} className="flex flex-col gap-1 rounded-xl border p-3">
            <IssueTitle issue={issue} />
            <IssueMeta issue={issue} />
          </div>
        ))}
      </section>
      <section className="mt-4 flex flex-col gap-2">
        <h2 className="text-sm font-medium">Projects</h2>
        {data.projects.map((project) =>
          project.projectId ? (
            <Link key={project.projectId} to={`/projects/${project.projectId}`} className="flex min-h-11 items-center justify-between">
              <span>{project.projectName}</span>
              <span className="text-muted-foreground tabular-nums">{project.done} done</span>
            </Link>
          ) : (
            <div key={project.projectName} className="flex min-h-11 items-center justify-between">
              <span>{project.projectName}</span>
              <span className="text-muted-foreground tabular-nums">{project.done} done</span>
            </div>
          ),
        )}
      </section>
    </MobileFrame>
  );
}
