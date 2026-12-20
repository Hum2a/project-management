import { Link, useSearchParams } from "react-router";
import { CollapsibleSection } from "@/components/collapsible-section";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useApi } from "@/lib/api";
import { formatWhenTime } from "@/lib/format";

function localInput(iso: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function TimeTravelBar({ note }: { note?: string | null }) {
  const [params, setParams] = useSearchParams();
  const at = params.get("at");
  const meta = useApi<{ historyStartsAt: string | null; latest: string | null }>("/api/history/meta");
  const before = Boolean(at && meta.data?.historyStartsAt && at < meta.data.historyStartsAt);

  function setAt(value: string) {
    const next = new URLSearchParams(params);
    if (!value) next.delete("at");
    else {
      const parsed = new Date(value);
      if (Number.isNaN(parsed.getTime())) return;
      next.set("at", parsed.toISOString());
    }
    setParams(next);
  }

  return (
    <CollapsibleSection
      aria-label="Time travel"
      collapseKey="time-travel"
      className="mb-4 gap-3 rounded-xl border p-3"
      headerClassName="items-center"
      contentClassName="gap-3"
      header={<span className="text-sm font-medium">Time travel</span>}
    >
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-1 text-sm">
          As of
          <Input
            type="datetime-local"
            value={localInput(at)}
            min={localInput(meta.data?.historyStartsAt ?? null)}
            onChange={(event) => setAt(event.target.value)}
          />
        </label>
        {at ? (
          <Button type="button" variant="outline" onClick={() => setAt("")}>Back to now</Button>
        ) : null}
        <Button variant="outline" asChild>
          <Link to={at ? `/replay?at=${encodeURIComponent(at)}` : "/replay"}>Replay</Link>
        </Button>
      </div>
      {at ? (
        <p role="status" className="text-sm">
          Historical view as of {formatWhenTime(at)}. Counts and states are rebuilt from the event log.
          {before && meta.data?.historyStartsAt ? ` History was not recorded before ${formatWhenTime(meta.data.historyStartsAt)}.` : ""}
          {note && !before ? ` ${note}` : ""}
        </p>
      ) : (
        <p className="text-sm text-muted-foreground">Pick a moment to see Overview, Agents, and Issues as they were then.</p>
      )}
    </CollapsibleSection>
  );
}
