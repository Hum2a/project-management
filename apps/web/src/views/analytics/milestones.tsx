import { useMemo, useState } from "react";
import { Link } from "react-router";
import { milestoneTimeline } from "@pm/core";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { agentLabel } from "@/lib/agents";
import { formatWhen, percent } from "@/lib/format";
import type { InsightsResponse } from "@/lib/insights";

export function MilestonesSection({ data }: { data: InsightsResponse }) {
  const [projectId, setProjectId] = useState("");
  const [agentKey, setAgentKey] = useState("");
  const agents = useMemo(
    () => [...new Set(data.issues.map((issue) => issue.agentKey).filter((key): key is string => Boolean(key)))].sort(),
    [data],
  );
  const rows = milestoneTimeline(data.milestones, data.issues, new Date(), {
    projectId: projectId || null,
    agentKey: agentKey || null,
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle>Milestone timeline</CardTitle>
        <CardDescription>Milestones across projects, ordered by target date, with progress and overdue markers.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div className="flex flex-wrap gap-2">
          <select aria-label="Project" className="h-8 rounded-md border bg-transparent px-2 text-sm" value={projectId} onChange={(event) => setProjectId(event.target.value)}>
            <option value="">All projects</option>
            {data.projects.map((project) => (
              <option key={project.id} value={project.id}>{project.name ?? project.id}</option>
            ))}
          </select>
          <select aria-label="Agent" className="h-8 rounded-md border bg-transparent px-2 text-sm" value={agentKey} onChange={(event) => setAgentKey(event.target.value)}>
            <option value="">All agents</option>
            {agents.map((key) => (
              <option key={key} value={key}>{agentLabel(key)}</option>
            ))}
          </select>
        </div>
        {rows.length === 0 ? <p className="text-muted-foreground">No milestones match.</p> : null}
        <ol className="flex flex-col gap-3 border-l pl-4">
          {rows.map((row) => (
            <li key={row.id} className="relative">
              <span className={`absolute -left-[21px] top-1 size-2.5 rounded-full ${row.overdue ? "bg-red-500" : "bg-emerald-500"}`} />
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="font-medium">{row.name ?? "Unnamed milestone"}</span>
                {row.projectId ? (
                  <Link to={`/projects/${encodeURIComponent(row.projectId)}`} className="text-muted-foreground hover:underline">
                    {row.projectName}
                  </Link>
                ) : null}
                <span className="text-muted-foreground">{formatWhen(row.targetDate)}</span>
                {row.overdue ? <Badge variant="destructive">Overdue</Badge> : null}
                <span className="text-xs text-muted-foreground">
                  {row.completed}/{row.total} done{row.agents.length ? ` · ${row.agents.map(agentLabel).join(", ")}` : ""}
                </span>
              </div>
              <Progress value={percent(row.completed, row.total)} className="mt-1 max-w-md" />
            </li>
          ))}
        </ol>
      </CardContent>
    </Card>
  );
}
