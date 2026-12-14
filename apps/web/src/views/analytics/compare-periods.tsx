import { useMemo, useState } from "react";
import { periodSummary } from "@pm/core";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDuration } from "@/lib/format";
import type { InsightsResponse } from "@/lib/insights";

function isoDay(offsetDays: number): string {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + offsetDays);
  return date.toISOString().slice(0, 10);
}

function RangePicker({
  label,
  from,
  to,
  onChange,
}: {
  label: string;
  from: string;
  to: string;
  onChange: (from: string, to: string) => void;
}) {
  return (
    <fieldset className="flex min-w-0 flex-wrap items-center gap-2 text-sm">
      <legend className="sr-only">{label}</legend>
      <span className="font-medium">{label}</span>
      <input type="date" aria-label={`${label} from`} className="h-10 min-w-0 flex-1 rounded-md border bg-transparent px-2 sm:h-8 sm:flex-none" value={from} onChange={(event) => onChange(event.target.value, to)} />
      <span className="text-muted-foreground">to</span>
      <input type="date" aria-label={`${label} to`} className="h-10 min-w-0 flex-1 rounded-md border bg-transparent px-2 sm:h-8 sm:flex-none" value={to} onChange={(event) => onChange(from, event.target.value)} />
    </fieldset>
  );
}

export function ComparePeriodsSection({ data }: { data: InsightsResponse }) {
  const [a, setA] = useState({ from: isoDay(-30), to: isoDay(0) });
  const [b, setB] = useState({ from: isoDay(-60), to: isoDay(-30) });
  const summary = (range: { from: string; to: string }) =>
    periodSummary(
      data.issues,
      Date.parse(`${range.from}T00:00:00Z`),
      Date.parse(`${range.to}T00:00:00Z`) + 86_400_000,
    );
  const left = useMemo(() => summary(a), [data, a]);
  const right = useMemo(() => summary(b), [data, b]);

  const rows: { label: string; a: string; b: string; delta: string }[] = [
    { label: "Created", a: String(left.created), b: String(right.created), delta: signed(left.created - right.created) },
    { label: "Completed", a: String(left.completed), b: String(right.completed), delta: signed(left.completed - right.completed) },
    {
      label: "Median cycle time",
      a: formatDuration(left.medianCycleMs),
      b: formatDuration(right.medianCycleMs),
      delta:
        left.medianCycleMs != null && right.medianCycleMs != null
          ? `${left.medianCycleMs <= right.medianCycleMs ? "−" : "+"}${formatDuration(Math.abs(left.medianCycleMs - right.medianCycleMs))}`
          : "—",
    },
    { label: "Active agents", a: String(left.activeAgents), b: String(right.activeAgents), delta: signed(left.activeAgents - right.activeAgents) },
    {
      label: "Top projects",
      a: left.topProjects.map((project) => `${project.projectName} (${project.completed})`).join(", ") || "—",
      b: right.topProjects.map((project) => `${project.projectName} (${project.completed})`).join(", ") || "—",
      delta: "—",
    },
  ];

  return (
    <Card>
      <CardHeader>
        <CardTitle>Compare two periods</CardTitle>
        <CardDescription>Pick two ranges; deltas are period A minus period B.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div className="flex flex-wrap gap-4">
          <RangePicker label="Period A" from={a.from} to={a.to} onChange={(from, to) => setA({ from, to })} />
          <RangePicker label="Period B" from={b.from} to={b.to} onChange={(from, to) => setB({ from, to })} />
        </div>
        <div className="overflow-x-auto rounded-xl border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Metric</TableHead>
                <TableHead>Period A</TableHead>
                <TableHead>Period B</TableHead>
                <TableHead className="text-right">Delta</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.label}>
                  <TableCell className="font-medium">{row.label}</TableCell>
                  <TableCell>{row.a}</TableCell>
                  <TableCell>{row.b}</TableCell>
                  <TableCell className="text-right tabular-nums">{row.delta}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </CardContent>
    </Card>
  );
}

function signed(value: number): string {
  return value > 0 ? `+${value}` : String(value);
}
