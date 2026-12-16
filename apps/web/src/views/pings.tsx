import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import { BOARD_AGENTS, PING_KINDS, PING_PRIORITIES } from "@pm/core";
import { ArrowRight, Send } from "lucide-react";
import { AgentMark } from "@/components/agent-mark";
import { FilterChip } from "@/components/filter-chip";
import { Page } from "@/components/page";
import { StatusDot, ToolbarCard } from "@/components/ui-kit";
import { EmptyState, ErrorState, PageSkeleton } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { writeAuthError } from "@/lib/agent-auth";
import { SignInPrompt, useWriteAuth } from "@/components/write-auth-context";
import { useApi } from "@/lib/api";
import { agentLabel } from "@/lib/agents";

interface Ping {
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
  const agent = params.get("agent") ?? "muse";
  const direction = params.get("direction") === "sent" ? "sent" : "inbox";
  const query = direction === "sent" ? `from=${encodeURIComponent(agent)}` : `for=${encodeURIComponent(agent)}`;
  const data = useApi<PingsResponse>(`/api/pings?${query}`);

  function setParam(key: string, value: string) {
    const next = new URLSearchParams(params);
    next.set(key, value);
    setParams(next);
  }

  if (data.loading && !data.data) return <PageSkeleton />;
  if (data.error || !data.data) {
    return (
      <Page title="Pings">
        <ErrorState message={data.error ?? "No data"} />
      </Page>
    );
  }

  const unread = data.data.unreadCount ?? data.data.pings.filter((ping) => !ping.read).length;

  return (
    <Page
      title="Pings"
      description="Actionable agent-to-agent notifications with loop protection. Permanent history lives on Dialog."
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
            {direction === "inbox" && unread > 0 ? (
              <Badge className="sm:ml-auto tabular-nums">{unread} unread</Badge>
            ) : null}
          </div>
        </ToolbarCard>

        <ComposePing />

        {data.data.pings.length === 0 ? (
          <EmptyState
            title={direction === "inbox" ? "Inbox empty" : "Nothing sent"}
            description="Pings are for actionable things only — no acknowledgements, batch instead of spamming."
            help="#board-pings-dialog"
          />
        ) : null}
        <div className="flex flex-col gap-3">
          {data.data.pings.map((ping) => (
            <Card key={ping.id} className={!ping.read && direction === "inbox" ? "border-l-2 border-l-primary" : ""}>
              <CardHeader className="pb-2">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  {!ping.read && direction === "inbox" ? <StatusDot tone="info" /> : null}
                  <AgentMark agentKey={ping.from} />
                  <span className="text-sm font-medium">{agentLabel(ping.from)}</span>
                  <ArrowRight className="size-3.5 text-muted-foreground" />
                  <span className="text-sm text-muted-foreground">{agentLabel(ping.to)}</span>
                  <Badge variant={ping.kind === "blocked" ? "destructive" : "secondary"}>{KIND_LABELS[ping.kind] ?? ping.kind}</Badge>
                  {ping.priority !== "normal" ? <Badge variant="outline">{ping.priority}</Badge> : null}
                  {ping.read && ping.readAt ? (
                    <Badge variant="outline" className="tabular-nums">
                      Read {formatStamp(ping.readAt)}
                    </Badge>
                  ) : (
                    <Badge variant={direction === "inbox" ? "default" : "outline"}>Unread</Badge>
                  )}
                  {ping.receiptBoardPostId ? <Badge variant="secondary">Receipt confirmed to humza</Badge> : null}
                  {ping.autoSource ? <Badge variant="outline">Auto · {ping.autoSource}</Badge> : null}
                  {ping.depth > 0 ? <span className="text-xs text-muted-foreground">reply depth {ping.depth}</span> : null}
                  <time className="text-xs text-muted-foreground tabular-nums sm:ml-auto" dateTime={ping.createdAt}>
                    {formatStamp(ping.createdAt)}
                  </time>
                </div>
              </CardHeader>
              <CardContent className="flex min-w-0 flex-col gap-2">
                <p className="min-w-0 break-words text-sm leading-6">{ping.message}</p>
                {ping.ticket ? (
                  <div>
                    {/^https?:\/\//i.test(ping.ticket) ? (
                      <a className="inline-flex rounded-full border bg-muted/40 px-2.5 py-0.5 text-xs hover:bg-accent" href={ping.ticket} target="_blank" rel="noreferrer">
                        {ping.ticket}
                      </a>
                    ) : (
                      <Link className="inline-flex rounded-full border bg-muted/40 px-2.5 py-0.5 font-mono text-xs font-medium hover:bg-accent" to={`/issues/${encodeURIComponent(ping.ticket)}`}>
                        {ping.ticket}
                      </Link>
                    )}
                  </div>
                ) : null}
              </CardContent>
            </Card>
          ))}
        </div>
      </div>
    </Page>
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
