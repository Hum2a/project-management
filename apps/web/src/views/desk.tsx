import {
  Activity,
  ArrowRight,
  Check,
  CircleCheck,
  ClipboardList as ListTodo,
  Eye,
  Mail as Inbox,
  Play,
  RefreshCw,
  Search,
  Send,
  SlidersHorizontal,
  TriangleAlert,
} from "@/components/animate-ui";
import { useEffect, useRef, useState, type ComponentType, type FormEvent, type ReactNode } from "react";
import { Link } from "react-router";
import { Ban, GitPullRequest, LockOpen, X } from "lucide-react";
import { toast } from "sonner";
import { spotlight } from "@/components/react-bits";
import { AgentMark } from "@/components/agent-mark";
import { AgentOptions } from "@/components/agent-options";
import { CollapsibleSection } from "@/components/collapsible-section";
import { Page } from "@/components/page";
import { QuickAddTicket } from "@/components/quick-add-ticket";
import { EmptyState, ErrorState, PageSkeleton } from "@/components/states";
import { KpiCard } from "@/components/ui-kit";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useWriteAuth } from "@/components/write-auth-context";
import { TICKET_AGENTS, TICKET_PRIORITIES, writeAuthError } from "@/lib/agent-auth";
import { agentLabel, agentNicknameLabel } from "@/lib/agents";
import { ApiError, api, useApi } from "@/lib/api";
import {
  DESK_CARD_KIND_META,
  approvableDecisionCards,
  approveAllLabel,
  deskPriorityLabel,
  deskShortcutAction,
  filterDecisionCards,
  filterDeskUpdateGroups,
  type DeskCardKindFilter,
  makeDeskIdempotencyKey,
  type DecisionCard,
  type DeskActionApiResponse,
  type DeskApproveAllResponse,
  type DeskCardAction,
  type DeskIssue,
  type DeskPull,
  type DeskQuickSubmitResponse,
  type DeskResponse,
  type DeskUndo,
  type DeskUndoApiResponse,
  type DeskUpdatesGroupBy,
  type DeskUpdatesResponse,
} from "@/lib/desk";
import { formatWhen, formatWhenTime } from "@/lib/format";
import { isShortcutSuppressed, isTypingTarget } from "@/lib/keyboard";
import { waitingLine } from "@/lib/content-approvals";
import { routeIcon } from "@/lib/nav-config";
import { useRefresh } from "@/lib/refresh";

const PRIORITY_LABELS: Record<number, string> = { 1: "Urgent", 2: "High", 3: "Medium", 4: "Low" };

const UPDATE_GROUP_OPTIONS: { value: DeskUpdatesGroupBy; label: string }[] = [
  { value: "day", label: "Day" },
  { value: "project", label: "Project" },
  { value: "agent", label: "Agent" },
];

const KIND_FILTERS: { value: DeskCardKindFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "decision", label: "Decisions" },
  { value: "blocked", label: "Blocked" },
  { value: "review", label: "Reviews" },
  { value: "mention", label: "Mentions" },
  { value: "message", label: "Messages" },
];

const QUICK_AGENT_CHIPS = ["", "muse", "grok", "dot", "antigravity", "claude"] as const;

const ACTION_ICONS: Record<string, ComponentType<{ className?: string }>> = {
  done: Check,
  approve: Check,
  reject: X,
  unblock: LockOpen,
  submit: Send,
};

function isExternalHref(href: string): boolean {
  return /^https?:\/\//i.test(href);
}

function CardHref({ href, className, children }: { href: string; className?: string; children: ReactNode }) {
  if (isExternalHref(href)) {
    return (
      <a href={href} target="_blank" rel="noreferrer" className={className}>
        {children}
      </a>
    );
  }
  return (
    <Link to={href} className={className}>
      {children}
    </Link>
  );
}

function withIdempotencyHeader(base: HeadersInit, key: string): Headers {
  const headers = new Headers(base);
  headers.set("Idempotency-Key", key);
  return headers;
}

function errorText(caught: unknown, fallback: string): string {
  if (caught instanceof ApiError) {
    const base = writeAuthError(caught.status, caught.message || fallback);
    if (caught.status && (caught.status >= 500 || !caught.message)) {
      return `${base} (HTTP ${caught.status})`;
    }
    return base;
  }
  if (caught instanceof Error && caught.message) return caught.message;
  return fallback;
}

function Section({
  title,
  count,
  href,
  linkLabel,
  emptyTitle,
  emptyDescription,
  children,
}: {
  title: string;
  count: number;
  href: string;
  linkLabel: string;
  emptyTitle: string;
  emptyDescription: string;
  children: ReactNode;
}) {
  const Icon = title === "Watching" ? Eye : routeIcon(href.split("?")[0] ?? "/desk");
  return (
    <Card>
      <CardHeader data-motion-target="" className="pb-2">
        <div className="flex flex-wrap items-center gap-2">
          <Icon className="size-4 text-primary" />
          <CardTitle>{title}</CardTitle>
          <Badge variant={count > 0 ? "default" : "outline"} className="tabular-nums">
            {count}
          </Badge>
          <Button size="sm" variant="ghost" className="ml-auto" asChild>
            <Link to={href}>
              {linkLabel}
              <ArrowRight />
            </Link>
          </Button>
        </div>
      </CardHeader>
      <CardContent>
        {count === 0 ? (
          <EmptyState title={emptyTitle} description={emptyDescription} />
        ) : (
          <ul className="flex flex-col divide-y divide-border/70">{children}</ul>
        )}
      </CardContent>
    </Card>
  );
}

function IssueRow({ issue, stamp }: { issue: DeskIssue; stamp?: string | null }) {
  return (
    <li className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 py-2.5 first:pt-0 last:pb-0">
      <Link to={issue.href} className="flex min-w-48 flex-1 items-baseline gap-2 hover:underline">
        <span className="shrink-0 font-mono text-xs font-medium text-muted-foreground">{issue.displayId ?? issue.identifier}</span>
        <span className="min-w-0 truncate text-sm">{issue.title}</span>
      </Link>
      {issue.priority ? (
        <Badge variant={issue.priority === 1 ? "destructive" : "secondary"}>{PRIORITY_LABELS[issue.priority] ?? issue.priority}</Badge>
      ) : null}
      {issue.blocked ? <Badge variant="destructive">Blocked</Badge> : null}
      {issue.stateName ? <Badge variant="outline">{issue.stateName}</Badge> : null}
      {issue.projectName ? <span className="max-w-36 truncate text-xs text-muted-foreground">{issue.projectName}</span> : null}
      {issue.agentKey ? (
        <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
          <AgentMark agentKey={issue.agentKey} className="size-4 text-[8px]" />
          {agentLabel(issue.agentKey)}
        </span>
      ) : null}
      <span className="text-xs text-muted-foreground tabular-nums">
        {issue.dueDate ? `due ${formatWhen(issue.dueDate)}` : formatWhen(stamp ?? issue.updatedAt ?? issue.createdAt)}
      </span>
    </li>
  );
}

function PullRow({ pull }: { pull: DeskPull }) {
  const bucketLabel = { ready: "Ready", failing: "CI failing", draft: "Draft", pending: "CI pending" }[pull.bucket];
  return (
    <li className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 py-2.5 first:pt-0 last:pb-0">
      <a href={pull.href} target="_blank" rel="noreferrer" className="flex min-w-48 flex-1 items-baseline gap-2 hover:underline">
        <span className="max-w-36 shrink-0 truncate font-mono text-xs font-medium text-muted-foreground">{pull.identifier}</span>
        <span className="min-w-0 truncate text-sm">{pull.title}</span>
      </a>
      <Badge variant={pull.bucket === "ready" ? "default" : pull.bucket === "failing" ? "destructive" : "outline"}>{bucketLabel}</Badge>
      {pull.ticket ? (
        <Link to={pull.ticket.href} className="rounded-full border bg-muted/40 px-2 py-0.5 font-mono text-xs hover:bg-accent">
          {pull.ticket.ref}
        </Link>
      ) : null}
      {pull.agentKey ? <span className="text-xs text-muted-foreground">{agentLabel(pull.agentKey)}</span> : null}
      <span className="text-xs text-muted-foreground tabular-nums">{formatWhen(pull.createdAt)}</span>
    </li>
  );
}

function DecisionCardItem({
  card,
  busy,
  selected,
  onSelect,
  onAction,
}: {
  card: DecisionCard;
  busy: boolean;
  selected: boolean;
  onSelect: () => void;
  onAction: (card: DecisionCard, entry: DeskCardAction) => void;
}) {
  const kindMeta = DESK_CARD_KIND_META[card.kind];
  const priorityLabel = deskPriorityLabel(card.priority);
  const showSummary = Boolean(card.summary && card.summary.trim() !== card.title.trim());
  const ticket = card.ticket;
  const hasContext = Boolean(ticket && (ticket.blockedBy.length > 0 || ticket.blocks.length > 0 || ticket.pullRequests.length > 0));
  const stamp = card.dueDate ? `due ${formatWhen(card.dueDate)}` : formatWhen(card.updatedAt ?? card.createdAt);

  return (
    <article
      id={`desk-card-${card.id}`}
      data-selected={selected || undefined}
      data-motion-card=""
      onClick={onSelect}
      onPointerMove={spotlight}
      className={`bits-spotlight flex min-w-0 scroll-mt-24 flex-col gap-3 rounded-2xl border bg-card p-4 shadow-xs transition-all duration-200 sm:p-5 ${
        selected ? "border-primary ring-2 ring-primary/40" : ""
      }`}
      aria-label={card.title}
    >
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <Badge variant={kindMeta.variant}>{kindMeta.label}</Badge>
        {ticket?.ref ? (
          <CardHref
            href={ticket.href}
            className="rounded-full border bg-muted/40 px-2 py-0.5 font-mono text-xs font-medium hover:bg-accent"
          >
            {ticket.ref}
          </CardHref>
        ) : null}
        {priorityLabel ? <Badge variant={priorityLabel === "Urgent" ? "destructive" : "secondary"}>{priorityLabel}</Badge> : null}
        {card.projectName ? <span className="max-w-40 truncate text-xs text-muted-foreground">{card.projectName}</span> : null}
        {card.from ? (
          <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
            <AgentMark agentKey={card.from} className="size-4 text-[8px]" />
            <span>{card.fromLabel ?? agentLabel(card.from)}</span>
          </span>
        ) : null}
        {stamp ? <span className="ml-auto text-xs text-muted-foreground tabular-nums">{stamp}</span> : null}
      </div>

      <div className="flex min-w-0 flex-col gap-1">
        <CardHref href={card.href} className="text-base leading-6 font-semibold tracking-tight hover:underline sm:text-lg">
          {card.title}
        </CardHref>
        {showSummary ? <p className="text-[15px] leading-6 text-foreground/90">{card.summary}</p> : null}
        <p className="text-sm text-muted-foreground">{card.why}</p>
        {card.recommendedAction ? (
          <p className="text-sm font-medium text-primary">
            Recommended: {card.actions.find((entry) => entry.action === card.recommendedAction)?.label ?? card.recommendedAction}
            {" — one tap below, undoable."}
          </p>
        ) : null}
      </div>

      {hasContext && ticket ? (
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg bg-muted/40 px-2.5 py-2 text-xs text-muted-foreground">
          {ticket.blockedBy.length > 0 ? (
            <span className="inline-flex flex-wrap items-center gap-1">
              <span className="font-medium text-foreground/80">Blocked by</span>
              {ticket.blockedBy.slice(0, 3).map((ref) => (
                <Link
                  key={ref.key}
                  to={`/issues/${encodeURIComponent(ref.key)}`}
                  className="rounded border bg-background px-1.5 py-0.5 font-mono text-xs hover:bg-accent"
                >
                  {ref.key}
                </Link>
              ))}
              {ticket.blockedBy.length > 3 ? <span>+{ticket.blockedBy.length - 3} more</span> : null}
            </span>
          ) : null}
          {ticket.blocks.length > 0 ? (
            <span className="inline-flex flex-wrap items-center gap-1">
              <span className="font-medium text-foreground/80">Blocks</span>
              {ticket.blocks.slice(0, 3).map((ref) => (
                <Link
                  key={ref.key}
                  to={`/issues/${encodeURIComponent(ref.key)}`}
                  className="rounded border bg-background px-1.5 py-0.5 font-mono text-xs hover:bg-accent"
                >
                  {ref.key}
                </Link>
              ))}
              {ticket.blocks.length > 3 ? <span>+{ticket.blocks.length - 3} more</span> : null}
            </span>
          ) : null}
          {ticket.pullRequests.length > 0 ? (
            <span className="inline-flex flex-wrap items-center gap-1.5">
              {ticket.pullRequests.slice(0, 2).map((pr, index) => (
                <span key={pr.key ?? pr.url ?? index} className="inline-flex items-center gap-1">
                  <GitPullRequest className="size-3.5 shrink-0" />
                  {pr.url ? (
                    <a href={pr.url} target="_blank" rel="noreferrer" className="font-mono hover:underline">
                      {pr.key ?? pr.title ?? "PR"}
                    </a>
                  ) : (
                    <span className="font-mono">{pr.key ?? pr.title ?? "PR"}</span>
                  )}
                  {pr.ciStatus ? (
                    <Badge
                      variant={
                        pr.ciStatus === "failure" || pr.ciStatus === "error"
                          ? "destructive"
                          : pr.ciStatus === "success"
                            ? "secondary"
                            : "outline"
                      }
                    >
                      CI {pr.ciStatus}
                    </Badge>
                  ) : null}
                </span>
              ))}
            </span>
          ) : null}
        </div>
      ) : null}

      {card.actions.length > 0 ? (
        <div className="flex flex-wrap items-stretch gap-2 pt-1">
          {card.actions.map((entry) => {
            const Icon = ACTION_ICONS[entry.action] ?? Check;
            return (
              <Button
                key={`${card.id}:${entry.action}`}
                type="button"
                variant={entry.primary ? "default" : "outline"}
                disabled={busy}
                aria-keyshortcuts={
                  entry.action === "done" ? "d" : entry.action === "approve" ? "a" : entry.action === "unblock" ? "u" : undefined
                }
                className={`min-h-[50px] min-w-28 flex-1 px-5 text-base font-semibold ${entry.primary ? "flex-[1.4] shadow-sm" : ""}`}
                onClick={() => onAction(card, entry)}
              >
                <Icon className="size-5" />
                {busy ? "Working…" : entry.label}
              </Button>
            );
          })}
        </div>
      ) : null}
    </article>
  );
}

export function DeskPage() {
  const { data, error, loading } = useApi<DeskResponse>("/api/desk?agent=humza");
  const { refresh } = useRefresh();
  const auth = useWriteAuth();

  // Decision cards optimistic dismissal + busy tracking.
  const [dismissedIds, setDismissedIds] = useState<string[]>([]);
  const [busyCardIds, setBusyCardIds] = useState<string[]>([]);
  const [approveAllBusy, setApproveAllBusy] = useState(false);

  // Quick submit state.
  const [quickTitle, setQuickTitle] = useState("");
  const [quickNote, setQuickNote] = useState("");
  const [quickAgent, setQuickAgent] = useState("");
  const [quickPriority, setQuickPriority] = useState("");
  const [quickOptionsOpen, setQuickOptionsOpen] = useState(false);
  const [quickSubmitting, setQuickSubmitting] = useState(false);
  const [lastSubmitted, setLastSubmitted] = useState<{ key: string; message: string } | null>(null);

  // Search / filter + keyboard selection (j/k move, d/a/u act, ? help).
  const [query, setQuery] = useState("");
  const [kindFilter, setKindFilter] = useState<DeskCardKindFilter>("all");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [helpOpen, setHelpOpen] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const lastGRef = useRef(0);
  const refreshTimerRef = useRef<number | null>(null);

  function scheduleRefresh() {
    if (refreshTimerRef.current != null) window.clearTimeout(refreshTimerRef.current);
    refreshTimerRef.current = window.setTimeout(() => {
      refreshTimerRef.current = null;
      refresh();
    }, 1500);
  }

  useEffect(() => {
    return () => {
      if (refreshTimerRef.current != null) window.clearTimeout(refreshTimerRef.current);
    };
  }, []);

  // Recent updates grouping state.
  const [groupBy, setGroupBy] = useState<DeskUpdatesGroupBy>("day");
  const updatesPath = groupBy === "day" && data?.updates ? null : `/api/desk/updates?agent=humza&groupBy=${groupBy}`;
  const updatesQuery = useApi<DeskUpdatesResponse>(updatesPath, { keepPrevious: true });

  async function runUndo(undo: DeskUndo, cardId?: string, isRedo = false) {
    if (!auth.signedIn) {
      toast.error("Sign in to write first — one sign-in covers undo and desk actions.");
      auth.openSignIn();
      return;
    }
    try {
      const result = await api<DeskUndoApiResponse>("/api/desk/actions/undo", {
        method: "POST",
        headers: auth.headers(),
        body: JSON.stringify({ undo }),
        skipInvalidate: true,
      });
      scheduleRefresh();
      if (cardId) {
        setDismissedIds((current) =>
          isRedo ? (current.includes(cardId) ? current : [...current, cardId]) : current.filter((id) => id !== cardId),
        );
      }
      toast.success(
        result.message,
        result.redo
          ? {
              action: {
                label: isRedo ? "Undo" : "Redo",
                onClick: () => void runUndo(result.redo!, cardId, !isRedo),
              },
            }
          : undefined,
      );
    } catch (caught) {
      toast.error(errorText(caught, isRedo ? "Redo failed" : "Undo failed"));
    }
  }

  async function handleCardAction(card: DecisionCard, entry: DeskCardAction) {
    if (!auth.signedIn) {
      toast.error("Sign in to write first — one sign-in covers one-tap desk actions.");
      auth.openSignIn();
      return;
    }
    setDismissedIds((current) => (current.includes(card.id) ? current : [...current, card.id]));
    setBusyCardIds((current) => (current.includes(card.id) ? current : [...current, card.id]));
    try {
      const result = await api<DeskActionApiResponse>("/api/desk/actions", {
        method: "POST",
        headers: withIdempotencyHeader(auth.headers(), makeDeskIdempotencyKey("desk-action")),
        body: JSON.stringify({ action: entry.action, target: entry.target }),
        skipInvalidate: true,
      });
      scheduleRefresh();
      toast.success(
        result.message,
        result.undo
          ? {
              action: {
                label: "Undo",
                onClick: () => void runUndo(result.undo!, card.id, false),
              },
            }
          : undefined,
      );
    } catch (caught) {
      setDismissedIds((current) => current.filter((id) => id !== card.id));
      toast.error(errorText(caught, "Action failed — card restored."));
    } finally {
      setBusyCardIds((current) => current.filter((id) => id !== card.id));
    }
  }

  async function runApproveAllUndos(undos: { undo: DeskUndo; cardId: string }[]) {
    const restored: string[] = [];
    for (const entry of undos) {
      try {
        await api<DeskUndoApiResponse>("/api/desk/actions/undo", {
          method: "POST",
          headers: auth.headers(),
          body: JSON.stringify({ undo: entry.undo }),
          skipInvalidate: true,
        });
        restored.push(entry.cardId);
      } catch (caught) {
        toast.error(errorText(caught, `Undo failed for ${entry.cardId}`));
      }
    }
    if (restored.length > 0) {
      setDismissedIds((current) => current.filter((id) => !restored.includes(id)));
      scheduleRefresh();
      toast.success(`Undid ${restored.length} approval${restored.length === 1 ? "" : "s"}`);
    }
  }

  async function handleApproveAll(cards: DecisionCard[]) {
    if (cards.length === 0 || approveAllBusy) return;
    if (!auth.signedIn) {
      toast.error("Sign in to write first — one sign-in covers one-tap desk actions.");
      auth.openSignIn();
      return;
    }
    const ids = cards.map((card) => card.id);
    setApproveAllBusy(true);
    setDismissedIds((current) => [...new Set([...current, ...ids])]);
    setBusyCardIds((current) => [...new Set([...current, ...ids])]);
    try {
      const result = await api<DeskApproveAllResponse>("/api/desk/actions/approve-all", {
        method: "POST",
        headers: withIdempotencyHeader(auth.headers(), makeDeskIdempotencyKey("desk-approve-all")),
        body: JSON.stringify({
          agent: "humza",
          kind: kindFilter,
          query: query.trim() || undefined,
          cardIds: ids,
        }),
        skipInvalidate: true,
      });
      const failedIds = result.failed.map((entry) => entry.id);
      if (failedIds.length > 0) {
        setDismissedIds((current) => current.filter((id) => !failedIds.includes(id)));
      }
      scheduleRefresh();
      const undos = result.results.filter((entry) => entry.ok && entry.undo).map((entry) => ({ undo: entry.undo!, cardId: entry.id }));
      if (result.failed.length > 0) {
        toast.error(`${result.message}: ${result.failed.map((entry) => `${entry.key ?? entry.id} (${entry.error})`).join("; ")}`);
      }
      if (result.count > 0 || result.failed.length === 0) {
        toast.success(
          result.message,
          undos.length > 0
            ? {
                action: {
                  label: "Undo",
                  onClick: () => void runApproveAllUndos(undos),
                },
              }
            : undefined,
        );
      }
    } catch (caught) {
      setDismissedIds((current) => current.filter((id) => !ids.includes(id)));
      toast.error(errorText(caught, "Approve all failed — cards restored."));
    } finally {
      setBusyCardIds((current) => current.filter((id) => !ids.includes(id)));
      setApproveAllBusy(false);
    }
  }

  async function handleQuickSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const title = quickTitle.trim();
    if (!title) return;
    if (!auth.signedIn) {
      toast.error("Sign in to write first — one sign-in covers quick submit.");
      auth.openSignIn();
      return;
    }
    setQuickSubmitting(true);
    try {
      const payload: Record<string, unknown> = { title };
      if (quickNote.trim()) payload.note = quickNote.trim();
      if (quickAgent) payload.agent = quickAgent;
      if (quickPriority && quickPriority !== "0") payload.priority = Number(quickPriority);
      const result = await api<DeskQuickSubmitResponse>("/api/desk/quick-submit", {
        method: "POST",
        headers: withIdempotencyHeader(auth.headers(), makeDeskIdempotencyKey("desk-quick")),
        body: JSON.stringify(payload),
      });
      setQuickTitle("");
      setQuickNote("");
      setQuickAgent("");
      setQuickPriority("");
      setQuickOptionsOpen(false);
      setLastSubmitted({ key: result.ticket.key, message: result.message });
      toast.success(
        result.message,
        result.undo
          ? {
              action: {
                label: "Undo",
                onClick: () => void runUndo(result.undo!),
              },
            }
          : undefined,
      );
    } catch (caught) {
      toast.error(errorText(caught, "Quick submit failed"));
    } finally {
      setQuickSubmitting(false);
    }
  }

  const allCards = data?.decisionCards ?? [];
  const unfilteredCards = allCards.filter((card) => !dismissedIds.includes(card.id));
  const visibleCards = filterDecisionCards(unfilteredCards, query, kindFilter);
  const approvableVisible = approvableDecisionCards(visibleCards);
  const selectedCard = visibleCards[Math.min(selectedIndex, Math.max(visibleCards.length - 1, 0))];

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (isTypingTarget(event.target) || isShortcutSuppressed()) return;
      // "g a" is the global go-to-Agents sequence; don't also Approve.
      if (event.key === "g") {
        lastGRef.current = Date.now();
        return;
      }
      if (event.key === "a" && Date.now() - lastGRef.current < 1200) return;
      if (event.key === "/") {
        event.preventDefault();
        searchRef.current?.focus();
        return;
      }
      if (event.key === "j" || event.key === "k") {
        event.preventDefault();
        setSelectedIndex((current) => {
          const next = event.key === "j" ? Math.min(current + 1, Math.max(visibleCards.length - 1, 0)) : Math.max(current - 1, 0);
          const card = visibleCards[next];
          if (card) {
            document.getElementById(`desk-card-${card.id}`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
          }
          return next;
        });
        return;
      }
      const action = deskShortcutAction(event.key);
      if (action && selectedCard && !busyCardIds.includes(selectedCard.id)) {
        const entry = selectedCard.actions.find((candidate) => candidate.action === action);
        if (entry) {
          event.preventDefault();
          void handleCardAction(selectedCard, entry);
        }
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
    // handleCardAction is recreated each render; visibleCards/busy drive re-binding.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visibleCards, selectedCard, busyCardIds, auth.signedIn]);

  if (loading && !data) return <PageSkeleton />;
  if (error || !data) {
    return (
      <Page title="Your desk">
        <ErrorState message={error ?? "No data"} />
      </Page>
    );
  }

  const counts = data.counts;
  const activeUpdates = groupBy === "day" && data.updates ? data.updates : updatesQuery.data;
  const visibleUpdateGroups = activeUpdates ? filterDeskUpdateGroups(activeUpdates.groups, query) : [];
  const reviewPulls = [...data.review.ready, ...data.review.failing, ...data.review.draft, ...data.review.pending];
  const blocked = [
    ...data.blocked.waitingOnYou,
    ...data.blocked.yours.filter((issue) => !data.blocked.waitingOnYou.some((waiting) => waiting.id === issue.id)),
  ];

  return (
    <Page
      title="Your desk"
      description={`Everything that needs your call, in one place. Updated ${formatWhenTime(data.generatedAt)}${data.lastSyncAt ? ` · last sync ${formatWhenTime(data.lastSyncAt)}` : ""}.`}
      actions={
        <>
          <QuickAddTicket />
          <Button size="sm" variant="outline" onClick={refresh}>
            <RefreshCw className="size-3.5" />
            Refresh
          </Button>
          <Button size="sm" asChild>
            <Link to="/inbox">
              <Inbox className="size-3.5" />
              Needs Humza{counts.inbox > 0 ? ` (${counts.inbox})` : ""}
            </Link>
          </Button>
        </>
      }
    >
      {/* Swarm Launcher entry (PRJ-988): turn any agent on a project */}
      <Card className="border-primary/30 shadow-sm" collapseLabel="Swarm Launcher">
        <CardContent className="flex flex-wrap items-center gap-3 p-3 sm:p-4">
          <Play className="size-5 shrink-0 text-primary" />
          <div className="min-w-48 flex-1">
            <h2 className="text-base font-semibold tracking-tight">Swarm Launcher</h2>
            <p className="text-sm text-muted-foreground">
              Pick a project, pick any agent, copy their start prompt. Any agent can take any ready ticket.
            </p>
          </div>
          <Button asChild className="min-h-11">
            <Link to="/swarm">
              <Play className="size-4" />
              Launch a swarm
            </Link>
          </Button>
        </CardContent>
      </Card>

      {/* Quick submit — prominent, one line, Enter to file */}
      <Card className="border-primary/30 shadow-sm" collapseLabel="Quick submit">
        <CardContent className="p-3 sm:p-4">
          <form onSubmit={(event) => void handleQuickSubmit(event)} className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-semibold tracking-tight">Quick submit</h2>
              <span className="text-sm text-muted-foreground">Type it, press Enter — filed and assigned.</span>
            </div>
            <div className="flex flex-wrap items-stretch gap-2">
              <Input
                aria-label="Quick submit task"
                placeholder="What needs doing?"
                value={quickTitle}
                onChange={(event) => setQuickTitle(event.target.value)}
                disabled={quickSubmitting}
                className="min-h-12 min-w-48 flex-1 text-base"
              />
              <Button type="submit" disabled={quickSubmitting || !quickTitle.trim()} className="min-h-12 px-6 text-base font-semibold">
                <Send className="size-5" />
                {quickSubmitting ? "Submitting…" : "Submit"}
              </Button>
            </div>
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Quick submit assignee">
              <span className="text-xs font-medium text-muted-foreground">For</span>
              {QUICK_AGENT_CHIPS.map((agent) => (
                <button
                  key={agent || "default"}
                  type="button"
                  aria-pressed={quickAgent === agent}
                  aria-label={`Quick submit assignee ${agent ? agentNicknameLabel(agent) : "Default"}`}
                  disabled={quickSubmitting}
                  onClick={() => setQuickAgent(agent)}
                  className={`min-h-11 rounded-full border px-3.5 text-sm font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                    quickAgent === agent ? "border-primary bg-primary text-primary-foreground" : "hover:border-primary"
                  }`}
                >
                  {agent ? agentNicknameLabel(agent) : "Default (Turtwig)"}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Quick submit priority">
              <span className="text-xs font-medium text-muted-foreground">Priority</span>
              {TICKET_PRIORITIES.map((entry) => {
                const value = entry.value === "0" ? "" : entry.value;
                return (
                  <button
                    key={entry.value}
                    type="button"
                    aria-pressed={quickPriority === value}
                    aria-label={`Quick submit priority ${entry.label}`}
                    disabled={quickSubmitting}
                    onClick={() => setQuickPriority(value)}
                    className={`min-h-11 rounded-full border px-3.5 text-sm font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                      quickPriority === value ? "border-primary bg-primary text-primary-foreground" : "hover:border-primary"
                    }`}
                  >
                    {entry.label}
                  </button>
                );
              })}
              <Button
                type="button"
                variant="ghost"
                aria-expanded={quickOptionsOpen}
                onClick={() => setQuickOptionsOpen((open) => !open)}
                className="ml-auto min-h-11"
              >
                <SlidersHorizontal className="size-4" />
                Note / all agents
              </Button>
            </div>
            {quickOptionsOpen ? (
              <div className="bits-stagger grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <label className="flex flex-col gap-1 text-xs text-muted-foreground">
                  Assignee (all agents)
                  <select
                    aria-label="Quick submit assignee (all agents)"
                    value={quickAgent}
                    onChange={(event) => setQuickAgent(event.target.value)}
                    disabled={quickSubmitting}
                    className="min-h-11"
                  >
                    <option value="">Default (Turtwig)</option>
                    <AgentOptions agents={TICKET_AGENTS} />
                  </select>
                </label>
                <Textarea
                  aria-label="Quick submit note"
                  placeholder="Optional note or context…"
                  value={quickNote}
                  onChange={(event) => setQuickNote(event.target.value)}
                  disabled={quickSubmitting}
                  rows={2}
                />
              </div>
            ) : null}
            {lastSubmitted ? (
              <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                <span>{lastSubmitted.message}</span>
                <Link
                  to={`/issues/${encodeURIComponent(lastSubmitted.key)}`}
                  className="font-mono font-medium text-foreground underline underline-offset-2"
                >
                  Open {lastSubmitted.key}
                </Link>
              </p>
            ) : null}
          </form>
        </CardContent>
      </Card>

      {/* Primary human-first workspace: Decision cards + Recent updates */}
      <div className="bits-stagger grid grid-cols-1 items-start gap-4 xl:grid-cols-12">
        <CollapsibleSection
          aria-labelledby="desk-decisions-heading"
          collapseKey="desk:decisions"
          className="min-w-0 gap-3 xl:col-span-7"
          contentClassName="gap-3"
          headerClassName="items-start"
          header={
            <div data-motion-target="" className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
              <ListTodo className="size-4 text-primary" />
              <h2 id="desk-decisions-heading" className="text-base font-semibold tracking-tight">
                Needs your decision
              </h2>
              <Badge variant={visibleCards.length > 0 ? "default" : "outline"} className="tabular-nums">
                {visibleCards.length}
              </Badge>
              <Button
                type="button"
                size="sm"
                className="min-h-11"
                disabled={approvableVisible.length === 0 || approveAllBusy}
                onClick={() => void handleApproveAll(approvableVisible)}
              >
                <Check className="size-3.5" />
                {approveAllLabel(approvableVisible.length, approveAllBusy)}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="ml-auto min-h-11"
                aria-expanded={helpOpen}
                aria-label="Keyboard shortcuts help"
                onClick={() => setHelpOpen((open) => !open)}
              >
                ? Shortcuts
              </Button>
              <Button size="sm" variant="ghost" className="min-h-11" asChild>
                <Link to="/inbox">
                  Open inbox
                  <ArrowRight />
                </Link>
              </Button>
            </div>
          }
        >

          {helpOpen ? (
            <div className="rounded-xl border bg-muted/40 p-3 text-sm" role="note" aria-label="Desk shortcuts">
              <p className="font-medium">Desk shortcuts</p>
              <ul className="mt-1 grid grid-cols-1 gap-1 text-muted-foreground sm:grid-cols-2">
                <li>
                  <kbd>j</kbd> / <kbd>k</kbd> — next / previous card
                </li>
                <li>
                  <kbd>d</kbd> Done · <kbd>a</kbd> Approve · <kbd>u</kbd> Unblock (selected card)
                </li>
                <li>
                  <kbd>/</kbd> — search
                </li>
                <li>
                  <kbd>?</kbd> — all shortcuts
                </li>
              </ul>
              <p className="mt-1 text-muted-foreground">Every tap is undoable from its toast.</p>
            </div>
          ) : null}

          <div className="flex flex-col gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                ref={searchRef}
                aria-label="Search desk"
                placeholder="Search decisions and updates…"
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setSelectedIndex(0);
                }}
                className="min-h-12 pl-9 text-base"
              />
            </div>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter decisions by kind">
              {KIND_FILTERS.map((filter) => {
                const count =
                  filter.value === "all" ? unfilteredCards.length : unfilteredCards.filter((card) => card.kind === filter.value).length;
                return (
                  <button
                    key={filter.value}
                    type="button"
                    aria-pressed={kindFilter === filter.value}
                    onClick={() => {
                      setKindFilter(filter.value);
                      setSelectedIndex(0);
                    }}
                    className={`min-h-11 rounded-full border px-3.5 text-sm font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                      kindFilter === filter.value ? "border-primary bg-primary text-primary-foreground" : "hover:border-primary"
                    }`}
                  >
                    {filter.label} <span className="tabular-nums opacity-80">{count}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {visibleCards.length === 0 ? (
            <Card collapseLabel="Decisions">
              <CardContent className="p-4">
                {unfilteredCards.length > 0 ? (
                  <EmptyState
                    title="Nothing matches"
                    description="No decision cards match that search or filter. Clear it to see everything waiting on you."
                  />
                ) : (
                  <EmptyState
                    title="All clear"
                    description="Nothing needs your decision right now. Approvals, blockers and review requests will land here."
                  />
                )}
              </CardContent>
            </Card>
          ) : (
            <div className="bits-stagger flex flex-col gap-3">
              {visibleCards.map((card, index) => (
                <DecisionCardItem
                  key={card.id}
                  card={card}
                  busy={busyCardIds.includes(card.id)}
                  selected={selectedCard?.id === card.id}
                  onSelect={() => setSelectedIndex(index)}
                  onAction={(targetCard, entry) => void handleCardAction(targetCard, entry)}
                />
              ))}
            </div>
          )}
        </CollapsibleSection>

        <Card className="min-w-0 xl:col-span-5" collapseLabel="Recent updates">
          <CardHeader data-motion-target="" className="pb-2">
            <div className="flex flex-wrap items-center gap-2">
              <Activity className="size-4 text-primary" />
              <CardTitle>Recent updates</CardTitle>
              {activeUpdates ? (
                <Badge variant={activeUpdates.total > 0 ? "secondary" : "outline"} className="tabular-nums">
                  {activeUpdates.total}
                </Badge>
              ) : null}
              <div role="group" aria-label="Group updates by" className="ml-auto flex items-center gap-1">
                {UPDATE_GROUP_OPTIONS.map((option) => (
                  <Button
                    key={option.value}
                    type="button"
                    size="sm"
                    variant={groupBy === option.value ? "default" : "ghost"}
                    aria-pressed={groupBy === option.value}
                    className="min-h-11 px-3.5"
                    onClick={() => setGroupBy(option.value)}
                  >
                    {option.label}
                  </Button>
                ))}
              </div>
            </div>
          </CardHeader>
          <CardContent>
            {updatesQuery.loading && !activeUpdates ? (
              <p className="py-6 text-center text-sm text-muted-foreground">Loading updates…</p>
            ) : updatesQuery.error && !activeUpdates ? (
              <p className="py-4 text-sm text-muted-foreground">Recent updates are temporarily unavailable.</p>
            ) : !activeUpdates || visibleUpdateGroups.length === 0 ? (
              <EmptyState
                title={query.trim() ? "No matching updates" : "Quiet week"}
                description={
                  query.trim()
                    ? "No recent updates match that search."
                    : "Recent ticket moves, comments, board posts and pings will group here as work happens."
                }
              />
            ) : (
              <div className="flex flex-col gap-4">
                {visibleUpdateGroups.map((group) => (
                  <div key={group.key} className="flex min-w-0 flex-col gap-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="truncate text-xs font-medium tracking-wide text-muted-foreground uppercase">{group.label}</h3>
                      <span className="text-xs text-muted-foreground tabular-nums">{group.count}</span>
                    </div>
                    <ul className="bits-stagger flex flex-col divide-y divide-border/60">
                      {group.updates.map((update) => (
                        <li key={update.id} className="flex min-w-0 items-baseline justify-between gap-2 py-2 first:pt-1 last:pb-0">
                          <div className="min-w-0 flex-1 text-sm leading-5">
                            {update.href ? (
                              <CardHref href={update.href} className="hover:underline">
                                {update.text}
                              </CardHref>
                            ) : (
                              <span>{update.text}</span>
                            )}
                            {update.collapsed > 0 ? (
                              <span className="ml-1.5 inline-block rounded-full bg-muted px-1.5 py-0.5 text-xs text-muted-foreground tabular-nums">
                                +{update.collapsed} earlier
                              </span>
                            ) : null}
                          </div>
                          <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{formatWhen(update.changedAt)}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Below the fold: compact summary KPIs & classic operational buckets */}
      <div className="bits-stagger grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard
          compact
          label="Needs decision"
          value={counts.decisionCards ?? counts.needsDecision}
          hint={`${counts.needsDecision} owner tickets · ${counts.inbox} unread`}
          icon={<ListTodo className="size-4" />}
          tone={(counts.decisionCards ?? counts.needsDecision) > 0 ? "warning" : "success"}
          href="/inbox?channel=ticket"
        />
        <KpiCard
          compact
          label="Unread for you"
          value={counts.inbox}
          hint={`${counts.unreadPings} pings · ${counts.unreadBoard} board · ${counts.mentions} mentions`}
          icon={<Inbox className="size-4" />}
          tone={counts.inbox > 0 ? "info" : "success"}
          href="/inbox"
        />
        <KpiCard
          compact
          label="PRs to review"
          value={counts.reviewReady}
          hint={`${counts.reviewOpen} open · ${counts.reviewFailing} CI failing · ${counts.reviewDraft} draft`}
          icon={<GitPullRequest className="size-4" />}
          tone={counts.reviewFailing > 0 ? "danger" : "info"}
          href="/pulls"
        />
        <KpiCard
          compact
          label="Blocked"
          value={counts.blocked}
          hint={`${counts.blockedWaitingOnYou} waiting on you · ${counts.ciFailingRepos}/${counts.ciRepos} repos CI red`}
          icon={<Ban className="size-4" />}
          tone={counts.blockedWaitingOnYou > 0 ? "danger" : "neutral"}
          href="/blockers"
        />
      </div>

      <div className="bits-stagger grid grid-cols-1 items-start gap-4 xl:grid-cols-2">
        <Section
          title="Pull requests"
          count={counts.reviewOpen}
          href="/pulls"
          linkLabel="All PRs"
          emptyTitle="No open PRs"
          emptyDescription="Open pull requests appear here, ready-to-review first."
        >
          {reviewPulls.slice(0, 10).map((pull) => (
            <PullRow key={pull.id} pull={pull} />
          ))}
        </Section>

        <Section
          title="Blocked and waiting"
          count={blocked.length}
          href="/blockers"
          linkLabel="Blocker graph"
          emptyTitle="Nothing blocked on you"
          emptyDescription="Tickets blocked by your work, and your own blocked tickets, show here."
        >
          {blocked.slice(0, 10).map((issue) => (
            <IssueRow key={issue.id} issue={issue} />
          ))}
        </Section>

        <Section
          title="CI needing attention"
          count={counts.ciFailingRepos}
          href="/ci"
          linkLabel="CI report"
          emptyTitle="CI is green"
          emptyDescription={`Latest check per repo across ${counts.ciRepos} repos; failures list here.`}
        >
          {data.ci.failing.slice(0, 10).map((repo) => (
            <li key={repo.repo} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 py-2.5 first:pt-0 last:pb-0">
              <TriangleAlert className="size-4 shrink-0 text-destructive" />
              <Link to="/ci" className="min-w-0 flex-1 truncate font-mono text-sm hover:underline">
                {repo.repo}
              </Link>
              <Badge variant="destructive">{repo.conclusion}</Badge>
              <span className="text-xs text-muted-foreground tabular-nums">{formatWhen(repo.recordedAt)}</span>
            </li>
          ))}
        </Section>

        <Section
          title="Watching"
          count={counts.watchingStale + counts.recentlyCompleted}
          href="/activity"
          linkLabel="Activity"
          emptyTitle="All quiet"
          emptyDescription="Stale in-progress work and the last week of completions show here."
        >
          {data.watching.stale.slice(0, 5).map((issue) => (
            <IssueRow key={`stale-${issue.id}`} issue={issue} />
          ))}
          {data.watching.recentlyCompleted.slice(0, 5).map((issue) => (
            <li key={`done-${issue.id}`} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 py-2.5 first:pt-0 last:pb-0">
              <CircleCheck className="size-4 shrink-0 text-muted-foreground" />
              <Link to={issue.href} className="flex min-w-48 flex-1 items-baseline gap-2 hover:underline">
                <span className="shrink-0 font-mono text-xs font-medium text-muted-foreground">{issue.displayId ?? issue.identifier}</span>
                <span className="min-w-0 truncate text-sm">{issue.title}</span>
              </Link>
              <span className="text-xs text-muted-foreground tabular-nums">{formatWhen(issue.completedAt)}</span>
            </li>
          ))}
        </Section>

        {data.content?.waiting.length ? (
          <Section
            title="Content waiting for approval"
            count={data.content.waiting.length}
            href="/content"
            linkLabel="Content board"
            emptyTitle="Nothing waiting"
            emptyDescription="Content that needs your approval shows here."
          >
            {data.content.waiting.slice(0, 8).map((item) => (
              <li key={`content-${item.id}`} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 py-2.5 transition-colors first:pt-0 last:pb-0">
                <Link to={item.href} className="flex min-w-48 flex-1 items-baseline gap-2 hover:underline">
                  <span className="shrink-0 font-mono text-xs font-medium text-muted-foreground">{item.id}</span>
                  <span className="min-w-0 truncate text-sm">{item.title}</span>
                </Link>
                <span className="text-xs text-muted-foreground">{item.typeLabel} · {waitingLine(item.missing)}</span>
                {item.ipFlags.length ? <Badge variant="outline">IP check</Badge> : null}
              </li>
            ))}
          </Section>
        ) : null}
      </div>
    </Page>
  );
}
