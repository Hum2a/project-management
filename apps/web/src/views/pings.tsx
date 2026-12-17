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

import { ComposePing, FilterSelect, KIND_LABELS, PingCard, formatStamp, type Ping, type PingsResponse } from "./pings-components";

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
    // Deliberately partial deps (see Biome useExhaustiveDependencies warning): re-running on every identity change would loop/refetch.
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
                <AgentOptions agents={BOARD_AGENTS} />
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

