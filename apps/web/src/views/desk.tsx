import { Link } from "react-router";
import { Ban, GitPullRequest, Inbox, Timer } from "lucide-react";
import { QuickAddTicket } from "@/components/quick-add-ticket";
import { issueHref } from "@/components/source-badge";
import { Page } from "@/components/page";
import { EmptyState, ErrorState, PageSkeleton } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useApi } from "@/lib/api";
import { bucketCounts, bucketPulls, pullAgeLabel, type ReviewPull } from "@/lib/pull-review";
import type { IssueItem, OverviewResponse } from "@/lib/types";

/**
 * Your desk (PRJ-623): the human needs-you view, same on desktop and as a
 * primary mobile tab. Reuses the overview, pulls and issues APIs — no
 * desk-only endpoint or duplicated logic.
 */
export function DeskPage() {
  const overview = useApi<OverviewResponse>("/api/overview");
  const pulls = useApi<{ pulls: ReviewPull[] }>("/api/pulls?state=open");
  const blocked = useApi<{ issues: IssueItem[]; total: number }>("/api/issues?blocked=1&pageSize=8");

  if (overview.loading && !overview.data) return <PageSkeleton />;
  if (overview.error || !overview.data) {
    return (
      <Page title="Your desk">
        <ErrorState message={overview.error ?? "No data"} />
      </Page>
    );
  }
  const totals = overview.data.totals;
  const reviewPulls = pulls.data?.pulls ?? [];
  const counts = bucketCounts(reviewPulls);
  const ready = bucketPulls(reviewPulls, "ready").slice(0, 5);
  const failing = bucketPulls(reviewPulls, "ci-failing").slice(0, 5);

  const stats = [
    { label: "Ready to review", value: counts.ready, to: "/pulls?bucket=ready", icon: GitPullRequest },
    { label: "CI failing", value: counts["ci-failing"], to: "/pulls?bucket=ci-failing", icon: GitPullRequest },
    { label: "Blocked", value: totals.blocked, to: "/issues?blocked=1", icon: Ban },
    { label: "Stale", value: totals.stale, to: "/issues?stale=1", icon: Timer },
    { label: "Pending import", value: overview.data.github.pending, to: "/pending", icon: Inbox },
    { label: "In review", value: totals.inReview, to: "/issues", icon: GitPullRequest },
  ];

  return (
    <Page
      title="Your desk"
      description="What needs you: PRs ready to review, failing CI, blocked and stale work."
      actions={<QuickAddTicket />}
    >
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        {stats.map((stat) => (
          <Link key={stat.label} to={stat.to} className="min-w-0">
            <Card className="h-full transition-colors hover:bg-muted/40">
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
                  <stat.icon className="size-4" /> {stat.label}
                </CardTitle>
              </CardHeader>
              <CardContent className="text-3xl leading-9 font-semibold tracking-tight tabular-nums">
                {stat.value.toLocaleString("en-GB")}
              </CardContent>
            </Card>
          </Link>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Ready to review</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-2">
            {pulls.loading ? <p className="text-sm text-muted-foreground">Loading pull requests…</p> : null}
            {!pulls.loading && ready.length === 0 ? (
              <EmptyState title="Nothing ready" description="Open PRs with green CI land here." />
            ) : null}
            {ready.map((pull) => (
              <PullLine key={pull.id} pull={pull} />
            ))}
            <Button size="sm" variant="outline" asChild className="min-h-11 self-start">
              <Link to="/pulls?bucket=ready">Open review queue</Link>
            </Button>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Needs attention</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-2">
            {failing.map((pull) => (
              <PullLine key={pull.id} pull={pull} />
            ))}
            {(blocked.data?.issues ?? []).map((issue) => (
              <Link
                key={issue.id}
                to={issueHref(issue)}
                className="flex min-h-11 items-center gap-2 rounded-lg border bg-muted/20 px-3 py-2 text-sm hover:bg-muted/50"
              >
                <Badge variant="destructive">Blocked</Badge>
                <span className="font-mono text-xs">{issue.displayId ?? issue.identifier}</span>
                <span className="min-w-0 flex-1 truncate">{issue.title}</span>
              </Link>
            ))}
            {failing.length === 0 && (blocked.data?.issues ?? []).length === 0 ? (
              <EmptyState title="All clear" description="No failing CI or blocked tickets right now." />
            ) : null}
          </CardContent>
        </Card>
      </div>
    </Page>
  );
}

function PullLine({ pull }: { pull: ReviewPull }) {
  return (
    <div className="flex min-h-11 flex-wrap items-center gap-2 rounded-lg border bg-muted/20 px-3 py-2 text-sm">
      <Badge variant={pull.ciStatus === "success" ? "default" : "destructive"}>CI {pull.ciStatus ?? "unknown"}</Badge>
      <span className="min-w-0 flex-1 truncate font-medium">{pull.title}</span>
      <span className="text-xs text-muted-foreground tabular-nums">{pullAgeLabel(pull.createdAt)}</span>
      {pull.linkedTicket ? (
        <Link className="font-mono text-xs text-primary hover:underline" to={`/issues/${encodeURIComponent(pull.linkedTicket.key)}`}>
          {pull.linkedTicket.key}
        </Link>
      ) : null}
      {pull.url ? (
        <a className="text-xs font-medium text-primary hover:underline" href={pull.url} target="_blank" rel="noreferrer">
          GitHub
        </a>
      ) : null}
    </div>
  );
}
