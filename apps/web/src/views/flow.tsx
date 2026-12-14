import { useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { IssueMeta, IssueTitle } from "@/components/issue-row";
import { Page } from "@/components/page";
import { BucketChart, CycleScatter, StackedBarChart, TrendChart } from "@/components/series-chart";
import { ErrorState, PageSkeleton } from "@/components/states";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useLayoutMode } from "@/hooks/use-layout";
import { bucketDurations } from "@pm/core";
import { agentColor, agentLabel } from "@/lib/agents";
import { useSourcedApi } from "@/lib/api";
import { shortDay } from "@/lib/format";
import { withScope } from "@/lib/scope";
import type { CycleResponse, FlowResponse, IssueItem, VelocityResponse } from "@/lib/types";

export function FlowPage() {
  const mobile = useLayoutMode() === "mobile";
  const [params] = useSearchParams();
  const [unit, setUnit] = useState<"issues" | "points">("issues");
  const navigate = useNavigate();
  const { data, error, loading } = useSourcedApi<FlowResponse>("/api/flow");
  const velocity = useSourcedApi<VelocityResponse>(`/api/velocity?unit=${unit}`);
  const cycle = useSourcedApi<CycleResponse>("/api/cycle-time");
  if (loading) return <PageSkeleton />;
  if (error || !data) return <Page title="Flow"><ErrorState message={error ?? "No data"} /></Page>;
  const velocitySeries = (velocity.data?.series ?? []).map((row) => ({ ...row, label: shortDay(String(row.week ?? "")) }));
  const velocityAgents = (velocity.data?.agents ?? []).map((key) => ({ key, label: agentLabel(key), color: agentColor(key) }));
  return (
    <Page title="Flow" description={data.note}>
      <Card>
        <CardHeader className="flex flex-row items-start justify-between gap-3">
          <div>
            <CardTitle>Velocity</CardTitle>
            <CardDescription>
              Weekly completions by agent, with a 4-week rolling average. Hover a week to see each agent.
              {velocity.data?.unestimated ? ` ${velocity.data.unestimated} completed issues have no estimate and add nothing to points.` : ""}
            </CardDescription>
          </div>
          <div className="flex gap-1">
            <Button size="sm" variant={unit === "issues" ? "default" : "outline"} onClick={() => setUnit("issues")}>Issues</Button>
            <Button size="sm" variant={unit === "points" ? "default" : "outline"} onClick={() => setUnit("points")}>Points</Button>
          </div>
        </CardHeader>
        <CardContent>
          {velocity.error ? <ErrorState message={velocity.error} /> : null}
          {velocity.loading ? <p className="text-muted-foreground">Loading velocity…</p> : null}
          {!velocity.loading && velocitySeries.length === 0 ? <p className="text-muted-foreground">No completions in this range.</p> : null}
          {velocitySeries.length > 0 ? <StackedBarChart data={velocitySeries} series={velocityAgents} /> : null}
        </CardContent>
      </Card>
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Cycle time</CardTitle>
            <CardDescription>
              {cycle.data?.note} {cycle.data ? `${cycle.data.missingPickup} completed issues have no pickup time.` : ""}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {cycle.data ? (
              <TrendChart
                data={cycle.data.weeks.map((row) => ({
                  label: shortDay(row.week),
                  p50: row.cycleP50 == null ? null : Math.round(row.cycleP50 / 3_600_000),
                  p85: row.cycleP85 == null ? null : Math.round(row.cycleP85 / 3_600_000),
                  p95: row.cycleP95 == null ? null : Math.round(row.cycleP95 / 3_600_000),
                }))}
                config={{
                  p50: { label: "p50 hours", color: "var(--chart-2)" },
                  p85: { label: "p85 hours", color: "var(--chart-1)" },
                  p95: { label: "p95 hours", color: "var(--chart-4)" },
                }}
              />
            ) : null}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Lead time</CardTitle>
            <CardDescription>Hours from creation to completion.</CardDescription>
          </CardHeader>
          <CardContent>
            {cycle.data ? (
              <TrendChart
                data={cycle.data.weeks.map((row) => ({
                  label: shortDay(row.week),
                  p50: row.leadP50 == null ? null : Math.round(row.leadP50 / 3_600_000),
                  p85: row.leadP85 == null ? null : Math.round(row.leadP85 / 3_600_000),
                  p95: row.leadP95 == null ? null : Math.round(row.leadP95 / 3_600_000),
                }))}
                config={{
                  p50: { label: "p50 hours", color: "var(--chart-2)" },
                  p85: { label: "p85 hours", color: "var(--chart-1)" },
                  p95: { label: "p95 hours", color: "var(--chart-4)" },
                }}
              />
            ) : null}
          </CardContent>
        </Card>
      </div>
      <Card>
        <CardHeader>
          <CardTitle>Completed issues</CardTitle>
          <CardDescription>Each point is one issue. Click it to open the issue.</CardDescription>
        </CardHeader>
        <CardContent>
          {cycle.data && cycle.data.points.length > 0 ? (
            <CycleScatter
              points={cycle.data.points.flatMap((point) => point.completedAt ? [{ id: point.id, x: Date.parse(point.completedAt), y: point.cycleMs / 3_600_000 }] : [])}
              onOpen={(id) => navigate(withScope(`/issues/${id}`, params))}
            />
          ) : (
            <p className="text-muted-foreground">{cycle.data ? "No issues with a pickup time in this range." : "Loading cycle time…"}</p>
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Cumulative flow</CardTitle>
          <CardDescription>Review time comes from state-change history. Weeks are Europe/London.</CardDescription>
        </CardHeader>
        <CardContent>
          {mobile ? (
            <TrendChart
              tooltip="click"
              markers
              data={data.cfd.map((row) => ({ label: shortDay(row.week), started: row.started, completed: row.completed }))}
              config={{
                started: { label: "Started", color: "var(--chart-1)" },
                completed: { label: "Completed", color: "var(--chart-2)" },
              }}
            />
          ) : (
            <TrendChart
              data={data.cfd.map((row) => ({
                label: shortDay(row.week),
                backlog: row.backlog,
                started: row.started,
                review: row.review,
                completed: row.completed,
              }))}
              config={{
                backlog: { label: "Backlog", color: "var(--chart-3)" },
                started: { label: "Started", color: "var(--chart-1)" },
                review: { label: "Review", color: "var(--chart-4)" },
                completed: { label: "Completed", color: "var(--chart-2)" },
              }}
            />
          )}
        </CardContent>
      </Card>
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Created vs completed</CardTitle>
          </CardHeader>
          <CardContent>
            {mobile ? (
              <TrendChart
                tooltip="click"
                markers
                data={data.throughput.map((row) => ({ label: shortDay(row.week), completed: row.completed }))}
                config={{ completed: { label: "Completed", color: "var(--chart-2)" } }}
              />
            ) : (
              <TrendChart
                data={data.throughput.map((row) => ({ label: shortDay(row.week), created: row.created, completed: row.completed }))}
                config={{
                  created: { label: "Created", color: "var(--chart-1)" },
                  completed: { label: "Completed", color: "var(--chart-2)" },
                }}
              />
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Backlog age</CardTitle>
          </CardHeader>
          <CardContent>
            <BucketChart
              data={data.backlogAge}
              color="var(--chart-3)"
              tooltip={mobile ? "click" : "hover"}
              ticks={mobile ? "sparse" : "all"}
            />
          </CardContent>
        </Card>
      </div>
      <Card>
        <CardHeader>
          <CardTitle>Aging work in progress</CardTitle>
          <CardDescription>Age since start, or pickup when start is missing. Items older than 7 days and not in review are marked stale.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {(data.wip ?? []).length === 0 ? <p className="text-muted-foreground">Nothing is in progress.</p> : (
            <BucketChart
              data={bucketDurations((data.wip ?? []).map((issue) => issue.ageMs))}
              color="var(--chart-4)"
              tooltip={mobile ? "click" : "hover"}
              ticks={mobile ? "sparse" : "all"}
            />
          )}
          {(data.wip ?? []).map((issue) => (
            <div key={issue.id} className="flex items-baseline justify-between gap-3">
              <div className="min-w-0">
                <IssueTitle issue={issue} />
                <IssueMeta issue={issue} />
              </div>
              <span className={issue.stale ? "shrink-0 text-sm text-destructive tabular-nums" : "shrink-0 text-sm text-muted-foreground tabular-nums"}>
                {Math.max(0, Math.round(issue.ageMs / 86_400_000))}d{issue.stale ? " stale" : ""}
              </span>
            </div>
          ))}
        </CardContent>
      </Card>
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <IssueCard title="Stale in progress" issues={data.stale} empty="Nothing has sat in progress for more than 7 days." />
        <IssueCard title="Blocked" issues={data.blocked} empty="No blocked issues." />
      </div>
    </Page>
  );
}

function IssueCard({ title, issues, empty }: { title: string; issues: IssueItem[]; empty: string }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {issues.length === 0 ? <p className="text-muted-foreground">{empty}</p> : null}
        {issues.map((issue) => (
          <div key={issue.id} className="flex flex-col gap-1">
            <IssueTitle issue={issue} />
            <IssueMeta issue={issue} />
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
