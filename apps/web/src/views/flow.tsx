import { IssueMeta, IssueTitle } from "@/components/issue-row";
import { Page } from "@/components/page";
import { BucketChart, TrendChart } from "@/components/series-chart";
import { ErrorState, PageSkeleton } from "@/components/states";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useLayoutMode } from "@/hooks/use-layout";
import { useSourcedApi } from "@/lib/api";
import { shortDay } from "@/lib/format";
import type { FlowResponse, IssueItem } from "@/lib/types";

export function FlowPage() {
  const mobile = useLayoutMode() === "mobile";
  const { data, error, loading } = useSourcedApi<FlowResponse>("/api/flow");
  if (loading) return <PageSkeleton />;
  if (error || !data) return <Page title="Flow"><ErrorState message={error ?? "No data"} /></Page>;
  return (
    <Page title="Flow" description={data.note}>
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
      <div className="grid gap-3 lg:grid-cols-2">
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
      <div className="grid gap-3 lg:grid-cols-2">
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
