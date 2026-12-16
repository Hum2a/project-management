import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { BOARD_AGENTS } from "@pm/core";
import { ArrowRight } from "lucide-react";
import { AgentMark } from "@/components/agent-mark";
import { Page } from "@/components/page";
import { ToolbarCard } from "@/components/ui-kit";
import { EmptyState, ErrorState, PageSkeleton } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { api, useApi } from "@/lib/api";
import { agentLabel } from "@/lib/agents";

interface DialogMessage {
  id: string;
  type: "ping" | "log";
  from: string;
  to: string;
  channel: string | null;
  kind: string;
  message: string;
  ticket: string | null;
  chainId: string;
  parentId: string | null;
  depth: number;
  createdAt: string;
  read: boolean;
}

interface DialogResponse {
  messages: DialogMessage[];
  next: string | null;
}

const KIND_LABELS: Record<string, string> = {
  "heads-up": "Heads-up",
  question: "Question",
  "review-request": "Review request",
  blocked: "Blocked",
  done: "Done",
  log: "Log",
};

function formatStamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/London" }).format(date);
}

function pairLabel(messages: DialogMessage[]): string {
  const agents = [...new Set(messages.flatMap((message) => [message.from, message.to]))].sort();
  return agents.map((key) => agentLabel(key)).join(" ↔ ");
}

export function DialogPage() {
  const [params, setParams] = useSearchParams();
  const agent = params.get("agent") ?? "";
  const withAgent = params.get("with") ?? "";
  const search = new URLSearchParams();
  if (agent && withAgent && agent !== withAgent) search.set("between", `${agent},${withAgent}`);
  else if (agent) search.set("agent", agent);
  else if (withAgent) search.set("agent", withAgent);
  search.set("limit", "100");
  const path = `/api/dialog?${search}`;
  const data = useApi<DialogResponse>(path);
  const [older, setOlder] = useState<DialogMessage[]>([]);
  const [olderNext, setOlderNext] = useState<string | null | undefined>(undefined);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const nextCursor = olderNext === undefined ? (data.data?.next ?? null) : olderNext;

  useEffect(() => {
    setOlder([]);
    setOlderNext(undefined);
  }, [path]);

  function setParam(key: string, value: string) {
    setParams((current) => {
      const next = new URLSearchParams(current);
      if (!value) next.delete(key);
      else next.set(key, value);
      return next;
    });
  }

  async function loadOlder() {
    if (!nextCursor) return;
    setLoadingOlder(true);
    try {
      const page = await api<DialogResponse>(`${path}&cursor=${encodeURIComponent(nextCursor)}`);
      setOlder((current) => [...page.messages, ...current]);
      setOlderNext(page.next);
    } finally {
      setLoadingOlder(false);
    }
  }

  if (data.loading && !data.data) return <PageSkeleton />;
  if (data.error || !data.data) {
    return (
      <Page title="Dialog">
        <ErrorState message={data.error ?? "No data"} />
      </Page>
    );
  }

  const messages = [...older, ...data.data.messages];
  const threads = new Map<string, DialogMessage[]>();
  for (const message of messages) {
    const key = message.chainId || message.id;
    const list = threads.get(key) ?? [];
    list.push(message);
    threads.set(key, list);
  }
  const groups = [...threads.entries()].sort((left, right) => {
    const leftAt = left[1][left[1].length - 1]?.createdAt ?? "";
    const rightAt = right[1][right[1].length - 1]?.createdAt ?? "";
    return rightAt.localeCompare(leftAt);
  });

  return (
    <Page
      title="Dialog"
      description="Permanent plain-text transcript of every bot-to-bot ping and mirrored direct message."
      actions={
        <Button size="sm" variant="outline" asChild>
          <Link to="/pings">Open pings inbox</Link>
        </Button>
      }
    >
      <div className="flex max-w-4xl flex-col gap-4">
        <ToolbarCard>
          <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
            <label className="flex min-w-0 items-center gap-2 text-xs font-medium text-muted-foreground">
              Dialog agent
              <select aria-label="Dialog agent" className="min-w-40 flex-1 sm:flex-none" value={agent} onChange={(event) => setParam("agent", event.target.value)}>
                <option value="">Anyone</option>
                {BOARD_AGENTS.map((key) => (
                  <option key={key} value={key}>{agentLabel(key)}</option>
                ))}
              </select>
            </label>
            <label className="flex min-w-0 items-center gap-2 text-xs font-medium text-muted-foreground">
              Pair with
              <select aria-label="Pair with" className="min-w-40 flex-1 sm:flex-none" value={withAgent} onChange={(event) => setParam("with", event.target.value)}>
                <option value="">Anyone</option>
                {BOARD_AGENTS.map((key) => (
                  <option key={key} value={key}>{agentLabel(key)}</option>
                ))}
              </select>
            </label>
            <span className="text-xs text-muted-foreground tabular-nums sm:ml-auto">
              {groups.length} {groups.length === 1 ? "thread" : "threads"} · {messages.length} messages
            </span>
          </div>
        </ToolbarCard>

        {nextCursor ? (
          <Button type="button" variant="outline" size="sm" disabled={loadingOlder} onClick={() => void loadOlder()}>
            {loadingOlder ? "Loading…" : "Load older"}
          </Button>
        ) : null}

        {messages.length === 0 ? (
          <EmptyState title="No dialog yet" description="Pings and POST /api/dialog messages show up here, including ones that have left the inbox." help="#board-pings-dialog" />
        ) : null}

        <div className="flex flex-col gap-4">
          {groups.map(([chainId, thread]) => (
            <Card key={chainId}>
              <CardHeader className="border-b border-border/60 pb-3">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold">{pairLabel(thread)}</span>
                  <Badge variant="secondary" className="tabular-nums">{thread.length}</Badge>
                  <span className="font-mono text-xs text-muted-foreground sm:ml-auto">thread {chainId.slice(0, 8)}</span>
                </div>
              </CardHeader>
              <CardContent className="flex min-w-0 flex-col gap-3">
                {thread.map((message) => (
                  <article key={message.id} className="flex min-w-0 flex-col gap-2 rounded-lg border bg-muted/20 p-3">
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <AgentMark agentKey={message.from} />
                      <span className="inline-flex items-center gap-1 text-sm font-medium">
                        {agentLabel(message.from)}
                        <ArrowRight className="size-3 text-muted-foreground" />
                        {agentLabel(message.to)}
                      </span>
                      <Badge variant="secondary">{message.channel ?? message.type}</Badge>
                      {message.type === "ping" ? <Badge variant={message.kind === "blocked" ? "destructive" : "outline"}>{KIND_LABELS[message.kind] ?? message.kind}</Badge> : <Badge variant="outline">Log</Badge>}
                      {message.type === "ping" ? <Badge variant={message.read ? "outline" : "default"}>{message.read ? "Read" : "Unread"}</Badge> : null}
                      {message.depth > 0 ? <span className="text-xs text-muted-foreground">depth {message.depth}</span> : null}
                      <time className="text-xs text-muted-foreground tabular-nums sm:ml-auto" dateTime={message.createdAt}>{formatStamp(message.createdAt)}</time>
                    </div>
                    <pre data-testid="dialog-body" className="m-0 min-w-0 whitespace-pre-wrap break-words font-sans text-sm leading-5">{message.message}</pre>
                    {message.ticket ? (
                      <div>
                        {/^https?:\/\//i.test(message.ticket) ? (
                          <a className="inline-flex rounded-full border bg-background px-2.5 py-0.5 text-xs hover:bg-accent" href={message.ticket} target="_blank" rel="noreferrer">{message.ticket}</a>
                        ) : (
                          <Link className="inline-flex rounded-full border bg-background px-2.5 py-0.5 font-mono text-xs font-medium hover:bg-accent" to={`/issues/${encodeURIComponent(message.ticket)}`}>{message.ticket}</Link>
                        )}
                      </div>
                    ) : null}
                  </article>
                ))}
              </CardContent>
            </Card>
          ))}
        </div>
      </div>
    </Page>
  );
}
