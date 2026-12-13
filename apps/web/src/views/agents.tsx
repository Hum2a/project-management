import { Link, useSearchParams } from "react-router";
import { HistoricalAgents } from "@/components/historical";
import { TimeTravelBar } from "@/components/time-travel-bar";
import { MobileAgents } from "@/components/mobile/agents";
import { AgentMark } from "@/components/agent-mark";
import { useLayoutMode } from "@/hooks/use-layout";
import { Page } from "@/components/page";
import { EmptyState, ErrorState, PageSkeleton } from "@/components/states";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { agentLabel } from "@/lib/agents";
import { useSourcedApi } from "@/lib/api";
import { withScope } from "@/lib/scope";
import { delta, formatDuration } from "@/lib/format";
import type { AgentRow } from "@/lib/types";

export function AgentsPage() {
  const [params] = useSearchParams();
  const at = params.get("at");
  const mode = useLayoutMode();
  const { data, error, loading } = useSourcedApi<{ agents: AgentRow[]; bySource?: { sourceKind: string; done: number; active: number }[] }>(at ? null : "/api/agents");
  if (at) return <HistoricalAgents />;
  if (loading) return <PageSkeleton />;
  if (error || !data) return <Page title="Agents"><ErrorState message={error ?? "No data"} /></Page>;
  if (mode === "mobile") {
    return (
      <div>
        <div className="px-4 pt-3"><TimeTravelBar /></div>
        <MobileAgents agents={data.agents} />
      </div>
    );
  }
  return (
    <Page title="Agents" description="Work attributed from the agent label group, with the older agent:* labels as a fallback. Mirror duplicates are left out of the counts.">
      <TimeTravelBar />
      {data.bySource && data.bySource.length > 0 ? (
        <p className="text-sm text-muted-foreground">
          {data.bySource.map((row) => `${row.sourceKind}: ${row.done} done`).join(" · ")}
        </p>
      ) : null}
      {data.agents.length === 0 ? (
        <EmptyState title="No agent labels yet" description="Issues pick up an agent when Linear adds an agent:* label or a pickup comment." />
      ) : (
        <div className="overflow-hidden rounded-xl border">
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
            <TableBody>
              {data.agents.map((agent) => (
                <TableRow key={agent.agentKey}>
                  <TableCell>
                    <Link to={withScope(`/agents/${encodeURIComponent(agent.agentKey)}`, params)} className="flex items-center gap-2 font-medium hover:underline">
                      <AgentMark agentKey={agent.agentKey} />
                      {agentLabel(agent.agentKey)}
                    </Link>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{agent.done}</TableCell>
                  <TableCell className="text-right tabular-nums">{agent.wip}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {agent.thisWeek}
                    <span className="ml-1 text-muted-foreground">{delta(agent.thisWeek, agent.lastWeek)}</span>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{formatDuration(agent.medianCycleMs)}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatDuration(agent.medianLeadMs)}</TableCell>
                  <TableCell className="text-right tabular-nums">{agent.prsMerged ?? 0}/{agent.prsOpened ?? 0}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </Page>
  );
}

function Hint({ label, tip }: { label: string; tip: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="cursor-help underline decoration-dotted">{label}</span>
      </TooltipTrigger>
      <TooltipContent>{tip}</TooltipContent>
    </Tooltip>
  );
}
