import { Activity, CircleCheckBig as CheckCircle2, Search, Users } from "@/components/animate-ui";
import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { GitMerge, GitCompareArrows } from "lucide-react";
import { HistoricalAgents } from "@/components/historical";
import { TimeTravelBar } from "@/components/time-travel-bar";
import { MobileAgents } from "@/components/mobile/agents";
import { AgentMark } from "@/components/agent-mark";
import { CollapsiblePanel } from "@/components/collapsible-section";
import { SourceBadge } from "@/components/source-badge";
import { DeltaPill, KpiCard, ToolbarCard } from "@/components/ui-kit";
import { useLayoutMode } from "@/hooks/use-layout";
import { Page } from "@/components/page";
import { EmptyState, ErrorState, PageSkeleton } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { agentColor, agentLabel, agentMatchesSearch, groupAgentsByProduct } from "@/lib/agents";
import { useSourcedApi } from "@/lib/api";
import { withScope } from "@/lib/scope";
import { delta, formatDuration } from "@/lib/format";
import type { AgentRow } from "@/lib/types";

export function AgentsPage() {
  const [params] = useSearchParams();
  const at = params.get("at");
  const mode = useLayoutMode();
  const [search, setSearch] = useState("");
  const [product, setProduct] = useState("all");
  const [sortBy, setSortBy] = useState<"done" | "wip" | "thisWeek" | "cycle">("done");
  const { data, error, loading } = useSourcedApi<{ agents: AgentRow[]; bySource?: { sourceKind: string; done: number; active: number }[] }>(at ? null : "/api/agents");

  const agents = data?.agents ?? [];
  const maxDone = Math.max(1, ...agents.map((agent) => agent.done));
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return [...agents]
      .filter((agent) => agentMatchesSearch(agent.agentKey, q))
      .filter((agent) => product === "all" || groupAgentsByProduct([agent], (row) => row.agentKey)[0]?.product === product)
      .sort((a, b) => {
        if (sortBy === "wip") return b.wip - a.wip;
        if (sortBy === "thisWeek") return b.thisWeek - a.thisWeek;
        if (sortBy === "cycle") return (a.medianCycleMs ?? Number.MAX_SAFE_INTEGER) - (b.medianCycleMs ?? Number.MAX_SAFE_INTEGER);
        return b.done - a.done;
      });
  }, [agents, search, sortBy, product]);

  if (at) return <HistoricalAgents />;
  if (loading) return <PageSkeleton />;
  if (error || !data) return <Page title="Agents"><ErrorState message={error ?? "No data"} /></Page>;
  if (mode === "mobile") {
    return <MobileAgents agents={data.agents} top={<TimeTravelBar />} />;
  }

  const products = groupAgentsByProduct(agents, (agent) => agent.agentKey).map((group) => group.product);
  const grouped = groupAgentsByProduct(filtered, (agent) => agent.agentKey);
  const totalDone = agents.reduce((sum, a) => sum + a.done, 0);
  const totalWip = agents.reduce((sum, a) => sum + a.wip, 0);
  const totalPrsMerged = agents.reduce((sum, a) => sum + (a.prsMerged ?? 0), 0);

  return (
    <Page
      title="Agents"
      description="Throughput, active WIP, cycle time, and PR velocity across every attributed agent."
      actions={
        <Button size="sm" variant="outline" asChild>
          <Link to="/agents/compare">
            <GitCompareArrows className="size-3.5" />
            Compare agents
          </Link>
        </Button>
      }
    >
      <TimeTravelBar />
      {agents.length > 0 ? (
        <div className="bits-stagger grid grid-cols-2 gap-3 lg:grid-cols-4">
          <KpiCard compact label="Active agents" value={agents.length} icon={<Users className="size-4" />} tone="info" />
          <KpiCard compact label="Total completed" value={totalDone} icon={<CheckCircle2 className="size-4" />} tone="success" />
          <KpiCard compact label="In flight (WIP)" value={totalWip} icon={<Activity className="size-4" />} tone="warning" />
          <KpiCard compact label="PRs merged" value={totalPrsMerged} icon={<GitMerge className="size-4" />} />
        </div>
      ) : null}

      {data.bySource && data.bySource.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium tracking-wide uppercase text-muted-foreground">By source</span>
          {data.bySource.map((row) => (
            <span key={row.sourceKind} className="inline-flex items-center gap-1.5 rounded-full border bg-card px-2.5 py-1 text-xs">
              <SourceBadge kind={row.sourceKind} />
              <span className="font-medium tabular-nums">{row.done} done</span>
              <span className="text-muted-foreground tabular-nums">· {row.active} active</span>
            </span>
          ))}
        </div>
      ) : null}

      {agents.length > 0 ? (
        <ToolbarCard>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-48 flex-1 sm:max-w-72">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                className="pl-8"
                aria-label="Filter agents"
                placeholder="Filter by nickname, product or key…"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </div>
            <select
              aria-label="Filter by product"
              value={product}
              onChange={(event) => setProduct(event.target.value)}
            >
              <option value="all">All products</option>
              {products.map((name) => (
                <option key={name} value={name}>{name}</option>
              ))}
            </select>
            <select
              aria-label="Sort agents"
              className="sm:ml-auto"
              value={sortBy}
              onChange={(event) => setSortBy(event.target.value as "done" | "wip" | "thisWeek" | "cycle")}
            >
              <option value="done">Sort: Most done</option>
              <option value="thisWeek">Sort: This week</option>
              <option value="wip">Sort: Most WIP</option>
              <option value="cycle">Sort: Fastest cycle</option>
            </select>
          </div>
        </ToolbarCard>
      ) : null}

      {data.agents.length === 0 ? (
        <EmptyState title="No agent labels yet" description="Issues pick up an agent when Linear adds an agent:* label or a pickup comment." />
      ) : (
        <CollapsiblePanel
          label="Agent performance"
          className="surface-card overflow-hidden rounded-xl border bg-card"
        >
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Agent</TableHead>
                <TableHead className="text-right">Done</TableHead>
                <TableHead className="text-right">WIP</TableHead>
                <TableHead className="text-right">This week</TableHead>
                <TableHead className="text-right"><Hint label="Cycle" tip="Median time from the earliest pickup comment to done. Missing pickup is excluded." /></TableHead>
                <TableHead className="text-right"><Hint label="Lead" tip="Median time from creation to done. Deleted issues are excluded." /></TableHead>
                <TableHead className="text-right">PRs</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody className="bits-stagger">
              {grouped.flatMap((group) => [
                <TableRow key={`product-${group.product}`} className="bg-muted/40 hover:bg-muted/40">
                  <TableCell colSpan={7} className="py-1.5 text-xs font-semibold tracking-wide uppercase text-muted-foreground">
                    {group.product} · {group.agents.length} {group.agents.length === 1 ? "agent" : "agents"}
                  </TableCell>
                </TableRow>,
                ...group.agents.map((agent) => {
                const share = Math.max(4, Math.round((agent.done / maxDone) * 100));
                const weekDelta = delta(agent.thisWeek, agent.lastWeek);
                return (
                  <TableRow key={agent.agentKey} className="hover:bg-muted/40">
                    <TableCell>
                      <Link
                        to={withScope(`/agents/${encodeURIComponent(agent.agentKey)}`, params)}
                        className="group flex items-center gap-2.5 font-medium"
                      >
                        <AgentMark agentKey={agent.agentKey} />
                        <span className="group-hover:text-primary group-hover:underline">{agentLabel(agent.agentKey)}</span>
                      </Link>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      <div className="inline-flex items-center justify-end gap-2">
                        <span className="hidden h-1.5 w-16 overflow-hidden rounded-full bg-muted sm:inline-block">
                          <span
                            className="block h-full rounded-full transition-[width] duration-500 ease-out"
                            style={{ width: `${share}%`, background: agentColor(agent.agentKey) }}
                          />
                        </span>
                        <span className="font-medium">{agent.done}</span>
                      </div>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {agent.wip > 0 ? <Badge variant="secondary">{agent.wip}</Badge> : <span className="text-muted-foreground">0</span>}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      <span className="inline-flex items-center justify-end gap-1.5">
                        <span>{agent.thisWeek}</span>
                        <DeltaPill value={weekDelta} />
                      </span>
                    </TableCell>
                    <TableCell className="text-right text-muted-foreground tabular-nums">{formatDuration(agent.medianCycleMs)}</TableCell>
                    <TableCell className="text-right text-muted-foreground tabular-nums">{formatDuration(agent.medianLeadMs)}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      <span className="font-medium">{agent.prsMerged ?? 0}</span>
                      <span className="text-muted-foreground">/{agent.prsOpened ?? 0}</span>
                    </TableCell>
                  </TableRow>
                );
                }),
              ])}
            </TableBody>
          </Table>
        </CollapsiblePanel>
      )}
    </Page>
  );
}

function Hint({ label, tip }: { label: string; tip: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="cursor-help underline decoration-dotted underline-offset-2">{label}</span>
      </TooltipTrigger>
      <TooltipContent>{tip}</TooltipContent>
    </Tooltip>
  );
}
