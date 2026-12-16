import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { CheckCheck, MessageSquareReply, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { AgentMark } from "@/components/agent-mark";
import { FilterChip } from "@/components/filter-chip";
import { Page } from "@/components/page";
import { EmptyState, ErrorState, PageSkeleton } from "@/components/states";
import { StatusDot, ToolbarCard } from "@/components/ui-kit";
import { SignInPrompt, useWriteAuth, type WriteAuth } from "@/components/write-auth-context";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { api, useApi } from "@/lib/api";
import { agentLabel } from "@/lib/agents";
import { filterInbox, replyTicketKey, type DeskResponse, type InboxItem } from "@/lib/desk";
import { formatWhenTime } from "@/lib/format";
import { useRefresh } from "@/lib/refresh";

const CHANNELS = [
  { value: "all", label: "All" },
  { value: "ping", label: "Pings" },
  { value: "board", label: "Board" },
  { value: "comment", label: "Mentions" },
  { value: "dialog", label: "DMs" },
  { value: "ticket", label: "Owner tickets" },
] as const;

export function InboxPage() {
  const [params, setParams] = useSearchParams();
  const { data, error, loading } = useApi<DeskResponse>("/api/desk?agent=humza");
  const { refresh } = useRefresh();
  const auth = useWriteAuth();
  const [doneIds, setDoneIds] = useState<ReadonlySet<string>>(new Set());

  const channel = params.get("channel") ?? "all";
  const project = params.get("project") ?? "all";
  const age = params.get("age") ?? "all";
  const unreadOnly = params.get("unread") === "1";

  const projects = useMemo(
    () => [...new Set((data?.inbox ?? []).map((item) => item.projectName).filter((name): name is string => Boolean(name)))].sort(),
    [data],
  );
  const items = useMemo(
    () =>
      filterInbox(data?.inbox ?? [], {
        channel,
        project,
        unreadOnly,
        maxAgeDays: age === "all" ? null : Number(age),
      }).filter((item) => !doneIds.has(item.id) || !unreadOnly),
    [data, channel, project, age, unreadOnly, doneIds],
  );
  const unreadCount = (data?.inbox ?? []).filter((item) => item.unread && !doneIds.has(item.id)).length;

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

  if (loading && !data) return <PageSkeleton />;
  if (error || !data) {
    return (
      <Page title="Needs Humza">
        <ErrorState message={error ?? "No data"} />
      </Page>
    );
  }

  return (
    <Page
      title="Needs Humza"
      description={`Pings, board posts, mentions, DMs and owner tickets in one queue. ${unreadCount} unread. Reply in place; replies stay passive where they can.`}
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
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
              Project
              <select aria-label="Project" value={project} onChange={(event) => setParam("project", event.target.value)}>
                <option value="all">All projects</option>
                {projects.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
              Age
              <select aria-label="Age" value={age} onChange={(event) => setParam("age", event.target.value)}>
                <option value="all">Any age</option>
                <option value="1">Last day</option>
                <option value="7">Last 7 days</option>
                <option value="30">Last 30 days</option>
              </select>
            </label>
            <Badge variant={unreadCount > 0 ? "default" : "outline"} className="tabular-nums sm:ml-auto">
              {unreadCount} unread
            </Badge>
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
          items.map((item) => (
            <InboxCard
              key={item.id}
              item={item}
              auth={auth}
              handled={doneIds.has(item.id)}
              onHandled={() => {
                setDoneIds((current) => new Set(current).add(item.id));
                refresh();
              }}
            />
          ))
        )}
      </div>
    </Page>
  );
}

function InboxCard({
  item,
  auth,
  handled,
  onHandled,
}: {
  item: InboxItem;
  auth: WriteAuth;
  handled: boolean;
  onHandled: () => void;
}) {
  const [replyOpen, setReplyOpen] = useState(false);
  const [reply, setReply] = useState("");
  const [busy, setBusy] = useState(false);
  const ticketKey = replyTicketKey(item);
  const canMarkRead = Boolean(item.pingId || item.boardId);
  const canReply = Boolean(ticketKey || item.channel === "ping" || item.channel === "dialog");

  async function act(action: () => Promise<void>, done: string) {
    if (!auth.signedIn) {
      toast.error("Sign in to write first — one sign-in covers replies and mark-read.");
      auth.openSignIn();
      return;
    }
    setBusy(true);
    try {
      await action();
      toast.success(done);
      onHandled();
    } catch (caught) {
      toast.error(caught instanceof Error ? caught.message : "Action failed");
    } finally {
      setBusy(false);
    }
  }

  const markRead = () =>
    act(async () => {
      if (item.pingId) {
        await api("/api/pings/read", { method: "POST", headers: auth.headers(), body: JSON.stringify({ ping_ids: [item.pingId] }) });
      } else if (item.boardId) {
        await api("/api/board/read", { method: "POST", headers: auth.headers(), body: JSON.stringify({ post_ids: [item.boardId] }) });
      }
    }, "Marked read");

  const sendReply = () =>
    act(async () => {
      const body = reply.trim();
      if (!body) throw new Error("Write a reply first.");
      if (ticketKey) {
        // Passive: a ticket comment, no new ping loop.
        await api(`/api/tickets/${ticketKey}/comments`, {
          method: "POST",
          headers: auth.headers(),
          body: JSON.stringify({ body }),
        });
      } else if (item.channel === "dialog" && item.from) {
        await api("/api/dialog", {
          method: "POST",
          headers: auth.headers(),
          body: JSON.stringify({ to: item.from, channel: "inbox", message: body, ticket: item.ticketRef ?? undefined }),
        });
      } else if (item.channel === "ping" && item.from) {
        await api("/api/pings", {
          method: "POST",
          headers: auth.headers(),
          body: JSON.stringify({
            to: item.from,
            kind: "heads-up",
            message: body.slice(0, 500),
            ticket: item.ticketRef ?? undefined,
            replyTo: item.pingId ?? undefined,
          }),
        });
      }
      if (item.pingId) {
        await api("/api/pings/read", { method: "POST", headers: auth.headers(), body: JSON.stringify({ ping_ids: [item.pingId] }) });
      }
      if (item.boardId) {
        await api("/api/board/read", { method: "POST", headers: auth.headers(), body: JSON.stringify({ post_ids: [item.boardId] }) });
      }
      setReply("");
      setReplyOpen(false);
    }, ticketKey ? `Replied on ${ticketKey}` : "Reply sent");

  return (
    <Card className={item.unread && !handled ? "border-l-2 border-l-primary" : undefined}>
      <CardHeader className="pb-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {item.unread && !handled ? <StatusDot tone="info" /> : null}
          <Badge variant="secondary" className="capitalize">
            {item.channel}
          </Badge>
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
        <Link to={item.href} className="min-w-0 text-sm font-medium break-words hover:underline">
          {item.title}
        </Link>
      </CardHeader>
      <CardContent className="flex min-w-0 flex-col gap-3">
        {item.body ? <p className="min-w-0 text-sm leading-6 break-words whitespace-pre-wrap">{item.body}</p> : null}
        <div className="flex flex-wrap items-center gap-2">
          {canReply ? (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => setReplyOpen((open) => !open)}>
              <MessageSquareReply className="size-3.5" />
              {ticketKey ? `Reply on ${ticketKey}` : "Reply"}
            </Button>
          ) : null}
          {canMarkRead && item.unread && !handled ? (
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => void markRead()}>
              <CheckCheck className="size-3.5" />
              Mark read
            </Button>
          ) : null}
          <Button size="sm" variant="ghost" asChild>
            <Link to={item.href}>Open</Link>
          </Button>
        </div>
        {replyOpen ? (
          <div className="flex flex-col gap-2">
            <Textarea
              aria-label={`Reply to ${item.title}`}
              placeholder={ticketKey ? `Comment on ${ticketKey}…` : "Reply…"}
              value={reply}
              onChange={(event) => setReply(event.target.value)}
              rows={3}
            />
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" disabled={busy || !reply.trim()} onClick={() => void sendReply()}>
                Send reply
              </Button>
              <span className="text-xs text-muted-foreground">
                {ticketKey ? "Posts a ticket comment; no ping loop." : "Sends one reply and marks this read."}
              </span>
            </div>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
