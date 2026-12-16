import { useApi } from "@/lib/api";
import type { DeskResponse } from "@/lib/desk";
import { cn } from "@/lib/utils";

/**
 * Unread counts for nav badges (PRJ-703), from the same cached desk
 * payload the desk/inbox pages use — no extra request shape to keep
 * in sync, and tolerant of the counts block changing.
 */
export function useUnreadCounts(): Record<string, number> {
  const desk = useApi<DeskResponse>("/api/desk?agent=humza");
  const counts = desk.data?.counts;
  if (!counts) return {};
  return {
    "/inbox": counts.inbox ?? 0,
    "/desk": counts.inbox ?? 0,
    "/pings": counts.unreadPings ?? 0,
    "/board": counts.unreadBoard ?? 0,
  };
}

export function NavBadge({ count, className }: { count: number | undefined; className?: string }) {
  if (!count) return null;
  return (
    <span
      aria-label={`${count} unread`}
      className={cn(
        "ml-auto inline-flex min-w-5 shrink-0 items-center justify-center rounded-full bg-primary px-1.5 py-0.5 text-[10px] font-semibold text-primary-foreground tabular-nums",
        className,
      )}
    >
      {count > 99 ? "99+" : count}
    </span>
  );
}
