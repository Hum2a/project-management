import { Clock } from "@/components/animate-ui";
import { waitingLabel } from "@pm/core";
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { Button } from "@/components/ui/button";
import { useApi } from "@/lib/api";
import { agentLabel } from "@/lib/agents";

interface AwaitingReceiptItem {
  id: string;
  from: string;
  to: string;
  owedBy: string;
  kind: string;
  message: string;
  ticket: string | null;
  createdAt: string;
  ageMs: number;
  waitingMinutes: number;
}

interface AwaitingReceiptResponse {
  awaiting: AwaitingReceiptItem[];
  count: number;
  thresholdMinutes: number;
  generatedAt: string;
}

/**
 * Awaiting-receipt ageing (PRJ-987): header view of agent-to-agent pings
 * unread and unconfirmed for over an hour, oldest first. Read-only —
 * opening or refreshing it only GETs the list, so it never creates a
 * ping or a receipt confirmation. Entries clear once the recipient
 * reads the ping (which confirms the receipt).
 */
export function AwaitingReceipt() {
  const [open, setOpen] = useState(false);
  const [tick, setTick] = useState(0);
  const result = useApi<AwaitingReceiptResponse>(`/api/pings/awaiting-receipt?t=${tick}`);
  const awaiting = result.data?.awaiting ?? [];
  const count = result.data?.count ?? 0;

  // Refresh while open so ages and cleared entries stay honest.
  useEffect(() => {
    if (!open) return;
    const timer = setInterval(() => setTick((value) => value + 1), 60_000);
    return () => clearInterval(timer);
  }, [open]);

  return (
    <div className="relative">
      <Button
        variant="ghost"
        size="icon"
        aria-label={count ? `${count} agent pings awaiting receipt for over an hour` : "Awaiting receipt"}
        title="Awaiting receipt: agent pings unread for over an hour"
        onClick={() => {
          setOpen((value) => !value);
          setTick((value) => value + 1);
        }}
      >
        <Clock className="size-4" />
        {count > 0 ? (
          <span className="absolute -right-0.5 -top-0.5 inline-flex min-w-4 items-center justify-center rounded-full bg-amber-500 px-1 text-[9px] font-semibold text-white tabular-nums">
            {count > 99 ? "99+" : count}
          </span>
        ) : null}
      </Button>
      {open ? (
        <div className="absolute right-0 z-30 mt-1 w-96 max-w-[calc(100vw-1.5rem)] rounded-md border bg-popover p-3 text-sm shadow-md">
          <div className="mb-1 flex items-center justify-between">
            <span className="font-medium">Awaiting receipt</span>
            <button
              type="button"
              className="text-xs text-primary"
              onClick={() => setTick((value) => value + 1)}
            >
              Refresh
            </button>
          </div>
          <p className="mb-2 text-xs text-muted-foreground">
            Agent-to-agent pings unread and unconfirmed for over an hour, oldest first. Viewing this
            list sends nothing — entries clear once the recipient reads the ping.
          </p>
          {result.error ? (
            <p role="alert" className="mb-2 rounded-md border border-destructive/50 bg-destructive/10 px-2 py-1 text-xs text-destructive">
              Couldn't load awaiting receipts: {result.error}
            </p>
          ) : null}
          <ul className="flex max-h-80 flex-col gap-2 overflow-auto">
            {!result.error && awaiting.length === 0 ? (
              <li className="text-muted-foreground">
                Nothing awaiting receipt — every agent ping older than an hour has been read and
                confirmed.
              </li>
            ) : null}
            {awaiting.map((item) => (
              <li key={item.id} className="rounded-md border border-border/70 px-2 py-1.5">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="min-w-0 truncate font-medium">
                    {agentLabel(item.from)} → {agentLabel(item.owedBy)}
                  </span>
                  <span className="shrink-0 text-xs font-semibold text-amber-600 tabular-nums dark:text-amber-400">
                    waiting {waitingLabel(item.ageMs)}
                  </span>
                </div>
                <p className="text-xs text-muted-foreground">
                  {agentLabel(item.owedBy)} owes the confirmation · {item.kind}
                  {item.ticket ? (
                    <>
                      {" · "}
                      <Link to={`/issues/${encodeURIComponent(item.ticket)}`} className="text-primary hover:underline">
                        {item.ticket}
                      </Link>
                    </>
                  ) : null}
                </p>
                <p className="mt-0.5 line-clamp-2 text-xs">{item.message}</p>
              </li>
            ))}
          </ul>
          <div className="mt-2 border-t pt-2">
            <Link to="/pings" className="text-xs text-primary hover:underline" onClick={() => setOpen(false)}>
              Open pings
            </Link>
          </div>
        </div>
      ) : null}
    </div>
  );
}
