import { useEffect, useState } from "react";
import { NavLink } from "react-router";
import { StatusDot, type StatusTone } from "@/components/ui-kit";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useApi } from "@/lib/api";
import { cn } from "@/lib/utils";

export interface LinearCapacityBody {
  active: number | null;
  cap: number;
  remaining: number;
  overBy: number;
  percentUsed: number;
  level: "ok" | "warning" | "critical" | "over";
  workspace: string;
  source: "linear" | "archive" | "unavailable";
  stale: boolean;
  checkedAt: string;
  lastSyncAt: string | null;
  error: string | null;
}

const TONE: Record<LinearCapacityBody["level"], StatusTone> = {
  ok: "success",
  warning: "warning",
  critical: "danger",
  over: "danger",
};

function stamp(iso: string | null): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/London",
  }).format(date);
}

/**
 * Always-visible Linear free-plan capacity: active (non-archived) issues in
 * Mudkips Army against the 250 cap, e.g. "132 / 250 · 118 left". Lives in
 * the desktop shell header and the mobile shell strip so it is on every
 * page. Refetches on the shell refresh nonce (manual sync triggers it) and
 * every five minutes, matching the Worker's cache.
 */
export function LinearCapacityIndicator({ compact = false }: { compact?: boolean }) {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => setTick((value) => value + 1), 5 * 60_000);
    return () => window.clearInterval(timer);
  }, []);
  const capacity = useApi<LinearCapacityBody>(tick ? `/api/linear/capacity?t=${tick}` : "/api/linear/capacity");
  const data = capacity.data;

  const label =
    data?.active == null
      ? "Linear — / 250"
      : data.overBy > 0
        ? `${data.active} / ${data.cap} · ${data.overBy} over`
        : `${data.active} / ${data.cap} · ${data.remaining} left`;
  const checked = stamp(data?.checkedAt ?? null);
  const lastSync = stamp(data?.lastSyncAt ?? null);
  const detail = !data
    ? "Linear capacity in Mudkips Army (active issues vs the 250 free-plan cap)."
    : data.active == null
      ? `Linear capacity unavailable${data.error ? `: ${data.error}` : ""}. Open Sync for details.`
      : [
          `${data.active} active (non-archived) Linear issues in ${data.workspace} of the ${data.cap} free-plan cap` +
            (data.overBy > 0 ? ` — ${data.overBy} over; archive Done issues to free capacity.` : ` — ${data.remaining} left.`),
          data.source === "archive"
            ? `Live Linear count failed, showing the synced archive${lastSync ? ` (last sync ${lastSync})` : ""}.`
            : `Counted from Linear${checked ? ` at ${checked}` : ""}; refreshes on sync.`,
        ].join(" ");

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <NavLink
          to="/sync"
          data-testid="linear-capacity"
          aria-label={`Linear capacity: ${label}. ${detail}`}
          className={cn(
            "flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-border/80 bg-muted/35 px-2 text-xs whitespace-nowrap tabular-nums transition-colors hover:bg-muted/60",
            data && (data.level === "critical" || data.level === "over")
              ? "border-[var(--status-danger)]/50 text-destructive"
              : data?.level === "warning"
                ? "border-[var(--status-warning)]/60"
                : "text-muted-foreground",
          )}
        >
          <StatusDot tone={data ? TONE[data.level] : "neutral"} />
          <span className={cn("font-medium", compact ? "sr-only" : "hidden xl:inline")}>Linear</span>
          <span>{capacity.loading && !data ? "… / 250" : label}</span>
          {data?.stale && data.active != null ? <span className="text-muted-foreground">(stale)</span> : null}
        </NavLink>
      </TooltipTrigger>
      <TooltipContent className="max-w-xs">{detail}</TooltipContent>
    </Tooltip>
  );
}
