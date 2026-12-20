import { Check, CheckCheck, ChevronDown, ChevronUp, RefreshCw, Search } from "@/components/animate-ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { Ban } from "lucide-react";
import { toast } from "sonner";
import { AgentMark } from "@/components/agent-mark";
import { CollapsibleSection } from "@/components/collapsible-section";
import { FilterChip } from "@/components/filter-chip";
import { ItemActions, useLocalItemState } from "@/components/item-actions";
import { Markdown } from "@/components/markdown";
import { Page } from "@/components/page";
import { TicketContextCard, TicketRefChip } from "@/components/ticket-context";
import { EmptyState, ErrorState, PageSkeleton } from "@/components/states";
import { StatusDot, ToolbarCard } from "@/components/ui-kit";
import { SignInPrompt, useWriteAuth } from "@/components/write-auth-context";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { api, useApi } from "@/lib/api";
import { agentLabel } from "@/lib/agents";
import { AgentOptions } from "@/components/agent-options";
import {
  approvableDecisionCards,
  approveAllLabel,
  makeDeskIdempotencyKey,
  type DeskApproveAllResponse,
  type DeskResponse,
  type DeskUndo,
  type DeskUndoApiResponse,
} from "@/lib/desk";
import { formatWhenTime } from "@/lib/format";
import {
  EMPTY_FILTERS,
  filterInboxQol,
  fixIssueHref,
  groupAutoBlockerPings,
  groupInbox,
  isHidden,
  isTypingTarget,
  moveIndex,
  needsDecision,
  normalizeTicketRef,
  parseBlockerMessage,
  type GroupBy,
  type QolFilters,
  type QolInboxItem,
} from "@/lib/qol";
import { useRefresh } from "@/lib/refresh";

const CHANNELS = [
  { value: "all", label: "All" },
  { value: "ping", label: "Pings" },
  { value: "board", label: "Board" },
  { value: "comment", label: "Mentions" },
  { value: "dialog", label: "DMs" },
  { value: "ticket", label: "Owner tickets" },
] as const;

const GROUP_OPTIONS: [GroupBy, string][] = [
  ["none", "No grouping"],
  ["channel", "By channel"],
  ["kind", "By kind"],
  ["agent", "By sender"],
  ["project", "By project"],
  ["day", "By day"],
];

export function InboxPage() {
  const [params, setParams] = useSearchParams();
  const { data, error, loading } = useApi<DeskResponse>("/api/desk?agent=humza");
  const { refresh } = useRefresh();
  const auth = useWriteAuth();
  const [doneIds, setDoneIds] = useState<ReadonlySet<string>>(new Set());
  const [localState, setLocalState] = useLocalItemState();
  const [filters, setFilters] = useState<QolFilters>(EMPTY_FILTERS);
  const [groupBy, setGroupBy] = useState<GroupBy>("none");
  const [showHidden, setShowHidden] = useState(false);
  const [autoOpen, setAutoOpen] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(params.get("item"));
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [focusIndex, setFocusIndex] = useState(-1);
  const [busy, setBusy] = useState(false);
  const [approveAllBusy, setApproveAllBusy] = useState(false);
  const cardRefs = useRef(new Map<string, HTMLElement>());

  const channel = params.get("channel") ?? "all";
  const project = params.get("project") ?? "all";
  const age = params.get("age") ?? "all";
  const unreadOnly = params.get("unread") === "1";

  const all = useMemo(() => (data?.inbox ?? []) as QolInboxItem[], [data]);
  const projects = useMemo(
    () => [...new Set(all.map((item) => item.projectName).filter((name): name is string => Boolean(name)))].sort(),
    [all],
  );
  const senders = useMemo(
    () => [...new Set(all.map((item) => item.from).filter((name): name is string => Boolean(name)))].sort(),
    [all],
  );
  const kinds = useMemo(
    () => [...new Set(all.map((item) => item.kind).filter((name): name is string => Boolean(name)))].sort(),
    [all],
  );

  const items = useMemo(() => {
    const aged = all.filter((item) => {
      if (age === "all") return true;
      const at = item.createdAt ? Date.parse(item.createdAt) : Number.NaN;
      return Number.isFinite(at) && Date.now() - at <= Number(age) * 86_400_000;
    });
    return filterInboxQol(aged, {
      ...filters,
      kind: filters.kind !== "all" ? filters.kind : channel,
      project: filters.project !== "all" ? filters.project : project,
      read: unreadOnly ? "unread" : filters.read,
    }).filter(
      (item) =>
        (showHidden || item.id === expandedId || !isHidden(item, localState)) &&
        (!doneIds.has(item.id) || !unreadOnly),
    );
  }, [all, age, filters, channel, project, unreadOnly, showHidden, expandedId, localState, doneIds]);

  const groupedPings = useMemo(
    () => groupAutoBlockerPings(items.map((item) => ({ ...item, message: item.body ?? "", ticket: item.ticketRef }))),
    [items],
  );
  const autoIds = useMemo(() => new Set(groupedPings.autoBlocker.map((item) => item.id)), [groupedPings]);
  const regular = useMemo(() => items.filter((item) => !autoIds.has(item.id)), [items, autoIds]);
  const autoItems = useMemo(() => items.filter((item) => autoIds.has(item.id)), [items, autoIds]);
  const groups = useMemo(() => groupInbox(regular, groupBy), [regular, groupBy]);
  const flat = useMemo(
    () => [...groups.flatMap((group) => group.items), ...(autoOpen ? autoItems : [])],
    [groups, autoOpen, autoItems],
  );
  const unreadCount = all.filter((item) => item.unread && !doneIds.has(item.id) && !isHidden(item, localState)).length;
  const hiddenCount = all.filter((item) => isHidden(item, localState)).length;
  const decisionCount = items.filter((item) => needsDecision(item)).length;
  const approvableInboxCards = useMemo(() => {
    const visibleIds = new Set(items.map((item) => item.id));
    const visibleTickets = new Set(items.map((item) => item.ticketRef).filter((ref): ref is string => Boolean(ref)));
    return approvableDecisionCards(data?.decisionCards ?? []).filter(
      (card) =>
        card.sources.some((id) => visibleIds.has(id)) ||
        Boolean(card.ticket?.ref && visibleTickets.has(card.ticket.ref)),
    );
  }, [data, items]);

  function setParam(key: string, value: string) {
    const next = new URLSearchParams(params);
    if (!value || value === "all") next.delete(key);
    else next.set(key, value);
    setParams(next);
  }

  function hrefFor(next: Record<string, string | null>): string {
    const merged = new URLSearchParams(params);
    for (const [key, value] of Object.entries(next)) {
      if (!value || value === "all") merged.delete(key);
      else merged.set(key, value);
    }
    const query = merged.toString();
    return query ? `/inbox?${query}` : "/inbox";
  }

  function toggleExpand(id: string) {
    setExpandedId((current) => {
      const next = current === id ? null : id;
      const nextParams = new URLSearchParams(params);
      if (next) nextParams.set("item", next);
      else nextParams.delete("item");
      setParams(nextParams, { replace: true });
      return next;
    });
  }

  async function undoApprovals(undos: DeskUndo[]) {
    let restored = 0;
    for (const undo of undos) {
      try {
        await api<DeskUndoApiResponse>("/api/desk/actions/undo", {
          method: "POST",
          headers: auth.headers(),
          body: JSON.stringify({ undo }),
        });
        restored += 1;
      } catch (caught) {
        toast.error(caught instanceof Error ? caught.message : "Undo failed");
      }
    }
    if (restored > 0) {
      toast.success(`Undid ${restored} approval${restored === 1 ? "" : "s"}`);
      refresh();
    }
  }

  async function approveAllVisible() {
    if (approvableInboxCards.length === 0 || approveAllBusy) return;
    if (!auth.signedIn) {
      toast.error("Sign in as Humza first so approve-all clears Humza's queue.");
      auth.openSignIn();
      return;
    }
    setApproveAllBusy(true);
    try {
      const result = await api<DeskApproveAllResponse>("/api/desk/actions/approve-all", {
        method: "POST",
        headers: {
          ...auth.headers(),
          "Idempotency-Key": makeDeskIdempotencyKey("inbox-approve-all"),
        },
        body: JSON.stringify({
          agent: "humza",
          cardIds: approvableInboxCards.map((card) => card.id),
        }),
      });
      if (result.failed.length > 0) {
        toast.error(`${result.message}: ${result.failed.map((entry) => `${entry.key ?? entry.id} (${entry.error})`).join("; ")}`);
      }
      const undos = result.results.filter((entry) => entry.ok && entry.undo).map((entry) => entry.undo!);
      if (result.count > 0 || result.failed.length === 0) {
        toast.success(
          result.message,
          undos.length > 0
            ? { action: { label: "Undo", onClick: () => void undoApprovals(undos) } }
            : undefined,
        );
      }
      refresh();
    } catch (caught) {
      toast.error(caught instanceof Error ? caught.message : "Approve all failed");
    } finally {
      setApproveAllBusy(false);
    }
  }

  async function bulkMarkRead(targets: QolInboxItem[]) {
    const pingIds = targets.map((item) => item.pingId).filter((id): id is string => Boolean(id));
    const boardIds = targets.map((item) => item.boardId).filter((id): id is string => Boolean(id));
    if (pingIds.length + boardIds.length === 0) {
      toast.error("Nothing selected can be marked read (owner tickets clear when the ticket moves).");
      return;
    }
    if (!auth.signedIn) {
      toast.error("Sign in as Humza first so mark-read clears Humza's queue.");
      auth.openSignIn();
      return;
    }
    setBusy(true);
    try {
      if (pingIds.length) {
        await api("/api/pings/read", { method: "POST", headers: auth.headers(), body: JSON.stringify({ ping_ids: pingIds }) });
      }
      if (boardIds.length) {
        await api("/api/board/read", { method: "POST", headers: auth.headers(), body: JSON.stringify({ post_ids: boardIds }) });
      }
      setDoneIds((current) => new Set([...current, ...targets.map((item) => item.id)]));
      setSelected(new Set());
      toast.success(`Marked ${pingIds.length + boardIds.length} read`);
      refresh();
    } catch (caught) {
      toast.error(caught instanceof Error ? caught.message : "Mark read failed");
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.metaKey || event.ctrlKey || event.altKey || isTypingTarget(event.target)) return;
      if (event.key === "j" || event.key === "k") {
        event.preventDefault();
        setFocusIndex((current) => {
          const next = moveIndex(current, event.key === "j" ? 1 : -1, flat.length);
          const item = flat[next];
          if (item) cardRefs.current.get(item.id)?.scrollIntoView({ block: "center" });
          return next;
        });
      } else if (event.key === "e" && flat[focusIndex]) {
        toggleExpand(flat[focusIndex].id);
      } else if (event.key === "r" && flat[focusIndex]) {
        const item = flat[focusIndex];
        if (expandedId !== item.id) toggleExpand(item.id);
        window.setTimeout(() => document.getElementById(`reply-${item.id}`)?.focus(), 80);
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

  if (loading && !data) return <PageSkeleton />;
  if (error || !data) {
    return (
      <Page title="Needs Humza">
        <ErrorState message={error ?? "No data"} />
      </Page>
    );
  }

  const renderItem = (item: QolInboxItem) => (
    <InboxCard
      key={item.id}
      item={item}
      handled={doneIds.has(item.id)}
      expanded={expandedId === item.id}
      focused={flat[focusIndex]?.id === item.id}
      selected={selected.has(item.id)}
      onToggleExpand={() => toggleExpand(item.id)}
      onToggleSelect={() =>
        setSelected((current) => {
          const next = new Set(current);
          if (next.has(item.id)) next.delete(item.id);
          else next.add(item.id);
          return next;
        })
      }
      onHandled={() => {
        setDoneIds((current) => new Set(current).add(item.id));
        refresh();
      }}
      onLocalState={setLocalState}
      cardRef={(element) => {
        if (element) cardRefs.current.set(item.id, element);
        else cardRefs.current.delete(item.id);
      }}
    />
  );

  return (
    <Page
      title="Needs Humza"
      description={`Pings, board posts, mentions, DMs and owner tickets in one queue. ${unreadCount} unread${decisionCount ? ` · ${decisionCount} need a decision` : ""}. Keys: j/k move · e expand · r reply · x select.`}
      actions={
        <>
          <Button size="sm" variant="outline" onClick={refresh}>
            <RefreshCw className="size-3.5" />
            Refresh
          </Button>
          <Button size="sm" variant="outline" asChild>
            <Link to="/desk">Your desk</Link>
          </Button>
        </>
      }
    >
      <div className="flex max-w-4xl flex-col gap-4">
        <ToolbarCard>
          <nav aria-label="Channel" className="flex flex-wrap gap-2">
            {CHANNELS.map((entry) => (
              <FilterChip key={entry.value} to={hrefFor({ channel: entry.value })} active={channel === entry.value}>
                {entry.label}
              </FilterChip>
            ))}
            <FilterChip to={hrefFor({ unread: unreadOnly ? null : "1" })} active={unreadOnly}>
              Unread only
            </FilterChip>
          </nav>
          <label className="relative block">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              aria-label="Search inbox"
              placeholder="Search title, body, ticket, sender…"
              className="pl-9"
              value={filters.query}
              onChange={(event) => setFilters({ ...filters, query: event.target.value })}
            />
          </label>
          <div className="flex flex-wrap items-center gap-2">
            {kinds.length > 0 ? (
              <label className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                Kind
                <select aria-label="Kind" value={filters.kind} onChange={(event) => setFilters({ ...filters, kind: event.target.value })}>
                  <option value="all">All kinds</option>
                  {kinds.map((kind) => (
                    <option key={kind} value={kind}>{kind}</option>
                  ))}
                </select>
              </label>
            ) : null}
            <label className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
              From
              <select aria-label="From" value={filters.agent} onChange={(event) => setFilters({ ...filters, agent: event.target.value })}>
                <option value="all">All senders</option>
                <AgentOptions agents={senders} />
              </select>
            </label>
            <label className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
              Project
              <select aria-label="Project" value={project} onChange={(event) => setParam("project", event.target.value)}>
                <option value="all">All projects</option>
                {projects.map((name) => (
                  <option key={name} value={name}>{name}</option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
              Priority
              <select aria-label="Priority" value={filters.priority} onChange={(event) => setFilters({ ...filters, priority: event.target.value })}>
                <option value="all">All priorities</option>
                {["urgent", "high", "normal", "low"].map((priority) => (
                  <option key={priority} value={priority}>{priority}</option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
              Age
              <select aria-label="Age" value={age} onChange={(event) => setParam("age", event.target.value)}>
                <option value="all">Any age</option>
                <option value="1">Last day</option>
                <option value="7">Last 7 days</option>
                <option value="30">Last 30 days</option>
              </select>
            </label>
            <label className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
              Group
              <select aria-label="Group by" value={groupBy} onChange={(event) => setGroupBy(event.target.value as GroupBy)}>
                {GROUP_OPTIONS.map(([value, label]) => (
                  <option key={value} value={value}>{label}</option>
                ))}
              </select>
            </label>
            <Badge variant={unreadCount > 0 ? "default" : "outline"} className="tabular-nums sm:ml-auto">
              {unreadCount} unread
            </Badge>
          </div>
          <div className="flex flex-wrap items-center gap-2 border-t border-border/60 pt-2.5">
            <span className="text-xs text-muted-foreground tabular-nums">
              {items.length} shown{hiddenCount > 0 ? ` · ${hiddenCount} snoozed/archived` : ""}
            </span>
            {hiddenCount > 0 ? (
              <Button size="sm" variant="ghost" onClick={() => setShowHidden((value) => !value)}>
                {showHidden ? "Hide" : "Show"} snoozed/archived
              </Button>
            ) : null}
            {selected.size > 0 ? (
              <>
                <span className="text-xs font-medium">{selected.size} selected</span>
                <Button size="sm" disabled={busy} onClick={() => void bulkMarkRead(items.filter((item) => selected.has(item.id)))}>
                  <CheckCheck className="size-3.5" /> Mark selected read
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>Clear</Button>
              </>
            ) : null}
            <Button
              size="sm"
              variant="outline"
              className="sm:ml-auto"
              disabled={busy || items.every((item) => !item.unread || !(item.pingId || item.boardId))}
              onClick={() => void bulkMarkRead(items.filter((item) => item.unread))}
            >
              <CheckCheck className="size-3.5" /> Mark all shown read
            </Button>
            <Button
              size="sm"
              disabled={approveAllBusy || approvableInboxCards.length === 0}
              onClick={() => void approveAllVisible()}
            >
              <Check className="size-3.5" />
              {approveAllLabel(approvableInboxCards.length, approveAllBusy)}
            </Button>
          </div>
          <div className="flex flex-col gap-1.5 border-t border-border/60 pt-2.5">
            <SignInPrompt action="reply and mark read" />
            <p className="text-xs text-muted-foreground">
              {auth.signedIn
                ? `Acting as ${auth.identity?.agent ? agentLabel(auth.identity.agent) : "admin"}. Mark-read applies to that identity, so sign in as Humza to clear Humza's queue.`
                : "Use the one write sign-in in the header. Sign in as Humza so mark-read clears Humza's queue."}
            </p>
          </div>
        </ToolbarCard>

        {items.length === 0 ? (
          <EmptyState
            title="Nothing needs you here"
            description="Try clearing a filter, or enjoy inbox zero — new pings, mentions and owner tickets land in this queue."
          />
        ) : (
          <>
            {groups.map((group) => (
              <CollapsibleSection
                key={group.label || "all"}
                aria-label={group.label || "Inbox items"}
                collapseKey={`inbox:${group.label || "all"}`}
                contentClassName="bits-stagger gap-3"
                header={
                  <h2 className="flex min-w-0 flex-1 items-center gap-2 text-sm font-semibold capitalize">
                    {group.label || "Inbox"}
                    <Badge variant={group.unread > 0 ? "default" : "outline"} className="tabular-nums">
                      {group.items.length}{group.unread > 0 ? ` · ${group.unread} unread` : ""}
                    </Badge>
                  </h2>
                }
              >
                {group.items.map(renderItem)}
              </CollapsibleSection>
            ))}
            {autoItems.length > 0 ? (
              <section aria-label="Automatic blocker pings" className="bits-stagger flex flex-col gap-3 rounded-xl border border-dashed p-3">
                <button
                  type="button"
                  className="flex min-w-0 flex-wrap items-center gap-2 text-left"
                  aria-expanded={autoOpen}
                  onClick={() => setAutoOpen((value) => !value)}
                >
                  <Ban className="size-4 shrink-0 text-destructive" />
                  <span className="text-sm font-semibold">
                    {autoItems.length} automatic blocker ping{autoItems.length === 1 ? "" : "s"}
                  </span>
                  <Badge variant={groupedPings.unreadAuto > 0 ? "default" : "outline"} className="tabular-nums">
                    {groupedPings.unreadAuto} unread
                  </Badge>
                  <span className="text-xs text-muted-foreground">
                    holding up {groupedPings.downstreamCount} downstream ticket{groupedPings.downstreamCount === 1 ? "" : "s"}
                  </span>
                  {autoOpen ? <ChevronUp className="ml-auto size-4" /> : <ChevronDown className="ml-auto size-4" />}
                </button>
                {autoOpen ? autoItems.map(renderItem) : null}
              </section>
            ) : null}
          </>
        )}
      </div>
    </Page>
  );
}

function InboxCard({
  item,
  handled,
  expanded,
  focused,
  selected,
  onToggleExpand,
  onToggleSelect,
  onHandled,
  onLocalState,
  cardRef,
}: {
  item: QolInboxItem;
  handled: boolean;
  expanded: boolean;
  focused: boolean;
  selected: boolean;
  onToggleExpand: () => void;
  onToggleSelect: () => void;
  onHandled: () => void;
  onLocalState: (id: string, entry: { snoozedUntil?: string; archived?: boolean; at: string } | null) => void;
  cardRef: (element: HTMLElement | null) => void;
}) {
  const href = fixIssueHref(item.href, item.ticketRef);
  const ref = normalizeTicketRef(item.ticketRef);
  const blocker = parseBlockerMessage(item.body, item.ticketRef);
  const decision = needsDecision(item);
  const title =
    blocker && item.channel === "ping"
      ? `${blocker.blocker.key} is blocking ${blocker.downstream.map((entry) => entry.key).join(", ") || "downstream work"}`
      : item.title.replace(/^linear:/i, "");

  return (
    <Card ref={cardRef} className={`${item.unread && !handled ? "border-l-2 border-l-primary" : ""} ${focused ? "ring-2 ring-ring" : ""}`}>
      <CardHeader className="pb-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <input type="checkbox" aria-label={`Select ${item.title}`} checked={selected} onChange={onToggleSelect} className="size-4 shrink-0" />
          {item.unread && !handled ? <StatusDot tone="info" /> : null}
          <Badge variant="secondary" className="capitalize">{item.kind ?? item.channel}</Badge>
          {decision ? <Badge>Needs decision</Badge> : null}
          {item.from ? (
            <span className="inline-flex items-center gap-1.5 text-sm font-medium">
              <AgentMark agentKey={item.from} className="size-4 text-[8px]" />
              {agentLabel(item.from)}
            </span>
          ) : null}
          {item.projectName ? <span className="max-w-40 truncate text-xs text-muted-foreground">{item.projectName}</span> : null}
          {handled ? <Badge variant="outline">Handled</Badge> : item.unread ? <Badge>Unread</Badge> : null}
          <time className="text-xs text-muted-foreground tabular-nums sm:ml-auto" dateTime={item.createdAt ?? undefined}>
            {formatWhenTime(item.createdAt)}
          </time>
        </div>
        <Link to={href} className="min-w-0 text-sm font-medium break-words hover:underline">
          {title}
        </Link>
      </CardHeader>
      <CardContent className="flex min-w-0 flex-col gap-3">
        {item.body ? (
          expanded ? (
            <div className="min-w-0 break-words text-sm">
              <Markdown value={item.body} />
            </div>
          ) : (
            <p className="line-clamp-3 min-w-0 text-sm leading-6 break-words whitespace-pre-wrap">{item.body}</p>
          )
        ) : null}
        <div className="flex flex-wrap items-center gap-1.5">
          {item.ticketRef ? <TicketRefChip value={item.ticketRef} title={item.ticketTitle} /> : null}
          {blocker?.downstream.map((entry) => <TicketRefChip key={entry.key} value={entry.raw} />)}
          <span className="ml-auto flex gap-1">
            <Button size="sm" variant="ghost" asChild>
              <Link to={href}>Open</Link>
            </Button>
            <Button size="sm" variant="outline" aria-expanded={expanded} onClick={onToggleExpand}>
              {expanded ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
              {expanded ? "Hide detail" : "Detail + actions"}
            </Button>
          </span>
        </div>
        {!expanded && decision ? (
          <ItemActions
            templatesOnly
            itemId={item.id}
            pingId={item.pingId}
            boardId={item.boardId}
            from={item.from}
            channel={item.channel}
            ticketRef={item.ticketRef}
            title={title}
            body={item.body}
            unread={item.unread && !handled}
            decision={decision}
            onHandled={onHandled}
            onLocalState={onLocalState}
          />
        ) : null}
        {expanded ? (
          <div className="flex flex-col gap-3 border-t border-border/60 pt-3">
            {ref && ref.source !== "url" && item.ticketRef ? <TicketContextCard value={item.ticketRef} /> : null}
            <ItemActions
              itemId={item.id}
              pingId={item.pingId}
              boardId={item.boardId}
              from={item.from}
              channel={item.channel}
              ticketRef={item.ticketRef}
              title={title}
              body={item.body}
              unread={item.unread && !handled}
              decision={decision}
              onHandled={onHandled}
              onLocalState={onLocalState}
            />
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
