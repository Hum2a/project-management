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
import { useApi } from "@/lib/api";
import { formatWhenTime } from "@/lib/format";
import {
  filterSwarmProjects,
  isSwarmAgent,
  swarmAgentGroups,
  type SwarmProjectsResponse,
  type SwarmResponse,
  type SwarmTicket,
} from "@/lib/swarm";
import { cn } from "@/lib/utils";

/**
 * Swarm Launcher (PRJ-988): pick a project, pick any agent, copy the start
 * prompt. Fly-by-seat — no lanes, schedules or polling. Copying claims
 * nothing; the agent claims each ticket itself before working it.
 */

function TicketRow({ ticket, rank }: { ticket: SwarmTicket; rank?: number }) {
  return (
    <li className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 py-2.5 first:pt-0 last:pb-0">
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
      ) : null}
      {ticket.origin?.identifier ? (
        <span className="text-xs text-muted-foreground">origin {ticket.origin.identifier}</span>
      ) : null}
    </li>
  );
}

export function SwarmPage() {
  const [params, setParams] = useSearchParams();
  const [projectQuery, setProjectQuery] = useState("");
  const [copied, setCopied] = useState(false);
  const projectParam = params.get("project");
  const agentParam = params.get("agent");
  const agent = isSwarmAgent(agentParam) ? (agentParam as string) : "muse";

  const projectsQuery = useApi<SwarmProjectsResponse>("/api/swarm/projects");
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

  const pick = (next: { project?: string; agent?: string }) => {
    const updated = new URLSearchParams(params);
    if (next.project) updated.set("project", next.project);
    if (next.agent) updated.set("agent", next.agent);
    setCopied(false);
    setParams(updated, { replace: true });
  };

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
            <div className="grid max-h-96 grid-cols-1 gap-2 overflow-y-auto pr-1 sm:grid-cols-2 lg:grid-cols-3">
              {projects.map((project) => {
                const selected = selectedProject?.id === project.id;
                return (
                  <button
                    key={project.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => pick({ project: project.slug ?? project.id })}
                    className={cn(
                      "flex min-h-11 min-w-0 flex-col gap-1 rounded-xl border p-3 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      selected ? "border-primary bg-primary/5 ring-1 ring-primary" : "hover:border-primary/60",
                    )}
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
                      {project.counts.blocked} blocked · {project.counts.inProgress + project.counts.inReview} claimed
                      {project.repo ? ` · ${project.repo}` : ""}
                      {project.archivedAt ? " · archived" : ""}
                    </span>
                  </button>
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
                <Badge variant="outline" className="tabular-nums">{swarm.counts.blocked} blocked</Badge>
                <Badge variant="outline" className="tabular-nums">
                  {swarm.counts.inProgress + swarm.counts.inReview} claimed
                </Badge>
                <Badge variant="outline" className="tabular-nums">{swarm.counts.backlog} backlog</Badge>
              </div>
              <CardDescription>
                Root-blockers first, then priority, then oldest. Origin copies are deduped (PRJ copy wins).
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
                <ol className="flex flex-col divide-y divide-border/70">
                  {swarm.queue.map((ticket, index) => (
                    <TicketRow key={ticket.id} ticket={ticket} rank={index + 1} />
                  ))}
                </ol>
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
