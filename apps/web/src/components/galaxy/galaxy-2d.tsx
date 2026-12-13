import { useMemo } from "react";
import { useNavigate } from "react-router";
import type { AgentRow, ProjectRow } from "@/lib/types";
import { agentColor, agentLabel } from "@/lib/agents";

export function Galaxy2D({ agents, projects }: { agents: AgentRow[]; projects: ProjectRow[] }) {
  const navigate = useNavigate();
  const nodes = useMemo(() => {
    const agentNodes = agents.map((agent, index) => ({
      id: agent.agentKey,
      kind: "agent" as const,
      label: agentLabel(agent.agentKey),
      weight: agent.done,
      x: 20 + (index % 4) * 22,
      y: 20 + Math.floor(index / 4) * 28,
    }));
    const projectNodes = projects.slice(0, 8).map((project, index) => ({
      id: project.id,
      kind: "project" as const,
      label: project.name ?? "Project",
      weight: project.completedCount,
      x: 55 + (index % 3) * 15,
      y: 65 + Math.floor(index / 3) * 18,
    }));
    return [...agentNodes, ...projectNodes];
  }, [agents, projects]);

  return (
    <div className="relative aspect-[16/10] w-full overflow-hidden rounded-xl border bg-gradient-to-b from-background to-muted/40">
      <svg viewBox="0 0 100 100" className="h-full w-full" role="img" aria-label="Agent and project graph">
        {agents.flatMap((agent, agentIndex) =>
          projects.slice(0, 3).map((project, projectIndex) => (
            <line
              key={`${agent.agentKey}-${project.id}`}
              x1={20 + (agentIndex % 4) * 22}
              y1={20 + Math.floor(agentIndex / 4) * 28}
              x2={55 + (projectIndex % 3) * 15}
              y2={65 + Math.floor(projectIndex / 3) * 18}
              stroke="var(--border)"
              strokeWidth={0.3}
              opacity={0.6}
            />
          )),
        )}
        {nodes.map((node) => {
          const radius = Math.min(6, 2 + Math.sqrt(node.weight));
          const fill = node.kind === "agent" ? agentColor(node.id) : "var(--chart-3)";
          return (
            <g
              key={`${node.kind}-${node.id}`}
              className="cursor-pointer"
              onClick={() =>
                node.kind === "agent"
                  ? navigate(`/agents/${encodeURIComponent(node.id.replace(/^agent:/, ""))}`)
                  : navigate(`/projects/${node.id}`)
              }
            >
              <circle cx={node.x} cy={node.y} r={radius} fill={fill} />
              <text x={node.x} y={node.y + radius + 4} textAnchor="middle" fontSize="3.2" fill="var(--foreground)">
                {node.label.slice(0, 12)}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}