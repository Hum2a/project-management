import { useMemo, useState } from "react";
import { Link } from "react-router";
import { leaderboard, type LeaderboardPeriod, type LeaderboardRow } from "@pm/core";
import { AgentMark } from "@/components/agent-mark";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { agentColor, agentLabel } from "@/lib/agents";
import { formatDuration } from "@/lib/format";
import type { InsightsResponse } from "@/lib/insights";
import { cn } from "@/lib/utils";

const PERIODS: { key: LeaderboardPeriod; label: string }[] = [
  { key: "this-week", label: "This week" },
  { key: "last-week", label: "Last week" },
  { key: "this-month", label: "This month" },
  { key: "last-30-days", label: "Last 30 days" },
  { key: "all-time", label: "All time" },
];

type SortKey = "completed" | "points" | "medianCycleMs" | "reviewTurnaroundMs" | "completionRate";

const COLUMNS: { key: SortKey; label: string; lowerBetter?: boolean }[] = [
  { key: "completed", label: "Completed" },
  { key: "points", label: "Points" },
  { key: "medianCycleMs", label: "Median cycle", lowerBetter: true },
  { key: "reviewTurnaroundMs", label: "Review turnaround", lowerBetter: true },
  { key: "completionRate", label: "Completion rate" },
];

function Sparkline({ values, color }: { values: number[]; color: string }) {
  const max = Math.max(1, ...values);
  const points = values
    .map((value, index) => `${(index / Math.max(1, values.length - 1)) * 56},${18 - (value / max) * 16}`)
    .join(" ");
  return (
    <svg width="56" height="20" viewBox="0 0 56 20" role="img" aria-label={`Weekly completions: ${values.join(", ")}`}>
      <polyline points={points} fill="none" stroke={color} strokeWidth="1.5" />
    </svg>
  );
}

export function LeaderboardSection({ data }: { data: InsightsResponse }) {
  const [period, setPeriod] = useState<LeaderboardPeriod>("last-30-days");
  const [sort, setSort] = useState<SortKey>("completed");
  const [showHumza, setShowHumza] = useState(true);

  const rows = useMemo(() => {
    const all = leaderboard(data.issues, data.events, period, new Date());
    const filtered = showHumza ? all : all.filter((row) => row.agentKey !== "humza");
    const column = COLUMNS.find((item) => item.key === sort);
    return [...filtered].sort((a, b) => {
      const av = a[sort] ?? (column?.lowerBetter ? Number.POSITIVE_INFINITY : -1);
      const bv = b[sort] ?? (column?.lowerBetter ? Number.POSITIVE_INFINITY : -1);
      return column?.lowerBetter ? av - bv : bv - av;
    });
  }, [data, period, sort, showHumza]);

  const cell = (row: LeaderboardRow, key: SortKey) => {
    if (key === "completed") return row.completed;
    if (key === "points") return row.points;
    if (key === "completionRate") return row.completionRate == null ? "—" : `${Math.round(row.completionRate * 100)}%`;
    return formatDuration(row[key]);
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Agent leaderboard</CardTitle>
        <CardDescription>
          Periods are Europe/London calendar periods. Completion rate is completed ÷ (completed + canceled) in the
          period; review turnaround is the median time from entering a review state to leaving it. Rank change is
          versus the previous period.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {PERIODS.map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => setPeriod(item.key)}
              className={cn(
                "rounded-md border px-2 py-1 text-xs",
                period === item.key ? "bg-primary text-primary-foreground" : "text-muted-foreground",
              )}
            >
              {item.label}
            </button>
          ))}
          <label className="ml-auto flex items-center gap-1.5 text-xs text-muted-foreground">
            <input type="checkbox" checked={showHumza} onChange={(event) => setShowHumza(event.target.checked)} />
            Include agent:humza
          </label>
        </div>
        <div className="overflow-x-auto rounded-xl border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Rank</TableHead>
                <TableHead>Agent</TableHead>
                {COLUMNS.map((column) => (
                  <TableHead key={column.key} className="text-right">
                    <button
                      type="button"
                      className={cn("hover:underline", sort === column.key && "font-semibold text-foreground")}
                      onClick={() => setSort(column.key)}
                      aria-label={`Sort by ${column.label}`}
                    >
                      {column.label}
                      {sort === column.key ? " ↓" : ""}
                    </button>
                  </TableHead>
                ))}
                <TableHead className="text-right">Last 8 weeks</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.agentKey}>
                  <TableCell className="tabular-nums">
                    {row.rank}
                    {row.rankChange != null && row.rankChange !== 0 ? (
                      <span className={row.rankChange > 0 ? "ml-1 text-emerald-500" : "ml-1 text-red-500"}>
                        {row.rankChange > 0 ? `▲${row.rankChange}` : `▼${-row.rankChange}`}
                      </span>
                    ) : null}
                  </TableCell>
                  <TableCell>
                    <Link
                      to={`/agents/${encodeURIComponent(row.agentKey)}`}
                      className="flex items-center gap-2 font-medium hover:underline"
                    >
                      <AgentMark agentKey={row.agentKey} />
                      {agentLabel(row.agentKey)}
                    </Link>
                  </TableCell>
                  {COLUMNS.map((column) => (
                    <TableCell key={column.key} className="text-right tabular-nums">
                      {cell(row, column.key)}
                    </TableCell>
                  ))}
                  <TableCell className="text-right">
                    <Sparkline values={row.sparkline} color={agentColor(row.agentKey)} />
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
