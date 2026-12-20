import { useEffect, useState } from "react";
import { useSearchParams } from "react-router";
import { IssueTitle } from "@/components/issue-row";
import { Page } from "@/components/page";
import { BucketChart } from "@/components/series-chart";
import { EmptyState, ErrorState, PageSkeleton } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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
  useEffect(() => {
    setExtra([]);
  }, [params]);
  if (patterns.loading || initial.loading) return <PageSkeleton />;
  if (patterns.error || initial.error || !patterns.data || !initial.data) {
    return <Page title="Activity"><ErrorState message={patterns.error ?? initial.error ?? "No data"} /></Page>;
  }
  const events = [...initial.data.events, ...extra];
  const last = events.at(-1)?.occurredAt;
  const peakHour = [...patterns.data.byHour].sort((a, b) => b.count - a.count)[0];
  const peakDow = [...patterns.data.byDow].sort((a, b) => b.count - a.count)[0];

  return (
    <Page title="Activity" description="Live stream of workspace events and time-of-day activity rhythms (Europe/London).">
      <div className="bits-stagger grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Hour of day</CardTitle>
            {peakHour && peakHour.count > 0 ? (
              <CardDescription>Peak hour: {String(peakHour.hour).padStart(2, "0")}:00 ({peakHour.count} events)</CardDescription>
            ) : null}
          </CardHeader>
          <CardContent>
            <BucketChart
              tooltip={mobile ? "click" : "hover"}
              ticks={mobile ? "sparse" : "all"}
              data={patterns.data.byHour.map((row) => ({ label: String(row.hour), count: row.count }))}
            />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Day of week</CardTitle>
            {peakDow && peakDow.count > 0 ? (
              <CardDescription>Busiest day: {peakDow.label} ({peakDow.count} events)</CardDescription>
            ) : null}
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
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-2">
            <CardTitle className="flex items-center gap-2">
              <span>Event stream</span>
              <Badge variant="secondary" className="tabular-nums">{events.length}</Badge>
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-0">
            {events.map((event) => (
              <div key={event.id} className="relative flex flex-col gap-1 border-l border-border/80 pb-4 pl-4 last:pb-0">
                <span className="absolute top-1.5 -left-[4.5px] size-2 rounded-full border border-background bg-primary/70" aria-hidden="true" />
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <Badge variant="outline">{(event.eventType ?? "event").replaceAll("_", " ")}</Badge>
                  {event.actorName ? <span className="font-medium text-foreground">{event.actorName}</span> : null}
                  <span className="tabular-nums sm:ml-auto">{formatWhenTime(event.occurredAt)}</span>
                </div>
                {event.issueId ? (
                  <IssueTitle issue={{ id: event.issueId, identifier: event.identifier, title: event.title }} />
                ) : null}
              </div>
            ))}
            {last ? (
              <div className="mt-4 flex justify-center">
                <Button
                  variant="outline"
                  className="min-h-10"
                  disabled={loadingMore}
                  onClick={() => {
                    setLoadingMore(true);
                    api<{ events: ActivityEvent[] }>(withSource(`/api/activity?before=${encodeURIComponent(last)}`, params))
                      .then((page) => setExtra((current) => [...current, ...page.events]))
                      .finally(() => setLoadingMore(false));
                  }}
                >
                  {loadingMore ? "Loading…" : "Load older events"}
                </Button>
              </div>
            ) : null}
          </CardContent>
        </Card>
      )}
    </Page>
  );
}
