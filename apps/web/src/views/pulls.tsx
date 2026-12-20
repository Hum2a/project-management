import { Copy as ClipboardCopy, ExternalLink, Clock } from "@/components/animate-ui";
import { Link, useSearchParams } from "react-router";
import { toast } from "sonner";
import { FilterChip } from "@/components/filter-chip";
import { Button } from "@/components/ui/button";
import {
  REVIEW_BUCKETS,
  bucketCounts,
  bucketPulls,
  pullAgeLabel,
  reviewChecklist,
  type ReviewBucket,
} from "@/lib/pull-review";
import { GitMerge, GitPullRequest, GitPullRequestDraft } from "lucide-react";
import { AgentMark } from "@/components/agent-mark";
import { issueHref } from "@/components/source-badge";
import { Page } from "@/components/page";
import { CollapsiblePanel } from "@/components/collapsible-section";
import { BucketChart, TrendChart } from "@/components/series-chart";
import { KpiCard, ToolbarCard } from "@/components/ui-kit";
import { EmptyState, ErrorState, PageSkeleton } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useLayoutMode } from "@/hooks/use-layout";
import { agentLabel } from "@/lib/agents";
import { useSourcedApi } from "@/lib/api";
import { formatDuration, formatWhen, shortDay } from "@/lib/format";

interface PullRow {
  id: string;
  displayId: string | null;
  title: string | null;
  stateName: string | null;
  draft: boolean | null;
  agentKey: string | null;
  projectName: string | null;
  createdAt: string | null;
  updatedAt?: string | null;
  author?: string | null;
  linkedTicket?: { key: string; title: string | null } | null;
  mergedAt: string | null;
  repo: string | null;
  url: string | null;
  ciStatus: string | null;
  headBranch: string | null;
  mergeMs: number | null;
}

interface PullDashboard {
  pulls: PullRow[];
  weeks: { week: string; opened: number; merged: number }[];
  medianMergeMs: number | null;
  sizes: { label: string; count: number }[];
}

export function PullsPage() {
  const mobile = useLayoutMode() === "mobile";
  const [params, setParams] = useSearchParams();
  const repo = params.get("repo") ?? "";
  const agent = params.get("agent") ?? "";
  const state = params.get("state") ?? "";
  const bucketParam = params.get("bucket") ?? "";
  const bucket = (REVIEW_BUCKETS.some((row) => row.value === bucketParam) ? bucketParam : "") as ReviewBucket | "";
  const query = new URLSearchParams();
  if (repo) query.set("repo", repo);
  if (agent) query.set("agent", agent);
  if (state) query.set("state", state);
  const suffix = query.toString();
  const { data, error, loading } = useSourcedApi<PullDashboard>(`/api/pulls${suffix ? `?${suffix}` : ""}`);
  if (loading) return <PageSkeleton />;
  if (error || !data) return <Page title="Pull requests"><ErrorState message={error ?? "No data"} /></Page>;
  function set(key: string, value: string) {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next);
  }

  const openCount = data.pulls.filter((pull) => !pull.mergedAt && (pull.stateName ?? "").toLowerCase() === "open").length;
  const mergedCount = data.pulls.filter((pull) => Boolean(pull.mergedAt) || (pull.stateName ?? "").toLowerCase() === "merged").length;
  const draftCount = data.pulls.filter((pull) => pull.draft).length;
  const counts = bucketCounts(data.pulls);
  const shown = bucket ? bucketPulls(data.pulls, bucket) : data.pulls;
  const bucketHref = (value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set("bucket", value);
    else next.delete("bucket");
    const text = next.toString();
    return `/pulls${text ? `?${text}` : ""}`;
  };

  return (
    <Page
      title="Pull requests"
      description="Review queue first: what is ready, what is failing CI, and what is waiting — then throughput and merge velocity."
    >
      <div className="bits-stagger grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard compact label="Shown PRs" value={data.pulls.length} icon={<GitPullRequest className="size-4" />} tone="info" />
        <KpiCard compact label="Merged" value={mergedCount} icon={<GitMerge className="size-4" />} tone="success" />
        <KpiCard compact label="Open / Draft" value={`${openCount} / ${draftCount}`} icon={<GitPullRequestDraft className="size-4" />} tone="warning" />
        <KpiCard compact label="Median merge" value={formatDuration(data.medianMergeMs)} icon={<Clock className="size-4" />} />
      </div>

      <ToolbarCard>
        <div className="bits-stagger grid grid-cols-1 gap-2 sm:grid-cols-3">
          <Input aria-label="Repository" placeholder="Filter owner/repo" value={repo} onChange={(event) => set("repo", event.target.value)} />
          <Input aria-label="Agent" placeholder="Filter agent" value={agent} onChange={(event) => set("agent", event.target.value)} />
          <select aria-label="State" value={state} onChange={(event) => set("state", event.target.value)}>
            <option value="">Any state</option>
            <option value="open">Open</option>
            <option value="merged">Merged</option>
            <option value="closed">Closed</option>
          </select>
        </div>
      </ToolbarCard>

      <nav aria-label="Review queue buckets" className="flex flex-wrap gap-2" data-testid="pull-buckets">
        <FilterChip to={bucketHref("")} active={!bucket}>
          All shown ({data.pulls.length})
        </FilterChip>
        {REVIEW_BUCKETS.map((row) => (
          <FilterChip key={row.value} to={bucketHref(row.value)} active={bucket === row.value}>
            {row.label} ({counts[row.value]})
          </FilterChip>
        ))}
      </nav>
      {bucket ? (
        <p className="text-sm text-muted-foreground">
          {REVIEW_BUCKETS.find((row) => row.value === bucket)?.hint} — {shown.length} pull request{shown.length === 1 ? "" : "s"}.
        </p>
      ) : null}

      <div className="bits-stagger grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>Opened and merged</CardTitle></CardHeader>
          <CardContent>
            <TrendChart
              tooltip={mobile ? "click" : "hover"}
              markers={mobile}
              data={data.weeks.map((row) => ({
                label: shortDay(row.week),
                ...(mobile ? { merged: row.merged } : { opened: row.opened, merged: row.merged }),
              }))}
              config={
                mobile
                  ? { merged: { label: "Merged", color: "var(--chart-2)" } }
                  : {
                      opened: { label: "Opened", color: "var(--chart-1)" },
                      merged: { label: "Merged", color: "var(--chart-2)" },
                    }
              }
            />
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Size distribution</CardTitle></CardHeader>
          <CardContent>
            <BucketChart data={data.sizes} tooltip={mobile ? "click" : "hover"} ticks={mobile ? "sparse" : "all"} />
          </CardContent>
        </Card>
      </div>

      {shown.length === 0 ? (
        <EmptyState title={bucket ? "Nothing in this bucket" : "No pull requests"} description={bucket ? "Try another bucket, or clear the repo/agent filters." : "They appear after a GitHub sync, or when a Linear attachment points at one."} />
      ) : mobile ? (
        <div className="flex flex-col gap-2">
          {shown.map((pull) => (
            <div key={pull.id} className="surface-card flex flex-col gap-1.5 rounded-xl border bg-card p-3">
              <div className="flex items-center justify-between gap-2">
                <Link to={issueHref(pull)} className="font-mono text-xs font-medium hover:text-primary hover:underline">{pull.displayId}</Link>
                <Badge variant={pull.mergedAt ? "default" : "outline"}>{pull.draft ? "Draft" : pull.stateName}</Badge>
              </div>
              <p className="text-sm font-medium">{pull.title}</p>
              <p className="text-xs text-muted-foreground">
                {pull.repo ?? "—"} · {pull.author ?? (pull.agentKey ? agentLabel(pull.agentKey) : "—")} · {pullAgeLabel(pull.createdAt)}
                {pull.updatedAt ? ` · updated ${formatWhen(pull.updatedAt)}` : ""}
              </p>
              <div className="flex flex-wrap items-center gap-1.5">
                {pull.ciStatus ? <Badge variant="secondary">CI {pull.ciStatus}</Badge> : null}
                {pull.linkedTicket ? (
                  <Link className="font-mono text-xs text-primary hover:underline" to={`/issues/${encodeURIComponent(pull.linkedTicket.key)}`}>
                    {pull.linkedTicket.key}
                  </Link>
                ) : null}
                {pull.url ? (
                  <a className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline" href={pull.url} target="_blank" rel="noreferrer">
                    GitHub <ExternalLink className="size-3" />
                  </a>
                ) : null}
                <CopyChecklist pull={pull} />
              </div>
            </div>
          ))}
        </div>
      ) : (
        <CollapsiblePanel label="Pull requests" className="surface-card overflow-hidden rounded-xl border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Pull request</TableHead>
                <TableHead>State / CI</TableHead>
                <TableHead>Author / agent</TableHead>
                <TableHead>Linked ticket</TableHead>
                <TableHead>Age</TableHead>
                <TableHead>Updated</TableHead>
                <TableHead>Review</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map((pull) => (
                <TableRow key={pull.id} className="hover:bg-muted/40">
                  <TableCell>
                    <Link to={issueHref(pull)} className="font-mono text-xs font-medium hover:text-primary hover:underline">{pull.displayId}</Link>
                    {pull.url ? (
                      <a className="ml-2 inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline" href={pull.url} target="_blank" rel="noreferrer">
                        GitHub <ExternalLink className="size-3" />
                      </a>
                    ) : null}
                    <div className="max-w-md truncate font-medium">{pull.title}</div>
                    <div className="text-xs text-muted-foreground">{pull.repo ?? pull.projectName ?? "—"}</div>
                    {pull.headBranch ? (
                      <div className="mt-0.5 inline-block rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
                        {pull.headBranch}
                      </div>
                    ) : null}
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge variant={pull.mergedAt ? "default" : "outline"}>{pull.draft ? "Draft" : pull.stateName}</Badge>
                      {pull.ciStatus ? <Badge variant="secondary">CI {pull.ciStatus}</Badge> : null}
                    </div>
                  </TableCell>
                  <TableCell>
                    {pull.agentKey ? (
                      <span className="inline-flex items-center gap-1.5">
                        <AgentMark agentKey={pull.agentKey} className="size-4 text-[8px]" />
                        {agentLabel(pull.agentKey)}
                      </span>
                    ) : (
                      (pull.author ?? "—")
                    )}
                    {pull.author && pull.agentKey ? <div className="text-xs text-muted-foreground">{pull.author}</div> : null}
                  </TableCell>
                  <TableCell>
                    {pull.linkedTicket ? (
                      <>
                        <Link className="font-mono text-xs font-medium text-primary hover:underline" to={`/issues/${encodeURIComponent(pull.linkedTicket.key)}`}>
                          {pull.linkedTicket.key}
                        </Link>
                        <div className="max-w-48 truncate text-xs text-muted-foreground">{pull.linkedTicket.title}</div>
                      </>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </TableCell>
                  <TableCell className="text-muted-foreground tabular-nums">
                    {pullAgeLabel(pull.createdAt)}
                    <div className="text-xs">{formatWhen(pull.createdAt)}</div>
                  </TableCell>
                  <TableCell className="tabular-nums">
                    {pull.mergedAt ? `Merged ${formatWhen(pull.mergedAt)} · ${formatDuration(pull.mergeMs)}` : formatWhen(pull.updatedAt ?? pull.createdAt)}
                  </TableCell>
                  <TableCell>
                    <CopyChecklist pull={pull} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CollapsiblePanel>
      )}
    </Page>
  );
}

function CopyChecklist({ pull }: { pull: PullRow }) {
  return (
    <Button
      size="sm"
      variant="outline"
      className="min-h-9"
      onClick={() => {
        void navigator.clipboard
          .writeText(reviewChecklist(pull))
          .then(() => toast.success("Review checklist copied"))
          .catch(() => toast.error("Copy failed — clipboard blocked."));
      }}
    >
      <ClipboardCopy className="size-3.5" /> Copy review checklist
    </Button>
  );
}
