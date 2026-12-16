import { useState } from "react";
import { Link } from "react-router";
import { scopeChange, type InsightIssue } from "@pm/core";
import { TrendChart } from "@/components/series-chart";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatWhen, shortDay } from "@/lib/format";
import { issueLink } from "@/lib/insights";

export function ProjectScope({ projectId, issues }: { projectId: string; issues?: readonly InsightIssue[] }) {
  const [periodDays, setPeriodDays] = useState(28);
  if (!issues) return null;
  const result = scopeChange(issues, projectId, new Date(), periodDays);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Scope change</CardTitle>
        <CardDescription>
          Weekly added versus completed. Net scope since start: {result.netSinceStart} issue
          {result.netSinceStart === 1 ? "" : "s"} still open of everything ever added.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 text-sm">
        <TrendChart
          data={result.weeks.map((week) => ({
            label: shortDay(new Date(week.weekStart).toISOString().slice(0, 10)),
            added: week.added,
            completed: week.completed,
          }))}
          config={{
            added: { label: "Added", color: "var(--chart-3)" },
            completed: { label: "Completed", color: "var(--chart-2)" },
          }}
        />
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          Added in the last
          <select
            className="h-8 rounded-md border bg-transparent px-2 text-sm text-foreground"
            value={periodDays}
            onChange={(event) => setPeriodDays(Number(event.target.value))}
          >
            {[7, 28, 90].map((days) => (
              <option key={days} value={days}>
                {days} days
              </option>
            ))}
          </select>
          ({result.addedInPeriod.length})
        </label>
        <ul className="flex flex-col gap-1">
          {result.addedInPeriod.slice(0, 12).map((issue) => (
            <li key={issue.id} className="flex flex-wrap gap-2">
              <Link to={issueLink(issue)} className="hover:underline">
                {issue.displayId ?? issue.identifier} {issue.title}
              </Link>
              <span className="text-xs text-muted-foreground">{formatWhen(issue.createdAt)}</span>
            </li>
          ))}
          {result.addedInPeriod.length === 0 ? (
            <li className="text-muted-foreground">Nothing added in this period.</li>
          ) : null}
        </ul>
      </CardContent>
    </Card>
  );
}
