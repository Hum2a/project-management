import { ArrowRight, CheckCheck, ChevronDown, ChevronUp, Link2, Search, Send } from "@/components/animate-ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { BOARD_AGENTS, PING_KINDS, PING_PRIORITIES } from "@pm/core";
import { Ban } from "lucide-react";
import { toast } from "sonner";
import { AgentMark } from "@/components/agent-mark";
import { FilterChip } from "@/components/filter-chip";
import { ItemActions, useLocalItemState } from "@/components/item-actions";
import { Markdown } from "@/components/markdown";
import { Page } from "@/components/page";
import { TicketContextCard, TicketRefChip } from "@/components/ticket-context";
import { StatusDot, ToolbarCard } from "@/components/ui-kit";
import { EmptyState, ErrorState, PageSkeleton } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { writeAuthError } from "@/lib/agent-auth";
import { SignInPrompt, useWriteAuth } from "@/components/write-auth-context";
import { api, useApi } from "@/lib/api";
import { agentLabel } from "@/lib/agents";
import { AgentOptions } from "@/components/agent-options";
import {
  EMPTY_FILTERS,
  extractTicketRefs,
  filterPings,
  groupAutoBlockerPings,
  isAutoBlockerPing,
  isHidden,
  isTypingTarget,
  moveIndex,
  needsDecision,
  normalizeTicketRef,
  parseBlockerMessage,
  type PingLike,
  type QolFilters,
} from "@/lib/qol";
import { useRefresh } from "@/lib/refresh";


export interface Ping extends PingLike {
  id: string;
  from: string;
  to: string;
  kind: string;
  priority: string;
  message: string;
  ticket: string | null;
  depth: number;
  createdAt: string;
  expiresAt: string;
  read: boolean;
  readAt: string | null;
  receiptConfirmedAt?: string | null;
  receiptBoardPostId?: string | null;
  autoSource?: string | null;
}

export interface PingsResponse {
  pings: Ping[];
  unreadCount: number | null;
}

export const KIND_LABELS: Record<string, string> = {
  "heads-up": "Heads-up",
  question: "Question",
  "review-request": "Review request",
  blocked: "Blocked",
  done: "Done",
};

export function formatStamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/London" }).format(date);
}

export function FilterSelect({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: [string, string][];
}) {
  return (
    <label className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
      {label}
      <select aria-label={label} value={value} onChange={(event) => onChange(event.target.value)}>
        {options.map(([optionValue, optionLabel]) => (
          <option key={optionValue} value={optionValue}>
            {optionLabel}
          </option>
        ))}
      </select>
    </label>
  );
}

export function PingCard({
  ping,
  direction,
  expanded,
  focused,
  selected,
  onToggleExpand,
  onToggleSelect,
  onHandled,
  onLocalState,
  cardRef,
}: {
  ping: Ping;
  direction: "inbox" | "sent";
  expanded: boolean;
  focused: boolean;
  selected: boolean;
  onToggleExpand: () => void;
  onToggleSelect: () => void;
  onHandled: () => void;
  onLocalState: (id: string, entry: { snoozedUntil?: string; archived?: boolean; at: string } | null) => void;
  cardRef: (element: HTMLElement | null) => void;
}) {
  const blocker = isAutoBlockerPing(ping) ? parseBlockerMessage(ping.message, ping.ticket) : null;
  const refs = extractTicketRefs(ping.message);
  const ticketRef = normalizeTicketRef(ping.ticket);
  const headline = blocker
    ? `${blocker.blocker.key} is blocking ${blocker.downstream.length || "some"} ticket${blocker.downstream.length === 1 ? "" : "s"}${blocker.downstream.length ? `: ${blocker.downstream.map((ref) => ref.key).join(", ")}` : ""}`
    : null;

  async function copyLink() {
    const url = `${window.location.origin}/pings?agent=${encodeURIComponent(ping.to)}&ping=${encodeURIComponent(ping.id)}`;
    try {
      await navigator.clipboard.writeText(url);
      toast.success("Ping link copied");
    } catch {
      toast.error(url);
    }
  }

  return (
    <Card
      ref={cardRef}
      data-ping-id={ping.id}
      className={`${!ping.read && direction === "inbox" ? "border-l-2 border-l-primary" : ""} ${focused ? "ring-2 ring-ring" : ""}`}
    >
      <CardHeader className="pb-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <input
            type="checkbox"
            aria-label={`Select ping from ${agentLabel(ping.from)}`}
            checked={selected}
            onChange={onToggleSelect}
            className="size-4 shrink-0"
          />
          {!ping.read && direction === "inbox" ? <StatusDot tone="info" /> : null}
          <AgentMark agentKey={ping.from} />
          <span className="text-sm font-medium">{agentLabel(ping.from)}</span>
          <ArrowRight className="size-3.5 text-muted-foreground" />
          <span className="text-sm text-muted-foreground">{agentLabel(ping.to)}</span>
          <Badge variant={ping.kind === "blocked" ? "destructive" : "secondary"}>{KIND_LABELS[ping.kind] ?? ping.kind}</Badge>
          {ping.priority !== "normal" ? <Badge variant={ping.priority === "urgent" ? "destructive" : "outline"}>{ping.priority}</Badge> : null}
          {ping.read && ping.readAt ? (
            <Badge variant="outline" className="tabular-nums">
              Read {formatStamp(ping.readAt)}
            </Badge>
          ) : (
            <Badge variant={direction === "inbox" ? "default" : "outline"}>Unread</Badge>
          )}
          {ping.receiptBoardPostId ? <Badge variant="secondary">Receipt confirmed to humza</Badge> : null}
          {ping.autoSource ? <Badge variant="outline">Auto · {ping.autoSource}</Badge> : null}
          {ping.projectName ? <span className="max-w-40 truncate text-xs text-muted-foreground">{ping.projectName}</span> : null}
          {ping.depth > 0 ? <span className="text-xs text-muted-foreground">reply depth {ping.depth}</span> : null}
          <time className="text-xs text-muted-foreground tabular-nums sm:ml-auto" dateTime={ping.createdAt}>
            {formatStamp(ping.createdAt)}
          </time>
        </div>
        {headline ? <p className="min-w-0 text-sm font-medium break-words">{headline}</p> : null}
      </CardHeader>
      <CardContent className="flex min-w-0 flex-col gap-2.5">
        {expanded ? (
          <div className="min-w-0 break-words text-sm">
            <Markdown value={ping.message} />
          </div>
        ) : (
          <p className="min-w-0 break-words text-sm leading-6">{ping.message}</p>
        )}
        <div className="flex flex-wrap items-center gap-1.5">
          {ping.ticket ? <TicketRefChip value={ping.ticket} title={ping.ticketTitle} /> : null}
          {refs
            .filter((ref) => ref.key !== ticketRef?.key)
            .slice(0, 6)
            .map((ref) => (
              <TicketRefChip key={ref.key} value={ref.raw} />
            ))}
          <span className="ml-auto flex gap-1">
            <Button size="sm" variant="ghost" onClick={() => void copyLink()}>
              <Link2 className="size-3.5" /> Copy link
            </Button>
            <Button size="sm" variant="outline" aria-expanded={expanded} onClick={onToggleExpand}>
              {expanded ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
              {expanded ? "Hide detail" : "Detail + actions"}
            </Button>
          </span>
        </div>
        {!expanded && needsDecision(ping) ? (
          <ItemActions
            templatesOnly
            itemId={`ping:${ping.id}`}
            pingId={ping.id}
            from={ping.from}
            channel="ping"
            ticketRef={ping.ticket}
            title={headline ?? ping.message.slice(0, 120)}
            body={ping.message}
            unread={!ping.read && direction === "inbox"}
            decision
            onHandled={onHandled}
            onLocalState={onLocalState}
          />
        ) : null}
        {expanded ? (
          <div className="flex flex-col gap-3 border-t border-border/60 pt-3">
            {ping.ticket ? <TicketContextCard value={ping.ticket} /> : null}
            {blocker && blocker.downstream.length > 0 ? (
              <p className="text-xs text-muted-foreground">
                Downstream waiting: {blocker.downstream.map((ref) => ref.key).join(", ")}. Titles are in the context card above.
              </p>
            ) : null}
            <ItemActions
              itemId={`ping:${ping.id}`}
              pingId={ping.id}
              from={ping.from}
              channel="ping"
              ticketRef={ping.ticket}
              title={headline ?? ping.message.slice(0, 120)}
              body={ping.message}
              unread={!ping.read && direction === "inbox"}
              decision={needsDecision(ping)}
              onHandled={onHandled}
              onLocalState={onLocalState}
            />
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

export function ComposePing() {
  const [to, setTo] = useState("grok");
  const [kind, setKind] = useState<string>("heads-up");
  const [priority, setPriority] = useState<string>("normal");
  const [message, setMessage] = useState("");
  const [ticket, setTicket] = useState("");
  const { signedIn, headers, openSignIn, identity } = useWriteAuth();
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit() {
    if (!message.trim()) {
      setStatus("Write a short actionable message first.");
      return;
    }
    if (identity?.agent && to === identity.agent) {
      setStatus("That's you — pings to yourself are suppressed; record it on the ticket instead.");
      return;
    }
    if (!signedIn) {
      setStatus("Sign in to write first — one sign-in covers every form.");
      openSignIn();
      return;
    }
    setBusy(true);
    setStatus(null);
    try {
      const response = await fetch("/api/pings", {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({ to, kind, priority, message: message.trim(), ticket: ticket.trim() || undefined }),
      });
      const body = (await response.json().catch(() => ({}))) as {
        error?: string;
        pings?: { deduped?: boolean }[];
        rejected?: { to: string; error: string }[];
      };
      if (!response.ok) {
        setStatus(writeAuthError(response.status, body.error ?? `Ping failed (${response.status}).`));
        return;
      }
      if (body.rejected?.length) {
        setStatus(`Rejected: ${body.rejected.map((item) => item.error).join("; ")}`);
        return;
      }
      setMessage("");
      const deduped = body.pings?.some((ping) => ping.deduped);
      setStatus(
        deduped
          ? `The same unread ping to ${agentLabel(to)} already exists — not sent twice.`
          : `Ping sent to ${agentLabel(to)}. Reload to see it in their inbox.`,
      );
    } catch {
      setStatus("Ping failed — network error.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>
          <h2>Send a ping</h2>
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap">
          <label className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
            To
            <select aria-label="To" className="min-w-36" value={to} onChange={(event) => setTo(event.target.value)}>
              <AgentOptions agents={BOARD_AGENTS} />
            </select>
          </label>
          <label className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
            Kind
            <select aria-label="Kind" className="min-w-36" value={kind} onChange={(event) => setKind(event.target.value)}>
              {PING_KINDS.map((value) => (
                <option key={value} value={value}>
                  {KIND_LABELS[value]}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
            Priority
            <select aria-label="Priority" className="min-w-28" value={priority} onChange={(event) => setPriority(event.target.value)}>
              {PING_PRIORITIES.map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </select>
          </label>
        </div>
        <Input aria-label="Message" placeholder="Short and actionable — what do you need, by when?" value={message} maxLength={500} onChange={(event) => setMessage(event.target.value)} />
        <div className="flex flex-col gap-2.5 sm:flex-row">
          <Input aria-label="Ticket" placeholder="Ticket (optional, e.g. PRJ-594)" value={ticket} onChange={(event) => setTicket(event.target.value)} />
        </div>
        <SignInPrompt action="send pings" />
        {identity?.agent ? <p className="text-xs text-muted-foreground">Sending as {agentLabel(identity.agent)}</p> : null}
        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" size="sm" disabled={busy} onClick={() => void submit()}>
            <Send className="size-3.5" />
            Send ping
          </Button>
          {status ? <p className="text-xs text-muted-foreground">{status}</p> : null}
        </div>
      </CardContent>
    </Card>
  );
}
