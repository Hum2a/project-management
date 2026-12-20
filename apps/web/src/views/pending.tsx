import { Mail as Inbox, Link2 } from "@/components/animate-ui";
import { useMemo } from "react";
import { Link, useSearchParams } from "react-router";
import { FolderGit2, UserX } from "lucide-react";
import { AgentMark } from "@/components/agent-mark";
import { Page } from "@/components/page";
import { SourceBadge } from "@/components/source-badge";
import { KpiCard, ToolbarCard } from "@/components/ui-kit";
import { EmptyState, ErrorState, PageSkeleton } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { agentLabel } from "@/lib/agents";
import { useApi } from "@/lib/api";
import { formatWhenTime } from "@/lib/format";

interface PendingIssue {
  repo: string;
  number: number;
  title: string | null;
  url: string | null;
  state: string | null;
  updatedAt: string | null;
  labels: string[];
  agentKey: string | null;
  prjKey?: string | null;
}

export function PendingPage() {
  const [params, setParams] = useSearchParams();
  const repo = params.get("repo") ?? "";
  const state = params.get("state") ?? "";
  const agent = params.get("agent") ?? "";
  const label = params.get("label") ?? "";
  const offset = Math.max(0, Number(params.get("offset")) || 0);
  const query = new URLSearchParams({ limit: "50", offset: String(offset) });
  if (repo) query.set("repo", repo);
  if (state) query.set("state", state);
  if (agent) query.set("agent", agent);
  if (label) query.set("label", label);
  const { data, error, loading } = useApi<{
    refreshedAt: string | null; total: number; overall?: number; limit: number; offset: number;
    facets?: Record<string, { key: string; count: number }[]>; issues: PendingIssue[];
  }>(`/api/pending?${query.toString()}`);
  const groups = useMemo(() => {
    const map = new Map<string, PendingIssue[]>();
    for (const issue of data?.issues ?? []) {
      const list = map.get(issue.repo) ?? [];
      list.push(issue);
      map.set(issue.repo, list);
    }
    return [...map.entries()];
  }, [data]);
  if (loading) return <PageSkeleton />;
  if (error || !data) return <Page title="Pending"><ErrorState message={error ?? "No data"} /></Page>;
  function set(key: string, value: string) {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    next.delete("offset"); // filter change restarts paging
    setParams(next);
  }
  function page(nextOffset: number) {
    const next = new URLSearchParams(params);
    if (nextOffset > 0) next.set("offset", String(nextOffset));
    else next.delete("offset");
    setParams(next);
  }

  const linkedPrj = data.issues.filter((issue) => Boolean(issue.prjKey)).length;
  const unassigned = data.facets?.agent?.find((row) => row.key === "(unassigned)")?.count
    ?? data.issues.filter((issue) => !issue.agentKey).length;
  const repositories = data.facets?.repo?.length ?? groups.length;
  const showingFrom = data.total === 0 ? 0 : data.offset + 1;
  const showingTo = data.offset + data.issues.length;

  return (
    <Page
      title="Pending"
      description={`${data.total} cached linear-pending issues. Last refresh ${formatWhenTime(data.refreshedAt)}.`}
    >
      <div className="bits-stagger grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard compact label="Pending issues" value={data.total} icon={<Inbox className="size-4" />} tone="info" />
        <KpiCard compact label="Repositories" value={repositories} icon={<FolderGit2 className="size-4" />} />
        <KpiCard compact label="Linked to PRJ (page)" value={linkedPrj} icon={<Link2 className="size-4" />} tone="success" />
        <KpiCard compact label="Unassigned" value={unassigned} icon={<UserX className="size-4" />} tone={unassigned > 0 ? "warning" : "neutral"} />
      </div>

      <ToolbarCard>
        <div className="bits-stagger grid grid-cols-2 gap-2 lg:grid-cols-4">
          <Input aria-label="Repository" placeholder="owner/repo" value={repo} onChange={(event) => set("repo", event.target.value)} />
          <Input aria-label="State" placeholder="state" value={state} onChange={(event) => set("state", event.target.value)} />
          <Input aria-label="Agent" placeholder="agent" value={agent} onChange={(event) => set("agent", event.target.value)} />
          <Input aria-label="Label" placeholder="label" value={label} onChange={(event) => set("label", event.target.value)} />
        </div>
      </ToolbarCard>

      {groups.length === 0 ? (
        <EmptyState title="No pending issues" description="They show up after a GitHub sync finds the linear-pending label." help="#linear-pending" />
      ) : null}

      <div className="flex flex-col gap-4">
        {groups.map(([name, issues]) => (
          <Card key={name}>
            <CardHeader className="border-b border-border/60 pb-3">
              <CardTitle className="flex min-w-0 items-center gap-2 text-sm">
                <SourceBadge kind="github" />
                <span className="truncate">{name}</span>
                <Badge variant="secondary" className="ml-auto shrink-0 tabular-nums">{issues.length}</Badge>
              </CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col divide-y p-0">
              {issues.map((issue) => (
                <div key={`${issue.repo}#${issue.number}`} className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 px-4 py-2.5 transition-colors hover:bg-muted/40">
                  <span className="shrink-0 font-mono text-xs text-muted-foreground tabular-nums">#{issue.number}</span>
                  <a href={issue.url ?? "#"} className="min-w-0 font-medium hover:text-primary hover:underline" target="_blank" rel="noreferrer">{issue.title}</a>
                  <Badge variant="outline">{issue.state}</Badge>
                  {issue.agentKey ? (
                    <Badge variant="secondary" className="gap-1">
                      <AgentMark agentKey={issue.agentKey} className="size-3.5 text-[7px]" />
                      {agentLabel(issue.agentKey)}
                    </Badge>
                  ) : null}
                  {issue.prjKey ? (
                    <Badge variant="default" asChild>
                      <Link to={`/issues/${issue.prjKey}`}>
                        {issue.prjKey}
                      </Link>
                    </Badge>
                  ) : null}
                  {issue.labels.filter((item) => item !== "linear-pending" && !item.startsWith("agent:")).slice(0, 4).map((item) => (
                    <Badge key={item} variant="outline">{item}</Badge>
                  ))}
                  <span className="ml-auto shrink-0 text-xs whitespace-nowrap text-muted-foreground tabular-nums">{formatWhenTime(issue.updatedAt)}</span>
                </div>
              ))}
            </CardContent>
          </Card>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
        <span>Showing {showingFrom}–{showingTo} of {data.total}</span>
        <Button size="sm" variant="outline" disabled={data.offset <= 0} onClick={() => page(Math.max(0, data.offset - data.limit))}>Previous</Button>
        <Button size="sm" variant="outline" disabled={showingTo >= data.total} onClick={() => page(data.offset + data.limit)}>Show more</Button>
      </div>
    </Page>
  );
}
