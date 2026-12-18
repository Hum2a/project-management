import {
  Activity,
  ArrowRight,
  CircleCheck,
  ClipboardList as ListTodo,
  Eye,
  Mail as Inbox,
  RefreshCw,
  Send,
  SlidersHorizontal,
  TriangleAlert,
} from "@/components/animate-ui";
import { useState, type FormEvent, type ReactNode } from "react";
import { Link } from "react-router";
import { Ban, GitPullRequest } from "lucide-react";
import { toast } from "sonner";
import { AgentMark } from "@/components/agent-mark";
import { AgentOptions } from "@/components/agent-options";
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
import { agentLabel } from "@/lib/agents";
import { ApiError, api, useApi } from "@/lib/api";
import {
  DESK_CARD_KIND_META,
  deskPriorityLabel,
  makeDeskIdempotencyKey,
  type DecisionCard,
  type DeskActionApiResponse,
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
import { routeIcon } from "@/lib/nav-config";
import { useRefresh } from "@/lib/refresh";

const PRIORITY_LABELS: Record<number, string> = { 1: "Urgent", 2: "High", 3: "Medium", 4: "Low" };

const UPDATE_GROUP_OPTIONS: { value: DeskUpdatesGroupBy; label: string }[] = [
  { value: "day", label: "Day" },
  { value: "project", label: "Project" },
  { value: "agent", label: "Agent" },
];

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
  if (caught instanceof ApiError) return writeAuthError(caught.status, caught.message);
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
        <span className="shrink-0 font-mono text-xs font-medium text-muted-foreground">
          {issue.displayId ?? issue.identifier}
        </span>
        <span className="min-w-0 truncate text-sm">{issue.title}</span>
      </Link>
      {issue.priority ? (
        <Badge variant={issue.priority === 1 ? "destructive" : "secondary"}>
          {PRIORITY_LABELS[issue.priority] ?? issue.priority}
        </Badge>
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
      <Badge variant={pull.bucket === "ready" ? "default" : pull.bucket === "failing" ? "destructive" : "outline"}>
        {bucketLabel}
      </Badge>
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
  onAction,
}: {
  card: DecisionCard;
  busy: boolean;
  onAction: (card: DecisionCard, entry: DeskCardAction) => void;
}) {
  const kindMeta = DESK_CARD_KIND_META[card.kind];
  const priorityLabel = deskPriorityLabel(card.priority);
  const showSummary = Boolean(card.summary && card.summary.trim() !== card.title.trim());
  const ticket = card.ticket;
  const hasContext = Boolean(
    ticket && (ticket.blockedBy.length > 0 || ticket.blocks.length > 0 || ticket.pullRequests.length > 0),
  );
  const stamp = card.dueDate
    ? `due ${formatWhen(card.dueDate)}`
    : formatWhen(card.updatedAt ?? card.createdAt);

  return (
    <article
      className="flex min-w-0 flex-col gap-2.5 rounded-xl border bg-card p-4 transition-colors"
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
        {priorityLabel ? (
          <Badge variant={priorityLabel === "Urgent" ? "destructive" : "secondary"}>{priorityLabel}</Badge>
        ) : null}
        {card.projectName ? (
          <span className="max-w-40 truncate text-xs text-muted-foreground">{card.projectName}</span>
        ) : null}
        {card.from ? (
          <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
            <AgentMark agentKey={card.from} className="size-4 text-[8px]" />
            <span>{card.fromLabel ?? agentLabel(card.from)}</span>
          </span>
        ) : null}
        {stamp ? <span className="ml-auto text-xs text-muted-foreground tabular-nums">{stamp}</span> : null}
      </div>

      <div className="flex min-w-0 flex-col gap-1">
        <CardHref href={card.href} className="text-sm leading-5 font-semibold tracking-tight hover:underline">
          {card.title}
        </CardHref>
        {showSummary ? <p className="text-sm leading-5 text-foreground/90">{card.summary}</p> : null}
        <p className="text-xs text-muted-foreground">{card.why}</p>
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
        <div className="flex flex-wrap items-center gap-2 pt-0.5">
          {card.actions.map((entry) => (
            <Button
              key={`${card.id}:${entry.action}`}
              type="button"
              size="sm"
              variant={entry.primary ? "default" : "outline"}
              disabled={busy}
              onClick={() => onAction(card, entry)}
            >
              {entry.label}
            </Button>
          ))}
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

  // Quick submit state.
  const [quickTitle, setQuickTitle] = useState("");
  const [quickNote, setQuickNote] = useState("");
  const [quickAgent, setQuickAgent] = useState("");
  const [quickPriority, setQuickPriority] = useState("");
  const [quickOptionsOpen, setQuickOptionsOpen] = useState(false);
  const [quickSubmitting, setQuickSubmitting] = useState(false);
  const [lastSubmitted, setLastSubmitted] = useState<{ key: string; message: string } | null>(null);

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
      });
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
      });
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

  if (loading && !data) return <PageSkeleton />;
  if (error || !data) {
    return (
      <Page title="Your desk">
        <ErrorState message={error ?? "No data"} />
      </Page>
    );
  }

  const counts = data.counts;
  const allDecisionCards = data.decisionCards ?? [];
  const visibleCards = allDecisionCards.filter((card) => !dismissedIds.includes(card.id));
  const activeUpdates = groupBy === "day" && data.updates ? data.updates : updatesQuery.data;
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
      {/* Quick submit bar */}
      <Card>
        <CardContent className="p-3 sm:p-4">
          <form onSubmit={(event) => void handleQuickSubmit(event)} className="flex flex-col gap-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <Input
                aria-label="Quick submit task"
                placeholder="Quick submit — type a task and press Enter…"
                value={quickTitle}
                onChange={(event) => setQuickTitle(event.target.value)}
                disabled={quickSubmitting}
                className="min-w-48 flex-1"
              />
              <Button
                type="button"
                size="sm"
                variant="ghost"
                aria-expanded={quickOptionsOpen}
                onClick={() => setQuickOptionsOpen((open) => !open)}
              >
                <SlidersHorizontal className="size-3.5" />
                Options
              </Button>
              <Button type="submit" size="sm" disabled={quickSubmitting || !quickTitle.trim()}>
                <Send className="size-3.5" />
                {quickSubmitting ? "Submitting…" : "Submit"}
              </Button>
            </div>
            {quickOptionsOpen ? (
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <label className="flex flex-col gap-1 text-xs text-muted-foreground">
                  Assignee (defaults to Muse)
                  <select
                    aria-label="Quick submit assignee"
                    value={quickAgent}
                    onChange={(event) => setQuickAgent(event.target.value)}
                    disabled={quickSubmitting}
                  >
                    <option value="">Default (Muse)</option>
                    <AgentOptions agents={TICKET_AGENTS} />
                  </select>
                </label>
                <label className="flex flex-col gap-1 text-xs text-muted-foreground">
                  Priority
                  <select
                    aria-label="Quick submit priority"
                    value={quickPriority}
                    onChange={(event) => setQuickPriority(event.target.value)}
                    disabled={quickSubmitting}
                  >
                    {TICKET_PRIORITIES.map((entry) => (
                      <option key={entry.value} value={entry.value}>
                        {entry.label}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="sm:col-span-2">
                  <Textarea
                    aria-label="Quick submit note"
                    placeholder="Optional note or context…"
                    value={quickNote}
                    onChange={(event) => setQuickNote(event.target.value)}
                    disabled={quickSubmitting}
                    rows={2}
                  />
                </div>
              </div>
            ) : null}
            {lastSubmitted ? (
              <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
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
      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-12">
        <section aria-labelledby="desk-decisions-heading" className="flex min-w-0 flex-col gap-3 xl:col-span-7">
          <div data-motion-target="" className="flex flex-wrap items-center gap-2">
            <ListTodo className="size-4 text-primary" />
            <h2 id="desk-decisions-heading" className="text-base font-semibold tracking-tight">
              Needs your decision
            </h2>
            <Badge variant={visibleCards.length > 0 ? "default" : "outline"} className="tabular-nums">
              {visibleCards.length}
            </Badge>
            <Button size="sm" variant="ghost" className="ml-auto" asChild>
              <Link to="/inbox">
                Open inbox
                <ArrowRight />
              </Link>
            </Button>
          </div>

          {visibleCards.length === 0 ? (
            <Card>
              <CardContent className="p-4">
                <EmptyState
                  title="All clear"
                  description="Nothing needs your decision right now. Approvals, blockers and review requests will land here."
                />
              </CardContent>
            </Card>
          ) : (
            <div className="flex flex-col gap-3">
              {visibleCards.map((card) => (
                <DecisionCardItem
                  key={card.id}
                  card={card}
                  busy={busyCardIds.includes(card.id)}
                  onAction={(targetCard, entry) => void handleCardAction(targetCard, entry)}
                />
              ))}
            </div>
          )}
        </section>

        <Card className="min-w-0 xl:col-span-5">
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
            ) : !activeUpdates || activeUpdates.groups.length === 0 ? (
              <EmptyState
                title="Quiet week"
                description="Recent ticket moves, comments, board posts and pings will group here as work happens."
              />
            ) : (
              <div className="flex flex-col gap-4">
                {activeUpdates.groups.map((group) => (
                  <div key={group.key} className="flex min-w-0 flex-col gap-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="truncate text-xs font-medium tracking-wide text-muted-foreground uppercase">
                        {group.label}
                      </h3>
                      <span className="text-xs text-muted-foreground tabular-nums">{group.count}</span>
                    </div>
                    <ul className="flex flex-col divide-y divide-border/60">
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
                          <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                            {formatWhen(update.changedAt)}
                          </span>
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
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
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

      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-2">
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
                <span className="shrink-0 font-mono text-xs font-medium text-muted-foreground">
                  {issue.displayId ?? issue.identifier}
                </span>
                <span className="min-w-0 truncate text-sm">{issue.title}</span>
              </Link>
              <span className="text-xs text-muted-foreground tabular-nums">{formatWhen(issue.completedAt)}</span>
            </li>
          ))}
        </Section>
      </div>
    </Page>
  );
}
