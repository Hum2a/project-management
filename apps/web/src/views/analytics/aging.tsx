import { Link } from "react-router";
import { agingWip } from "@pm/core";
import { AgentMark } from "@/components/agent-mark";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { agentColor, agentLabel } from "@/lib/agents";
import { formatDuration } from "@/lib/format";
import { issueLink, type InsightsResponse } from "@/lib/insights";

export function AgingSection({ data }: { data: InsightsResponse }) {
  const rows = agingWip(data.issues, new Date());
  const maxAge = Math.max(1, ...rows.map((row) => row.ageMs));
  const agents = [...new Set(rows.map((row) => row.issue.agentKey).filter(Boolean))];
  return (
    <Card>
      <CardHeader>
        <CardTitle>Work in progress and aging</CardTitle>
        <CardDescription>
          Started issues by age since pickup/start, coloured by agent. Items untouched for over 7 days (outside
          review) are highlighted stale.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        <div className="flex flex-wrap gap-3 text-xs">
          {agents.map((key) => (
            <span key={key} className="flex items-center gap-1.5">
              <span className="size-2.5 rounded-full" style={{ background: agentColor(key) }} />
              {agentLabel(key)}
            </span>
          ))}
        </div>
        {rows.length === 0 ? <p className="text-muted-foreground">Nothing in progress.</p> : null}
        <div className="flex max-h-96 flex-col gap-1 overflow-y-auto">
          {rows.map(({ issue, ageMs, stale }) => (
            <div key={issue.id} className="flex items-center gap-2 text-sm">
              <AgentMark agentKey={issue.agentKey} className="size-5" />
              <Link to={issueLink(issue)} className="w-64 shrink-0 truncate hover:underline">
                {issue.displayId ?? issue.identifier} {issue.title}
              </Link>
              <span
                className="h-3 rounded"
                style={{
                  width: `${Math.max(2, (ageMs / maxAge) * 320)}px`,
                  background: agentColor(issue.agentKey),
                  outline: stale ? "2px solid var(--destructive)" : undefined,
                }}
                title={`${agentLabel(issue.agentKey)} · ${formatDuration(ageMs)} old`}
              />
              <span className="tabular-nums text-muted-foreground">{formatDuration(ageMs)}</span>
              {stale ? <Badge variant="destructive">Stale</Badge> : null}
              {issue.blocked ? <Badge variant="outline">Blocked</Badge> : null}
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}
