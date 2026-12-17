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

interface Ping extends PingLike {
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

interface PingsResponse {
  pings: Ping[];
  unreadCount: number | null;
}

const KIND_LABELS: Record<string, string> = {
  "heads-up": "Heads-up",
  question: "Question",
  "review-request": "Review request",
  blocked: "Blocked",
  done: "Done",
};

function formatStamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/London" }).format(date);
}

export function PingsPage() {
  const [params, setParams] = useSearchParams();
  const agent = params.get("agent") ?? "humza";
  const direction = params.get("direction") === "sent" ? "sent" : "inbox";
  const deepPing = params.get("ping");
  const query = direction === "sent" ? `from=${encodeURIComponent(agent)}` : `for=${encodeURIComponent(agent)}`;
  const data = useApi<PingsResponse>(`/api/pings?${query}&limit=100`);
  const auth = useWriteAuth();
  const { refresh } = useRefresh();
  const [localState, setLocalState] = useLocalItemState();
  const [filters, setFilters] = useState<QolFilters>(EMPTY_FILTERS);
  const [showHidden, setShowHidden] = useState(false);
  const [autoOpen, setAutoOpen] = useState(Boolean(deepPing));
  const [expandedId, setExpandedId] = useState<string | null>(deepPing);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [focusIndex, setFocusIndex] = useState(-1);
  const [busy, setBusy] = useState(false);
  const cardRefs = useRef(new Map<string, HTMLElement>());

  const all = useMemo(() => data.data?.pings ?? [], [data.data]);
  const visible = useMemo(
    () => filterPings(all, filters).filter((ping) => showHidden || ping.id === deepPing || !isHidden({ ...ping, id: `ping:${ping.id}` }, localState)),
    [all, filters, showHidden, deepPing, localState],
  );
  const grouped = useMemo(() => groupAutoBlockerPings(visible), [visible]);
  const flat = useMemo(() => [...grouped.rest, ...(autoOpen ? grouped.autoBlocker : [])], [grouped, autoOpen]);
  const hiddenCount = all.filter((ping) => isHidden({ ...ping, id: `ping:${ping.id}` }, localState)).length;
  const projects = useMemo(
    () => [...new Set(all.map((ping) => ping.projectName).filter((name): name is string => Boolean(name)))].sort(),
    [all],
  );
  const senders = useMemo(() => [...new Set(all.map((ping) => ping.from))].sort(), [all]);

  // Deep link ?ping=id: expand (and ungroup auto-blockers) + scroll to it.
  useEffect(() => {
    if (!deepPing) return;
    setExpandedId(deepPing);
    if (all.some((ping) => ping.id === deepPing && isAutoBlockerPing(ping))) setAutoOpen(true);
    const timer = window.setTimeout(() => {
      cardRefs.current.get(deepPing)?.scrollIntoView({ block: "center", behavior: "smooth" });
    }, 150);
    return () => window.clearTimeout(timer);
  }, [deepPing, all]);

  function setParam(key: string, value: string) {
    const next = new URLSearchParams(params);
    next.set(key, value);
    setParams(next);
  }

  function toggleExpand(id: string) {
    setExpandedId((current) => {
      const next = current === id ? null : id;
      const nextParams = new URLSearchParams(params);
      if (next) nextParams.set("ping", next);
      else nextParams.delete("ping");
      setParams(nextParams, { replace: true });
      return next;
    });
  }

  async function bulkMarkRead(ids: string[]) {
    if (ids.length === 0) return;
    if (!auth.signedIn) {
      toast.error("Sign in to write first — mark-read applies to your identity.");
      auth.openSignIn();
      return;
    }
    setBusy(true);
    try {
      await api("/api/pings/read", { method: "POST", headers: auth.headers(), body: JSON.stringify({ ping_ids: ids }) });
      toast.success(`Marked ${ids.length} ping${ids.length === 1 ? "" : "s"} read`);
      setSelected(new Set());
      refresh();
    } catch (caught) {
      toast.error(caught instanceof Error ? caught.message : "Mark read failed");
    } finally {
      setBusy(false);
    }
  }

  // Keyboard: j/k move, e expand, r reply, x select.
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.metaKey || event.ctrlKey || event.altKey || isTypingTarget(event.target)) return;
      if (event.key === "j" || event.key === "k") {
        event.preventDefault();
        setFocusIndex((current) => {
          const next = moveIndex(current, event.key === "j" ? 1 : -1, flat.length);
          const ping = flat[next];
          if (ping) cardRefs.current.get(ping.id)?.scrollIntoView({ block: "center" });
          return next;
        });
      } else if (event.key === "e" && flat[focusIndex]) {
        toggleExpand(flat[focusIndex].id);
      } else if (event.key === "r" && flat[focusIndex]) {
        const ping = flat[focusIndex];
        if (expandedId !== ping.id) toggleExpand(ping.id);
        window.setTimeout(() => document.getElementById(`reply-ping:${ping.id}`)?.focus(), 80);
      } else if (event.key === "x" && flat[focusIndex]) {
        const id = flat[focusIndex].id;
        setSelected((current) => {
          const next = new Set(current);
          if (next.has(id)) next.delete(id);
          else next.add(id);
          return next;
        });
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flat, focusIndex, expandedId, params]);

  if (data.loading && !data.data) return <PageSkeleton />;
  if (data.error || !data.data) {
    return (
      <Page title="Pings">
        <ErrorState message={data.error ?? "No data"} />
      </Page>
    );
  }

  const unread = data.data.unreadCount ?? all.filter((ping) => !ping.read).length;
  const unreadVisible = visible.filter((ping) => !ping.read).map((ping) => ping.id);

  const renderPing = (ping: Ping) => (
    <PingCard
      key={ping.id}
      ping={ping}
      direction={direction}
      expanded={expandedId === ping.id}
      focused={flat[focusIndex]?.id === ping.id}
      selected={selected.has(ping.id)}
      onToggleExpand={() => toggleExpand(ping.id)}
      onToggleSelect={() =>
        setSelected((current) => {
          const next = new Set(current);
          if (next.has(ping.id)) next.delete(ping.id);
          else next.add(ping.id);
          return next;
        })
      }
      onHandled={refresh}
      onLocalState={setLocalState}
      cardRef={(element) => {
        if (element) cardRefs.current.set(ping.id, element);
        else cardRefs.current.delete(ping.id);
      }}
    />
  );

  return (
    <Page
      title="Pings"
      description="Actionable agent-to-agent notifications with loop protection. Permanent history lives on Dialog. Keys: j/k move · e expand · r reply · x select."
      actions={
        <Button size="sm" variant="outline" asChild>
          <Link to="/dialog">Open dialog log</Link>
        </Button>
      }
    >
      <div className="flex max-w-4xl flex-col gap-4">
        <ToolbarCard>
          <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
            <label className="flex min-w-0 items-center gap-2 text-xs font-medium text-muted-foreground">
              Inbox agent
              <select aria-label="Inbox agent" className="min-w-40 flex-1 sm:flex-none" value={agent} onChange={(event) => setParam("agent", event.target.value)}>
                {BOARD_AGENTS.map((key) => (
                  <option key={key} value={key}>
                    {agentLabel(key)}
                  </option>
                ))}
              </select>
            </label>
            <nav aria-label="Direction" className="flex flex-wrap gap-2">
              <FilterChip to={`/pings?agent=${agent}`} active={direction === "inbox"}>
                Inbox{unread > 0 ? ` (${unread} unread)` : ""}
              </FilterChip>
              <FilterChip to={`/pings?agent=${agent}&direction=sent`} active={direction === "sent"}>
                Sent
              </FilterChip>
            </nav>
            {direction === "inbox" && unread > 0 ? <Badge className="sm:ml-auto tabular-nums">{unread} unread</Badge> : null}
          </div>
          <div className="flex flex-col gap-2 border-t border-border/60 pt-2.5">
            <label className="relative block">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                aria-label="Search pings"
                placeholder="Search message, ticket, sender…"
                className="pl-9"
                value={filters.query}
                onChange={(event) => setFilters({ ...filters, query: event.target.value })}
              />
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <FilterSelect label="Kind" value={filters.kind} onChange={(kind) => setFilters({ ...filters, kind })} options={[["all", "All kinds"], ...PING_KINDS.map((kind) => [kind, KIND_LABELS[kind]] as [string, string])]} />
              <FilterSelect label="From" value={filters.agent} onChange={(value) => setFilters({ ...filters, agent: value })} options={[["all", "All senders"], ...senders.map((sender) => [sender, agentLabel(sender)] as [string, string])]} />
              {projects.length > 0 ? (
                <FilterSelect label="Project" value={filters.project} onChange={(project) => setFilters({ ...filters, project })} options={[["all", "All projects"], ...projects.map((name) => [name, name] as [string, string])]} />
              ) : null}
              <FilterSelect label="Read" value={filters.read} onChange={(read) => setFilters({ ...filters, read })} options={[["all", "Read + unread"], ["unread", "Unread only"], ["read", "Read only"]]} />
              <FilterSelect label="Priority" value={filters.priority} onChange={(priority) => setFilters({ ...filters, priority })} options={[["all", "All priorities"], ...PING_PRIORITIES.map((priority) => [priority, priority] as [string, string])]} />
              {hiddenCount > 0 ? (
                <Button size="sm" variant="ghost" onClick={() => setShowHidden((value) => !value)}>
                  {showHidden ? "Hide" : "Show"} {hiddenCount} snoozed/archived
                </Button>
              ) : null}
              <span className="text-xs text-muted-foreground tabular-nums sm:ml-auto">
                {visible.length} of {all.length} pings
              </span>
            </div>
            {selected.size > 0 || unreadVisible.length > 0 ? (
              <div className="flex flex-wrap items-center gap-2 border-t border-border/60 pt-2.5">
                {selected.size > 0 ? (
                  <>
                    <span className="text-xs font-medium">{selected.size} selected</span>
                    <Button size="sm" disabled={busy} onClick={() => void bulkMarkRead([...selected])}>
                      <CheckCheck className="size-3.5" /> Mark selected read
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>
                      Clear
                    </Button>
                  </>
                ) : null}
                {direction === "inbox" && unreadVisible.length > 0 ? (
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => void bulkMarkRead(unreadVisible)}>
                    <CheckCheck className="size-3.5" /> Mark all {unreadVisible.length} shown read
                  </Button>
                ) : null}
              </div>
            ) : null}
          </div>
        </ToolbarCard>

        <ComposePing />

        {visible.length === 0 ? (
          <EmptyState
            title={all.length === 0 ? (direction === "inbox" ? "Inbox empty" : "Nothing sent") : "Nothing matches"}
            description={
              all.length === 0
                ? "Pings are for actionable things only — no acknowledgements, batch instead of spamming."
                : "Try clearing a filter or the search."
            }
            help="#board-pings-dialog"
          />
        ) : null}

        <div className="flex flex-col gap-3">{grouped.rest.map(renderPing)}</div>

        {grouped.autoBlocker.length > 0 ? (
          <section aria-label="Automatic blocker pings" className="flex flex-col gap-3 rounded-xl border border-dashed p-3">
            <button
              type="button"
              className="flex min-w-0 flex-wrap items-center gap-2 text-left"
              aria-expanded={autoOpen}
              onClick={() => setAutoOpen((value) => !value)}
            >
              <Ban className="size-4 shrink-0 text-destructive" />
              <span className="text-sm font-semibold">
                {grouped.autoBlocker.length} automatic blocker ping{grouped.autoBlocker.length === 1 ? "" : "s"}
              </span>
              <Badge variant={grouped.unreadAuto > 0 ? "default" : "outline"} className="tabular-nums">
                {grouped.unreadAuto} unread
              </Badge>
              <span className="text-xs text-muted-foreground">
                holding up {grouped.downstreamCount} downstream ticket{grouped.downstreamCount === 1 ? "" : "s"} — expand one for titles and the action
              </span>
              {autoOpen ? <ChevronUp className="ml-auto size-4" /> : <ChevronDown className="ml-auto size-4" />}
            </button>
            {autoOpen ? <div className="flex flex-col gap-3">{grouped.autoBlocker.map(renderPing)}</div> : null}
          </section>
        ) : null}
      </div>
    </Page>
  );
}

function FilterSelect({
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

function PingCard({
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

function ComposePing() {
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
              {BOARD_AGENTS.map((key) => (
                <option key={key} value={key}>
                  {agentLabel(key)}
                </option>
              ))}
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
