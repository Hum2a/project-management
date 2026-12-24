import { Check, Copy, Play, Search, Send } from "@/components/animate-ui";
import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { toast } from "sonner";
import { AgentMark } from "@/components/agent-mark";
import { Page } from "@/components/page";
import { EmptyState, ErrorState, PageSkeleton } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { agentLabel } from "@/lib/agents";
import { agentOrAdminHeaders, api, useApi } from "@/lib/api";
import { formatWhenTime } from "@/lib/format";
import {
  filterSwarmOverview,
  filterSwarmProjects,
  filterSwarmQueue,
  isSwarmAgent,
  swarmAgentGroups,
  type SwarmAssignResult,
  type SwarmOverviewResponse,
  type SwarmProjectsResponse,
  type SwarmQueueFilter,
  type SwarmResponse,
  type SwarmTicket,
} from "@/lib/swarm";
import { cn } from "@/lib/utils";

/**
 * Swarm Launcher (PRJ-988): pick a project, pick any agent, copy the start
 * prompt. Fly-by-seat — no lanes, schedules or polling. Copying claims
 * nothing; the agent claims each ticket itself before working it.
 */

function TicketRow({
  ticket,
  rank,
  selected,
  onToggle,
}: {
  ticket: SwarmTicket;
  rank?: number;
  selected?: boolean;
  onToggle?: (ticket: SwarmTicket) => void;
}) {
  return (
    <li className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 py-2.5 first:pt-0 last:pb-0">
      {onToggle ? (
        <label className="flex min-h-11 min-w-11 shrink-0 cursor-pointer items-center justify-center">
          <input
            type="checkbox"
            aria-label={`Select ${ticket.key} ${ticket.title ?? "(untitled)"}`}
            checked={Boolean(selected)}
            onChange={() => onToggle(ticket)}
            className="size-5 accent-primary"
          />
        </label>
      ) : null}
      {rank != null ? (
        <span className="w-6 shrink-0 text-right text-xs font-medium text-muted-foreground tabular-nums">
          {rank}
        </span>
      ) : null}
      <Link to={ticket.href} className="flex min-w-48 flex-1 items-baseline gap-2 hover:underline">
        <span className="shrink-0 font-mono text-xs font-medium text-muted-foreground">{ticket.key}</span>
        <span className="min-w-0 truncate text-sm">{ticket.title ?? "(untitled)"}</span>
      </Link>
      <Badge variant={ticket.priority === 1 ? "destructive" : "secondary"}>{ticket.priorityLabel}</Badge>
      {ticket.unblocks > 0 ? <Badge className="tabular-nums">Unblocks {ticket.unblocks}</Badge> : null}
      {ticket.blocked ? <Badge variant="destructive">Blocked</Badge> : null}
      {ticket.stateName ? <Badge variant="outline">{ticket.stateName}</Badge> : null}
      {ticket.claimedBy ? (
        <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
          <AgentMark agentKey={ticket.claimedBy} className="size-4 text-[8px]" />
          Claimed by {agentLabel(ticket.claimedBy)}
        </span>
      ) : ticket.agentKey ? (
        <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
          <AgentMark agentKey={ticket.agentKey} className="size-4 text-[8px]" />
          {agentLabel(ticket.agentKey)}
        </span>
      ) : (
        <Badge variant="outline">Unassigned</Badge>
      )}
      {ticket.origin?.identifier ? (
        <span className="text-xs text-muted-foreground">origin {ticket.origin.identifier}</span>
      ) : null}
    </li>
  );
}

export function SwarmPage() {
  const [params, setParams] = useSearchParams();
  const [projectQuery, setProjectQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<string | null>(null);
  const [productFilter, setProductFilter] = useState<string | null>(null);
  const [showAllRows, setShowAllRows] = useState(false);
  const [copied, setCopied] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [queueFilter, setQueueFilter] = useState<SwarmQueueFilter>("all");
  const [assigning, setAssigning] = useState(false);
  const [lastUndo, setLastUndo] = useState<SwarmAssignResult["undo"] | null>(null);
  const projectParam = params.get("project");
  const agentParam = params.get("agent");
  const agent = isSwarmAgent(agentParam) ? (agentParam as string) : "muse";

  const projectsQuery = useApi<SwarmProjectsResponse>("/api/swarm/projects");
  const overviewQuery = useApi<SwarmOverviewResponse>("/api/swarm/overview");
  const overview = overviewQuery.data;
  const matrix = useMemo(
    () =>
      overview
        ? filterSwarmOverview(overview, {
            q: projectQuery,
            category: categoryFilter,
            agent: null,
            product: productFilter,
          })
        : null,
    [overview, projectQuery, categoryFilter, productFilter],
  );
  const overviewByProject = useMemo(
    () => new Map((overview?.projects ?? []).map((project) => [project.id, project])),
    [overview],
  );
  const overviewByAgent = useMemo(
    () => new Map((overview?.agents ?? []).map((entry) => [entry.key, entry])),
    [overview],
  );
  const productsPresent = useMemo(
    () =>
      [...new Set((overview?.agents ?? []).filter((entry) => entry.counts.assigned > 0).map((entry) => entry.product))].sort(),
    [overview],
  );
  const projects = useMemo(
    () => filterSwarmProjects(projectsQuery.data?.projects ?? [], projectQuery),
    [projectsQuery.data, projectQuery],
  );
  const selectedProject =
    projectsQuery.data?.projects.find(
      (project) => project.slug === projectParam || project.id === projectParam,
    ) ?? null;
  const swarmQuery = useApi<SwarmResponse>(
    selectedProject
      ? `/api/swarm?project=${encodeURIComponent(selectedProject.slug ?? selectedProject.id)}&agent=${encodeURIComponent(agent)}`
      : null,
    { keepPrevious: true },
  );
  const swarm = swarmQuery.data;
  const agentGroups = useMemo(() => swarmAgentGroups(), []);
  const visibleQueue = useMemo(
    () => (swarm ? filterSwarmQueue(swarm.queue, queueFilter, agent) : []),
    [swarm, queueFilter, agent],
  );
  const selectedTickets = useMemo(
    () => (swarm?.queue ?? []).filter((ticket) => selectedIds.includes(ticket.id)),
    [swarm, selectedIds],
  );

  const pick = (next: { project?: string; agent?: string }) => {
    const updated = new URLSearchParams(params);
    if (next.project) updated.set("project", next.project);
    if (next.agent) updated.set("agent", next.agent);
    setCopied(false);
    if (next.project && next.project !== projectParam) {
      setSelectedIds([]);
      setQueueFilter("all");
      setLastUndo(null);
    }
    setParams(updated, { replace: true });
  };

  const toggleTicket = (ticket: SwarmTicket) => {
    setSelectedIds((current) =>
      current.includes(ticket.id)
        ? current.filter((id) => id !== ticket.id)
        : [...current, ticket.id],
    );
  };

  // Bulk assign/unassign (PRJ-991): persisted server-side; the mutation
  // invalidates the API cache so swarm + overview refetch and the prompt
  // and counts update with the assigned-first section.
  async function runAssign(
    body: Record<string, unknown>,
    success: (result: SwarmAssignResult) => string,
  ) {
    setAssigning(true);
    try {
      const result = await api<SwarmAssignResult>("/api/swarm/assign", {
        method: "POST",
        headers: agentOrAdminHeaders(),
        body: JSON.stringify(body),
      });
      setSelectedIds([]);
      setCopied(false);
      setLastUndo(result.undo.assignments.length > 0 ? result.undo : null);
      toast.success(success(result), {
        action:
          result.undo.assignments.length > 0
            ? { label: "Undo", onClick: () => void undoAssign(result.undo) }
            : undefined,
      });
      return result;
    } catch (caught) {
      toast.error(
        caught instanceof Error ? caught.message : "Assignment failed — nothing was changed.",
      );
      return null;
    } finally {
      setAssigning(false);
    }
  }

  const assignSelected = (target: string | null) => {
    if (!swarm || selectedTickets.length === 0) return;
    void runAssign(
      {
        project: swarm.project.slug ?? swarm.project.id,
        agent: target,
        ticketIds: selectedTickets.map((ticket) => ticket.id),
      },
      (result) =>
        target
          ? `Assigned ${result.updated.length} ticket${result.updated.length === 1 ? "" : "s"} to ${agentLabel(target)} — the prompt now lists them first.`
          : `Unassigned ${result.updated.length} ticket${result.updated.length === 1 ? "" : "s"}.`,
    );
  };

  async function undoAssign(undo: SwarmAssignResult["undo"]) {
    const result = await runAssign({ ...undo }, () => "Assignment undone.");
    if (result) setLastUndo(null);
  }

  const copyPrompt = async () => {
    if (!swarm?.prompt) return;
    try {
      await navigator.clipboard.writeText(swarm.prompt);
      setCopied(true);
      toast.success(`Start prompt copied for ${agentLabel(agent)} — paste it into their session. Nothing is claimed yet.`);
    } catch {
      toast.error("Copy failed — your browser blocked clipboard access. Select the prompt text instead.");
    }
  };

  if (projectsQuery.loading && !projectsQuery.data) return <PageSkeleton />;
  if (projectsQuery.error && !projectsQuery.data) {
    return (
      <Page title="Swarm Launcher">
        <ErrorState message={projectsQuery.error} />
      </Page>
    );
  }

  return (
    <Page
      title="Swarm Launcher"
      description="Turn an agent on: pick a project, pick any agent, copy the start prompt. Any agent can take any ready ticket — no lanes, no schedules, no polling. Copying claims nothing."
      actions={
        <Button size="sm" variant="outline" asChild>
          <Link to="/desk">Your desk</Link>
        </Button>
      }
    >

      <Card>
        <CardHeader className="pb-2">
          <div className="flex flex-wrap items-center gap-2">
            <CardTitle role="heading" aria-level={2}>Who has tickets where</CardTitle>
            {overview ? (
              <Badge variant="outline" className="tabular-nums">
                {overview.totals.assigned} assigned · {overview.totals.claimed} claimed · {overview.totals.ready} ready
              </Badge>
            ) : null}
          </div>
          <CardDescription>
            Agent × project matrix over deduped open tickets — no guessing or searching. Tap a cell to open that
            project + agent queue. Cell = assigned, with claimed / ready / blocked under it.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {overview ? (
            <>
              <div className="flex flex-wrap items-center gap-1.5" aria-label="Filter by category">
                <button
                  type="button"
                  aria-pressed={categoryFilter === null}
                  onClick={() => setCategoryFilter(null)}
                  className={cn(
                    "min-h-11 rounded-full border px-3 text-sm font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    categoryFilter === null ? "border-primary bg-primary text-primary-foreground" : "hover:border-primary",
                  )}
                >
                  All categories
                </button>
                {overview.categories.map((category) => (
                  <button
                    key={category.id}
                    type="button"
                    aria-pressed={categoryFilter === category.slug}
                    onClick={() => setCategoryFilter(categoryFilter === category.slug ? null : category.slug)}
                    className={cn(
                      "min-h-11 rounded-full border px-3 text-sm font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      categoryFilter === category.slug
                        ? "border-primary bg-primary text-primary-foreground"
                        : "hover:border-primary",
                    )}
                  >
                    {category.name} <span className="tabular-nums opacity-70">{category.counts.assigned}</span>
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-1.5" aria-label="Filter by product">
                <button
                  type="button"
                  aria-pressed={productFilter === null}
                  onClick={() => setProductFilter(null)}
                  className={cn(
                    "min-h-11 rounded-full border px-3 text-sm font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    productFilter === null ? "border-primary bg-primary text-primary-foreground" : "hover:border-primary",
                  )}
                >
                  All products
                </button>
                {productsPresent.map((product) => (
                  <button
                    key={product}
                    type="button"
                    aria-pressed={productFilter === product}
                    onClick={() => setProductFilter(productFilter === product ? null : product)}
                    className={cn(
                      "min-h-11 rounded-full border px-3 text-sm font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      productFilter === product
                        ? "border-primary bg-primary text-primary-foreground"
                        : "hover:border-primary",
                    )}
                  >
                    {product}
                  </button>
                ))}
              </div>
              {matrix && matrix.rows.length > 0 && matrix.columns.length > 0 ? (
                <>
                  <div className="overflow-x-auto rounded-xl border">
                    <table className="w-full min-w-[640px] border-collapse text-sm">
                      <thead>
                        <tr className="border-b bg-muted/40">
                          <th scope="col" className="sticky left-0 z-10 min-w-44 bg-muted/40 p-2 text-left font-medium">
                            Project
                          </th>
                          {matrix.columns.map((column) => (
                            <th key={column.key} scope="col" className="min-w-24 p-2 text-center font-medium">
                              <span className="flex flex-col items-center gap-0.5">
                                <span className="inline-flex items-center gap-1">
                                  <AgentMark agentKey={column.key} className="size-4 text-[8px]" />
                                  {column.nickname}
                                </span>
                                <span className="text-[11px] font-normal text-muted-foreground">
                                  {column.product} · {column.visibleAssigned} assigned · {column.visibleClaimed} claimed
                                </span>
                              </span>
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {(showAllRows ? matrix.rows : matrix.rows.slice(0, 30)).map((row) => (
                          <tr key={row.project.id} className="border-b last:border-0">
                            <th scope="row" className="sticky left-0 z-10 bg-background p-2 text-left font-normal">
                              <button
                                type="button"
                                onClick={() => pick({ project: row.project.slug ?? row.project.id })}
                                className="flex min-h-11 flex-col justify-center text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                              >
                                <span className="font-medium">{row.project.name ?? row.project.slug ?? row.project.id}</span>
                                <span className="text-xs text-muted-foreground">
                                  {row.project.categories.map((category) => category.name).join(", ") || "Uncategorised"}
                                  {" · "}
                                  {row.project.counts.ready} ready
                                </span>
                              </button>
                            </th>
                            {matrix.columns.map((column) => {
                              const cell = row.cells.get(column.key);
                              return (
                                <td key={column.key} className="p-1 text-center">
                                  {cell ? (
                                    <button
                                      type="button"
                                      aria-label={`${column.displayName} on ${row.project.name ?? row.project.id}: ${cell.counts.assigned} assigned, ${cell.counts.claimed} claimed`}
                                      onClick={() =>
                                        pick({
                                          project: row.project.slug ?? row.project.id,
                                          ...(isSwarmAgent(column.key) ? { agent: column.key } : {}),
                                        })
                                      }
                                      className={cn(
                                        "flex min-h-11 w-full flex-col items-center justify-center rounded-lg px-1 py-1 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                                        cell.counts.claimed > 0 ? "bg-primary/10 hover:bg-primary/20" : "hover:bg-muted",
                                      )}
                                    >
                                      <span className="font-semibold tabular-nums">{cell.counts.assigned}</span>
                                      <span className="text-[11px] text-muted-foreground tabular-nums">
                                        {cell.counts.claimed} claimed · {cell.counts.ready} ready
                                        {cell.counts.blocked > 0 ? ` · ${cell.counts.blocked} blocked` : ""}
                                      </span>
                                    </button>
                                  ) : (
                                    <span className="text-muted-foreground" aria-hidden="true">–</span>
                                  )}
                                </td>
                                  );
                            })}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {matrix.rows.length > 30 ? (
                    <Button size="sm" variant="outline" className="min-h-11 self-start" onClick={() => setShowAllRows(!showAllRows)}>
                      {showAllRows ? "Show fewer projects" : `Show all ${matrix.rows.length} projects`}
                    </Button>
                  ) : null}
                </>
              ) : (
                <EmptyState
                  title="No assigned tickets in this view"
                  description="Clear the category/product/search filters to see every agent and project."
                />
              )}
            </>
          ) : overviewQuery.error ? (
            <ErrorState message={overviewQuery.error} />
          ) : (
            <p className="text-sm text-muted-foreground">Loading who has tickets where…</p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <div className="flex flex-wrap items-center gap-2">
            <CardTitle>1 · Pick a project</CardTitle>
            <Badge variant="outline" className="tabular-nums">
              {projects.length} project{projects.length === 1 ? "" : "s"}
            </Badge>
            {projectsQuery.data?.lastSyncAt ? (
              <span className="text-xs text-muted-foreground">
                last sync {formatWhenTime(projectsQuery.data.lastSyncAt)}
              </span>
            ) : null}
          </div>
          <CardDescription>Most ready work first. Ready = unblocked, open, unclaimed, deduped.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              aria-label="Search projects"
              placeholder="Search projects…"
              value={projectQuery}
              onChange={(event) => setProjectQuery(event.target.value)}
              className="min-h-11 pl-9"
            />
          </div>
          {projects.length === 0 ? (
            <EmptyState
              title="No projects match"
              description="Clear the search to see every project with its ready count."
            />
          ) : (
            <div className="bits-stagger grid max-h-96 grid-cols-1 gap-2 overflow-y-auto pr-1 sm:grid-cols-2 lg:grid-cols-3">
              {projects.map((project) => {
                const selected = selectedProject?.id === project.id;
                const detail = overviewByProject.get(project.id);
                return (
                  <div
                    key={project.id}
                    className={cn(
                      "flex min-w-0 flex-col gap-1 rounded-xl border p-3 text-left transition",
                      selected ? "border-primary bg-primary/5 ring-1 ring-primary" : "hover:border-primary/60",
                    )}
                  >
                    <button
                      type="button"
                      aria-pressed={selected}
                      onClick={() => pick({ project: project.slug ?? project.id })}
                      className="flex min-h-11 min-w-0 flex-col gap-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <span className="min-w-0 flex-1 truncate text-sm font-medium">
                          {project.name ?? project.slug ?? project.id}
                        </span>
                        <Badge variant={project.counts.ready > 0 ? "default" : "outline"} className="tabular-nums">
                          {project.counts.ready} ready
                        </Badge>
                      </span>
                      <span className="truncate text-xs text-muted-foreground">
                        {detail && detail.categories.length > 0
                          ? `${detail.categories.map((category) => category.name).join(", ")} · `
                          : ""}
                        {project.counts.blocked} blocked · {project.counts.inProgress + project.counts.inReview} claimed
                        {project.repo ? ` · ${project.repo}` : ""}
                        {project.archivedAt ? " · archived" : ""}
                      </span>
                    </button>
                    {detail && detail.agents.length > 0 ? (
                      <span className="flex flex-wrap gap-1">
                        {detail.agents.slice(0, 4).map((cell) => (
                          <button
                            key={cell.agentKey}
                            type="button"
                            aria-label={`Start ${agentLabel(cell.agentKey)} on ${project.name ?? project.id}: ${cell.counts.assigned} assigned, ${cell.counts.claimed} claimed`}
                            onClick={() =>
                              pick({
                                project: project.slug ?? project.id,
                                ...(isSwarmAgent(cell.agentKey) ? { agent: cell.agentKey } : {}),
                              })
                            }
                            className="inline-flex min-h-8 items-center gap-1 rounded-full border px-2 text-xs transition hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            <AgentMark agentKey={cell.agentKey} className="size-3.5 text-[7px]" />
                            {overviewByAgent.get(cell.agentKey)?.nickname ?? cell.agentKey}
                            <span className="tabular-nums text-muted-foreground">
                              {cell.counts.assigned} assigned
                              {cell.counts.claimed > 0 ? ` · ${cell.counts.claimed} claimed` : ""}
                            </span>
                          </button>
                        ))}
                        {detail.agents.length > 4 ? (
                          <span className="inline-flex min-h-8 items-center text-xs text-muted-foreground">
                            +{detail.agents.length - 4} more
                          </span>
                        ) : null}
                      </span>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle>2 · Pick any agent</CardTitle>
          <CardDescription>Specialists are malleable — whoever is free can take the queue.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {agentGroups.map((group) => (
            <div key={group.product} className="flex flex-wrap items-center gap-1.5">
              <span className="w-24 shrink-0 text-xs font-medium tracking-wide text-muted-foreground uppercase">
                {group.product}
              </span>
              {group.agents.map((identity) => (
                <button
                  key={identity.key}
                  type="button"
                  aria-pressed={agent === identity.key}
                  aria-label={`Start ${identity.displayName}`}
                  onClick={() => pick({ agent: identity.key })}
                  className={cn(
                    "inline-flex min-h-11 items-center gap-1.5 rounded-full border px-3 text-sm font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    agent === identity.key
                      ? "border-primary bg-primary text-primary-foreground"
                      : "hover:border-primary",
                  )}
                >
                  <AgentMark agentKey={identity.key} className="size-4 text-[8px]" />
                  {identity.nickname}
                  {overviewByAgent.get(identity.key) ? (
                    <span className="text-xs tabular-nums opacity-70">
                      {overviewByAgent.get(identity.key)?.counts.assigned} assigned ·{" "}
                      {overviewByAgent.get(identity.key)?.counts.claimed} claimed ·{" "}
                      {overviewByAgent.get(identity.key)?.projectCount} projects
                    </span>
                  ) : null}
                </button>
              ))}
            </div>
          ))}
        </CardContent>
      </Card>

      {!selectedProject ? (
        <EmptyState
          title="Pick a project to see its queue"
          description="The ready queue and the copyable start prompt for the picked agent appear here."
        />
      ) : swarmQuery.loading && !swarm ? (
        <PageSkeleton />
      ) : swarmQuery.error && !swarm ? (
        <ErrorState message={swarmQuery.error} />
      ) : swarm ? (
        <>
          <Card>
            <CardHeader className="pb-2">
              <div className="flex flex-wrap items-center gap-2">
                <Play className="size-4 text-primary" />
                <CardTitle>
                  3 · {swarm.project.name ?? swarm.project.slug ?? swarm.project.id} queue for {agentLabel(agent)}
                </CardTitle>
                <Badge className="tabular-nums">{swarm.counts.ready} ready</Badge>
                <Badge variant="outline" className="tabular-nums">
                  {swarm.counts.unassignedReady} unassigned ready
                </Badge>
                <Badge variant="outline" className="tabular-nums">{swarm.counts.blocked} blocked</Badge>
                <Badge variant="outline" className="tabular-nums">
                  {swarm.counts.inProgress + swarm.counts.inReview} claimed
                </Badge>
                <Badge variant="outline" className="tabular-nums">{swarm.counts.backlog} backlog</Badge>
              </div>
              <CardDescription>
                Root-blockers first, then priority, then oldest. Origin copies are deduped (PRJ copy wins).
                Tick tickets to assign them to {agentLabel(agent)} — assigned tickets lead the start prompt.
                {swarm.truncated ? ` Showing the first ${swarm.queue.length}.` : ""}
                {swarm.fetchTruncated ? " Counts are a floor — this project has more open tickets than one read returns." : ""}
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              {swarm.restriction.restricted && swarm.restriction.agentAllowed === false ? (
                <p className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm" role="alert">
                  Write restriction: only {swarm.restriction.allowedAgents.join(", ")} (plus you) may write to this
                  project, and {agentLabel(agent)} is not on the list. The prompt says so — pick another agent or lift
                  the restriction first.
                </p>
              ) : null}
              {swarm.queue.length === 0 ? (
                <EmptyState
                  title="Nothing ready here"
                  description="No unblocked, unclaimed tickets on this project right now. Blocked and claimed work is counted above."
                />
              ) : (
                <>
                  <div className="flex flex-wrap items-center gap-1.5" aria-label="Filter queue by assignment">
                    {(
                      [
                        ["all", `All ${swarm.queue.length}`],
                        ["unassigned", `Unassigned ${filterSwarmQueue(swarm.queue, "unassigned", agent).length}`],
                        ["mine", `Assigned to ${agentLabel(agent)} ${filterSwarmQueue(swarm.queue, "mine", agent).length}`],
                        ["others", `Assigned to others ${filterSwarmQueue(swarm.queue, "others", agent).length}`],
                      ] as [SwarmQueueFilter, string][]
                    ).map(([value, label]) => (
                      <button
                        key={value}
                        type="button"
                        aria-pressed={queueFilter === value}
                        onClick={() => setQueueFilter(value)}
                        className={cn(
                          "min-h-11 rounded-full border px-3 text-sm font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                          queueFilter === value
                            ? "border-primary bg-primary text-primary-foreground"
                            : "hover:border-primary",
                        )}
                      >
                        {label}
                      </button>
                    ))}
                    <span className="ml-auto flex flex-wrap gap-1.5">
                      <Button
                        size="sm"
                        variant="outline"
                        className="min-h-11"
                        onClick={() =>
                          setSelectedIds((current) => [
                            ...new Set([...current, ...visibleQueue.map((ticket) => ticket.id)]),
                          ])
                        }
                      >
                        Select all visible
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="min-h-11"
                        disabled={selectedTickets.length === 0}
                        onClick={() => setSelectedIds([])}
                      >
                        Clear selection
                      </Button>
                    </span>
                  </div>
                  {visibleQueue.length === 0 ? (
                    <EmptyState
                      title="No tickets in this filter"
                      description="Try All or Unassigned to see the ready queue."
                    />
                  ) : (
                    <ol className="flex flex-col divide-y divide-border/70">
                      {visibleQueue.map((ticket) => (
                        <TicketRow
                          key={ticket.id}
                          ticket={ticket}
                          rank={swarm.queue.indexOf(ticket) + 1}
                          selected={selectedIds.includes(ticket.id)}
                          onToggle={toggleTicket}
                        />
                      ))}
                    </ol>
                  )}
                  {selectedTickets.length > 0 ? (
                    <div
                      className="sticky bottom-4 z-20 flex flex-wrap items-center gap-2 rounded-xl border bg-background/95 p-3 shadow-lg backdrop-blur"
                      aria-label="Assignment actions"
                    >
                      <span className="text-sm font-medium tabular-nums">
                        {selectedTickets.length} selected
                      </span>
                      <Button
                        className="min-h-11 flex-1 sm:flex-none"
                        disabled={assigning}
                        onClick={() => assignSelected(agent)}
                      >
                        Assign {selectedTickets.length} to {agentLabel(agent)}
                      </Button>
                      <Button
                        variant="outline"
                        className="min-h-11 flex-1 sm:flex-none"
                        disabled={assigning}
                        onClick={() => assignSelected(null)}
                      >
                        Unassign {selectedTickets.length}
                      </Button>
                      <Button
                        variant="ghost"
                        className="min-h-11"
                        disabled={assigning}
                        onClick={() => setSelectedIds([])}
                      >
                        Clear
                      </Button>
                    </div>
                  ) : null}
                  {lastUndo ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm text-muted-foreground">
                        Assignment saved — counts and prompt updated.
                      </span>
                      <Button
                        size="sm"
                        variant="outline"
                        className="min-h-11"
                        disabled={assigning}
                        onClick={() => void undoAssign(lastUndo)}
                      >
                        Undo assignment
                      </Button>
                    </div>
                  ) : null}
                </>
              )}
              {swarm.claimed.length > 0 ? (
                <div className="flex flex-col gap-1">
                  <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
                    Already claimed — not in the queue
                  </h3>
                  <ul className="flex flex-col divide-y divide-border/70">
                    {swarm.claimed.map((ticket) => (
                      <TicketRow key={ticket.id} ticket={ticket} />
                    ))}
                  </ul>
                </div>
              ) : null}
            </CardContent>
          </Card>

          <Card className="border-primary/30 shadow-sm">
            <CardHeader className="pb-2">
              <div className="flex flex-wrap items-center gap-2">
                <Send className="size-4 text-primary" />
                <CardTitle>Start prompt for {agentLabel(agent)}</CardTitle>
                <Button size="sm" className="ml-auto min-h-11" onClick={() => void copyPrompt()} disabled={!swarm.prompt}>
                  {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
                  {copied ? "Copied" : "Copy start prompt"}
                </Button>
              </div>
              <CardDescription>
                Paste it into {agentLabel(agent)}&rsquo;s session and they start on the queue. Copying claims
                nothing — they claim each ticket first and re-verify it live.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Textarea
                aria-label={`Start prompt for ${agentLabel(agent)}`}
                readOnly
                value={swarm.prompt ?? ""}
                rows={16}
                className="font-mono text-xs leading-5"
                onFocus={(event) => event.currentTarget.select()}
              />
            </CardContent>
          </Card>
        </>
      ) : null}
    </Page>
  );
}
