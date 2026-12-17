import { routeIcon } from "@/lib/nav-config";
import { ArrowRight, Eye, CircleCheck, Mail as Inbox, ClipboardList as ListTodo, RefreshCw, TriangleAlert } from "@/components/animate-ui";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { Ban, GitPullRequest } from "lucide-react";
import { AgentMark } from "@/components/agent-mark";
import { QuickAddTicket } from "@/components/quick-add-ticket";
import { Page } from "@/components/page";
import { EmptyState, ErrorState, PageSkeleton } from "@/components/states";
import { KpiCard } from "@/components/ui-kit";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useApi } from "@/lib/api";
import { agentLabel } from "@/lib/agents";
import type { DeskIssue, DeskPull, DeskResponse } from "@/lib/desk";
import { formatWhen, formatWhenTime } from "@/lib/format";
import { fixIssueHref, needsDecision } from "@/lib/qol";
import { useRefresh } from "@/lib/refresh";

const PRIORITY_LABELS: Record<number, string> = { 1: "Urgent", 2: "High", 3: "Medium", 4: "Low" };

function Section({
  title,
  count,
  href,
  linkLabel,
  emptyTitle,
  emptyDescription,
  children,
}: {
  title: string;
  count: number;
  href: string;
  linkLabel: string;
  emptyTitle: string;
  emptyDescription: string;
  children: ReactNode;
}) {
  const Icon = title === "Watching" ? Eye : routeIcon(href.split("?")[0] ?? "/desk");
  return (
    <Card>
      <CardHeader data-motion-target="" className="pb-2">
        <div className="flex flex-wrap items-center gap-2">
          <Icon className="size-4 text-primary" />
          <CardTitle>{title}</CardTitle>
          <Badge variant={count > 0 ? "default" : "outline"} className="tabular-nums">
            {count}
          </Badge>
          <Button size="sm" variant="ghost" className="ml-auto" asChild>
            <Link to={href}>{linkLabel}<ArrowRight /></Link>
          </Button>
        </div>
      </CardHeader>
      <CardContent>
        {count === 0 ? (
          <EmptyState title={emptyTitle} description={emptyDescription} />
        ) : (
          <ul className="flex flex-col divide-y divide-border/70">{children}</ul>
        )}
      </CardContent>
    </Card>
  );
}

function IssueRow({ issue, stamp }: { issue: DeskIssue; stamp?: string | null }) {
  return (
    <li className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 py-2.5 first:pt-0 last:pb-0">
      <Link to={issue.href} className="flex min-w-48 flex-1 items-baseline gap-2 hover:underline">
        <span className="shrink-0 font-mono text-xs font-medium text-muted-foreground">
          {issue.displayId ?? issue.identifier}
        </span>
        <span className="min-w-0 truncate text-sm">{issue.title}</span>
      </Link>
      {issue.priority ? (
        <Badge variant={issue.priority === 1 ? "destructive" : "secondary"}>{PRIORITY_LABELS[issue.priority] ?? issue.priority}</Badge>
      ) : null}
      {issue.blocked ? <Badge variant="destructive">Blocked</Badge> : null}
      {issue.stateName ? <Badge variant="outline">{issue.stateName}</Badge> : null}
      {issue.projectName ? <span className="max-w-36 truncate text-xs text-muted-foreground">{issue.projectName}</span> : null}
      {issue.agentKey ? (
        <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
          <AgentMark agentKey={issue.agentKey} className="size-4 text-[8px]" />
          {agentLabel(issue.agentKey)}
        </span>
      ) : null}
      <span className="text-xs text-muted-foreground tabular-nums">
        {issue.dueDate ? `due ${formatWhen(issue.dueDate)}` : formatWhen(stamp ?? issue.updatedAt ?? issue.createdAt)}
      </span>
    </li>
  );
}

function PullRow({ pull }: { pull: DeskPull }) {
  const bucketLabel = { ready: "Ready", failing: "CI failing", draft: "Draft", pending: "CI pending" }[pull.bucket];
  return (
    <li className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 py-2.5 first:pt-0 last:pb-0">
      <a href={pull.href} target="_blank" rel="noreferrer" className="flex min-w-48 flex-1 items-baseline gap-2 hover:underline">
        <span className="max-w-36 shrink-0 truncate font-mono text-xs font-medium text-muted-foreground">{pull.identifier}</span>
        <span className="min-w-0 truncate text-sm">{pull.title}</span>
      </a>
      <Badge variant={pull.bucket === "ready" ? "default" : pull.bucket === "failing" ? "destructive" : "outline"}>
        {bucketLabel}
      </Badge>
      {pull.ticket ? (
        <Link to={pull.ticket.href} className="rounded-full border bg-muted/40 px-2 py-0.5 font-mono text-xs hover:bg-accent">
          {pull.ticket.ref}
        </Link>
      ) : null}
      {pull.agentKey ? <span className="text-xs text-muted-foreground">{agentLabel(pull.agentKey)}</span> : null}
      <span className="text-xs text-muted-foreground tabular-nums">{formatWhen(pull.createdAt)}</span>
    </li>
  );
}

export function DeskPage() {
  const { data, error, loading } = useApi<DeskResponse>("/api/desk?agent=humza");
  const { refresh } = useRefresh();

  if (loading && !data) return <PageSkeleton />;
  if (error || !data) {
    return (
      <Page title="Your desk">
        <ErrorState message={error ?? "No data"} />
      </Page>
    );
  }

  const counts = data.counts;
  const reviewPulls = [...data.review.ready, ...data.review.failing, ...data.review.draft, ...data.review.pending];
  const inboxPreview = data.inbox.filter((item) => item.unread).slice(0, 8);
  const blocked = [...data.blocked.waitingOnYou, ...data.blocked.yours.filter(
    (issue) => !data.blocked.waitingOnYou.some((waiting) => waiting.id === issue.id),
  )];

  return (
    <Page
      title="Your desk"
      description={`Everything that needs you, in one place. Updated ${formatWhenTime(data.generatedAt)}${data.lastSyncAt ? ` · last sync ${formatWhenTime(data.lastSyncAt)}` : ""}.`}
      actions={
        <>
          <QuickAddTicket />
          <Button size="sm" variant="outline" onClick={refresh}>
            <RefreshCw className="size-3.5" />
            Refresh
          </Button>
          <Button size="sm" asChild>
            <Link to="/inbox">
              <Inbox className="size-3.5" />
              Needs Humza{counts.inbox > 0 ? ` (${counts.inbox})` : ""}
            </Link>
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard compact label="Needs decision" value={counts.needsDecision} hint="Owner tickets, urgent first" icon={<ListTodo className="size-4" />} tone={counts.needsDecision > 0 ? "warning" : "success"} href="/inbox?channel=ticket" />
        <KpiCard compact label="Unread for you" value={counts.inbox} hint={`${counts.unreadPings} pings · ${counts.unreadBoard} board · ${counts.mentions} mentions`} icon={<Inbox className="size-4" />} tone={counts.inbox > 0 ? "info" : "success"} href="/inbox" />
        <KpiCard compact label="PRs to review" value={counts.reviewReady} hint={`${counts.reviewOpen} open · ${counts.reviewFailing} CI failing · ${counts.reviewDraft} draft`} icon={<GitPullRequest className="size-4" />} tone={counts.reviewFailing > 0 ? "danger" : "info"} href="/pulls" />
        <KpiCard compact label="Blocked" value={counts.blocked} hint={`${counts.blockedWaitingOnYou} waiting on you · ${counts.ciFailingRepos}/${counts.ciRepos} repos CI red`} icon={<Ban className="size-4" />} tone={counts.blockedWaitingOnYou > 0 ? "danger" : "neutral"} href="/blockers" />
      </div>

      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-2">
        <Section
          title="Needs your decision"
          count={counts.needsDecision}
          href="/issues?agent=humza"
          linkLabel="All your issues"
          emptyTitle="Nothing waiting on you"
          emptyDescription="Owner and decision tickets land here, urgent first. Enjoy the quiet."
        >
          {data.needsDecision.slice(0, 10).map((issue) => (
            <IssueRow key={issue.id} issue={issue} />
          ))}
        </Section>

        <Section
          title="Needs Humza inbox"
          count={counts.inbox}
          href="/inbox"
          linkLabel="Open inbox"
          emptyTitle="Inbox zero"
          emptyDescription="Unread pings, board posts aimed at you and @humza mentions collect here."
        >
          {inboxPreview.map((item) => (
            <li key={item.id} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 py-2.5 first:pt-0 last:pb-0">
              <Badge variant="secondary" className="capitalize">{item.channel}</Badge>
              {needsDecision(item) ? <Badge>Decide</Badge> : null}
              <Link to={`/inbox?item=${encodeURIComponent(item.id)}`} className="min-w-40 flex-1 truncate text-sm hover:underline">
                {item.title.replace(/^linear:/i, "")}
              </Link>
              {item.ticketRef ? (
                <Link to={fixIssueHref(item.href, item.ticketRef)} className="rounded-full border bg-muted/40 px-2 py-0.5 font-mono text-xs hover:bg-accent">
                  {item.ticketRef.replace(/^linear:/i, "")}
                </Link>
              ) : null}
              {item.from ? <span className="text-xs text-muted-foreground">{agentLabel(item.from)}</span> : null}
              <span className="text-xs text-muted-foreground tabular-nums">{formatWhen(item.createdAt)}</span>
            </li>
          ))}
        </Section>

        <Section
          title="Pull requests"
          count={counts.reviewOpen}
          href="/pulls"
          linkLabel="All PRs"
          emptyTitle="No open PRs"
          emptyDescription="Open pull requests appear here, ready-to-review first."
        >
          {reviewPulls.slice(0, 10).map((pull) => (
            <PullRow key={pull.id} pull={pull} />
          ))}
        </Section>

        <Section
          title="Blocked and waiting"
          count={blocked.length}
          href="/blockers"
          linkLabel="Blocker graph"
          emptyTitle="Nothing blocked on you"
          emptyDescription="Tickets blocked by your work, and your own blocked tickets, show here."
        >
          {blocked.slice(0, 10).map((issue) => (
            <IssueRow key={issue.id} issue={issue} />
          ))}
        </Section>

        <Section
          title="CI needing attention"
          count={counts.ciFailingRepos}
          href="/ci"
          linkLabel="CI report"
          emptyTitle="CI is green"
          emptyDescription={`Latest check per repo across ${counts.ciRepos} repos; failures list here.`}
        >
          {data.ci.failing.slice(0, 10).map((repo) => (
            <li key={repo.repo} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 py-2.5 first:pt-0 last:pb-0">
              <TriangleAlert className="size-4 shrink-0 text-destructive" />
              <Link to="/ci" className="min-w-0 flex-1 truncate font-mono text-sm hover:underline">
                {repo.repo}
              </Link>
              <Badge variant="destructive">{repo.conclusion}</Badge>
              <span className="text-xs text-muted-foreground tabular-nums">{formatWhen(repo.recordedAt)}</span>
            </li>
          ))}
        </Section>

        <Section
          title="Watching"
          count={counts.watchingStale + counts.recentlyCompleted}
          href="/activity"
          linkLabel="Activity"
          emptyTitle="All quiet"
          emptyDescription="Stale in-progress work and the last week of completions show here."
        >
          {data.watching.stale.slice(0, 5).map((issue) => (
            <IssueRow key={`stale-${issue.id}`} issue={issue} />
          ))}
          {data.watching.recentlyCompleted.slice(0, 5).map((issue) => (
            <li key={`done-${issue.id}`} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 py-2.5 first:pt-0 last:pb-0">
              <CircleCheck className="size-4 shrink-0 text-muted-foreground" />
              <Link to={issue.href} className="flex min-w-48 flex-1 items-baseline gap-2 hover:underline">
                <span className="shrink-0 font-mono text-xs font-medium text-muted-foreground">{issue.displayId ?? issue.identifier}</span>
                <span className="min-w-0 truncate text-sm">{issue.title}</span>
              </Link>
              <span className="text-xs text-muted-foreground tabular-nums">{formatWhen(issue.completedAt)}</span>
            </li>
          ))}
        </Section>
      </div>
    </Page>
  );
}
