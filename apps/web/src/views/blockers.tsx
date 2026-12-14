import { Link, useSearchParams } from "react-router";
import { isBoardAgent, type BlockerChainPath, type BlockerTreeNode, type ChainNode, type RootBlocker } from "@pm/core";
import { AgentMark } from "@/components/agent-mark";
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

interface BlockersResponse {
  generatedAt: string;
  lastSyncAt: string | null;
  totals: { blocked: number; blocking: number };
  projects: { id: string | null; name: string | null; blocked: number; blocking: number }[];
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
}: {
  agent: string;
  roots: RootBlocker[];
  waiting: BlockersResponse["paths"]["waiting"];
}) {
  return (
    <section className="flex flex-col gap-3" aria-label={agentLabel(agent === "unassigned" ? null : agent)}>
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
  const agents = [...new Set([
    ...body.paths.roots.map((root) => root.ticket.agent ?? "unassigned"),
    ...body.paths.waiting.map((row) => row.ticket.agent ?? "unassigned"),
  ])].sort((a, b) => (a === "unassigned" ? 1 : b === "unassigned" ? -1 : a.localeCompare(b)));
  const shown = agent ? agents.filter((key) => key === agent) : agents;

  return (
    <Page
      title="Blockers"
      description="Open tickets only. Follow each blocked ticket to the root that nothing else blocks. That root is the work that unblocks the rest."
      actions={<QuickAddTicket />}
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
        <nav aria-label="Agent" className="flex flex-wrap gap-2">
          <Link
            to={(() => {
              const next = new URLSearchParams(params);
              next.delete("agent");
              const search = next.toString();
              return search ? `/blockers?${search}` : "/blockers";
            })()}
            className={`rounded-md border px-2 py-1 text-sm ${agent ? "text-muted-foreground" : "bg-primary text-primary-foreground"}`}
          >
            All agents
          </Link>
          {agents.map((key) => {
            const next = new URLSearchParams(params);
            next.set("agent", key);
            return (
              <Link
                key={key}
                to={`/blockers?${next}`}
                className={`rounded-md border px-2 py-1 text-sm ${agent === key ? "bg-primary text-primary-foreground" : "text-muted-foreground"}`}
              >
                {agentLabel(key === "unassigned" ? null : key)}
              </Link>
            );
          })}
        </nav>
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          Project
          <select
            aria-label="Project"
            className="h-8 rounded-md border bg-background px-2 text-sm text-foreground"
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

      <div className="grid gap-3 md:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle>Open blocked</CardTitle>
            <CardDescription>Same flag the dashboard uses, open tickets only.</CardDescription>
          </CardHeader>
          <CardContent className="text-2xl font-semibold">{body.totals.blocked}</CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Blocking</CardTitle>
            <CardDescription>Open tickets that block another open blocked ticket.</CardDescription>
          </CardHeader>
          <CardContent className="text-2xl font-semibold">{body.totals.blocking}</CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Root blockers</CardTitle>
            <CardDescription>Tickets nothing else blocks.</CardDescription>
          </CardHeader>
          <CardContent className="text-2xl font-semibold">{body.paths.roots.length}</CardContent>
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
        />
      ))}
      <p className="text-xs text-muted-foreground">
        Built {body.generatedAt}. Last sync {body.lastSyncAt ?? "unknown"}.
      </p>
    </Page>
  );
}
