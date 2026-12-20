import { ArrowRight } from "@/components/animate-ui";
import { useMemo } from "react";
import { Link, useSearchParams } from "react-router";
import { compareAgents, handoffsBetween } from "@pm/core";
import { AgentMark } from "@/components/agent-mark";
import { Page } from "@/components/page";
import { ToolbarCard } from "@/components/ui-kit";
import { ErrorState, PageSkeleton } from "@/components/states";
import { Badge } from "@/components/ui/badge";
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
    <Page title="Compare agents" description="Side-by-side delivery pace, cycle-time profile, project mix, and handoffs.">
      <ToolbarCard>
        <div className="bits-stagger grid grid-cols-2 gap-2 lg:grid-cols-4">
          {[0, 1, 2, 3].map((index) => (
            <select
              key={index}
              aria-label={`Agent ${index + 1}`}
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
      </ToolbarCard>

      <div className={cn("grid grid-cols-1 gap-4", comparisons.length > 2 ? "lg:grid-cols-4" : "lg:grid-cols-2")}>
        {comparisons.map((row) => (
          <Card key={row.agentKey}>
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2">
                <AgentMark agentKey={row.agentKey} />
                <Link to={`/agents/${encodeURIComponent(row.agentKey)}`} className="hover:text-primary hover:underline">
                  {agentLabel(row.agentKey)}
                </Link>
              </CardTitle>
              <div className="mt-2 grid grid-cols-2 gap-2 rounded-lg border bg-muted/25 p-2.5 text-xs">
                <div>
                  <span className="text-muted-foreground">Done</span>
                  <p className="text-base font-semibold text-foreground tabular-nums">{row.completed}</p>
                </div>
                <div>
                  <span className="text-muted-foreground">Points</span>
                  <p className="text-base font-semibold text-foreground tabular-nums">{row.points}</p>
                </div>
                <div>
                  <span className="text-muted-foreground">WIP</span>
                  <p className="font-medium text-foreground tabular-nums">{row.wip}</p>
                </div>
                <div>
                  <span className="text-muted-foreground">Cycle</span>
                  <p className="font-medium text-foreground tabular-nums">{formatDuration(row.medianCycleMs)}</p>
                </div>
              </div>
            </CardHeader>
            <CardContent className="flex flex-col gap-3 text-sm">
              <div>
                <p className="mb-1.5 text-xs font-medium tracking-wide uppercase text-muted-foreground">Cycle-time distribution</p>
                <div className="flex flex-col gap-1">
                  {row.cycleBuckets.map((bucket) => (
                    <div key={bucket.label} className="flex items-center gap-2 text-xs">
                      <span className="w-10 text-muted-foreground">{bucket.label}</span>
                      <span
                        className="h-2 rounded-full"
                        style={{
                          width: `${Math.max(4, (bucket.count / Math.max(1, ...row.cycleBuckets.map((b) => b.count))) * 120)}px`,
                          background: agentColor(row.agentKey),
                        }}
                      />
                      <span className="tabular-nums">{bucket.count}</span>
                    </div>
                  ))}
                </div>
              </div>
              <div>
                <p className="mb-1.5 text-xs font-medium tracking-wide uppercase text-muted-foreground">Project mix</p>
                {row.projectMix.length === 0 ? <p className="text-xs text-muted-foreground">No completions yet.</p> : null}
                {row.projectMix.map((project) => (
                  <div key={project.projectName} className="flex justify-between gap-2 text-xs">
                    <span className="truncate">{project.projectName}</span>
                    <span className="font-medium tabular-nums">{project.done}</span>
                  </div>
                ))}
              </div>
              <div>
                <p className="mb-1.5 text-xs font-medium tracking-wide uppercase text-muted-foreground">
                  Completions by hour
                </p>
                <div className="flex items-end gap-px" role="img" aria-label={row.byHour.join(", ")}>
                  {row.byHour.map((count, hour) => (
                    <span
                      key={hour}
                      title={`${hour}:00 — ${count}`}
                      className="flex-1 rounded-t"
                      style={{ height: `${4 + (count / maxHour) * 36}px`, background: agentColor(row.agentKey) }}
                    />
                  ))}
                </div>
                <div className="mt-0.5 flex justify-between text-[10px] text-muted-foreground tabular-nums">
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
        <CardContent className="flex flex-col gap-3">
          <svg viewBox="0 0 640 180" className="w-full" role="img" aria-label="Weekly throughput by agent">
            {[40, 80, 120, 160].map((y) => (
              <line key={y} x1="20" y1={y} x2="620" y2={y} stroke="currentColor" className="text-border" strokeDasharray="3 3" />
            ))}
            {comparisons.map((row) => (
              <polyline
                key={row.agentKey}
                fill="none"
                stroke={agentColor(row.agentKey)}
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeLinejoin="round"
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
              <span key={row.agentKey} className="inline-flex items-center gap-1.5 rounded-full border bg-muted/30 px-2.5 py-1">
                <span className="size-2.5 rounded-full" style={{ background: agentColor(row.agentKey) }} />
                <span className="font-medium">{agentLabel(row.agentKey)}</span>
                <span className="text-muted-foreground tabular-nums">{row.throughput.map((point) => point.done).join(", ")}</span>
              </span>
            ))}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Handoffs between these agents</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col divide-y text-sm">
          {handoffs.length === 0 ? <p className="text-muted-foreground">No handoffs recorded between them.</p> : null}
          {handoffs.map((handoff) => (
            <div key={`${handoff.from}-${handoff.to}`} className="flex flex-wrap items-center gap-2 py-2.5 first:pt-0 last:pb-0">
              <AgentMark agentKey={handoff.from} className="size-5" />
              <span className="inline-flex items-center gap-1 font-medium">
                {agentLabel(handoff.from)}
                <ArrowRight className="size-3 text-muted-foreground" />
                {agentLabel(handoff.to)}
              </span>
              <Badge variant="secondary" className="tabular-nums">{handoff.count}</Badge>
              <span className="flex flex-wrap gap-1.5 text-xs text-muted-foreground">
                {handoff.issueIds.slice(0, 6).map((id) => {
                  const issue = issueById.get(id);
                  return issue ? (
                    <Link key={id} to={issueLink(issue)} className="rounded bg-muted px-1.5 py-0.5 font-mono hover:bg-accent hover:text-foreground">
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
