import { useMemo } from "react";
import { Link } from "react-router";
import { useSearchParams } from "react-router";
import { Page } from "@/components/page";
import { SourceBadge } from "@/components/source-badge";
import { EmptyState, ErrorState, PageSkeleton } from "@/components/states";
import { Badge } from "@/components/ui/badge";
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
  const query = new URLSearchParams();
  if (repo) query.set("repo", repo);
  if (state) query.set("state", state);
  if (agent) query.set("agent", agent);
  if (label) query.set("label", label);
  const suffix = query.toString();
  const { data, error, loading } = useApi<{ refreshedAt: string | null; total: number; issues: PendingIssue[] }>(`/api/pending${suffix ? `?${suffix}` : ""}`);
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
    setParams(next);
  }
  return (
    <Page title="Pending" description={`${data.total} cached linear-pending issues. Last refresh ${formatWhenTime(data.refreshedAt)}. These stay out of Linear completion totals.`}>
      <div className="flex flex-wrap gap-2">
        <input className="h-8 rounded-md border bg-transparent px-2 text-sm" placeholder="owner/repo" value={repo} onChange={(event) => set("repo", event.target.value)} />
        <input className="h-8 rounded-md border bg-transparent px-2 text-sm" placeholder="state" value={state} onChange={(event) => set("state", event.target.value)} />
        <input className="h-8 rounded-md border bg-transparent px-2 text-sm" placeholder="agent" value={agent} onChange={(event) => set("agent", event.target.value)} />
        <input className="h-8 rounded-md border bg-transparent px-2 text-sm" placeholder="label" value={label} onChange={(event) => set("label", event.target.value)} />
      </div>
      {groups.length === 0 ? <EmptyState title="No pending issues" description="They show up after a GitHub sync finds the linear-pending label." /> : null}
      {groups.map(([name, issues]) => (
        <section key={name} className="flex flex-col gap-2">
          <h2 className="flex items-center gap-2 text-sm font-medium"><SourceBadge kind="github" />{name}</h2>
          {issues.map((issue) => (
            <div key={`${issue.repo}#${issue.number}`} className="flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2 hover:bg-muted/40">
              <span className="text-muted-foreground">#{issue.number}</span>
              <a href={issue.url ?? "#"} className="hover:underline">{issue.title}</a>
              <Badge variant="outline">{issue.state}</Badge>
              {issue.agentKey ? <Badge variant="secondary">{issue.agentKey}</Badge> : null}
              {issue.prjKey ? (
                <Badge variant="default" asChild>
                  <Link to={`/issues/${issue.prjKey}`}>
                    {issue.prjKey}
                  </Link>
                </Badge>
              ) : null}
              {issue.labels.filter((label) => label !== "linear-pending" && !label.startsWith("agent:")).slice(0, 4).map((label) => (
                <Badge key={label} variant="outline">{label}</Badge>
              ))}
              <span className="ml-auto text-xs text-muted-foreground">{formatWhenTime(issue.updatedAt)}</span>
            </div>
          ))}
        </section>
      ))}
    </Page>
  );
}
