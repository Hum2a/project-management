import { agentColor, agentInitials, agentLabel } from "@/lib/agents";
import { cn } from "@/lib/utils";

export function AgentMark({ agentKey, className }: { agentKey: string | null | undefined; className?: string }) {
  return (
    <span
      className={cn("inline-flex size-6 shrink-0 items-center justify-center rounded-md text-[10px] font-semibold text-zinc-950", className)}
      style={{ background: agentColor(agentKey) }}
      title={agentLabel(agentKey)}
      aria-label={agentLabel(agentKey)}
    >
      {agentInitials(agentKey)}
    </span>
  );
}
