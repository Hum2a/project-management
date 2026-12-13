import { cycleAnalytics } from "@pm/core";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatWhen } from "@/lib/format";
import type { InsightsResponse } from "@/lib/insights";

export function CyclesSection({ data }: { data: InsightsResponse }) {
  const rows = cycleAnalytics(data.cycles, data.issues);
  if (rows.length === 0) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Cycle analytics</CardTitle>
        <CardDescription>Linear cycles: planned versus completed issues and completion rate.</CardDescription>
      </CardHeader>
      <CardContent>
        <div className="overflow-x-auto rounded-xl border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Cycle</TableHead>
                <TableHead>Dates</TableHead>
                <TableHead className="text-right">Planned</TableHead>
                <TableHead className="text-right">Completed</TableHead>
                <TableHead>Completion rate</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.id}>
                  <TableCell className="font-medium">{row.name ?? `Cycle ${row.number ?? ""}`}</TableCell>
                  <TableCell className="text-muted-foreground">
                    {formatWhen(row.startsAt)} – {formatWhen(row.endsAt)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{row.planned}</TableCell>
                  <TableCell className="text-right tabular-nums">{row.completed}</TableCell>
                  <TableCell>
                    <span className="flex items-center gap-2">
                      <Progress value={(row.completionRate ?? 0) * 100} className="w-24" />
                      {row.completionRate == null ? "—" : `${Math.round(row.completionRate * 100)}%`}
                    </span>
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
