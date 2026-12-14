import { useMemo } from "react";
import { Link, useSearchParams } from "react-router";
import { compareAgents, handoffsBetween } from "@pm/core";
import { AgentMark } from "@/components/agent-mark";
import { Page } from "@/components/page";
import { ErrorState, PageSkeleton } from "@/components/states";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { agentColor, agentLabel } from "@/lib/agents";
import { formatDuration } from "@/lib/format";
import { issueLink, useInsights } from "@/lib/insights";
import { cn } from "@/lib/utils";

const PARAMS = ["a", "b", "c", "d"] as const;

export function ComparePage() {
  const [params, setParams] = useSearchParams();
  const { data, error, loading } = useInsights();

  const known = useMemo(
    () =>
      data
        ? [...new Set(data.issues.map((issue) => issue.agentKey).filter((key): key is string => Boolean(key)))].sort()
        : [],
    [data],
  );
  const selected = PARAMS.map((param) => params.get(param)).filter(
    (key): key is string => Boolean(key) && known.includes(key!),
  );
  const effective = selected.length >= 2 ? selected : known.slice(0, 2);

  if (loading) return <PageSkeleton />;
  if (error || !data) {
    return (
      <Page title="Compare agents">
        <ErrorState message={error ?? "No data"} />
      </Page>
    );
  }

  const comparisons = compareAgents(data.issues, effective, new Date());
  const handoffs = handoffsBetween(data.events, effective);
  const issueById = new Map(data.issues.map((issue) => [issue.id, issue]));

  function setAgent(index: number, key: string) {
    const next = new URLSearchParams(params);
    const current = [...effective];
    if (key) current[index] = key;
    else current.splice(index, 1);
    PARAMS.forEach((param) => next.delete(param));
    [...new Set(current)].slice(0, 4).forEach((agentKey, i) => next.set(PARAMS[i]!, agentKey));
    setParams(next);
  }

  const maxThroughput = Math.max(1, ...comparisons.flatMap((row) => row.throughput.map((point) => point.done)));
  const maxHour = Math.max(1, ...comparisons.flatMap((row) => row.byHour));

  return (
    <Page title="Compare agents" description="Two to four agents side by side; the selection lives in the URL.">
      <div className="flex flex-wrap gap-2">
        {[0, 1, 2, 3].map((index) => (
          <select
            key={index}
            aria-label={`Agent ${index + 1}`}
            className="h-9 rounded-md border bg-transparent px-2 text-sm"
            value={effective[index] ?? ""}
            onChange={(event) => setAgent(index, event.target.value)}
          >
            <option value="">{index < 2 ? "Pick an agent" : "Add agent (optional)"}</option>
            {known.map((key) => (
              <option key={key} value={key}>
                {agentLabel(key)}
              </option>
            ))}
          </select>
        ))}
      </div>

      <div className={cn("grid grid-cols-1 gap-3", comparisons.length > 2 ? "lg:grid-cols-4" : "lg:grid-cols-2")}>
        {comparisons.map((row) => (
          <Card key={row.agentKey}>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <AgentMark agentKey={row.agentKey} />
                <Link to={`/agents/${encodeURIComponent(row.agentKey)}`} className="hover:underline">
                  {agentLabel(row.agentKey)}
                </Link>
              </CardTitle>
              <CardDescription>
                {row.completed} completed · {row.points} points · {row.wip} in progress · median cycle{" "}
                {formatDuration(row.medianCycleMs)}
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-3 text-sm">
              <div>
                <p className="mb-1 text-xs font-medium text-muted-foreground">Cycle-time distribution</p>
                {row.cycleBuckets.map((bucket) => (
                  <div key={bucket.label} className="flex items-center gap-2 text-xs">
                    <span className="w-10 text-muted-foreground">{bucket.label}</span>
                    <span
                      className="h-2 rounded"
                      style={{
                        width: `${Math.max(2, (bucket.count / Math.max(1, ...row.cycleBuckets.map((b) => b.count))) * 120)}px`,
                        background: agentColor(row.agentKey),
                      }}
                    />
                    <span className="tabular-nums">{bucket.count}</span>
                  </div>
                ))}
              </div>
              <div>
                <p className="mb-1 text-xs font-medium text-muted-foreground">Project mix (completed)</p>
                {row.projectMix.length === 0 ? <p className="text-muted-foreground">No completions yet.</p> : null}
                {row.projectMix.map((project) => (
                  <div key={project.projectName} className="flex justify-between gap-2">
                    <span className="truncate">{project.projectName}</span>
                    <span className="tabular-nums">{project.done}</span>
                  </div>
                ))}
              </div>
              <div>
                <p className="mb-1 text-xs font-medium text-muted-foreground">
                  Completions by hour (Europe/London)
                </p>
                <div className="flex items-end gap-px" role="img" aria-label={row.byHour.join(", ")}>
                  {row.byHour.map((count, hour) => (
                    <span
                      key={hour}
                      title={`${hour}:00 — ${count}`}
                      className="w-2 rounded-t"
                      style={{ height: `${4 + (count / maxHour) * 36}px`, background: agentColor(row.agentKey) }}
                    />
                  ))}
                </div>
                <div className="flex justify-between text-[10px] text-muted-foreground">
                  <span>00</span>
                  <span>06</span>
                  <span>12</span>
                  <span>18</span>
                  <span>23</span>
                </div>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Weekly throughput</CardTitle>
          <CardDescription>Completions per Europe/London week, last 12 weeks, overlaid.</CardDescription>
        </CardHeader>
        <CardContent>
          <svg viewBox="0 0 640 180" className="w-full" role="img" aria-label="Weekly throughput by agent">
            {comparisons.map((row) => (
              <polyline
                key={row.agentKey}
                fill="none"
                stroke={agentColor(row.agentKey)}
                strokeWidth="2"
                points={row.throughput
                  .map(
                    (point, index) =>
                      `${20 + (index / Math.max(1, row.throughput.length - 1)) * 600},${165 - (point.done / maxThroughput) * 145}`,
                  )
                  .join(" ")}
              />
            ))}
          </svg>
          <div className="flex flex-wrap gap-3 text-xs">
            {comparisons.map((row) => (
              <span key={row.agentKey} className="flex items-center gap-1.5">
                <span className="size-2.5 rounded-full" style={{ background: agentColor(row.agentKey) }} />
                {agentLabel(row.agentKey)} — {row.throughput.map((point) => point.done).join(", ")}
              </span>
            ))}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Handoffs between these agents</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-2 text-sm">
          {handoffs.length === 0 ? <p className="text-muted-foreground">No handoffs recorded between them.</p> : null}
          {handoffs.map((handoff) => (
            <div key={`${handoff.from}-${handoff.to}`} className="flex flex-wrap items-center gap-2">
              <AgentMark agentKey={handoff.from} className="size-5" />
              <span>
                {agentLabel(handoff.from)} → {agentLabel(handoff.to)}: {handoff.count}
              </span>
              <span className="flex flex-wrap gap-1 text-xs text-muted-foreground">
                {handoff.issueIds.slice(0, 6).map((id) => {
                  const issue = issueById.get(id);
                  return issue ? (
                    <Link key={id} to={issueLink(issue)} className="hover:underline">
                      {issue.displayId ?? issue.identifier ?? id}
                    </Link>
                  ) : null;
                })}
              </span>
            </div>
          ))}
        </CardContent>
      </Card>
    </Page>
  );
}
