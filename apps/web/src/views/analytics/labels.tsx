import { labelAnalytics } from "@pm/core";
import { AgentMark } from "@/components/agent-mark";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { agentLabel } from "@/lib/agents";
import type { InsightsResponse } from "@/lib/insights";

function countsText(counts: Record<string, number>): string {
  return Object.entries(counts)
    .sort((a, b) => b[1] - a[1])
    .map(([label, count]) => `${label} ${count}`)
    .join(" · ");
}

export function LabelsSection({ data }: { data: InsightsResponse }) {
  const result = labelAnalytics(data.issues);
  const total = result.totals.reduce((sum, row) => sum + row.count, 0);
  const bug = result.totals.find((row) => row.label === "Bug")?.count ?? 0;
  const feature = result.totals.find((row) => row.label === "Feature")?.count ?? 0;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Label analytics</CardTitle>
        <CardDescription>
          Completed work by type label. Bug:feature ratio{" "}
          {feature > 0 ? `${(bug / feature).toFixed(2)} : 1` : "— (no features labelled)"} of {total} labelled
          completions.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid grid-cols-1 gap-4 text-sm lg:grid-cols-3">
        <div>
          <p className="mb-1 text-xs font-medium text-muted-foreground">Over time (by month)</p>
          {result.byMonth.slice(-12).map((row) => (
            <div key={row.month} className="flex justify-between gap-2">
              <span className="tabular-nums">{row.month}</span>
              <span className="text-muted-foreground">{countsText(row.counts)}</span>
            </div>
          ))}
        </div>
        <div>
          <p className="mb-1 text-xs font-medium text-muted-foreground">Per project</p>
          {result.byProject.slice(0, 10).map((row) => (
            <div key={row.projectName} className="flex justify-between gap-2">
              <span className="truncate">{row.projectName}</span>
              <span className="text-muted-foreground">{countsText(row.counts)}</span>
            </div>
          ))}
        </div>
        <div>
          <p className="mb-1 text-xs font-medium text-muted-foreground">Per agent</p>
          {result.byAgent.map((row) => (
            <div key={row.agentKey} className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5">
                <AgentMark agentKey={row.agentKey} className="size-5" />
                {agentLabel(row.agentKey)}
              </span>
              <span className="text-muted-foreground">{countsText(row.counts)}</span>
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}
