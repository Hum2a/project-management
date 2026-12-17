import { Pin, PinOff } from "@/components/animate-ui";
import { useMemo, useState } from "react";
import { Link } from "react-router";
import type { RootBlocker } from "@pm/core";
import { ArrowUpRight, GitBranch } from "lucide-react";
import { AgentMark } from "@/components/agent-mark";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { agentColor, agentLabel } from "@/lib/agents";
import { buildBlockerGraphLayout, collectChainIds, type GraphNode } from "@/lib/blocker-graph-layout";
import { cn } from "@/lib/utils";

function truncate(text: string | null | undefined, max: number): string {
  if (!text) return "Untitled ticket";
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function statusText(node: GraphNode): string {
  return node.ticket.status.name ?? node.ticket.status.type ?? "Open";
}

function TicketActionLink({ node }: { node: GraphNode }) {
  if (node.ticket.url) {
    return (
      <Button size="xs" variant="outline" asChild>
        <a href={node.ticket.url} target="_blank" rel="noreferrer">
          Open ticket
          <ArrowUpRight className="size-3" />
        </a>
      </Button>
    );
  }
  return (
    <Button size="xs" variant="outline" asChild>
      <Link to={`/issues/${encodeURIComponent(node.ticket.identifier)}`}>
        Open ticket
        <ArrowUpRight className="size-3" />
      </Link>
    </Button>
  );
}

export function BlockerGraph({
  roots,
  compact = false,
  maxRoots = 20,
}: {
  roots: RootBlocker[];
  compact?: boolean;
  maxRoots?: number;
}) {
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [pinnedId, setPinnedId] = useState<string | null>(null);

  const layout = useMemo(() => buildBlockerGraphLayout(roots, maxRoots), [roots, maxRoots]);
  const activeId = pinnedId ?? hoveredId;
  const activeChain = useMemo(() => collectChainIds(layout, activeId), [layout, activeId]);
  const activeNode = activeId ? layout.nodeMap.get(activeId) ?? null : null;

  if (layout.nodes.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed bg-muted/20 px-6 py-10 text-center">
        <GitBranch className="size-5 text-muted-foreground" />
        <p className="text-sm font-medium">No active blocker chains</p>
        <p className="max-w-sm text-xs text-muted-foreground">
          Every open ticket in the current filter is clear to move forward.
        </p>
      </div>
    );
  }

  const hiddenRoots = Math.max(0, roots.length - maxRoots);

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2.5 rounded-full bg-[var(--status-warning)]" />
            Root blocker ({layout.nodes.filter((n) => n.isRoot).length})
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2.5 rounded-full bg-muted-foreground/50" />
            Blocked downstream ({layout.nodes.filter((n) => !n.isRoot).length})
          </span>
          <span>Hover or click any card to trace its chain</span>
        </div>
        {pinnedId ? (
          <Button size="xs" variant="ghost" onClick={() => setPinnedId(null)}>
            <PinOff className="size-3" />
            Clear pin ({pinnedId})
          </Button>
        ) : null}
      </div>

      <div
        className={cn(
          "surface-card relative w-full overflow-x-auto overflow-y-auto rounded-xl border bg-card/70",
          compact ? "max-h-[420px]" : "max-h-[680px]",
        )}
      >
        <svg
          width={layout.width}
          height={layout.height}
          viewBox={`0 0 ${layout.width} ${layout.height}`}
          role="img"
          aria-label={`Blocker dependency graph with ${layout.nodes.length} tickets and ${layout.edges.length} dependency edges`}
          className="block select-none"
        >
          <defs>
            <marker
              id="blocker-arrow"
              viewBox="0 0 10 10"
              refX="8.5"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto-start-reverse"
            >
              <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="currentColor" />
            </marker>
          </defs>

          {/* Column headers */}
          {layout.columns.map((col) => (
            <g key={col.depth} transform={`translate(${col.x}, 18)`}>
              <text
                x={0}
                y={0}
                className="fill-muted-foreground text-[11px] font-semibold tracking-wider uppercase"
              >
                {col.label} ({col.count})
              </text>
            </g>
          ))}

          {/* Edges */}
          <g>
            {layout.edges.map((edge) => {
              const inChain =
                activeChain.size === 0 || (activeChain.has(edge.from) && activeChain.has(edge.to));
              const emphasized = activeChain.size > 0 && inChain;
              return (
                <path
                  key={edge.id}
                  d={edge.path}
                  fill="none"
                  markerEnd="url(#blocker-arrow)"
                  strokeDasharray={edge.cycle ? "5 4" : undefined}
                  className={cn(
                    "transition-opacity duration-150",
                    edge.cycle
                      ? "text-[var(--status-danger)]"
                      : emphasized
                        ? "text-primary"
                        : "text-border",
                  )}
                  stroke="currentColor"
                  strokeWidth={emphasized ? 2.25 : 1.5}
                  opacity={inChain ? (emphasized ? 0.95 : 0.8) : 0.16}
                />
              );
            })}
          </g>

          {/* Nodes */}
          <g>
            {layout.nodes.map((node) => {
              const inChain = activeChain.size === 0 || activeChain.has(node.id);
              const isSelected = activeId === node.id;
              const accent = agentColor(node.ticket.agent);
              const badgeText = node.isRoot
                ? `Unblocks ${node.unblocks}`
                : node.cycle
                  ? "Cycle"
                  : statusText(node);

              return (
                <g
                  key={node.id}
                  transform={`translate(${node.x}, ${node.y})`}
                  tabIndex={0}
                  role="button"
                  aria-pressed={pinnedId === node.id}
                  aria-label={`${node.ticket.identifier} ${node.ticket.title ?? ""} owned by ${agentLabel(node.ticket.agent)}`}
                  className="cursor-pointer outline-none transition-opacity duration-150 focus-visible:outline-none"
                  opacity={inChain ? 1 : 0.24}
                  onMouseEnter={() => setHoveredId(node.id)}
                  onMouseLeave={() => setHoveredId((prev) => (prev === node.id ? null : prev))}
                  onFocus={() => setHoveredId(node.id)}
                  onBlur={() => setHoveredId((prev) => (prev === node.id ? null : prev))}
                  onClick={() => setPinnedId((prev) => (prev === node.id ? null : node.id))}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      setPinnedId((prev) => (prev === node.id ? null : node.id));
                    }
                  }}
                >
                  <rect
                    width={node.width}
                    height={node.height}
                    rx={12}
                    ry={12}
                    className={cn(
                      "fill-card transition-colors",
                      isSelected
                        ? "stroke-primary"
                        : node.isRoot
                          ? "stroke-[var(--status-warning)]"
                          : "stroke-border",
                    )}
                    strokeWidth={isSelected ? 2 : node.isRoot ? 1.5 : 1}
                  />
                  {/* Agent color stripe */}
                  <rect x={0} y={0} width={5} height={node.height} rx={2.5} fill={accent} />

                  {/* Top row: identifier + impact/status pill */}
                  <text
                    x={14}
                    y={22}
                    className="fill-foreground font-mono text-[12px] font-semibold"
                  >
                    {node.ticket.identifier}
                  </text>
                  <text
                    x={node.width - 12}
                    y={22}
                    textAnchor="end"
                    className={cn(
                      "text-[10px] font-medium",
                      node.cycle
                        ? "fill-[var(--status-danger)]"
                        : node.isRoot
                          ? "fill-[var(--status-warning)]"
                          : "fill-muted-foreground",
                    )}
                  >
                    {truncate(badgeText, 18)}
                  </text>

                  {/* Title */}
                  <text x={14} y={44} className="fill-foreground text-[12px] font-medium">
                    {truncate(node.ticket.title, 30)}
                  </text>

                  {/* Footer: agent + hops */}
                  <circle cx={19} cy={60} r={4} fill={accent} />
                  <text x={28} y={64} className="fill-muted-foreground text-[11px]">
                    {truncate(agentLabel(node.ticket.agent), 18)}
                  </text>
                  <text
                    x={node.width - 12}
                    y={64}
                    textAnchor="end"
                    className="fill-muted-foreground font-mono text-[10px]"
                  >
                    {node.downstream.length > 0 ? `→ ${node.downstream.length}` : "leaf"}
                  </text>
                </g>
              );
            })}
          </g>
        </svg>
      </div>

      {/* Live chain inspector bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-muted/25 px-3.5 py-2.5 text-xs">
        {activeNode ? (
          <>
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <AgentMark agentKey={activeNode.ticket.agent} className="size-5 text-[9px]" />
              <span className="font-mono font-semibold text-foreground">{activeNode.ticket.identifier}</span>
              <span className="min-w-0 truncate text-foreground">
                {activeNode.ticket.title ?? "Untitled"}
              </span>
              <Badge variant="outline">{statusText(activeNode)}</Badge>
              <span className="text-muted-foreground tabular-nums">
                {activeNode.upstream.length} upstream · {activeNode.downstream.length} direct downstream
                {activeNode.isRoot ? ` · unblocks ${activeNode.unblocks} total` : ""}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <Button
                size="xs"
                variant="ghost"
                onClick={() => setPinnedId((prev) => (prev === activeNode.id ? null : activeNode.id))}
              >
                {pinnedId === activeNode.id ? <PinOff className="size-3" /> : <Pin className="size-3" />}
                {pinnedId === activeNode.id ? "Unpin" : "Pin chain"}
              </Button>
              <TicketActionLink node={activeNode} />
            </div>
          </>
        ) : (
          <p className="text-muted-foreground">
            {layout.nodes.length} tickets across {layout.columns.length} dependency{" "}
            {layout.columns.length === 1 ? "layer" : "layers"} · {layout.edges.length} links.
            {hiddenRoots > 0 ? ` Showing top ${maxRoots} root blockers (${hiddenRoots} more in List view).` : ""}
          </p>
        )}
      </div>
    </div>
  );
}
