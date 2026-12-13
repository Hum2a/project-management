import { useEffect, useMemo, useState } from "react";
import { AgentMark } from "@/components/agent-mark";
import { Page } from "@/components/page";
import { ErrorState, PageSkeleton } from "@/components/states";
import { Button } from "@/components/ui/button";
import { useReducedMotion } from "@/hooks/use-reduced-motion";
import { useSourcedApi } from "@/lib/api";
import { agentLabel } from "@/lib/agents";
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
        <p role="status">History was not recorded for this workspace, so there is nothing to replay.</p>
      </Page>
    );
  }

  const ordered = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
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
    <Page title="Replay" description="Completions accumulating as the workspace moved forward.">
      <section className="mb-4 flex flex-col gap-3 rounded-xl border p-3" aria-label="History replay">
        <p role="status">As of {formatWhenTime(new Date(cursor).toISOString())}. Each completion is credited to the agent who held the issue then.</p>
        <input
          type="range"
          className="w-full"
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
              <Button type="button" variant="outline" onClick={() => step(-1)}>Previous</Button>
              <Button type="button" onClick={() => step(1)}>Step</Button>
            </>
          ) : (
            <Button type="button" onClick={() => setPlaying((value) => !value)}>{playing ? "Pause" : "Play"}</Button>
          )}
          {SPEEDS.map((value) => (
            <Button key={value} type="button" variant={speed === value ? "default" : "outline"} onClick={() => setSpeed(value)}>
              {value}×
            </Button>
          ))}
          <span className="text-sm text-muted-foreground">{reduced ? "Stepped mode, because motion is reduced." : "The full range plays in about 12 seconds at 1×."}</span>
        </div>
      </section>
      {ordered.length === 0 ? <p className="text-muted-foreground">No completions yet at this point.</p> : (
        <ul className="flex flex-col gap-2">
          {ordered.map(([key, count]) => (
            <li key={key} className="flex items-center justify-between gap-3 rounded-xl border px-3 py-2">
              <span className="flex items-center gap-2">
                <AgentMark agentKey={key === "unassigned" ? null : key} />
                {agentLabel(key === "unassigned" ? null : key)}
              </span>
              <span className="tabular-nums">{count}</span>
            </li>
          ))}
        </ul>
      )}
      {nextIndex >= 0 ? null : <p className="mt-3 text-sm text-muted-foreground">End of recorded completions.</p>}
    </Page>
  );
}
