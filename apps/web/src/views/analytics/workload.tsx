import { agentWorkload } from "@pm/core";
import { AgentMark } from "@/components/agent-mark";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { agentLabel } from "@/lib/agents";
import type { InsightsResponse } from "@/lib/insights";
import { cn } from "@/lib/utils";

export function WorkloadSection({ data }: { data: InsightsResponse }) {
  const rows = agentWorkload(data.issues, new Date());
  return (
    <Card>
      <CardHeader>
        <CardTitle>Idle and workload balance</CardTitle>
        <CardDescription>Current WIP, queued Todo issues and days since last completion. Idle agents with queued work are highlighted first.</CardDescription>
      </CardHeader>
      <CardContent>
        <div className="overflow-x-auto rounded-xl border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Agent</TableHead>
                <TableHead className="text-right">WIP</TableHead>
                <TableHead className="text-right">Queued</TableHead>
                <TableHead className="text-right">Days since last completion</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.agentKey} className={cn(row.idleWithQueue && "bg-amber-500/10")}>
                  <TableCell>
                    <span className="flex items-center gap-2 font-medium">
                      <AgentMark agentKey={row.agentKey} />
                      {agentLabel(row.agentKey)}
                    </span>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{row.wip}</TableCell>
                  <TableCell className="text-right tabular-nums">{row.queued}</TableCell>
                  <TableCell className="text-right tabular-nums">{row.daysSinceLastCompletion ?? "—"}</TableCell>
                  <TableCell>
                    {row.idleWithQueue ? (
                      <Badge variant="destructive">Idle with queue</Badge>
                    ) : row.wip > 0 ? (
                      <Badge variant="secondary">Working</Badge>
                    ) : (
                      <Badge variant="outline">Idle</Badge>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </CardContent>
    </Card>
  );
}
