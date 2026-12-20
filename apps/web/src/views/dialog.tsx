import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { BOARD_AGENTS } from "@pm/core";
import {
  ArrowRight,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Copy,
  Download,
  ExternalLink,
  List,
  RotateCcw,
  Search,
} from "@/components/animate-ui";
import { LayoutList, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { AnimatedNumber } from "@/components/animated-number";
import { AgentMark } from "@/components/agent-mark";
import { CollapsibleSection } from "@/components/collapsible-section";
import { AgentOptions } from "@/components/agent-options";
import { Page } from "@/components/page";
import { TicketRefChip } from "@/components/ticket-context";
import { ToolbarCard } from "@/components/ui-kit";
import { EmptyState, ErrorState, PageSkeleton } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api, useApi } from "@/lib/api";
import { agentLabel } from "@/lib/agents";
import {
  DIALOG_KIND_OPTIONS,
  DIALOG_SINCE_OPTIONS,
  KIND_LABELS,
  dialogChannelOf,
  dialogChannels,
  dialogFiltersFromParams,
  dialogPlainText,
  dialogSinceIso,
  dialogSummary,
  filterDialogMessages,
  formatDialogStamp,
  groupDialogDays,
  groupDialogThreads,
  timelineDialog,
  type DialogFilters,
  type DialogMessage,
  type DialogResponse,
  type DialogThread,
} from "@/lib/dialog";
import { isTypingTarget, moveIndex } from "@/lib/qol";

import { MessageRow } from "./dialog-message";
const FILTER_PARAM_KEYS = ["q", "agent", "with", "channel", "ticket", "since", "kind", "read"] as const;

function pairLabel(messages: readonly DialogMessage[]): string {
  const agents = [...new Set(messages.flatMap((message) => [message.from, message.to]))].sort();
  return agents.map((key) => agentLabel(key)).join(" ↔ ");
}

function activeFilterChips(filters: DialogFilters): { key: (typeof FILTER_PARAM_KEYS)[number]; label: string; value: string }[] {
  const chips: { key: (typeof FILTER_PARAM_KEYS)[number]; label: string; value: string }[] = [];
  if (filters.query) chips.push({ key: "q", label: "Search", value: filters.query });
  if (filters.agent) chips.push({ key: "agent", label: "Agent", value: agentLabel(filters.agent) });
  if (filters.withAgent) chips.push({ key: "with", label: "Pair with", value: agentLabel(filters.withAgent) });
  if (filters.channel) chips.push({ key: "channel", label: "Channel", value: filters.channel });
  if (filters.ticket) chips.push({ key: "ticket", label: "Ticket", value: filters.ticket });
  if (filters.since !== "all") {
    chips.push({
      key: "since",
      label: "Since",
      value: DIALOG_SINCE_OPTIONS.find(([value]) => value === filters.since)?.[1] ?? filters.since,
    });
  }
  if (filters.kind !== "all") {
    chips.push({ key: "kind", label: "Kind", value: DIALOG_KIND_OPTIONS.find(([value]) => value === filters.kind)?.[1] ?? filters.kind });
  }
  if (filters.read !== "all") chips.push({ key: "read", label: "Read", value: filters.read === "unread" ? "Unread only" : "Read only" });
  return chips;
}

export function DialogPage() {
  const [params, setParams] = useSearchParams();
  const filters = useMemo(() => dialogFiltersFromParams(params), [params]);
  const [older, setOlder] = useState<DialogMessage[]>([]);
  const [olderNext, setOlderNext] = useState<string | null | undefined>(undefined);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const cardRefs = useRef(new Map<string, HTMLElement>());

  const apiQuery = new URLSearchParams();
  if (filters.agent && filters.withAgent && filters.agent !== filters.withAgent) {
    apiQuery.set("between", `${filters.agent},${filters.withAgent}`);
  } else {
    const single = filters.agent || filters.withAgent;
    if (single) apiQuery.set("agent", single);
  }
  const since = dialogSinceIso(filters.since);
  if (since) apiQuery.set("since", since);
  apiQuery.set("limit", "100");
  const path = `/api/dialog?${apiQuery.toString()}`;
  const data = useApi<DialogResponse>(path);

  useEffect(() => {
    setOlder([]);
    setOlderNext(undefined);
  }, [path]);

  const nextCursor = olderNext === undefined ? (data.data?.next ?? null) : olderNext;
  const rawMessages = useMemo(() => [...older, ...(data.data?.messages ?? [])], [older, data.data]);
  const filtered = useMemo(() => filterDialogMessages(rawMessages, filters), [rawMessages, filters]);
  const summary = useMemo(() => dialogSummary(filtered), [filtered]);
  const threads = useMemo(() => groupDialogThreads(filtered, filters.order), [filtered, filters.order]);
  const timeline = useMemo(() => timelineDialog(filtered, filters.order), [filtered, filters.order]);
  const timelineDays = useMemo(() => groupDialogDays(timeline), [timeline]);
  const channelOptions = useMemo(() => {
    const options = dialogChannels(rawMessages);
    if (filters.channel && !options.includes(filters.channel)) return [...options, filters.channel].sort();
    return options;
  }, [rawMessages, filters.channel]);
  const visibleMessages = useMemo(
    () => (filters.view === "threads" ? threads.flatMap((thread) => (collapsed.has(thread.key) ? [] : thread.messages)) : timeline),
    [filters.view, threads, collapsed, timeline],
  );
  const chips = activeFilterChips(filters);
  const allCollapsed = threads.length > 0 && threads.every((thread) => collapsed.has(thread.key));

  function setFilter(key: string, value: string) {
    // A fast second edit can arrive before the previous navigation renders.
    // Read the committed URL so cleared filters cannot reappear.
    const next = new URLSearchParams(window.location.search);
    if (!value || value === "all" || (key === "view" && value === "threads") || (key === "order" && value === "newest")) next.delete(key);
    else next.set(key, value);
    setParams(next, { replace: key === "q" || key === "ticket" });
  }

  function clearFilters() {
    const next = new URLSearchParams(window.location.search);
    for (const key of FILTER_PARAM_KEYS) next.delete(key);
    setParams(next);
  }

  function toggleThread(key: string) {
    setCollapsed((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  function setAllCollapsed(closed: boolean) {
    setCollapsed(closed ? new Set(threads.map((thread) => thread.key)) : new Set());
  }

  async function loadOlder() {
    if (!nextCursor) return;
    setLoadingOlder(true);
    try {
      const page = await api<DialogResponse>(`${path}&cursor=${encodeURIComponent(nextCursor)}`);
      setOlder((current) => [...page.messages, ...current]);
      setOlderNext(page.next);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not load older messages");
    } finally {
      setLoadingOlder(false);
    }
  }

  async function copyText(text: string, done: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(done);
    } catch {
      toast.error("Copy failed — your browser blocked clipboard access.");
    }
  }

  function exportFiltered() {
    const text = dialogPlainText(timelineDialog(filtered, "oldest"), "B8 Dialog export");
    const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "dialog.txt";
    anchor.click();
    URL.revokeObjectURL(url);
  }

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.metaKey || event.ctrlKey || event.altKey || isTypingTarget(event.target)) return;
      if (event.key === "j" || event.key === "k") {
        event.preventDefault();
        const current = visibleMessages.findIndex((message) => message.id === focusedId);
        const next = moveIndex(current, event.key === "j" ? 1 : -1, visibleMessages.length);
        const message = visibleMessages[next];
        if (!message) return;
        setFocusedId(message.id);
        cardRefs.current.get(message.id)?.scrollIntoView({ block: "center", behavior: "smooth" });
      } else if (event.key === "e") {
        const message = visibleMessages.find((entry) => entry.id === focusedId);
        if (!message) return;
        event.preventDefault();
        toggleThread(message.chainId || message.id);
      } else if (event.key === "c") {
        const message = visibleMessages.find((entry) => entry.id === focusedId);
        if (!message) return;
        event.preventDefault();
        void copyText(message.message, "Message copied");
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // Deliberately partial deps (see Biome useExhaustiveDependencies warning): re-running on every identity change would loop/refetch.
  }, [visibleMessages, focusedId]);

  if (data.loading && !data.data) return <PageSkeleton />;
  if (data.error || !data.data) {
    return (
      <Page title="Dialog">
        <ErrorState message={data.error ?? "No data"} />
      </Page>
    );
  }

  const renderMessage = (message: DialogMessage, showThread = false) => (
    <MessageRow
      key={message.id}
      message={message}
      showThread={showThread}
      focused={focusedId === message.id}
      onFocus={() => setFocusedId(message.id)}
      onCopy={() => void copyText(message.message, "Message copied")}
      cardRef={(element) => {
        if (element) cardRefs.current.set(message.id, element);
        else cardRefs.current.delete(message.id);
      }}
    />
  );

  const renderThread = (thread: DialogThread) => {
    const open = !collapsed.has(thread.key);
    return (
      <section key={thread.key} className="overflow-hidden rounded-xl border bg-card" aria-label={`Thread ${thread.key.slice(0, 8)}`}>
        <header className="flex min-w-0 flex-wrap items-center gap-2 border-b border-border/60 px-3 py-2.5">
          <button
            type="button"
            className="flex min-w-0 flex-1 items-center gap-2 text-left"
            aria-expanded={open}
            onClick={() => toggleThread(thread.key)}
          >
            {open ? (
              <ChevronDown className="size-4 shrink-0 text-muted-foreground" />
            ) : (
              <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
            )}
            <span className="min-w-0 truncate text-sm font-semibold">{pairLabel(thread.messages)}</span>
            <Badge variant="secondary" className="tabular-nums">
              {thread.messages.length}
            </Badge>
            {thread.unread > 0 ? <Badge className="tabular-nums">{thread.unread} unread</Badge> : null}
            {thread.channels.map((channel) => (
              <Badge key={channel} variant="outline">
                {channel}
              </Badge>
            ))}
            {thread.pings > 0 ? (
              <Badge variant="outline">
                {thread.pings} ping{thread.pings === 1 ? "" : "s"}
              </Badge>
            ) : null}
          </button>
          <span className="ml-auto flex shrink-0 items-center gap-1.5">
            <span className="font-mono text-xs text-muted-foreground" title={thread.key}>
              thread {thread.key.slice(0, 8)}
            </span>
            <time className="text-xs text-muted-foreground tabular-nums" dateTime={thread.lastAt} title={formatDialogStamp(thread.lastAt)}>
              {formatDialogStamp(thread.lastAt)}
            </time>
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              aria-label={`Copy thread ${thread.key.slice(0, 8)}`}
              title="Copy thread as plain text"
              onClick={() => void copyText(dialogPlainText(thread.messages, `Thread ${thread.key}`), "Thread copied")}
            >
              <Copy className="size-3" />
            </Button>
          </span>
        </header>
        {open ? (
          <div className="flex min-w-0 flex-col divide-y divide-border/50">{thread.messages.map((message) => renderMessage(message))}</div>
        ) : (
          <p className="line-clamp-2 px-3 py-2 text-sm text-muted-foreground">{thread.messages[thread.messages.length - 1]?.message}</p>
        )}
      </section>
    );
  };

  return (
    <Page
      title="Dialog"
      description="Permanent plain-text transcript of every bot-to-bot ping and mirrored direct message. Filters search the loaded log; load older to go further back. Keys: j/k move · e thread · c copy."
      actions={
        <>
          <Button size="sm" variant="outline" disabled={filtered.length === 0} onClick={exportFiltered}>
            <Download className="size-3.5" /> Export .txt
          </Button>
          <Button size="sm" variant="outline" asChild>
            <Link to="/pings">Open pings inbox</Link>
          </Button>
        </>
      }
    >
      <div className="flex max-w-4xl flex-col gap-4">
        <div className="bits-stagger grid grid-cols-2 gap-2 sm:grid-cols-4" aria-label="Loaded log summary">
          <div className="rounded-xl border bg-card px-3 py-2">
            <p className="text-xs font-medium tracking-wide uppercase text-muted-foreground">Messages</p>
            <p className="text-xl leading-7 font-semibold tabular-nums">
              <AnimatedNumber value={summary.total} />
            </p>
            <p className="truncate text-xs text-muted-foreground">
              {chips.length ? `${rawMessages.length} loaded total` : `${summary.pings} pings · ${summary.logs} logs`}
            </p>
          </div>
          <div className="rounded-xl border bg-card px-3 py-2">
            <p className="text-xs font-medium tracking-wide uppercase text-muted-foreground">Threads</p>
            <p className="text-xl leading-7 font-semibold tabular-nums">
              <AnimatedNumber value={summary.threads} />
            </p>
            <p className="truncate text-xs text-muted-foreground">
              {summary.agents.length} participant{summary.agents.length === 1 ? "" : "s"}
            </p>
          </div>
          <div className="rounded-xl border bg-card px-3 py-2">
            <p className="text-xs font-medium tracking-wide uppercase text-muted-foreground">Unread pings</p>
            <p className="text-xl leading-7 font-semibold tabular-nums">
              <AnimatedNumber value={summary.unread} />
            </p>
            <p className="truncate text-xs text-muted-foreground">
              of {summary.pings} ping{summary.pings === 1 ? "" : "s"}
            </p>
          </div>
          <div className="rounded-xl border bg-card px-3 py-2">
            <p className="text-xs font-medium tracking-wide uppercase text-muted-foreground">Channels</p>
            <p className="text-xl leading-7 font-semibold tabular-nums">
              <AnimatedNumber value={summary.channels.length} />
            </p>
            <p className="truncate text-xs text-muted-foreground">{summary.channels.join(", ") || "none"}</p>
          </div>
        </div>

        <ToolbarCard>
          <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
            <label className="relative block min-w-0 flex-1">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                aria-label="Search dialog"
                placeholder="Search message, ticket, sender, channel…"
                className="pl-9"
                value={filters.query}
                onChange={(event) => setFilter("q", event.target.value)}
              />
            </label>
            <div className="inline-flex items-center rounded-lg border bg-muted/40 p-0.5" role="group" aria-label="Dialog view">
              <Button
                type="button"
                size="xs"
                variant={filters.view === "threads" ? "default" : "ghost"}
                aria-pressed={filters.view === "threads"}
                onClick={() => setFilter("view", "threads")}
              >
                <LayoutList className="size-3.5" /> Threads
              </Button>
              <Button
                type="button"
                size="xs"
                variant={filters.view === "timeline" ? "default" : "ghost"}
                aria-pressed={filters.view === "timeline"}
                onClick={() => setFilter("view", "timeline")}
              >
                <List className="size-3.5" /> Timeline
              </Button>
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setFilter("order", filters.order === "newest" ? "oldest" : "newest")}
              aria-label={`Order: ${filters.order === "newest" ? "newest first" : "oldest first"}`}
            >
              {filters.order === "newest" ? <ChevronDown className="size-3.5" /> : <ChevronUp className="size-3.5" />}
              {filters.order === "newest" ? "Newest first" : "Oldest first"}
            </Button>
          </div>
          <div className="flex flex-col gap-2.5 border-t border-border/60 pt-2.5 sm:flex-row sm:flex-wrap sm:items-center">
            <label className="flex min-w-0 items-center gap-2 text-xs font-medium text-muted-foreground">
              Dialog agent
              <select
                aria-label="Dialog agent"
                className="min-w-36 flex-1 sm:flex-none"
                value={filters.agent}
                onChange={(event) => setFilter("agent", event.target.value)}
              >
                <option value="">Anyone</option>
                <AgentOptions agents={BOARD_AGENTS} />
              </select>
            </label>
            <label className="flex min-w-0 items-center gap-2 text-xs font-medium text-muted-foreground">
              Pair with
              <select
                aria-label="Pair with"
                className="min-w-36 flex-1 sm:flex-none"
                value={filters.withAgent}
                onChange={(event) => setFilter("with", event.target.value)}
              >
                <option value="">Anyone</option>
                <AgentOptions agents={BOARD_AGENTS} />
              </select>
            </label>
            <label className="flex min-w-0 items-center gap-2 text-xs font-medium text-muted-foreground">
              Channel
              <select
                aria-label="Dialog channel"
                className="min-w-32 flex-1 sm:flex-none"
                value={filters.channel}
                onChange={(event) => setFilter("channel", event.target.value)}
              >
                <option value="">All channels</option>
                {channelOptions.map((channel) => (
                  <option key={channel} value={channel}>
                    {channel}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex min-w-0 items-center gap-2 text-xs font-medium text-muted-foreground">
              Since
              <select
                aria-label="Since"
                className="min-w-32 flex-1 sm:flex-none"
                value={filters.since}
                onChange={(event) => setFilter("since", event.target.value)}
              >
                {DIALOG_SINCE_OPTIONS.map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex min-w-0 items-center gap-2 text-xs font-medium text-muted-foreground">
              Kind
              <select
                aria-label="Dialog kind"
                className="min-w-32 flex-1 sm:flex-none"
                value={filters.kind}
                onChange={(event) => setFilter("kind", event.target.value)}
              >
                {DIALOG_KIND_OPTIONS.map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex min-w-0 items-center gap-2 text-xs font-medium text-muted-foreground">
              Read
              <select
                aria-label="Dialog read"
                className="min-w-28 flex-1 sm:flex-none"
                value={filters.read}
                onChange={(event) => setFilter("read", event.target.value)}
              >
                <option value="all">Read + unread</option>
                <option value="unread">Unread only</option>
                <option value="read">Read only</option>
              </select>
            </label>
            <label className="flex min-w-0 items-center gap-2 text-xs font-medium text-muted-foreground">
              Ticket
              <Input
                aria-label="Dialog ticket"
                placeholder="PRJ-615"
                className="w-28"
                value={filters.ticket}
                onChange={(event) => setFilter("ticket", event.target.value)}
              />
            </label>
          </div>
          {chips.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5 border-t border-border/60 pt-2.5">
              <span className="text-[11px] font-medium tracking-wide uppercase text-muted-foreground">Active</span>
              {chips.map((chip) => (
                <button
                  key={chip.key}
                  type="button"
                  onClick={() => setFilter(chip.key, "")}
                  className="inline-flex items-center gap-1 rounded-full border bg-muted/50 px-2 py-0.5 text-xs text-foreground transition-colors hover:bg-muted"
                  aria-label={`Remove ${chip.label} filter`}
                >
                  <span className="text-muted-foreground">{chip.label}:</span>
                  <span className="max-w-32 truncate font-medium">{chip.value}</span>
                  <span aria-hidden="true">×</span>
                </button>
              ))}
              <Button size="xs" variant="ghost" onClick={clearFilters}>
                <RotateCcw className="size-3" /> Clear filters
              </Button>
            </div>
          ) : null}
        </ToolbarCard>

        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-muted-foreground tabular-nums">
            {summary.total === rawMessages.length
              ? `${rawMessages.length} message${rawMessages.length === 1 ? "" : "s"}`
              : `${summary.total} of ${rawMessages.length} loaded message${rawMessages.length === 1 ? "" : "s"}`}
            {" · "}
            {summary.threads} {summary.threads === 1 ? "thread" : "threads"}
          </span>
          {filters.view === "threads" ? (
            <Button type="button" size="sm" variant="ghost" onClick={() => setAllCollapsed(!allCollapsed)}>
              {allCollapsed ? <ChevronDown className="size-3.5" /> : <ChevronUp className="size-3.5" />}
              {allCollapsed ? "Expand all" : "Collapse all"}
            </Button>
          ) : null}
          {nextCursor ? (
            <Button type="button" variant="outline" size="sm" className="ml-auto" disabled={loadingOlder} onClick={() => void loadOlder()}>
              {loadingOlder ? <Loader2 className="size-3.5 animate-spin" /> : <ChevronUp className="size-3.5" />}
              {loadingOlder ? "Loading…" : "Load older messages"}
            </Button>
          ) : null}
        </div>

        {filtered.length === 0 ? (
          rawMessages.length === 0 ? (
            <EmptyState
              title="No dialog yet"
              description="Pings and POST /api/dialog messages show up here, including ones that have left the inbox."
              help="#board-pings-dialog"
            />
          ) : (
            <EmptyState
              title="No messages match"
              description="Try a different search, or clear the active filters to see the loaded log again."
              action={
                <Button size="sm" variant="outline" onClick={clearFilters}>
                  <RotateCcw className="size-3.5" /> Clear filters
                </Button>
              }
            />
          )
        ) : filters.view === "threads" ? (
          <div className="bits-stagger flex flex-col gap-3">{threads.map(renderThread)}</div>
        ) : (
          <div className="flex flex-col gap-3">
            {timelineDays.map((day) => (
              <CollapsibleSection
                key={day.key}
                aria-label={`Messages for ${day.label}`}
                collapseKey={`dialog-day:${day.key}`}
                className="gap-2"
                contentClassName="bits-stagger gap-0 divide-y divide-border/50 overflow-hidden rounded-xl border bg-card"
                header={
                  <h2 className="min-w-0 flex-1 px-1 text-xs font-medium tracking-wide uppercase text-muted-foreground">{day.label}</h2>
                }
              >
                {day.messages.map((message) => renderMessage(message, true))}
              </CollapsibleSection>
            ))}
          </div>
        )}
      </div>
    </Page>
  );
}
