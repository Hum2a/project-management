import { Link, useSearchParams } from "react-router";
import { isBoardAgent, type BlockerChainPath, type BlockerTreeNode, type ChainNode, type RootBlocker } from "@pm/core";
import { AgentMark } from "@/components/agent-mark";
import { FilterChip } from "@/components/filter-chip";
import { Page } from "@/components/page";
import { QuickAddTicket } from "@/components/quick-add-ticket";
import { ErrorState, PageSkeleton } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useApi } from "@/lib/api";
import { agentLabel } from "@/lib/agents";

interface BlockerStatus {
  name: string | null;
  type: string | null;
}

interface BlockedPing {
  id: string;
  type?: string;
  from: string;
  to: string;
  message: string;
  ticket: string | null;
  createdAt: string;
}

interface BlockersResponse {
  generatedAt: string;
  lastSyncAt: string | null;
  totals: { blocked: number; blocking: number };
  projects: { id: string | null; name: string | null; blocked: number; blocking: number }[];
  pings?: BlockedPing[];
  paths: {
    roots: RootBlocker[];
    waiting: { ticket: ChainNode; paths: BlockerChainPath[] }[];
  };
}

function statusLabel(status: BlockerStatus): string {
  return status.name ?? status.type ?? "Unknown";
}

function TicketLine({ ticket }: { ticket: ChainNode }) {
  const text = (
    <span className="min-w-0 break-words">
      <span className="font-medium">{ticket.identifier}</span>
      {ticket.title ? <span className="text-muted-foreground"> {ticket.title}</span> : null}
    </span>
  );
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2 py-0.5">
      {ticket.url ? (
        <a className="min-w-0 hover:underline" href={ticket.url} target="_blank" rel="noreferrer">
          {text}
        </a>
      ) : (
        text
      )}
      <AgentMark agentKey={ticket.agent} />
      <span className="text-xs text-muted-foreground">{agentLabel(ticket.agent)}</span>
      <Badge variant="outline">{statusLabel(ticket.status)}</Badge>
    </div>
  );
}

function Tree({ nodes }: { nodes: BlockerTreeNode[] }) {
  if (nodes.length === 0) return null;
  return (
    <ul className="mt-1 flex flex-col gap-1 border-l pl-3">
      {nodes.map((node) => (
        <li key={`${node.ticket.identifier}:${node.cycle ? "cycle" : "open"}`}>
          <TicketLine ticket={node.ticket} />
          {node.cycle ? <Badge variant="destructive">Cycle</Badge> : <Tree nodes={node.children} />}
        </li>
      ))}
    </ul>
  );
}

function PathLine({ path }: { path: BlockerChainPath }) {
  if (path.cycle) {
    return (
      <p className="text-sm">
        <Badge variant="destructive">Cycle</Badge>{" "}
        <span className="text-muted-foreground">{path.steps.map((step) => `${step.identifier} (${agentLabel(step.agent)})`).join(" → ")}</span>
      </p>
    );
  }
  const towardRoot = [...path.steps].reverse();
  const root = towardRoot[0];
  return (
    <p className="text-sm break-words">
      <span className="text-muted-foreground">Stuck on </span>
      {root ? <span>{agentLabel(root.agent)} · {root.identifier}</span> : "an unknown ticket"}
      {towardRoot.length > 1 ? (
        <span className="text-muted-foreground"> via {towardRoot.slice(1).map((step) => step.identifier).join(" → ")}</span>
      ) : null}
    </p>
  );
}

function AgentSection({
  agent,
  roots,
  waiting,
  pings,
}: {
  agent: string;
  roots: RootBlocker[];
  waiting: BlockersResponse["paths"]["waiting"];
  pings: BlockedPing[];
}) {
  return (
    <section className="flex flex-col gap-4" aria-label={agentLabel(agent === "unassigned" ? null : agent)}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-base font-semibold">{agentLabel(agent === "unassigned" ? null : agent)}</h2>
        {isBoardAgent(agent) ? (
          <Link className="text-sm text-muted-foreground underline" to={`/board?agent=${encodeURIComponent(agent)}`}>
            Board inbox
          </Link>
        ) : null}
      </div>
      <Card>
        <CardHeader>
          <CardTitle><h3>Your next moves</h3></CardTitle>
          <CardDescription>Root tickets you own, sorted by how many open tickets each one unblocks.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {roots.length === 0 ? <p className="text-sm text-muted-foreground">No root blockers.</p> : null}
          {roots.map((root) => (
            <div key={root.ticket.identifier}>
              <div className="flex flex-wrap items-center gap-2">
                <TicketLine ticket={root.ticket} />
                <Badge>Unblocks {root.unblocks}</Badge>
              </div>
              <Tree nodes={root.tree} />
            </div>
          ))}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle><h3>Waiting on others</h3></CardTitle>
          <CardDescription>Open tickets assigned here, and the root each one is stuck on.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {waiting.length === 0 ? <p className="text-sm text-muted-foreground">Nothing blocked.</p> : null}
          {waiting.map((row) => (
            <div key={row.ticket.identifier} className="border-b pb-2 last:border-0">
              <TicketLine ticket={row.ticket} />
              {row.paths.length === 0 ? <p className="text-sm text-muted-foreground">No open blocker.</p> : null}
              {row.paths.map((path) => (
                <PathLine key={`${path.cycle}:${path.root ?? "cycle"}:${path.steps.map((step) => step.identifier).join("/")}`} path={path} />
              ))}
            </div>
          ))}
        </CardContent>
      </Card>
      {pings.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle><h3>Blocked pings</h3></CardTitle>
            <CardDescription>Unread pings of kind blocked addressed to this agent. Reading them leaves the row in the dialog log.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {pings.map((ping) => (
              <div key={ping.id} className="border-b pb-2 last:border-0">
                <p className="text-sm">{agentLabel(ping.from)} → {agentLabel(ping.to)}</p>
                <pre className="m-0 whitespace-pre-wrap break-words font-sans text-sm leading-5">{ping.message}</pre>
                {ping.ticket ? (
                  /^https?:\/\//i.test(ping.ticket) ? (
                    <a className="text-sm underline" href={ping.ticket} target="_blank" rel="noreferrer">{ping.ticket}</a>
                  ) : (
                    <Link className="text-sm underline" to={`/issues/${encodeURIComponent(ping.ticket)}`}>{ping.ticket}</Link>
                  )
                ) : null}
              </div>
            ))}
          </CardContent>
        </Card>
      ) : null}
    </section>
  );
}

export function BlockersPage() {
  const [params, setParams] = useSearchParams();
  const agent = params.get("agent");
  const project = params.get("project");
  const query = new URLSearchParams();
  if (project) query.set("project", project);
  const data = useApi<BlockersResponse>(query.size ? `/api/blockers?${query}` : "/api/blockers");

  function setFilter(key: "agent" | "project", value: string) {
    const next = new URLSearchParams(params);
    if (!value || value === "all") next.delete(key);
    else next.set(key, value);
    setParams(next);
  }

  if (data.loading && !data.data) return <PageSkeleton />;
  if (data.error || !data.data) return <Page title="Blockers"><ErrorState message={data.error ?? "No data"} /></Page>;

  const body = data.data;
  const pings = body.pings ?? [];
  const agents = [...new Set([
    ...body.paths.roots.map((root) => root.ticket.agent ?? "unassigned"),
    ...body.paths.waiting.map((row) => row.ticket.agent ?? "unassigned"),
    ...pings.map((ping) => ping.to),
  ])].sort((a, b) => (a === "unassigned" ? 1 : b === "unassigned" ? -1 : a.localeCompare(b)));
  const shown = agent ? agents.filter((key) => key === agent) : agents;

  return (
    <Page
      title="Blockers"
      description="Open tickets only. Follow each blocked ticket to the root that nothing else blocks. That root is the work that unblocks the rest."
      actions={<QuickAddTicket />}
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
        <nav aria-label="Agent" className="flex flex-wrap gap-2">
          <FilterChip
            to={(() => {
              const next = new URLSearchParams(params);
              next.delete("agent");
              const search = next.toString();
              return search ? `/blockers?${search}` : "/blockers";
            })()}
            active={!agent}
          >
            All agents
          </FilterChip>
          {agents.map((key) => {
            const next = new URLSearchParams(params);
            next.set("agent", key);
            return (
              <FilterChip key={key} to={`/blockers?${next}`} active={agent === key}>
                {agentLabel(key === "unassigned" ? null : key)}
              </FilterChip>
            );
          })}
        </nav>
        <label className="flex items-center gap-2 text-sm text-muted-foreground sm:ml-auto">
          <span className="sr-only">Project</span>
          <select
            aria-label="Project"
            className="w-full sm:w-56"
            value={project ?? "all"}
            onChange={(event) => setFilter("project", event.target.value)}
          >
            <option value="all">All projects</option>
            {body.projects.filter((item) => item.id).map((item) => (
              <option key={item.id} value={item.id ?? ""}>{item.name ?? item.id}</option>
            ))}
          </select>
        </label>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <Card className="h-full">
          <CardHeader className="gap-1">
            <CardTitle className="text-sm font-medium text-muted-foreground">Open blocked</CardTitle>
            <CardDescription className="sm:min-h-10">Same flag the dashboard uses, open tickets only.</CardDescription>
          </CardHeader>
          <CardContent className="mt-auto text-3xl leading-9 font-semibold tracking-tight tabular-nums">{body.totals.blocked}</CardContent>
        </Card>
        <Card className="h-full">
          <CardHeader className="gap-1">
            <CardTitle className="text-sm font-medium text-muted-foreground">Blocking</CardTitle>
            <CardDescription className="sm:min-h-10">Open tickets that block another open blocked ticket.</CardDescription>
          </CardHeader>
          <CardContent className="mt-auto text-3xl leading-9 font-semibold tracking-tight tabular-nums">{body.totals.blocking}</CardContent>
        </Card>
        <Card className="h-full">
          <CardHeader className="gap-1">
            <CardTitle className="text-sm font-medium text-muted-foreground">Root blockers</CardTitle>
            <CardDescription className="sm:min-h-10">Tickets nothing else blocks.</CardDescription>
          </CardHeader>
          <CardContent className="mt-auto text-3xl leading-9 font-semibold tracking-tight tabular-nums">{body.paths.roots.length}</CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Top root blockers</CardTitle>
          <CardDescription>Sorted by how many open tickets each one transitively unblocks.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-2">
          {body.paths.roots.length === 0 ? <p className="text-sm text-muted-foreground">No open roots.</p> : null}
          {body.paths.roots.slice(0, 15).map((root) => (
            <div key={root.ticket.identifier} className="flex flex-wrap items-center gap-2">
              <TicketLine ticket={root.ticket} />
              <Badge>Unblocks {root.unblocks}</Badge>
            </div>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Projects</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-2">
          {body.projects.length === 0 ? <p className="text-sm text-muted-foreground">No blocked tickets.</p> : null}
          {body.projects.map((item) => (
            <div key={item.id ?? "none"} className="flex flex-wrap items-baseline justify-between gap-2 border-b pb-2 text-sm last:border-0">
              <span className="font-medium">{item.name ?? "No project"}</span>
              <span className="text-muted-foreground">{item.blocked} blocked · {item.blocking} blocking</span>
            </div>
          ))}
        </CardContent>
      </Card>

      {shown.map((key) => (
        <AgentSection
          key={key}
          agent={key}
          roots={body.paths.roots.filter((root) => (root.ticket.agent ?? "unassigned") === key)}
          waiting={body.paths.waiting.filter((row) => (row.ticket.agent ?? "unassigned") === key)}
          pings={pings.filter((ping) => ping.to === key)}
        />
      ))}
      <p className="text-xs text-muted-foreground">
        Built {body.generatedAt}. Last sync {body.lastSyncAt ?? "unknown"}.
      </p>
    </Page>
  );
}
