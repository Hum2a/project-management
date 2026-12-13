import { Link } from "react-router";
import { reworkByAgent } from "@pm/core";
import { AgentMark } from "@/components/agent-mark";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { agentLabel } from "@/lib/agents";
import { issueLink, type InsightsResponse } from "@/lib/insights";

export function ReworkSection({ data }: { data: InsightsResponse }) {
  const rows = reworkByAgent(data.issues, data.events);
  const issueById = new Map(data.issues.map((issue) => [issue.id, issue]));
  return (
    <Card>
      <CardHeader>
        <CardTitle>Rework and review bounce</CardTitle>
        <CardDescription>
          Rework = bounced from review back to in-progress, reopened after completion, or changed agent after review
          (definition in docs/metrics.md). Rate is rework issues ÷ completed issues.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {rows.length === 0 ? (
          <p className="text-muted-foreground">No rework events in the archive history.</p>
        ) : (
          <div className="overflow-x-auto rounded-xl border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Agent</TableHead>
                  <TableHead className="text-right">Rework issues</TableHead>
                  <TableHead className="text-right">Rate</TableHead>
                  <TableHead className="text-right">Review bounces</TableHead>
                  <TableHead className="text-right">Reopens</TableHead>
                  <TableHead className="text-right">Agent change after review</TableHead>
                  <TableHead>Issues</TableHead>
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
                    <TableCell className="text-right tabular-nums">{row.reworkIssues}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {row.reworkRate == null ? "—" : `${Math.round(row.reworkRate * 100)}%`}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{row.reviewBounces}</TableCell>
                    <TableCell className="text-right tabular-nums">{row.reopens}</TableCell>
                    <TableCell className="text-right tabular-nums">{row.agentChangesAfterReview}</TableCell>
                    <TableCell>
                      <span className="flex flex-wrap gap-1 text-xs">
                        {row.issueIds.slice(0, 8).map((id) => {
                          const issue = issueById.get(id);
                          return issue ? (
                            <Link key={id} to={issueLink(issue)} className="text-primary hover:underline">
                              {issue.displayId ?? issue.identifier}
                            </Link>
                          ) : null;
                        })}
                        {row.issueIds.length > 8 ? <span>+{row.issueIds.length - 8} more</span> : null}
                      </span>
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
