import { useMemo, useState } from "react";
import { effortByAgent } from "@pm/core";
import { AgentMark } from "@/components/agent-mark";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { agentLabel } from "@/lib/agents";
import { formatDuration } from "@/lib/format";
import type { InsightsResponse } from "@/lib/insights";

const RANGES = [
  { key: "30", label: "Last 30 days", days: 30 },
  { key: "90", label: "Last 90 days", days: 90 },
  { key: "all", label: "All time", days: null },
] as const;

export function EffortSection({ data }: { data: InsightsResponse }) {
  const [projectId, setProjectId] = useState("");
  const [rangeKey, setRangeKey] = useState("all");
  const range = RANGES.find((item) => item.key === rangeKey) ?? RANGES[2];
  const rows = useMemo(
    () =>
      effortByAgent(data.issues, {
        projectId: projectId || null,
        from: range.days == null ? null : Date.now() - range.days * 86_400_000,
      }),
    [data, projectId, range],
  );
  return (
    <Card>
      <CardHeader>
        <CardTitle>Effort and estimates</CardTitle>
        <CardDescription>
          Estimate points completed, median cycle time per point, priority mix, and how many completions had no
          estimate at all.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div className="flex flex-wrap gap-2">
          <select
            aria-label="Project"
            className="h-8 rounded-md border bg-transparent px-2 text-sm"
            value={projectId}
            onChange={(event) => setProjectId(event.target.value)}
          >
            <option value="">All projects</option>
            {data.projects.map((project) => (
              <option key={project.id} value={project.id}>
                {project.name ?? project.id}
              </option>
            ))}
          </select>
          <select
            aria-label="Range"
            className="h-8 rounded-md border bg-transparent px-2 text-sm"
            value={rangeKey}
            onChange={(event) => setRangeKey(event.target.value)}
          >
            {RANGES.map((item) => (
              <option key={item.key} value={item.key}>
                {item.label}
              </option>
            ))}
          </select>
        </div>
        {rows.length === 0 ? (
          <p className="text-muted-foreground">No completions match.</p>
        ) : (
          <div className="overflow-x-auto rounded-xl border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Agent</TableHead>
                  <TableHead className="text-right">Completed</TableHead>
                  <TableHead className="text-right">Points</TableHead>
                  <TableHead className="text-right">Median cycle / point</TableHead>
                  <TableHead className="text-right">No estimate</TableHead>
                  <TableHead>By priority</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row) => (
                  <TableRow key={row.agentKey}>
                    <TableCell>
                      <span className="flex items-center gap-2 font-medium">
                        <AgentMark agentKey={row.agentKey} />
                        {agentLabel(row.agentKey)}
                      </span>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{row.completed}</TableCell>
                    <TableCell className="text-right tabular-nums">{row.points}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatDuration(row.medianCyclePerPointMs)}</TableCell>
                    <TableCell className="text-right tabular-nums">{row.unestimated}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {row.byPriority.map((item) => `${item.label}: ${item.count}`).join(" · ")}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
