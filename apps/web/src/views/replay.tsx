import { Pause, Play, RotateCcw, SkipBack, SkipForward } from "@/components/animate-ui";
import { useEffect, useMemo, useState } from "react";
import { AgentMark } from "@/components/agent-mark";
import { Page } from "@/components/page";
import { EmptyState, ErrorState, PageSkeleton } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useReducedMotion } from "@/hooks/use-reduced-motion";
import { useSourcedApi } from "@/lib/api";
import { agentColor, agentLabel } from "@/lib/agents";
import { formatWhenTime } from "@/lib/format";

interface Completion {
  at: string;
  issueId: string;
  identifier: string | null;
  title: string | null;
  agentKey: string | null;
}

interface ReplayData {
  historyStartsAt: string | null;
  latest: string | null;
  completions: Completion[];
}

const SPEEDS = [1, 4, 16] as const;

export function ReplayPage() {
  const reduced = useReducedMotion();
  const { data, error, loading } = useSourcedApi<ReplayData>("/api/history/completions");
  const [cursor, setCursor] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>(1);

  const start = data?.historyStartsAt ? Date.parse(data.historyStartsAt) : null;
  const end = data?.latest ? Date.parse(data.latest) : start;
  const ready = start != null && end != null && Number.isFinite(start) && Number.isFinite(end) && end >= start;

  useEffect(() => {
    if (ready && cursor == null) setCursor(start);
  }, [ready, cursor, start]);

  useEffect(() => {
    if (!playing || reduced || !ready || start == null || end == null) return;
    let frame = 0;
    let last = performance.now();
    const span = Math.max(end - start, 1);
    const tick = (now: number) => {
      const dt = now - last;
      last = now;
      setCursor((current) => {
        const next = (current ?? start) + (dt * speed * span) / 12000;
        if (next >= end) {
          setPlaying(false);
          return end;
        }
        return next;
      });
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, reduced, ready, speed, start, end]);

  const counts = useMemo(() => {
    const totals = new Map<string, number>();
    if (!data || cursor == null) return totals;
    for (const event of data.completions) {
      if (Date.parse(event.at) > cursor) continue;
      const key = event.agentKey ?? "unassigned";
      totals.set(key, (totals.get(key) ?? 0) + 1);
    }
    return totals;
  }, [data, cursor]);

  if (loading) return <PageSkeleton />;
  if (error || !data) return <Page title="Replay"><ErrorState message={error ?? "No data"} /></Page>;
  if (!ready || cursor == null || start == null || end == null) {
    return (
      <Page title="Replay" description="Play completions forward through the event log.">
        <EmptyState
          title="No replay history"
          description="History was not recorded for this workspace yet, so there is nothing to replay."
        />
      </Page>
    );
  }

  const ordered = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const totalShown = ordered.reduce((sum, [, count]) => sum + count, 0);
  const maxCount = Math.max(1, ordered[0]?.[1] ?? 1);
  const nextIndex = data.completions.findIndex((event) => Date.parse(event.at) > cursor);

  function step(direction: 1 | -1) {
    const times = data!.completions.map((event) => Date.parse(event.at)).filter((time) => Number.isFinite(time));
    if (direction > 0) {
      const next = times.find((time) => time > cursor!);
      setCursor(next ?? end!);
      return;
    }
    const previous = [...times].reverse().find((time) => time < cursor!);
    setCursor(previous ?? start!);
  }

  return (
    <Page title="Replay" description="Watch completions accumulate across agents as the workspace evolved over time.">
      <Card aria-label="History replay">
        <CardHeader className="pb-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="tabular-nums">{formatWhenTime(new Date(cursor).toISOString())}</CardTitle>
              <CardDescription role="status">
                Each completion is credited to the agent who held the issue at that moment.
              </CardDescription>
            </div>
            <Badge variant="secondary" className="text-sm tabular-nums">
              {totalShown} / {data.completions.length} completed
            </Badge>
          </div>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <input
            type="range"
            className="w-full accent-primary"
            min={start}
            max={end}
            value={cursor}
            aria-label="Replay position"
            onChange={(event) => {
              setPlaying(false);
              setCursor(Number(event.target.value));
            }}
          />
          <div className="flex flex-wrap items-center gap-2">
            {reduced ? (
              <>
                <Button type="button" size="sm" variant="outline" onClick={() => step(-1)}>
                  <SkipBack className="size-3.5" />
                  Previous
                </Button>
                <Button type="button" size="sm" onClick={() => step(1)}>
                  <SkipForward className="size-3.5" />
                  Step
                </Button>
              </>
            ) : (
              <Button type="button" size="sm" onClick={() => setPlaying((value) => !value)}>
                {playing ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
                {playing ? "Pause" : "Play"}
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                setPlaying(false);
                setCursor(start);
              }}
            >
              <RotateCcw className="size-3.5" />
              Reset
            </Button>
            <div className="inline-flex items-center rounded-lg border bg-muted/40 p-0.5">
              {SPEEDS.map((value) => (
                <Button key={value} type="button" size="xs" variant={speed === value ? "default" : "ghost"} onClick={() => setSpeed(value)}>
                  {value}×
                </Button>
              ))}
            </div>
            <span className="text-xs text-muted-foreground sm:ml-auto">
              {reduced ? "Stepped mode (reduced motion)." : "Full range plays in ~12s at 1×."}
            </span>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Leaderboard at timestamp</CardTitle>
        </CardHeader>
        <CardContent>
          {ordered.length === 0 ? (
            <p className="text-sm text-muted-foreground">No completions yet at this point. Press Play or scrub forward.</p>
          ) : (
            <ul className="flex flex-col gap-2.5">
              {ordered.map(([key, count], index) => {
                const pct = Math.max(4, Math.round((count / maxCount) * 100));
                return (
                  <li key={key} className="flex flex-col gap-1.5 rounded-lg border bg-muted/20 px-3 py-2.5">
                    <div className="flex items-center justify-between gap-3">
                      <span className="flex items-center gap-2 font-medium">
                        <span className="w-5 text-xs text-muted-foreground tabular-nums">#{index + 1}</span>
                        <AgentMark agentKey={key === "unassigned" ? null : key} />
                        {agentLabel(key === "unassigned" ? null : key)}
                      </span>
                      <span className="font-semibold tabular-nums">{count}</span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                      <div
                        className="h-full rounded-full transition-[width] duration-150"
                        style={{
                          width: `${pct}%`,
                          background: key === "unassigned" ? "var(--muted-foreground)" : agentColor(key),
                        }}
                      />
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          {nextIndex < 0 ? <p className="mt-3 text-xs text-muted-foreground">End of recorded completions.</p> : null}
        </CardContent>
      </Card>
    </Page>
  );
}
