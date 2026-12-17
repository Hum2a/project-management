import type { ReactNode } from "react";
import { Link } from "react-router";
import { AgentMark } from "@/components/agent-mark";
import { MobileFrame } from "@/components/mobile-frame";
import { agentLabel, groupAgentsByProduct } from "@/lib/agents";
import { delta, formatDuration } from "@/lib/format";
import type { AgentRow } from "@/lib/types";

export function MobileAgents({ agents, top }: { agents: AgentRow[]; top?: ReactNode }) {
  return (
    <MobileFrame title="Agents" description="Attributed from the agent label group.">
      {top ? <div className="mb-3">{top}</div> : null}
      <div className="flex flex-col gap-3">
        {groupAgentsByProduct(agents, (agent) => agent.agentKey).flatMap((group) => [
          <h2 key={`product-${group.product}`} className="pt-2 text-xs font-semibold tracking-wide uppercase text-muted-foreground">
            {group.product}
          </h2>,
          ...group.agents.map((agent) => (
          <Link
            key={agent.agentKey}
            to={`/agents/${encodeURIComponent(agent.agentKey)}`}
            className="flex min-w-0 flex-col gap-3 rounded-2xl border p-4"
          >
            <span className="flex items-center gap-3">
              <AgentMark agentKey={agent.agentKey} className="size-11 text-sm" />
              <span className="text-lg font-semibold">{agentLabel(agent.agentKey)}</span>
            </span>
            <span className="grid grid-cols-2 gap-2 text-sm">
              <Metric label="Done" value={String(agent.done)} />
              <Metric label="In flight" value={String(agent.wip)} />
              <Metric label="This week" value={`${agent.thisWeek} ${delta(agent.thisWeek, agent.lastWeek)}`} />
              <Metric label="Cycle" value={formatDuration(agent.medianCycleMs)} />
            </span>
          </Link>
          )),
        ])}
      </div>
    </MobileFrame>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <span className="flex min-h-11 flex-col justify-center rounded-lg bg-muted/60 px-2">
      <span className="text-[11px] text-muted-foreground">{label}</span>
      <span className="tabular-nums">{value}</span>
    </span>
  );
}
