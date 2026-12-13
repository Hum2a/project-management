import { Link } from "react-router";
import { AgentMark } from "@/components/agent-mark";
import { Page } from "@/components/page";
import { EmptyState, ErrorState, PageSkeleton } from "@/components/states";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { agentLabel } from "@/lib/agents";
import { useApi } from "@/lib/api";
import { delta, formatDuration } from "@/lib/format";
import type { AgentRow } from "@/lib/types";

export function AgentsPage() {
  const { data, error, loading } = useApi<{ agents: AgentRow[] }>("/api/agents");
  if (loading) return <PageSkeleton />;
  if (error || !data) return <Page title="Agents"><ErrorState message={error ?? "No data"} /></Page>;
  return (
    <Page title="Agents" description="Work attributed from the agent label group, with the older agent:* labels as a fallback.">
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
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.agents.map((agent) => (
                <TableRow key={agent.agentKey}>
                  <TableCell>
                    <Link to={`/agents/${encodeURIComponent(agent.agentKey)}`} className="flex items-center gap-2 font-medium hover:underline">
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
