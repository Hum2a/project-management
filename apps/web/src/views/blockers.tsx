import { List } from "@/components/animate-ui";
import { Link, useSearchParams } from "react-router";
import { isBoardAgent, type BlockerChainPath, type BlockerTreeNode, type ChainNode, type RootBlocker } from "@pm/core";
import { AlertOctagon, ArrowUpRight, Ban, GitBranch, Network } from "lucide-react";
import { AgentMark } from "@/components/agent-mark";
import { BlockerGraph } from "@/components/blocker-graph";
import { CollapsibleSection } from "@/components/collapsible-section";
import { FilterChip } from "@/components/filter-chip";
import { Page } from "@/components/page";
import { TicketRefChip } from "@/components/ticket-context";
import { UnblockButton, isNativeTicketKey } from "@/components/unblock-button";
import { QuickAddTicket } from "@/components/quick-add-ticket";
import { KpiCard, ToolbarCard } from "@/components/ui-kit";
import { ErrorState, PageSkeleton } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useApi } from "@/lib/api";
import { agentLabel, groupAgentsByProduct } from "@/lib/agents";
import { filterRootsByAgent } from "@/lib/blocker-graph-layout";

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
      <span className="font-mono text-xs font-medium">{ticket.identifier}</span>
      {ticket.title ? <span className="text-muted-foreground"> {ticket.title}</span> : null}
    </span>
  );
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2 py-0.5">
      {ticket.url ? (
        <a className="min-w-0 hover:text-primary hover:underline" href={ticket.url} target="_blank" rel="noreferrer">
          {text}
        </a>
      ) : (
        text
      )}
      <AgentMark agentKey={ticket.agent} className="size-4 text-[8px]" />
      <span className="text-xs text-muted-foreground">{agentLabel(ticket.agent)}</span>
      <Badge variant="outline">{statusLabel(ticket.status)}</Badge>
    </div>
  );
}

function Tree({ nodes }: { nodes: BlockerTreeNode[] }) {
  if (nodes.length === 0) return null;
  return (
    <ul className="mt-1.5 ml-2 flex flex-col gap-1.5 border-l-2 border-border/80 pl-3.5">
      {nodes.map((node) => (
        <li key={`${node.ticket.identifier}:${node.cycle ? "cycle" : "open"}`}>
          <TicketLine ticket={node.ticket} />
          {node.cycle ? <Badge variant="destructive">Cycle</Badge> : <Tree nodes={node.children} />}
        </li>
      ))}
    </ul>
  );
}

function PathLine({ path, unblockFrom = null }: { path: BlockerChainPath; unblockFrom?: string | null }) {
  // steps[0] is the direct blocker: the only link this ticket itself owns.
  const direct = path.steps[0]?.identifier ?? null;
  const remove = unblockFrom && direct ? <UnblockButton ticketKey={unblockFrom} blocker={direct} compact className="size-6 shrink-0 align-middle text-muted-foreground hover:text-destructive" /> : null;
  if (path.cycle) {
    return (
      <p className="mt-1 text-xs">
        <Badge variant="destructive">Cycle</Badge>{" "}
        <span className="text-muted-foreground">{path.steps.map((step) => `${step.identifier} (${agentLabel(step.agent)})`).join(" → ")}</span>
        {remove}
      </p>
    );
  }
  const towardRoot = [...path.steps].reverse();
  const root = towardRoot[0];
  return (
    <p className="mt-1 text-xs break-words text-muted-foreground">
      Stuck on{" "}
      {root ? <span className="font-medium text-foreground">{agentLabel(root.agent)} · {root.identifier}</span> : "an unknown ticket"}
      {towardRoot.length > 1 ? (
        <span> via {towardRoot.slice(1).map((step) => step.identifier).join(" → ")}</span>
      ) : null}
      {remove}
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
    <CollapsibleSection
      aria-label={agentLabel(agent === "unassigned" ? null : agent)}
      collapseKey={`blockers:${agent}`}
      className="flex flex-col gap-4"
      headerClassName="items-center border-b border-border/60 pb-2"
      contentClassName="gap-4"
      header={
        <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <AgentMark agentKey={agent === "unassigned" ? null : agent} />
            <h2 className="min-w-0 truncate text-base font-semibold tracking-tight">{agentLabel(agent === "unassigned" ? null : agent)}</h2>
            <Badge variant="outline" className="tabular-nums">{roots.length} roots · {waiting.length} waiting</Badge>
          </div>
          {isBoardAgent(agent) ? (
            <Link className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground hover:underline" to={`/board?agent=${encodeURIComponent(agent)}`}>
              Board inbox
              <ArrowUpRight className="size-3" />
            </Link>
          ) : null}
        </div>
      }
    >
      <div className="bits-stagger grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle><h3>Your next moves</h3></CardTitle>
            <CardDescription>Root tickets you own, sorted by how many open tickets each one unblocks.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            {roots.length === 0 ? <p className="text-sm text-muted-foreground">No root blockers.</p> : null}
            {roots.map((root) => (
              <div key={root.ticket.identifier} className="rounded-lg border bg-muted/20 p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <TicketLine ticket={root.ticket} />
                  <Badge className="ml-auto tabular-nums">Unblocks {root.unblocks}</Badge>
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
          <CardContent className="flex flex-col divide-y">
            {waiting.length === 0 ? <p className="text-sm text-muted-foreground">Nothing blocked.</p> : null}
            {waiting.map((row) => (
              <div key={row.ticket.identifier} className="py-2.5 first:pt-0 last:pb-0">
                <div className="flex flex-wrap items-center gap-2">
                  <TicketLine ticket={row.ticket} />
                  {isNativeTicketKey(row.ticket.identifier) && row.paths.length > 0 ? (
                    <UnblockButton ticketKey={row.ticket.identifier} className="ml-auto" />
                  ) : null}
                </div>
                {row.paths.length === 0 ? <p className="text-xs text-muted-foreground">No open blocker.</p> : null}
                {row.paths.map((path) => (
                  <PathLine
                    key={`${path.cycle}:${path.root ?? "cycle"}:${path.steps.map((step) => step.identifier).join("/")}`}
                    path={path}
                    unblockFrom={isNativeTicketKey(row.ticket.identifier) ? row.ticket.identifier : null}
                  />
                ))}
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
      {pings.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle><h3>Blocked pings</h3></CardTitle>
            <CardDescription>Unread pings of kind blocked addressed to this agent. Reading them leaves the row in the dialog log.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {pings.map((ping) => (
              <div key={ping.id} className="rounded-lg border border-destructive/25 bg-destructive/5 p-3">
                <p className="mb-1 text-xs font-medium">{agentLabel(ping.from)} → {agentLabel(ping.to)}</p>
                <pre className="m-0 whitespace-pre-wrap break-words font-sans text-sm leading-5">{ping.message}</pre>
                {ping.ticket ? (
                  <div className="mt-1.5">
                    <TicketRefChip value={ping.ticket} />
                  </div>
                ) : null}
              </div>
            ))}
          </CardContent>
        </Card>
      ) : null}
    </CollapsibleSection>
  );
}

export function BlockersPage() {
  const [params, setParams] = useSearchParams();
  const agent = params.get("agent");
  const project = params.get("project");
  const view = params.get("view") === "graph" ? "graph" : "list";
  const query = new URLSearchParams();
  if (project) query.set("project", project);
  const data = useApi<BlockersResponse>(query.size ? `/api/blockers?${query}` : "/api/blockers");

  function setFilter(key: "agent" | "project" | "view", value: string) {
    const next = new URLSearchParams(params);
    if (!value || value === "all" || (key === "view" && value === "list")) next.delete(key);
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
      description="Trace every blocked open ticket back to the root work that unblocks the rest."
      actions={<QuickAddTicket />}
    >
      <div className="bits-stagger grid gap-3 sm:grid-cols-3">
        <KpiCard
          label="Open blocked"
          value={body.totals.blocked}
          hint="Same flag the dashboard uses, open tickets only."
          icon={<Ban className="size-4" />}
          tone={body.totals.blocked > 0 ? "danger" : "neutral"}
        />
        <KpiCard
          label="Blocking"
          value={body.totals.blocking}
          hint="Open tickets that block another open blocked ticket."
          icon={<AlertOctagon className="size-4" />}
          tone={body.totals.blocking > 0 ? "warning" : "neutral"}
        />
        <KpiCard
          label="Root blockers"
          value={body.paths.roots.length}
          hint="Highest-leverage tickets nothing else blocks."
          icon={<GitBranch className="size-4" />}
          tone="info"
        />
      </div>

      <ToolbarCard>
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
            {groupAgentsByProduct(agents, (key) => (key === "unassigned" ? null : key)).flatMap((group) => [
              <span key={`product-${group.product}`} className="w-full text-[11px] font-semibold tracking-wide uppercase text-muted-foreground">
                {group.product}
              </span>,
              ...group.agents.map((key) => {
                const next = new URLSearchParams(params);
                next.set("agent", key);
                return (
                  <FilterChip key={key} to={`/blockers?${next}`} active={agent === key}>
                    {agentLabel(key === "unassigned" ? null : key)}
                  </FilterChip>
                );
              }),
            ])}
          </nav>
          <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
            <div className="inline-flex items-center rounded-lg border bg-muted/40 p-0.5" role="group" aria-label="View mode">
              <Button
                size="xs"
                variant={view === "list" ? "secondary" : "ghost"}
                onClick={() => setFilter("view", "list")}
                aria-pressed={view === "list"}
              >
                <List className="size-3.5" />
                List
              </Button>
              <Button
                size="xs"
                variant={view === "graph" ? "secondary" : "ghost"}
                onClick={() => setFilter("view", "graph")}
                aria-pressed={view === "graph"}
              >
                <Network className="size-3.5" />
                Graph
              </Button>
            </div>
            <label className="flex items-center gap-2 text-sm text-muted-foreground">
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
        </div>
      </ToolbarCard>

      {view === "graph" ? (
        <Card>
          <CardHeader>
            <CardTitle>Dependency graph</CardTitle>
            <CardDescription>
              Interactive blocker DAG from root blockers on the left to downstream blocked work on the right.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <BlockerGraph roots={filterRootsByAgent(body.paths.roots, agent)} />
          </CardContent>
        </Card>
      ) : null}

      <div className="bits-stagger grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <Card>
          <CardHeader>
            <CardTitle>Top root blockers</CardTitle>
            <CardDescription>Sorted by how many open tickets each one transitively unblocks.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col divide-y">
            {body.paths.roots.length === 0 ? <p className="text-sm text-muted-foreground">No open roots.</p> : null}
            {body.paths.roots.slice(0, 15).map((root) => (
              <div key={root.ticket.identifier} className="flex flex-wrap items-center gap-2 py-2 first:pt-0 last:pb-0">
                <TicketLine ticket={root.ticket} />
                <Badge className="ml-auto tabular-nums">Unblocks {root.unblocks}</Badge>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Projects</CardTitle>
            <CardDescription>Blocked and blocking distribution by project.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col divide-y">
            {body.projects.length === 0 ? <p className="text-sm text-muted-foreground">No blocked tickets.</p> : null}
            {body.projects.map((item) => (
              <div key={item.id ?? "none"} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm first:pt-0 last:pb-0">
                <span className="min-w-0 truncate font-medium">{item.name ?? "No project"}</span>
                <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                  {item.blocked} blocked · {item.blocking} blocking
                </span>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>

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
