import { useMemo, useState } from "react";
import { agentSpecialisation, cycleAnalytics, labelAnalytics, londonDayRange, periodSummary, workloadBalance } from "@pm/core";
import { AgentMark } from "@/components/agent-mark";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { agentLabel } from "@/lib/agents";
import { formatDuration } from "@/lib/format";
import type { InsightsResponse as InsightsPayload } from "@/lib/insights";

const SEGMENT_COLORS = [
  "var(--chart-1)",
  "var(--chart-2)",
  "var(--chart-3)",
  "var(--chart-4)",
  "var(--chart-5)",
  "var(--muted-foreground)",
];

function countsText(counts: { type: string; count: number }[]): string {
  return counts.map((item) => `${item.type} ${item.count}`).join(" · ") || "—";
}

function MixBar({ title, mix }: { title: string; mix: { name: string; count: number; share: number }[] }) {
  return (
    <div>
      <p className="mb-1 text-xs font-medium text-muted-foreground">{title}</p>
      <div className="flex h-4 w-full overflow-hidden rounded" role="img" aria-label={mix.map((item) => `${item.name} ${item.count}`).join(", ")}>
        {mix.map((item, index) => (
          <span
            key={item.name}
            title={`${item.name}: ${item.count} (${Math.round(item.share * 100)}%)`}
            style={{ width: `${Math.max(item.share * 100, item.count > 0 ? 2 : 0)}%`, background: SEGMENT_COLORS[index % SEGMENT_COLORS.length] }}
          />
        ))}
      </div>
      <p className="mt-1 text-xs text-muted-foreground">{mix.map((item) => `${item.name} ${item.count}`).join(" · ")}</p>
    </div>
  );
}

export function SpecialisationSection({ data }: { data: InsightsPayload }) {
  const rows = agentSpecialisation(data.issues);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Agent specialisation</CardTitle>
        <CardDescription>Completed issues by project and by type label (Bug, Feature, Improvement, infra, polish). Everything else is other.</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4 lg:grid-cols-2">
        {rows.length === 0 ? <p className="text-muted-foreground">No completions yet.</p> : null}
        {rows.map((row) => (
          <div key={row.agentKey} className="flex flex-col gap-2">
            <span className="flex items-center gap-2 font-medium">
              <AgentMark agentKey={row.agentKey} />
              {agentLabel(row.agentKey)}
              <span className="text-xs font-normal text-muted-foreground">{row.completed} completed</span>
            </span>
            <MixBar title="By project" mix={row.byProject.slice(0, 6)} />
            <MixBar title="By label" mix={row.byLabel} />
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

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
    <fieldset className="flex flex-wrap items-center gap-2 text-sm">
      <legend className="sr-only">{label}</legend>
      <span className="font-medium">{label}</span>
      <input type="date" aria-label={`${label} from`} className="h-8 rounded-md border bg-transparent px-2" value={from} onChange={(event) => onChange(event.target.value, to)} />
      <span className="text-muted-foreground">to</span>
      <input type="date" aria-label={`${label} to`} className="h-8 rounded-md border bg-transparent px-2" value={to} onChange={(event) => onChange(from, event.target.value)} />
    </fieldset>
  );
}

function signed(value: number): string {
  return value > 0 ? `+${value}` : String(value);
}

export function ComparePeriodsSection({ data }: { data: InsightsPayload }) {
  const [a, setA] = useState({ from: isoDay(-30), to: isoDay(0) });
  const [b, setB] = useState({ from: isoDay(-60), to: isoDay(-30) });
  const summarise = (range: { from: string; to: string }) => {
    const bounds = londonDayRange(range.from, range.to);
    return periodSummary(data.issues, bounds.from, bounds.to);
  };
  const left = useMemo(() => summarise(a), [data, a]);
  const right = useMemo(() => summarise(b), [data, b]);
  const rows = [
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
        <CardDescription>Inclusive Europe/London days. Deltas are period A minus period B.</CardDescription>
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

export function WorkTypesSection({ data }: { data: InsightsPayload }) {
  const report = labelAnalytics(data.issues);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Work types</CardTitle>
        <CardDescription>Completed issues by Bug, Feature, Improvement, infra, and polish. Names match case-insensitively. Other labels, including agent labels, count as other.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {report.weeks.length === 0 ? <p className="text-muted-foreground">No completed issues yet.</p> : (
          <div className="overflow-x-auto rounded-xl border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Week of</TableHead>
                  <TableHead>Types</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {report.weeks.map((week) => (
                  <TableRow key={week.week}>
                    <TableCell className="tabular-nums">{week.week}</TableCell>
                    <TableCell>{countsText(week.counts)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
        <div className="grid gap-3 lg:grid-cols-2">
          <div>
            <p className="mb-1 text-sm font-medium">Per project</p>
            {report.byProject.map((row) => (
              <p key={row.name} className="text-sm text-muted-foreground">{row.name}: {countsText(row.counts)}</p>
            ))}
          </div>
          <div>
            <p className="mb-1 text-sm font-medium">Per agent</p>
            {report.byAgent.map((row) => (
              <p key={row.agentKey} className="text-sm text-muted-foreground">{agentLabel(row.agentKey)}: {countsText(row.counts)}</p>
            ))}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

export function CyclesSection({ data }: { data: InsightsPayload }) {
  const rows = cycleAnalytics(data.cycles, data.issues);
  if (rows.length === 0) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Cycle completion</CardTitle>
        <CardDescription>Planned issues are every non-deleted issue on the cycle. The rate is completed divided by planned.</CardDescription>
      </CardHeader>
      <CardContent>
        <div className="overflow-x-auto rounded-xl border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Cycle</TableHead>
                <TableHead className="text-right">Planned</TableHead>
                <TableHead className="text-right">Completed</TableHead>
                <TableHead className="text-right">Rate</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.id}>
                  <TableCell>{row.name ?? (row.number != null ? `Cycle ${row.number}` : row.id)}</TableCell>
                  <TableCell className="text-right tabular-nums">{row.planned}</TableCell>
                  <TableCell className="text-right tabular-nums">{row.completed}</TableCell>
                  <TableCell className="text-right tabular-nums">{row.rate == null ? "—" : `${Math.round(row.rate * 100)}%`}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </CardContent>
    </Card>
  );
}

export function WorkloadSection({ data }: { data: InsightsPayload }) {
  const rows = workloadBalance(data.issues, new Date());
  return (
    <Card>
      <CardHeader>
        <CardTitle>Workload balance</CardTitle>
        <CardDescription>Current in-progress work, queued Todo, backlog, and triage, and days since the last completion. Idle agents that still have queued work are highlighted.</CardDescription>
      </CardHeader>
      <CardContent>
        {rows.some((row) => row.idleWithQueue) ? <p className="mb-2 text-sm text-destructive">Idle with queued work</p> : null}
        <div className="overflow-x-auto rounded-xl border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Agent</TableHead>
                <TableHead className="text-right">WIP</TableHead>
                <TableHead className="text-right">Queued</TableHead>
                <TableHead className="text-right">Days since completion</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.agentKey} className={row.idleWithQueue ? "bg-destructive/10" : undefined}>
                  <TableCell className="font-medium">{agentLabel(row.agentKey)}</TableCell>
                  <TableCell className="text-right tabular-nums">{row.wip}</TableCell>
                  <TableCell className="text-right tabular-nums">{row.queued}</TableCell>
                  <TableCell className="text-right tabular-nums">{row.daysSinceCompletion == null ? "—" : row.daysSinceCompletion}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </CardContent>
    </Card>
  );
}
