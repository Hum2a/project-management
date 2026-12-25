import { Bell, CircleCheckBig as CheckCircle2, Gauge, Layers, MessageSquare, Pause, Play, RefreshCw } from "@/components/animate-ui";
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import { isBoardAgent, type RootBlocker } from "@pm/core";
import { AlertOctagon, ArrowUpRight, GitBranch, GitPullRequest, Maximize2, Minimize2, ShieldAlert } from "lucide-react";
import { AgentMark } from "@/components/agent-mark";
import { BlockerGraph } from "@/components/blocker-graph";
import { Page } from "@/components/page";
import { issueHref } from "@/components/source-badge";
import { ErrorState, PageSkeleton } from "@/components/states";
import { KpiCard, StatusDot, ToolbarCard, type StatusTone } from "@/components/ui-kit";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { agentLabel } from "@/lib/agents";
import { normalizeTicketRef } from "@/lib/qol";
import { useApi } from "@/lib/api";
import { formatWhenTime } from "@/lib/format";
import { useRefresh } from "@/lib/refresh";
import { cn } from "@/lib/utils";

interface StatsOverview {
  generatedAt: string;
  issues: { total: number; open: number; done: number; blocked: number };
  tickets: { total: number; blocked: number; overdue: number; stale: number };
  board: { total: number; live: number };
  pings: { total: number; unread: number };
  projects: { total: number; active: number };
  lastSyncAt: string | null;
}

interface AgentStatRow {
  agent: string;
  open: number;
  inReview: number;
  blocked: number;
  done: number;
  doneLast7d: number;
}

interface StatsAgentsResponse {
  agents: AgentStatRow[];
}

interface BlockersResponse {
  totals: { blocked: number; blocking: number };
  paths: { roots: RootBlocker[] };
}

interface CiReport {
  repos: {
    repo: string;
    ref: string | null;
    sha: string | null;
    conclusion: string;
    recordedAt: string | null;
  }[];
}

interface PullRow {
  id: string;
  displayId: string | null;
  title: string | null;
  stateName: string | null;
  draft: boolean | null;
  agentKey: string | null;
  projectName: string | null;
  createdAt: string | null;
  mergedAt: string | null;
  repo: string | null;
  url: string | null;
  ciStatus: string | null;
  headBranch: string | null;
}

interface PullsResponse {
  pulls: PullRow[];
}

interface BoardPost {
  id: string;
  author: string;
  kind: string;
  title: string;
  body: string;
  links: string[];
  createdAt: string;
}

interface BoardResponse {
  posts: BoardPost[];
}

interface PingRow {
  id: string;
  from: string;
  to: string;
  kind: string;
  priority: string;
  message: string;
  ticket: string | null;
  createdAt: string;
  read: boolean;
}

interface PingDialogResponse {
  messages: (PingRow & { type: "ping" | "log" })[];
}

interface LinearCapacity {
  active: number;
  cap: number;
  remaining: number;
  percentUsed: number;
  level: string;
}

type FleetFilter = "all" | "active" | "blocking" | "blocked";
type RefreshIntervalSec = 0 | 60 | 300;

interface CommsItem {
  id: string;
  channel: "board" | "ping";
  createdAt: string;
  actor: string;
  target: string | null;
  kind: string;
  priority?: string;
  unread?: boolean;
  headline: string;
  ticket: string | null;
}

function isPassing(conclusion: string): boolean {
  return conclusion === "success" || conclusion === "passed";
}

function capacityTone(level: string | undefined): StatusTone {
  if (level === "critical" || level === "over") return "danger";
  if (level === "warning" || level === "high") return "warning";
  return "success";
}

export function OpsPage() {
  const { refresh, refreshing } = useRefresh();
  const [intervalSec, setIntervalSec] = useState<RefreshIntervalSec>(60);
  const [secondsLeft, setSecondsLeft] = useState<number>(60);
  const [wallMode, setWallMode] = useState(false);
  const [fleetFilter, setFleetFilter] = useState<FleetFilter>("all");

  const stats = useApi<StatsOverview>("/api/stats");
  const agents = useApi<StatsAgentsResponse>("/api/stats/agents");
  const blockers = useApi<BlockersResponse>("/api/blockers");
  const ci = useApi<CiReport>("/api/ci");
  const pulls = useApi<PullsResponse>("/api/pulls?state=open");
  const board = useApi<BoardResponse>("/api/board?limit=8");
  const pings = useApi<PingDialogResponse>("/api/dialog?channel=ping&limit=8");
  const capacity = useApi<LinearCapacity>("/api/linear/capacity");

  useEffect(() => {
    if (intervalSec === 0) return;
    setSecondsLeft(intervalSec);
    const id = window.setInterval(() => {
      // Each refresh is eight API reads; a hidden tab waits until it is shown.
      if (document.hidden) return;
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          refresh();
          return intervalSec;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [intervalSec, refresh]);

  function handleManualRefresh() {
    refresh();
    if (intervalSec > 0) setSecondsLeft(intervalSec);
  }

  function toggleWallMode() {
    const next = !wallMode;
    setWallMode(next);
    try {
      if (next && document.fullscreenEnabled && !document.fullscreenElement) {
        void document.documentElement.requestFullscreen?.().catch(() => undefined);
      } else if (!next && document.fullscreenElement) {
        void document.exitFullscreen?.().catch(() => undefined);
      }
    } catch {
      // Wall mode still toggles compact high-density layout even without fullscreen permission
    }
  }

  const blockerImpactByAgent = useMemo(() => {
    const map = new Map<string, { roots: number; unblocks: number }>();
    for (const root of blockers.data?.paths.roots ?? []) {
      const key = (root.ticket.agent ?? "unassigned").replace(/^agent:/, "").toLowerCase();
      const current = map.get(key) ?? { roots: 0, unblocks: 0 };
      current.roots += 1;
      current.unblocks += root.unblocks;
      map.set(key, current);
    }
    return map;
  }, [blockers.data]);

  const fleet = useMemo(() => {
    const rows = (agents.data?.agents ?? []).map((row) => {
      const normalized = row.agent.replace(/^agent:/, "").toLowerCase();
      const impact = blockerImpactByAgent.get(normalized) ?? { roots: 0, unblocks: 0 };
      return {
        ...row,
        normalized,
        rootsOwned: impact.roots,
        unblocksTotal: impact.unblocks,
      };
    });

    rows.sort((a, b) => {
      if (b.unblocksTotal !== a.unblocksTotal) return b.unblocksTotal - a.unblocksTotal;
      if (b.open !== a.open) return b.open - a.open;
      return b.doneLast7d - a.doneLast7d;
    });

    return rows;
  }, [agents.data, blockerImpactByAgent]);

  const visibleFleet = useMemo(() => {
    return fleet.filter((row) => {
      if (fleetFilter === "active") return row.open > 0 || row.inReview > 0;
      if (fleetFilter === "blocking") return row.rootsOwned > 0;
      if (fleetFilter === "blocked") return row.blocked > 0;
      return true;
    });
  }, [fleet, fleetFilter]);

  const comms = useMemo<CommsItem[]>(() => {
    const items: CommsItem[] = [];
    for (const post of board.data?.posts ?? []) {
      items.push({
        id: `board:${post.id}`,
        channel: "board",
        createdAt: post.createdAt,
        actor: post.author,
        target: null,
        kind: post.kind,
        headline: post.title,
        ticket: post.links[0] ?? null,
      });
    }
    for (const ping of pings.data?.messages ?? []) {
      if (ping.type !== "ping") continue;
      items.push({
        id: `ping:${ping.id}`,
        channel: "ping",
        createdAt: ping.createdAt,
        actor: ping.from,
        target: ping.to,
        kind: ping.kind,
        priority: ping.priority,
        unread: !ping.read,
        headline: ping.message,
        ticket: ping.ticket,
      });
    }
    items.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    return items.slice(0, 10);
  }, [board.data, pings.data]);

  const initialLoading =
    (stats.loading && !stats.data) ||
    (agents.loading && !agents.data) ||
    (blockers.loading && !blockers.data);

  if (initialLoading) return <PageSkeleton />;
  if (stats.error && !stats.data && agents.error && !agents.data) {
    return (
      <Page title="Mission control">
        <ErrorState message={stats.error ?? agents.error ?? "Unable to load Mission Control"} />
      </Page>
    );
  }

  const repos = [...(ci.data?.repos ?? [])].sort((a, b) => {
    const aPass = isPassing(a.conclusion) ? 1 : 0;
    const bPass = isPassing(b.conclusion) ? 1 : 0;
    if (aPass !== bPass) return aPass - bPass;
    return a.repo.localeCompare(b.repo);
  });
  const passingRepos = repos.filter((row) => isPassing(row.conclusion)).length;
  const failingRepos = repos.length - passingRepos;
  const openPulls = pulls.data?.pulls ?? [];
  const draftPulls = openPulls.filter((pull) => pull.draft).length;
  const roots = blockers.data?.paths.roots ?? [];
  const unreadPings = stats.data?.pings.unread ?? 0;

  return (
    <Page
      title="Mission control"
      description="Live operational wall across fleet workload, blocker chains, repository CI, open PRs, and agent comms."
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" onClick={handleManualRefresh} disabled={refreshing}>
            <RefreshCw className={cn("size-3.5", refreshing && "animate-spin")} />
            Refresh
          </Button>
          <Button size="sm" variant={wallMode ? "default" : "outline"} onClick={toggleWallMode}>
            {wallMode ? <Minimize2 className="size-3.5" /> : <Maximize2 className="size-3.5" />}
            {wallMode ? "Exit wall" : "Wall mode"}
          </Button>
        </div>
      }
    >
      {/* Live telemetry bar */}
      <ToolbarCard>
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-2.5 text-xs">
            <StatusDot tone={intervalSec > 0 ? "success" : "neutral"} pulse={intervalSec > 0} />
            <span className="font-medium text-foreground">
              {intervalSec > 0 ? `Live telemetry · refreshing in ${secondsLeft}s` : "Auto-refresh paused"}
            </span>
            <span className="text-muted-foreground">
              Last sync {formatWhenTime(stats.data?.lastSyncAt)}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Auto-refresh interval">
            {([60, 300, 0] as RefreshIntervalSec[]).map((sec) => (
              <Button
                key={sec}
                size="xs"
                variant={intervalSec === sec ? "secondary" : "ghost"}
                onClick={() => setIntervalSec(sec)}
                aria-pressed={intervalSec === sec}
              >
                {sec === 0 ? <Pause className="size-3" /> : <Play className="size-3" />}
                {sec === 0 ? "Paused" : `${sec / 60}m`}
              </Button>
            ))}
          </div>
        </div>
      </ToolbarCard>

      {/* Workspace pulse strip */}
      <div className={cn("grid grid-cols-2 gap-3", wallMode ? "lg:grid-cols-5" : "md:grid-cols-3 lg:grid-cols-5")}>
        <KpiCard
          compact
          label="Open issues"
          value={stats.data?.issues.open ?? 0}
          hint={`${stats.data?.issues.done ?? 0} done · ${stats.data?.issues.blocked ?? 0} blocked`}
          icon={<Layers className="size-4" />}
          tone="info"
          href="/issues"
        />
        <KpiCard
          compact
          label="Root blockers"
          value={roots.length}
          hint={`${blockers.data?.totals.blocked ?? 0} waiting · ${blockers.data?.totals.blocking ?? 0} blocking`}
          icon={<AlertOctagon className="size-4" />}
          tone={roots.length > 0 ? "warning" : "success"}
          href="/blockers?view=graph"
        />
        <KpiCard
          compact
          label="Open PRs"
          value={openPulls.length}
          hint={`${draftPulls} draft · ${stats.data?.projects.active ?? 0} active projects`}
          icon={<GitPullRequest className="size-4" />}
          tone={openPulls.length > 0 ? "info" : "neutral"}
          href="/pulls?state=open"
        />
        <KpiCard
          compact
          label="Repo CI"
          value={repos.length > 0 ? `${passingRepos}/${repos.length}` : "—"}
          hint={failingRepos > 0 ? `${failingRepos} failing or other` : "All tracked repos green"}
          icon={failingRepos > 0 ? <ShieldAlert className="size-4" /> : <CheckCircle2 className="size-4" />}
          tone={failingRepos > 0 ? "danger" : "success"}
          href="/ci"
        />
        <KpiCard
          compact
          label="Linear capacity"
          value={capacity.data ? `${Math.round(capacity.data.percentUsed)}%` : "—"}
          hint={capacity.data ? `${capacity.data.active}/${capacity.data.cap} active` : "Checking workspace"}
          icon={<Gauge className="size-4" />}
          tone={capacityTone(capacity.data?.level)}
          href="/sync"
          className="col-span-2 md:col-span-1"
        />
      </div>

      {/* Live Fleet Readiness Grid */}
      <Card>
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle>Fleet readiness</CardTitle>
            <CardDescription>
              Live workload, review queues, 7-day completions, and blocker leverage per agent.
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter fleet">
            {(
              [
                ["all", `All (${fleet.length})`],
                ["active", "Active WIP"],
                ["blocking", "Blocking others"],
                ["blocked", "Blocked"],
              ] as const
            ).map(([value, label]) => (
              <Button
                key={value}
                size="xs"
                variant={fleetFilter === value ? "secondary" : "ghost"}
                onClick={() => setFleetFilter(value)}
                aria-pressed={fleetFilter === value}
              >
                {label}
              </Button>
            ))}
          </div>
        </CardHeader>
        <CardContent>
          {visibleFleet.length === 0 ? (
            <p className="text-sm text-muted-foreground">No agents match this filter.</p>
          ) : (
            <div
              className={cn(
                "grid grid-cols-1 gap-3 sm:grid-cols-2",
                wallMode ? "xl:grid-cols-4" : "lg:grid-cols-3",
              )}
            >
              {visibleFleet.map((member) => {
                const denom = Math.max(1, member.open + member.doneLast7d);
                const completionPct = Math.min(100, Math.round((member.doneLast7d / denom) * 100));
                const agentRouteKey = encodeURIComponent(member.agent);
                return (
                  <div
                    key={member.agent}
                    className={cn(
                      "flex min-w-0 flex-col gap-3 rounded-xl border bg-muted/15 p-3.5 transition-colors hover:bg-muted/30",
                      member.rootsOwned > 0 && "border-l-2 border-l-[var(--status-warning)]",
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <Link
                        to={`/agents/${agentRouteKey}`}
                        className="flex min-w-0 items-center gap-2 font-medium hover:text-primary hover:underline"
                      >
                        <AgentMark agentKey={member.agent} className="size-6 text-[10px]" />
                        <span className="truncate">{agentLabel(member.agent)}</span>
                      </Link>
                      {member.rootsOwned > 0 ? (
                        <Badge variant="outline" className="shrink-0 border-[var(--status-warning)] text-[var(--status-warning)] tabular-nums">
                          Unblocks {member.unblocksTotal}
                        </Badge>
                      ) : member.blocked > 0 ? (
                        <Badge variant="destructive" className="shrink-0 tabular-nums">
                          {member.blocked} blocked
                        </Badge>
                      ) : (
                        <Badge variant="secondary" className="shrink-0">
                          Clear
                        </Badge>
                      )}
                    </div>

                    <div className="grid grid-cols-4 gap-1.5 text-center">
                      <div className="rounded-lg bg-background/70 px-1.5 py-1">
                        <div className="text-sm font-semibold tabular-nums">{member.open}</div>
                        <div className="text-[10px] text-muted-foreground">Open</div>
                      </div>
                      <div className="rounded-lg bg-background/70 px-1.5 py-1">
                        <div className="text-sm font-semibold tabular-nums">{member.inReview}</div>
                        <div className="text-[10px] text-muted-foreground">Review</div>
                      </div>
                      <div className="rounded-lg bg-background/70 px-1.5 py-1">
                        <div className="text-sm font-semibold tabular-nums">{member.blocked}</div>
                        <div className="text-[10px] text-muted-foreground">Blocked</div>
                      </div>
                      <div className="rounded-lg bg-background/70 px-1.5 py-1">
                        <div className="text-sm font-semibold tabular-nums">{member.doneLast7d}</div>
                        <div className="text-[10px] text-muted-foreground">7d done</div>
                      </div>
                    </div>

                    <div className="flex flex-col gap-1">
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                        <div
                          className="h-full rounded-full bg-[var(--status-success)] transition-all"
                          style={{ width: `${completionPct}%` }}
                        />
                      </div>
                      <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                        <span className="tabular-nums">{member.done} all-time done</span>
                        <div className="flex items-center gap-2">
                          {isBoardAgent(member.normalized) ? (
                            <Link
                              to={`/board?agent=${encodeURIComponent(member.normalized)}`}
                              className="hover:text-foreground hover:underline"
                            >
                              Inbox
                            </Link>
                          ) : null}
                          <Link
                            to={`/agents/${agentRouteKey}`}
                            className="inline-flex items-center gap-0.5 hover:text-foreground hover:underline"
                          >
                            Profile
                            <ArrowUpRight className="size-3" />
                          </Link>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Interactive Blocker Impact Graph */}
      <Card>
        <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2">
              <GitBranch className="size-4 text-muted-foreground" />
              Blocker impact graph
            </CardTitle>
            <CardDescription>
              Highest-leverage root blockers and the downstream work waiting on them.
            </CardDescription>
          </div>
          <Button size="xs" variant="outline" asChild>
            <Link to="/blockers?view=graph">
              Full graph
              <ArrowUpRight className="size-3" />
            </Link>
          </Button>
        </CardHeader>
        <CardContent>
          <BlockerGraph roots={roots} compact maxRoots={10} />
        </CardContent>
      </Card>

      {/* Dual Ops Deck: CI + Open PRs | Live Comms Stream */}
      <div className="bits-stagger grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-4">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between gap-2">
              <div>
                <CardTitle>Repository CI</CardTitle>
                <CardDescription>Latest workflow conclusion per repo, failing first.</CardDescription>
              </div>
              <Button size="xs" variant="ghost" asChild>
                <Link to="/ci">All CI</Link>
              </Button>
            </CardHeader>
            <CardContent className="flex flex-col divide-y">
              {repos.length === 0 ? (
                <p className="text-sm text-muted-foreground">No CI runs recorded yet.</p>
              ) : (
                repos.slice(0, 8).map((row) => (
                  <div key={row.repo} className="flex items-center justify-between gap-2 py-2 first:pt-0 last:pb-0">
                    <div className="flex min-w-0 items-center gap-2">
                      <StatusDot tone={isPassing(row.conclusion) ? "success" : "danger"} />
                      <span className="truncate text-sm font-medium">{row.repo}</span>
                      {row.ref ? (
                        <span className="hidden rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground sm:inline">
                          {row.ref}
                        </span>
                      ) : null}
                    </div>
                    <Badge variant={isPassing(row.conclusion) ? "secondary" : "destructive"} className="shrink-0">
                      {row.conclusion}
                    </Badge>
                  </div>
                ))
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between gap-2">
              <div>
                <CardTitle>Open pull requests</CardTitle>
                <CardDescription>Active PRs waiting on review or merge.</CardDescription>
              </div>
              <Button size="xs" variant="ghost" asChild>
                <Link to="/pulls?state=open">All PRs</Link>
              </Button>
            </CardHeader>
            <CardContent className="flex flex-col divide-y">
              {openPulls.length === 0 ? (
                <p className="text-sm text-muted-foreground">No open pull requests right now.</p>
              ) : (
                openPulls.slice(0, 6).map((pull) => (
                  <div key={pull.id} className="flex flex-col gap-1 py-2.5 first:pt-0 last:pb-0">
                    <div className="flex items-center justify-between gap-2">
                      <Link
                        to={issueHref(pull)}
                        className="min-w-0 truncate text-sm font-medium hover:text-primary hover:underline"
                      >
                        <span className="mr-1.5 font-mono text-xs text-muted-foreground">{pull.displayId}</span>
                        {pull.title}
                      </Link>
                      <Badge variant={pull.draft ? "outline" : "secondary"} className="shrink-0">
                        {pull.draft ? "Draft" : pull.ciStatus ?? "Open"}
                      </Badge>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                      <span>{pull.agentKey ? agentLabel(pull.agentKey) : "Unassigned"}</span>
                      {pull.repo ? <span>· {pull.repo}</span> : null}
                      {pull.headBranch ? (
                        <span className="truncate font-mono text-[11px]">· {pull.headBranch}</span>
                      ) : null}
                    </div>
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </div>

        <Card className="min-w-0">
          <CardHeader className="flex flex-row items-center justify-between gap-2">
            <div>
              <CardTitle className="flex items-center gap-2">
                Live comms stream
                {unreadPings > 0 ? <Badge className="tabular-nums">{unreadPings} unread</Badge> : null}
              </CardTitle>
              <CardDescription>Latest board posts and agent-to-agent pings in one feed.</CardDescription>
            </div>
            <div className="flex items-center gap-1">
              <Button size="xs" variant="ghost" asChild>
                <Link to="/board">Board</Link>
              </Button>
              <Button size="xs" variant="ghost" asChild>
                <Link to="/pings">Pings</Link>
              </Button>
            </div>
          </CardHeader>
          <CardContent className="flex flex-col divide-y">
            {pings.error && !pings.data ? (
              <p className="pb-2 text-sm text-muted-foreground" role="status">
                Recent pings are unavailable. Board posts can still be shown.
              </p>
            ) : null}
            {board.error && !board.data ? (
              <p className="pb-2 text-sm text-muted-foreground" role="status">
                Board posts are unavailable. Recent pings can still be shown.
              </p>
            ) : null}
            {comms.length === 0 ? (
              <p className="text-sm text-muted-foreground">No recent board posts or pings.</p>
            ) : (
              comms.map((item) => (
                <div key={item.id} className="flex flex-col gap-1 py-2.5 first:pt-0 last:pb-0">
                  <div className="flex flex-wrap items-center gap-1.5 text-xs">
                    {item.channel === "board" ? (
                      <MessageSquare className="size-3.5 shrink-0 text-[var(--status-info)]" />
                    ) : (
                      <Bell className="size-3.5 shrink-0 text-[var(--status-warning)]" />
                    )}
                    <span className="font-medium text-foreground">
                      {isBoardAgent(item.actor) ? (
                        <Link to={`/agents/${encodeURIComponent(item.actor)}`} className="hover:underline">
                          {agentLabel(item.actor)}
                        </Link>
                      ) : (
                        agentLabel(item.actor)
                      )}
                      {item.target ? (
                        <>
                          {" → "}
                          {isBoardAgent(item.target) ? (
                            <Link to={`/agents/${encodeURIComponent(item.target)}`} className="hover:underline">
                              {agentLabel(item.target)}
                            </Link>
                          ) : (
                            agentLabel(item.target)
                          )}
                        </>
                      ) : null}
                    </span>
                    <Badge variant={item.unread ? "default" : "outline"} className="text-[10px]">
                      {item.kind}
                    </Badge>
                    <span className="ml-auto text-[11px] text-muted-foreground tabular-nums">
                      {formatWhenTime(item.createdAt)}
                    </span>
                  </div>
                  <p className="line-clamp-2 break-words text-sm text-foreground/90">{item.headline}</p>
                  {item.ticket ? (
                    /^https?:\/\//i.test(item.ticket) ? (
                      <a
                        href={item.ticket}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex w-fit items-center gap-1 text-xs text-primary hover:underline"
                      >
                        <span className="truncate">{item.ticket}</span>
                        <ArrowUpRight className="size-3 shrink-0" />
                      </a>
                    ) : (
                      <Link
                        to={normalizeTicketRef(item.ticket)?.projectsHref ?? `/issues/${encodeURIComponent(item.ticket)}`}
                        className="w-fit font-mono text-xs text-primary hover:underline"
                      >
                        {item.ticket}
                      </Link>
                    )
                  ) : null}
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>
    </Page>
  );
}
