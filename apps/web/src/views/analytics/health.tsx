import { Link } from "react-router";
import { allProjectHealth, type HealthLevel } from "@pm/core";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { InsightsResponse } from "@/lib/insights";

export function healthBadge(level: HealthLevel, score: number) {
  const variant = level === "on-track" ? "secondary" : level === "at-risk" ? "outline" : "destructive";
  const label = level === "on-track" ? "On track" : level === "at-risk" ? "At risk" : "Off track";
  return (
    <Badge variant={variant}>
      {label} · {score}
    </Badge>
  );
}

export function HealthSection({ data }: { data: InsightsResponse }) {
  const rows = allProjectHealth(data.projects, data.issues, data.projectUpdates, new Date());
  return (
    <Card>
      <CardHeader>
        <CardTitle>Project health</CardTitle>
        <CardDescription>
          Worst first. Scores combine stale and blocked share, velocity trend, scope growth, target date versus ETA
          and the latest Linear update health; weights are in docs/metrics.md.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {rows.length === 0 ? <p className="text-muted-foreground">No projects in the archive.</p> : null}
        {rows.map((row) => (
          <div key={row.projectId} className="border-b pb-2 last:border-0">
            <div className="flex flex-wrap items-center gap-2">
              <Link to={`/projects/${encodeURIComponent(row.projectId)}`} className="font-medium hover:underline">
                {row.projectName ?? "Unnamed project"}
              </Link>
              {healthBadge(row.level, row.score)}
              <span className="text-xs text-muted-foreground">{row.remaining} remaining</span>
            </div>
            <ul className="mt-1 list-inside list-disc text-xs text-muted-foreground">
              {row.reasons.map((reason) => (
                <li key={reason}>{reason}</li>
              ))}
            </ul>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
