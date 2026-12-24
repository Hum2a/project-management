import { useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { priorityLabel } from "@pm/core";
import { Activity, CircleCheckBig, Layers } from "@/components/animate-ui";
import { AgentMark } from "@/components/agent-mark";
import { SourceBadge } from "@/components/source-badge";
import { KpiCard } from "@/components/ui-kit";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { agentColor, agentLabel } from "@/lib/agents";
import type { IssueStatsResponse, MetaResponse } from "@/lib/types";
import { cn } from "@/lib/utils";
import { Ban } from "lucide-react";

const STATUS_LIMIT = 8;
const AGENT_LIMIT = 6;
const PROJECT_LIMIT = 5;

function filterHref(params: URLSearchParams, updates: Record<string, string | null>) {
  const next = new URLSearchParams(params);
  for (const [key, value] of Object.entries(updates)) {
    if (!value || value === "all") next.delete(key);
    else next.set(key, value);
  }
  next.delete("page");
  const query = next.toString();
  return `/issues${query ? `?${query}` : ""}`;
}

function isActive(params: URLSearchParams, key: string, value: string) {
  return params.get(key) === value;
}

function stateColor(name: string, type: string | null | undefined) {
  const kind = (type ?? "").toLowerCase();
  if (kind === "completed") return "var(--status-success)";
  if (kind === "canceled") return "var(--status-danger)";
  if (kind === "started") return /review/i.test(name) ? "var(--status-warning)" : "var(--status-info)";
  return "var(--muted-foreground)";
}

function priorityColor(key: string) {
  if (key === "1") return "var(--status-danger)";
  if (key === "2") return "var(--status-warning)";
  if (key === "3") return "var(--status-info)";
  return "var(--muted-foreground)";
}

function Chip({
  href,
  active = false,
  children,
  title,
  ariaLabel,
}: {
  href: string;
  active?: boolean;
  children: ReactNode;
  title?: string;
  ariaLabel?: string;
}) {
  return (
    <Link
      to={href}
      title={title}
      aria-label={ariaLabel}
      aria-current={active ? "true" : undefined}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-2 py-1 text-xs transition-all hover:bg-accent/60",
        active ? "border-primary/60 bg-primary/10 text-foreground" : "bg-muted/35 text-muted-foreground hover:text-foreground",
      )}
    >
      {children}
    </Link>
  );
}

function Label({ children }: { children: ReactNode }) {
  return <span className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{children}</span>;
}

export function IssueInsights({
  stats,
  params,
  states = [],
  compact = false,
}: {
  stats: IssueStatsResponse;
  params: URLSearchParams;
  states?: MetaResponse["states"];
  compact?: boolean;
}) {
  const [showAllStates, setShowAllStates] = useState(false);
  const [showAllAgents, setShowAllAgents] = useState(false);

  const {
    total,
    open,
    done,
    blocked,
    archived,
    deleted,
    inProgress,
    inReview,
    canceled,
    stale,
    completionRate,
    stateRows,
    stateTypeByName,
    statusTotal,
    agents,
    agentMaxOpen,
    unassignedOpen,
    priorities,
    projects,
    sources,
    urgent,
  } = useMemo(() => {
    const total = stats.total ?? 0;
    const open = stats.open ?? 0;
    const done = stats.done ?? 0;
    const blocked = stats.blocked ?? 0;
    const archived = stats.archived ?? 0;
    const stale = stats.stale ?? 0;
    const inProgress = stats.inProgress ?? 0;
    const inReview = stats.inReview ?? 0;
    const stateTypeByName = new Map(
      states
        .filter((state): state is { name: string; type: string | null } => Boolean(state.name))
        .map((state) => [state.name.toLowerCase(), state.type]),
    );
    const stateRows = [...stats.byState]
      .filter((row) => row.count > 0)
      .map((row) => ({ name: row.key ?? "Unknown", count: row.count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
    const statusTotal = stateRows.reduce((sum, row) => sum + row.count, 0) || 1;
    const agents = [...(stats.byAgent ?? [])]
      .filter((agent) => agent.key)
      .sort((a, b) => b.open - a.open || b.done - a.done || a.key.localeCompare(b.key));
    const agentMaxOpen = Math.max(1, ...agents.map((agent) => agent.open));
    const unassignedOpen = Math.max(0, open - agents.reduce((sum, agent) => sum + agent.open, 0));
    const priorities = [...(stats.byPriority ?? [])]
      .filter((row) => row.count > 0)
      .sort((a, b) => Number(a.key ?? 0) - Number(b.key ?? 0));
    const projects = [...(stats.byProject ?? [])].filter((project) => project.open > 0 || project.done > 0);
    const sources = [...stats.bySource].filter((row) => row.key && row.count > 0).sort((a, b) => b.count - a.count);
    const urgent = priorities.find((row) => row.key === "1")?.count ?? 0;
    return {
      total,
      open,
      done,
      blocked,
      archived,
      deleted: stats.deleted ?? 0,
      inProgress,
      inReview,
      canceled: stats.canceled ?? 0,
      stale,
      completionRate: total > 0 ? Math.round((done / total) * 100) : 0,
      stateRows,
      stateTypeByName,
      statusTotal,
      agents,
      agentMaxOpen,
      unassignedOpen,
      priorities,
      projects,
      sources,
      urgent,
    };
  }, [stats, states]);

  const visibleStates = showAllStates ? stateRows : stateRows.slice(0, STATUS_LIMIT);
  const visibleAgents = showAllAgents ? agents : agents.slice(0, AGENT_LIMIT);
  const visibleProjects = projects.slice(0, PROJECT_LIMIT);
  const blockedTone = blocked > 0 ? "danger" : stale > 0 ? "warning" : "neutral";

  return (
    <section aria-label="Issue insights" className="flex flex-col" style={{ gap: "var(--layout-gap)" }}>
      <div className={cn("bits-stagger grid grid-cols-2", compact ? "gap-3" : "gap-4 sm:grid-cols-2 xl:grid-cols-4")}>
        <KpiCard
          label={compact ? "Issues" : "Total issues"}
          value={total}
          hint={
            compact
              ? `${open.toLocaleString()} open`
              : `${open.toLocaleString()} open · ${archived.toLocaleString()} archived${deleted > 0 ? ` · ${deleted.toLocaleString()} deleted` : ""}`
          }
          icon={<Layers className="size-4" />}
          tone="info"
          href="/issues"
        />
        <KpiCard
          label="Done"
          value={done}
          hint={
            compact
              ? `${completionRate}% complete`
              : `${completionRate}% complete${canceled > 0 ? ` · ${canceled.toLocaleString()} canceled` : ""}`
          }
          icon={<CircleCheckBig className="size-4" />}
          tone="success"
          href="/issues?state=completed"
        />
        <KpiCard
          label="In flight"
          value={inProgress + inReview}
          hint={
            compact
              ? `${inProgress.toLocaleString()} working · ${inReview.toLocaleString()} review`
              : `${inProgress.toLocaleString()} in progress · ${inReview.toLocaleString()} in review`
          }
          icon={<Activity className="size-4" />}
          tone="warning"
          href="/issues?state=started"
        />
        <KpiCard
          label="Blocked"
          value={blocked}
          hint={`${stale.toLocaleString()} stale${urgent > 0 ? ` · ${urgent.toLocaleString()} urgent` : ""}`}
          icon={<Ban className="size-4" />}
          tone={blockedTone}
          href="/issues?blocked=1"
        />
      </div>

      <div className={cn("bits-stagger grid grid-cols-1", compact ? "gap-3" : "gap-4 lg:grid-cols-2")}>
        <Card collapseKey="issue-insights-status" collapseLabel="Status breakdown" defaultOpen={!compact} className="h-full">
          <CardHeader>
            <CardTitle>Status breakdown</CardTitle>
            <CardDescription>Every non-deleted issue by workflow state. Select a state to filter the list.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {stateRows.length === 0 ? (
              <p className="text-sm text-muted-foreground">No states synced yet.</p>
            ) : (
              <div className="bits-stagger flex flex-col gap-1.5">
                {visibleStates.map((row) => {
                  const type = stateTypeByName.get(row.name.toLowerCase());
                  const color = stateColor(row.name, type);
                  const share = Math.round((row.count / statusTotal) * 100);
                  const active = isActive(params, "state", row.name);
                  return (
                    <Link
                      key={row.name}
                      to={filterHref(params, { state: active ? null : row.name })}
                      data-motion-card=""
                      aria-label={`${row.name}: ${row.count.toLocaleString()} issues, ${share}%`}
                      aria-current={active ? "true" : undefined}
                      className={cn(
                        "group flex flex-col gap-1.5 rounded-lg border px-3 py-2 transition-all hover:bg-accent/40",
                        active ? "border-primary/60 bg-primary/5" : "border-border/60 bg-card",
                      )}
                    >
                      <div className="flex items-center justify-between gap-3">
                        <span className="flex min-w-0 items-center gap-2 text-sm font-medium">
                          <span className="size-2 shrink-0 rounded-full" style={{ background: color }} aria-hidden="true" />
                          <span className="truncate">{row.name}</span>
                        </span>
                        <span className="flex shrink-0 items-baseline gap-1.5 tabular-nums">
                          <span className="text-sm font-semibold">{row.count.toLocaleString()}</span>
                          <span className="w-9 text-right text-xs text-muted-foreground">{share}%</span>
                        </span>
                      </div>
                      <div className="h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                        <div
                          className="h-full rounded-full transition-[width] duration-700"
                          style={{ width: `${share}%`, background: color }}
                        />
                      </div>
                    </Link>
                  );
                })}
              </div>
            )}
            {stateRows.length > STATUS_LIMIT ? (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="self-start"
                onClick={() => setShowAllStates((value) => !value)}
              >
                {showAllStates ? "Show fewer states" : `Show all ${stateRows.length} states`}
              </Button>
            ) : null}

            <div className="flex flex-col gap-2.5 border-t border-border/60 pt-3">
              {priorities.length > 0 ? (
                <div className="flex flex-wrap items-center gap-2">
                  <Label>Open priority</Label>
                  {priorities.map((row) => {
                    const key = row.key ?? "0";
                    const active = isActive(params, "priority", key);
                    return (
                      <Chip
                        key={key}
                        href={filterHref(params, { priority: active ? null : key })}
                        active={active}
                        ariaLabel={`${priorityLabel(Number(key))} priority: ${row.count} open issues`}
                      >
                        <span
                          className="size-1.5 rounded-full"
                          style={{ background: priorityColor(key) }}
                          aria-hidden="true"
                        />
                        <span className="font-medium text-foreground">{priorityLabel(Number(key))}</span>
                        <span className="tabular-nums">{row.count}</span>
                      </Chip>
                    );
                  })}
                </div>
              ) : null}
              {sources.length > 0 ? (
                <div className="flex flex-wrap items-center gap-2">
                  <Label>Sources</Label>
                  {sources.map((row) => {
                    const key = row.key ?? "linear";
                    const active = isActive(params, "source", key);
                    return (
                      <Chip
                        key={key}
                        href={filterHref(params, { source: active ? null : key })}
                        active={active}
                        title={`${row.count} issues from ${key}`}
                        ariaLabel={`${key}: ${row.count} issues`}
                      >
                        <SourceBadge kind={key} />
                        <span className="font-medium text-foreground tabular-nums">{row.count}</span>
                      </Chip>
                    );
                  })}
                </div>
              ) : null}
            </div>
          </CardContent>
        </Card>

        <Card collapseKey="issue-insights-agents" collapseLabel="Agent workload" defaultOpen={!compact} className="h-full">
          <CardHeader>
            <CardTitle>Agent workload</CardTitle>
            <CardDescription>Open work and completed volume per agent. Select an agent to filter the list.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {agents.length === 0 ? (
              <p className="text-sm text-muted-foreground">No assigned issues yet.</p>
            ) : (
              <div className="bits-stagger flex flex-col gap-1.5">
                {visibleAgents.map((agent) => {
                  const active = isActive(params, "agent", agent.key);
                  const share = Math.round((agent.open / agentMaxOpen) * 100);
                  return (
                    <Link
                      key={agent.key}
                      to={filterHref(params, { agent: active ? null : agent.key })}
                      data-motion-card=""
                      aria-label={`${agentLabel(agent.key)}: ${agent.open.toLocaleString()} open, ${agent.done.toLocaleString()} done, ${agent.inProgress.toLocaleString()} in progress, ${agent.inReview.toLocaleString()} in review`}
                      aria-current={active ? "true" : undefined}
                      className={cn(
                        "group flex flex-col gap-1.5 rounded-lg border px-3 py-2 transition-all hover:bg-accent/40",
                        active ? "border-primary/60 bg-primary/5" : "border-border/60 bg-card",
                      )}
                    >
                      <div className="flex items-center gap-2.5">
                        <AgentMark agentKey={agent.key} className="size-6 text-[9px]" />
                        <span className="min-w-0 flex-1 truncate text-sm font-medium">{agentLabel(agent.key)}</span>
                        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                          {agent.open.toLocaleString()} open
                        </span>
                        <span className="shrink-0 text-sm font-semibold tabular-nums">
                          {agent.done.toLocaleString()} done
                        </span>
                      </div>
                      <div className="h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                        <div
                          className="h-full rounded-full transition-[width] duration-700"
                          style={{ width: `${share}%`, background: agentColor(agent.key) }}
                        />
                      </div>
                      <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted-foreground tabular-nums">
                        <span>{agent.inProgress.toLocaleString()} in progress</span>
                        <span>{agent.inReview.toLocaleString()} in review</span>
                        {agent.blocked > 0 ? (
                          <span className="text-[var(--status-danger)]">{agent.blocked.toLocaleString()} blocked</span>
                        ) : null}
                      </div>
                    </Link>
                  );
                })}
              </div>
            )}
            {agents.length > AGENT_LIMIT ? (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="self-start"
                onClick={() => setShowAllAgents((value) => !value)}
              >
                {showAllAgents ? "Show fewer agents" : `Show all ${agents.length} agents`}
              </Button>
            ) : null}

            <div className="flex flex-col gap-2.5 border-t border-border/60 pt-3">
              {visibleProjects.length > 0 ? (
                <div className="flex flex-wrap items-center gap-2">
                  <Label>Projects</Label>
                  {visibleProjects.map((project) => {
                    const href = project.key
                      ? filterHref(params, {
                          project: params.get("project") === project.key ? null : project.key,
                        })
                      : filterHref(params, { noproject: params.get("noproject") === "1" ? null : "1" });
                    const active = project.key
                      ? params.get("project") === project.key
                      : params.get("noproject") === "1";
                    return (
                      <Chip
                        key={project.key || "no-project"}
                        href={href}
                        active={active}
                        title={`${project.open} open · ${project.done} done · ${project.total} total`}
                        ariaLabel={`${project.name}: ${project.open.toLocaleString()} open, ${project.done.toLocaleString()} done`}
                      >
                        <span className="max-w-36 truncate font-medium text-foreground">{project.name}</span>
                        <span className="tabular-nums">{project.open.toLocaleString()} open</span>
                      </Chip>
                    );
                  })}
                </div>
              ) : null}
              {unassignedOpen > 0 ? (
                <p className="text-xs text-muted-foreground">
                  <span className="font-medium text-foreground tabular-nums">{unassignedOpen.toLocaleString()}</span> open{" "}
                  {unassignedOpen === 1 ? "issue has" : "issues have"} no agent assigned.
                </p>
              ) : null}
            </div>
          </CardContent>
        </Card>
      </div>
    </section>
  );
}
