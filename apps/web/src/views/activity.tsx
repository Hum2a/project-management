import { useState } from "react";
import { IssueTitle } from "@/components/issue-row";
import { Page } from "@/components/page";
import { BucketChart } from "@/components/series-chart";
import { EmptyState, ErrorState, PageSkeleton } from "@/components/states";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useSearchParams } from "react-router";
import { useLayoutMode } from "@/hooks/use-layout";
import { api, useSourcedApi, withSource } from "@/lib/api";
import { formatWhenTime } from "@/lib/format";
import type { ActivityEvent, Patterns } from "@/lib/types";

export function ActivityPage() {
  const [params] = useSearchParams();
  const mobile = useLayoutMode() === "mobile";
  const patterns = useSourcedApi<Patterns>("/api/patterns");
  const initial = useSourcedApi<{ events: ActivityEvent[] }>("/api/activity");
  const [extra, setExtra] = useState<ActivityEvent[]>([]);
  const [loadingMore, setLoadingMore] = useState(false);
  if (patterns.loading || initial.loading) return <PageSkeleton />;
  if (patterns.error || initial.error || !patterns.data || !initial.data) {
    return <Page title="Activity"><ErrorState message={patterns.error ?? initial.error ?? "No data"} /></Page>;
  }
  const events = [...initial.data.events, ...extra];
  const last = events.at(-1)?.occurredAt;
  return (
    <Page title="Activity" description="Times are shown in Europe/London.">
      <div className="grid gap-3 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Hour of day</CardTitle>
          </CardHeader>
          <CardContent>
            <div className={mobile ? "overflow-x-auto" : undefined}>
              <div className={mobile ? "min-w-[36rem]" : undefined}>
                <BucketChart
                  tooltip={mobile ? "click" : "hover"}
                  data={patterns.data.byHour.map((row) => ({ label: String(row.hour), count: row.count }))}
                />
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Day of week</CardTitle>
          </CardHeader>
          <CardContent>
            <BucketChart
              tooltip={mobile ? "click" : "hover"}
              data={patterns.data.byDow.map((row) => ({ label: row.label, count: row.count }))}
              color="var(--chart-4)"
            />
          </CardContent>
        </Card>
      </div>
      {events.length === 0 ? (
        <EmptyState title="No events yet" description="State changes, label swaps, and comments land here as Linear sends them." />
      ) : (
        <div className="flex flex-col gap-3">
          {events.map((event) => (
            <div key={event.id} className="flex flex-col gap-1 border-b pb-3">
              <div className="flex flex-wrap items-center gap-2 text-muted-foreground">
                <span>{formatWhenTime(event.occurredAt)}</span>
                <span>{event.eventType}</span>
                {event.actorName ? <span>{event.actorName}</span> : null}
              </div>
              {event.issueId ? <IssueTitle issue={{ id: event.issueId, identifier: event.identifier, title: event.title }} /> : null}
            </div>
          ))}
          {last ? (
            <Button
              variant="outline"
              className="min-h-11"
              disabled={loadingMore}
              onClick={() => {
                setLoadingMore(true);
                api<{ events: ActivityEvent[] }>(withSource(`/api/activity?before=${encodeURIComponent(last)}`, params))
                  .then((page) => setExtra((current) => [...current, ...page.events]))
                  .finally(() => setLoadingMore(false));
              }}
            >
              {loadingMore ? "Loading…" : "Older"}
            </Button>
          ) : null}
        </div>
      )}
    </Page>
  );
}
