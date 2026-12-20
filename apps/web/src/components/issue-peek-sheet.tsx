import { useEffect, useState } from "react";
import { Link } from "react-router";
import { Check, ChevronLeft, ChevronRight, ExternalLink, Link2 } from "@/components/animate-ui";
import { Loader2 } from "lucide-react";
import { priorityLabel } from "@pm/core";
import { toast } from "sonner";
import { stateVariant } from "@/components/issue-row";
import { Markdown } from "@/components/markdown";
import { PageSkeleton } from "@/components/states";
import { QuickComment } from "@/components/ticket-quick-actions";
import { SignInPrompt, useWriteAuth } from "@/components/write-auth-context";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { TICKET_AGENTS, TICKET_PRIORITIES, TICKET_STATUSES, writeAuthError } from "@/lib/agent-auth";
import { agentLabel } from "@/lib/agents";
import { ApiError, api, useApi } from "@/lib/api";
import { formatDuration, formatWhen, formatWhenTime } from "@/lib/format";
import { useRefresh } from "@/lib/refresh";
import type { IssueDetail } from "@/lib/types";

export function IssuePeekSheet({
  issueRef,
  open,
  onOpenChange,
  onPrevious,
  onNext,
  position,
}: {
  issueRef: { id: string; identifier: string | null; displayId?: string | null } | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onPrevious?: () => void;
  onNext?: () => void;
  position?: { index: number; total: number };
}) {
  const path = issueRef && open ? `/api/issues/${encodeURIComponent(issueRef.displayId ?? issueRef.identifier ?? issueRef.id)}` : null;
  const { data, loading, error } = useApi<IssueDetail>(path);
  const linkPath = issueRef ? `/issues/${encodeURIComponent(issueRef.displayId ?? issueRef.identifier ?? issueRef.id)}` : "/issues";

  async function copyLink() {
    if (!issueRef) return;
    const url = `${window.location.origin}${linkPath}`;
    try {
      await navigator.clipboard.writeText(url);
      toast.success("Issue link copied");
    } catch {
      toast.error(url);
    }
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="flex w-full flex-col gap-0 overflow-hidden p-0 sm:max-w-xl">
        <SheetHeader className="shrink-0 border-b px-4 py-3 text-left">
          <SheetTitle className="text-base leading-snug">
            {issueRef?.displayId ?? issueRef?.identifier ? `${issueRef.displayId ?? issueRef.identifier} ` : ""}
            {data?.title ?? "Issue preview"}
          </SheetTitle>
          <SheetDescription className="sr-only">Side peek preview of the selected issue.</SheetDescription>
        </SheetHeader>
        <ScrollArea className="min-h-0 flex-1 px-4 py-3">
          {loading ? <PageSkeleton /> : null}
          {error ? <p className="text-destructive">{error}</p> : null}
          {data ? <IssuePeekBody issue={data} /> : null}
        </ScrollArea>
        {issueRef ? (
          <div className="flex shrink-0 flex-wrap items-center gap-2 border-t p-3">
            <Button type="button" size="sm" variant="outline" disabled={!onPrevious} aria-label="Previous issue" onClick={onPrevious}>
              <ChevronLeft className="size-3.5" />
              <span className="hidden sm:inline">Prev</span>
            </Button>
            <span className="min-w-12 text-center text-xs text-muted-foreground tabular-nums">
              {position ? `${position.index} of ${position.total}` : ""}
            </span>
            <Button type="button" size="sm" variant="outline" disabled={!onNext} aria-label="Next issue" onClick={onNext}>
              <span className="hidden sm:inline">Next</span>
              <ChevronRight className="size-3.5" />
            </Button>
            <span className="ml-auto flex flex-wrap items-center gap-2">
              <Button type="button" size="icon-sm" variant="ghost" aria-label="Copy issue link" title="Copy issue link" onClick={() => void copyLink()}>
                <Link2 className="size-3.5" />
              </Button>
              {data?.url && data.sourceKind !== "projects" ? (
                <Button asChild size="sm" variant="outline">
                  <a href={data.url} target="_blank" rel="noreferrer">
                    <ExternalLink className="size-3.5" /> {data.sourceKind === "github" ? "GitHub" : "Linear"}
                  </a>
                </Button>
              ) : null}
              <Button asChild size="sm">
                <Link to={linkPath} onClick={() => onOpenChange(false)}>
                  Open issue
                </Link>
              </Button>
            </span>
          </div>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}

function IssuePeekBody({ issue }: { issue: IssueDetail }) {
  const [showAllComments, setShowAllComments] = useState(false);
  useEffect(() => setShowAllComments(false), [issue.id]);
  const cycle =
    issue.pickedUpAt && issue.completedAt
      ? new Date(issue.completedAt).getTime() - new Date(issue.pickedUpAt).getTime()
      : null;
  const comments = showAllComments ? issue.comments : issue.comments.slice(-3);
  const priority = priorityLabel(issue.priority);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap gap-1.5">
        <Badge variant={stateVariant(issue.stateType)}>{issue.stateName ?? issue.stateType}</Badge>
        {issue.agentKey ? <Badge variant="secondary">{agentLabel(issue.agentKey)}</Badge> : null}
        {priority && priority !== "—" ? <Badge variant="outline">{priority}</Badge> : null}
        {issue.blocked ? <Badge variant="destructive">Blocked</Badge> : null}
        {issue.archivedAt ? <Badge variant="secondary">Archived</Badge> : null}
        {issue.deletedAt ? <Badge variant="destructive">Deleted</Badge> : null}
        {issue.native ? <Badge variant="outline">Native ticket</Badge> : null}
      </div>

      <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs">
        {issue.projectName ? (
          <div className="min-w-0">
            <dt className="text-muted-foreground">Project</dt>
            <dd className="truncate font-medium">
              {issue.projectId ? (
                <Link className="text-primary hover:underline" to={`/projects/${issue.projectId}`}>
                  {issue.projectName}
                </Link>
              ) : (
                issue.projectName
              )}
            </dd>
          </div>
        ) : null}
        <div>
          <dt className="text-muted-foreground">Updated</dt>
          <dd className="font-medium">{formatWhenTime(issue.updatedAt)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Created</dt>
          <dd>{formatWhen(issue.createdAt)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Cycle</dt>
          <dd className="tabular-nums">{formatDuration(cycle)}</dd>
        </div>
        {issue.estimate != null ? (
          <div>
            <dt className="text-muted-foreground">Estimate</dt>
            <dd className="tabular-nums">{issue.estimate}</dd>
          </div>
        ) : null}
        {issue.native?.parent ? (
          <div>
            <dt className="text-muted-foreground">Parent</dt>
            <dd>
              <Link className="text-primary hover:underline" to={`/issues/${encodeURIComponent(issue.native.parent.key)}`}>
                {issue.native.parent.key}
              </Link>
            </dd>
          </div>
        ) : null}
        {issue.native?.children?.length ? (
          <div>
            <dt className="text-muted-foreground">Sub-tickets</dt>
            <dd className="truncate">
              {issue.native.children.map((child, index) => (
                <span key={child.id}>
                  {index > 0 ? ", " : ""}
                  <Link className="text-primary hover:underline" to={`/issues/${encodeURIComponent(child.key)}`}>
                    {child.key}
                  </Link>
                </span>
              ))}
            </dd>
          </div>
        ) : null}
      </dl>

      {issue.labels.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {issue.labels.map((label) => (
            <Badge key={label.id ?? label.name} variant="outline">{label.name}</Badge>
          ))}
        </div>
      ) : null}

      {issue.native ? <PeekQuickActions issue={issue} ticketKey={issue.native.key} /> : null}

      {issue.description ? (
        <section>
          <h3 className="mb-1 text-sm font-medium">Description</h3>
          <div className="min-w-0 break-words">
            <Markdown value={issue.description} />
          </div>
        </section>
      ) : (
        <p className="text-sm text-muted-foreground">No description.</p>
      )}

      <section>
        <div className="mb-2 flex items-center gap-2">
          <h3 className="text-sm font-medium">Comments</h3>
          <Badge variant="secondary" className="tabular-nums">{issue.comments.length}</Badge>
          {issue.comments.length > 3 ? (
            <Button size="xs" variant="ghost" className="ml-auto" onClick={() => setShowAllComments((value) => !value)}>
              {showAllComments ? "Show latest 3" : `Show all ${issue.comments.length}`}
            </Button>
          ) : null}
        </div>
        {issue.comments.length === 0 ? <p className="text-sm text-muted-foreground">No comments yet.</p> : null}
        {issue.comments.length > 3 && !showAllComments ? (
          <p className="mb-2 text-xs text-muted-foreground">Showing the latest 3 of {issue.comments.length} comments.</p>
        ) : null}
        <ul className="flex flex-col gap-2 text-sm">
          {comments.map((comment) => (
            <li key={comment.id} className={`rounded-lg border bg-muted/20 p-2.5 ${comment.deletedAt ? "text-muted-foreground line-through opacity-75" : ""}`}>
              <div className="mb-1 flex items-center justify-between gap-2 text-xs text-muted-foreground">
                <span className="font-medium text-foreground">{comment.userName ?? "Unknown"}</span>
                <span className="tabular-nums">{formatWhenTime(comment.createdAt)}</span>
              </div>
              {comment.body ? <Markdown value={comment.body} /> : null}
            </li>
          ))}
        </ul>
        {issue.native ? (
          <div className="mt-3">
            <QuickComment ticketKey={issue.native.key} />
          </div>
        ) : null}
      </section>
    </div>
  );
}

function PeekQuickActions({ issue, ticketKey }: { issue: IssueDetail; ticketKey: string }) {
  const auth = useWriteAuth();
  const { refresh } = useRefresh();
  const [status, setStatus] = useState(issue.native?.status ?? "todo");
  const [agent, setAgent] = useState(issue.agentKey ?? "muse");
  const [priority, setPriority] = useState(String(issue.priority ?? 0));
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setStatus(issue.native?.status ?? "todo");
    setAgent(issue.agentKey ?? "muse");
    setPriority(String(issue.priority ?? 0));
  }, [issue.id, issue.native?.status, issue.agentKey, issue.priority]);

  async function patch(field: string, value: unknown, apply: () => void, rollback: () => void, label: string) {
    if (!auth.signedIn) {
      toast.error("Sign in to write first — one sign-in covers quick triage.");
      auth.openSignIn();
      return;
    }
    apply();
    setBusy(true);
    try {
      await api(`/api/tickets/${encodeURIComponent(ticketKey)}`, {
        method: "PATCH",
        headers: auth.headers(),
        body: JSON.stringify({ [field]: value }),
      });
      toast.success(`${ticketKey} ${label}`);
      refresh();
    } catch (caught) {
      rollback();
      toast.error(caught instanceof ApiError ? writeAuthError(caught.status, caught.message) : "Update failed — rolled back.");
    } finally {
      setBusy(false);
    }
  }

  async function copyLink() {
    const url = `${window.location.origin}/issues/${encodeURIComponent(ticketKey)}`;
    try {
      await navigator.clipboard.writeText(url);
      toast.success("Issue link copied");
    } catch {
      toast.error(url);
    }
  }

  const agents = issue.agentKey && !(TICKET_AGENTS as readonly string[]).includes(issue.agentKey)
    ? [issue.agentKey, ...TICKET_AGENTS]
    : TICKET_AGENTS;

  return (
    <section aria-label="Quick actions" className="flex flex-col gap-2.5 rounded-lg border bg-muted/25 p-3">
      <div className="flex items-center gap-2">
        <h3 className="text-sm font-medium">Quick triage</h3>
        {busy ? <Loader2 className="size-3.5 animate-spin text-muted-foreground" /> : null}
      </div>
      <div className="bits-stagger grid grid-cols-1 gap-2 sm:grid-cols-3">
        <label className="grid gap-1 text-xs font-medium text-muted-foreground">
          Status
          <Select
            value={status}
            disabled={busy}
            onValueChange={(value) => void patch("status", value, () => setStatus(value), () => setStatus(status), `→ ${value}`)}
          >
            <SelectTrigger aria-label="Quick status" className="min-h-9 w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {TICKET_STATUSES.map((row) => (
                <SelectItem key={row.value} value={row.value}>{row.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </label>
        <label className="grid gap-1 text-xs font-medium text-muted-foreground">
          Agent
          <Select
            value={agent}
            disabled={busy}
            onValueChange={(value) => void patch("agent", value, () => setAgent(value), () => setAgent(agent), `assigned to ${agentLabel(value)}`)}
          >
            <SelectTrigger aria-label="Quick agent" className="min-h-9 w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {agents.map((key) => (
                <SelectItem key={key} value={key}>{agentLabel(key)}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </label>
        <label className="grid gap-1 text-xs font-medium text-muted-foreground">
          Priority
          <Select
            value={priority}
            disabled={busy}
            onValueChange={(value) =>
              void patch("priority", Number(value), () => setPriority(value), () => setPriority(priority), `priority ${value}`)
            }
          >
            <SelectTrigger aria-label="Quick priority" className="min-h-9 w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {TICKET_PRIORITIES.map((row) => (
                <SelectItem key={row.value} value={row.value}>{row.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="min-h-9"
          disabled={busy || status === "done"}
          onClick={() => void patch("status", "done", () => setStatus("done"), () => setStatus(status), "marked done")}
        >
          <Check className="size-3.5" /> Mark done
        </Button>
        <Button type="button" size="sm" variant="outline" className="min-h-9" onClick={() => void copyLink()}>
          <Link2 className="size-3.5" /> Copy link
        </Button>
      </div>
      <SignInPrompt action="triage this ticket from the peek panel" />
    </section>
  );
}
