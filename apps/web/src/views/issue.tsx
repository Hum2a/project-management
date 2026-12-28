import { ticketTypeLabel } from "@pm/core";
import { Download, ExternalLink, Link2 } from "@/components/animate-ui";
import { useState } from "react";
import { describeEvent } from "@pm/core";
import { Paperclip } from "lucide-react";
import { AgentMark } from "@/components/agent-mark";
import { Link, useLocation } from "react-router";
import { Markdown } from "@/components/markdown";
import { EffortDetails } from "@/components/ticket-effort-badges";
import { NativeCommentActions, NativeTicketActions } from "@/components/native-ticket-actions";
import { AttachButton, AttachmentCards } from "@/components/ticket-attachments";
import { QuickComment, TicketQuickActions } from "@/components/ticket-quick-actions";
import { useWriteAuth } from "@/components/write-auth-context";
import { Page } from "@/components/page";
import { stateVariant } from "@/components/issue-row";
import { ErrorState, PageSkeleton } from "@/components/states";
import { issueHref, SourceBadge } from "@/components/source-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { issueJsonHref } from "@/lib/export-href";
import { ticketIdFromPathname } from "@/lib/ticket-route";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { UnblockButton } from "@/components/unblock-button";
import { Input } from "@/components/ui/input";
import { agentLabel } from "@/lib/agents";
import { api, useApi } from "@/lib/api";
import { formatDuration, formatWhenTime } from "@/lib/format";
import type { IssueDetail } from "@/lib/types";

export function IssuePage() {
  const { pathname } = useLocation();
  const { signedIn } = useWriteAuth();
  const id = ticketIdFromPathname(pathname);
  const { data, error, loading } = useApi<IssueDetail>(id ? `/api/issues/${encodeURIComponent(id)}` : null);
  if (loading) return <PageSkeleton />;
  if (error || !data) return <Page title="Issue"><ErrorState message={error ?? "Not found"} /></Page>;
  const cycle = data.pickedUpAt && data.completedAt ? new Date(data.completedAt).getTime() - new Date(data.pickedUpAt).getTime() : null;

  return (
    <Page
      title={`${data.identifier ?? ""} ${data.title ?? ""}`.trim()}
      breadcrumbs={[{ label: "Issues", to: "/issues" }]}
      currentCrumb={data.identifier ?? data.displayId ?? data.id}
      actions={
        <>
          <Button size="sm" variant="outline" asChild>
            <a href={issueJsonHref(data.displayId ?? data.identifier ?? data.id)}>
              <Download className="size-3.5" />
              Export JSON
            </a>
          </Button>
          {data.url && data.sourceKind !== "projects" ? (
            <Button size="sm" variant="outline" asChild>
              <a href={data.url} target="_blank" rel="noreferrer">
                <ExternalLink className="size-3.5" />
                Open in {data.sourceKind === "github" ? "GitHub" : "Linear"}
              </a>
            </Button>
          ) : null}
        </>
      }
    >
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="flex min-w-0 flex-col gap-4">
          {data.description ? (
            <Card>
              <CardHeader>
                <CardTitle>Description</CardTitle>
              </CardHeader>
              <CardContent>
                <Markdown value={data.description} />
                {descriptionHistoryNote(data.events) ? (
                  <p className="mt-3 rounded-lg bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
                    {descriptionHistoryNote(data.events)}
                  </p>
                ) : null}
              </CardContent>
            </Card>
          ) : null}

          {data.native ? <TicketQuickActions issue={data} /> : null}
          <Relations relations={data.relations ?? []} ticketKey={data.native?.key ?? null} />
          {data.native ? <NativeTicketActions issue={data} /> : null}

          <Card data-testid="issue-timeline">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Link2 className="size-4 text-muted-foreground" />
                {data.kind === "pull_request" ? "Tickets this pull request touches" : "Linked pull requests and issues"}
              </CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-2.5">
              {(data.links ?? []).length === 0 ? <p className="text-muted-foreground">No links yet.</p> : null}
              {(data.links ?? []).map((link) => (
                <div key={`${link.id}-${link.linkType}-${link.detectedBy}`} className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/20 px-3 py-2">
                  <Badge variant="outline">{link.linkType}</Badge>
                  {link.detectedBy === "pr_title" || link.detectedBy === "pr_branch" || link.detectedBy === "pr_body" || link.detectedBy === "commit_message" ? <Badge variant="secondary">inferred</Badge> : null}
                  {link.ciStatus ? <Badge variant="outline">CI {link.ciStatus}</Badge> : null}
                  <Link to={issueHref(link)} className="font-medium hover:underline">{link.displayId ?? link.identifier}</Link>
                  <span className="min-w-0 flex-1 truncate text-muted-foreground">{link.title}</span>
                  <span className="text-xs text-muted-foreground">{link.stateName}{link.mergedAt ? " · merged" : ""}</span>
                </div>
              ))}
              {data.kind === "pull_request" ? (
                <p className="text-xs text-muted-foreground tabular-nums">
                  +{data.additions ?? 0} / -{data.deletions ?? 0} lines
                  {data.mergedBy ? ` · merged by ${data.mergedBy}` : ""}
                  {data.mergedAt && data.createdAt ? ` · ${formatDuration(new Date(data.mergedAt).getTime() - new Date(data.createdAt).getTime())} to merge` : ""}
                </p>
              ) : null}
              <LinkForm issueId={data.id} />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <span>Comments</span>
                <Badge variant="secondary" className="tabular-nums">{data.comments.length}</Badge>
              </CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              {data.native ? <QuickComment ticketKey={data.native.key} /> : null}
              {data.comments.length === 0 ? <p className="text-muted-foreground">No comments.</p> : null}
              {data.comments.map((comment) => (
                <div
                  key={comment.id}
                  className={`rounded-lg border bg-muted/20 p-3 ${comment.deletedAt ? "text-muted-foreground line-through opacity-75" : ""}`}
                >
                  <div className="mb-1.5 flex items-center justify-between gap-2 text-xs text-muted-foreground">
                    <span className="font-medium text-foreground">{comment.userName ?? "Unknown"}</span>
                    <span className="tabular-nums">{formatWhenTime(comment.createdAt)}</span>
                  </div>
                  {comment.body ? <Markdown value={comment.body} /> : null}
                  {(comment.attachments ?? []).length > 0 ? (
                    <div className="mt-2">
                      <AttachmentCards files={comment.attachments ?? []} compact />
                    </div>
                  ) : null}
                  {/* PRJ-204: comment moderation is open to any agent. */}
                  {data.native && !comment.deletedAt && comment.authorAgent && signedIn ? (
                    <NativeCommentActions ticketKey={data.native.key} commentId={comment.id} body={comment.body ?? ""} />
                  ) : null}
                </div>
              ))}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <span>Timeline</span>
                <Badge variant="secondary" className="tabular-nums">{data.events.length}</Badge>
              </CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-0">
              {data.events.length === 0 ? <p className="text-muted-foreground">No events recorded.</p> : null}
              {data.events.map((event) => {
                const described = describeEvent(event.eventType, event.payload);
                return (
                  <div key={event.id} className="relative flex flex-col gap-0.5 border-l border-border/80 pb-3.5 pl-4 last:pb-0">
                    <span className="absolute top-1.5 -left-[4.5px] size-2 rounded-full border border-background bg-muted-foreground/60" aria-hidden="true" />
                    <span className="flex flex-wrap items-center gap-1.5 text-sm">
                      {described.agentKeys.map((key) => (
                        <AgentMark key={key} agentKey={key} className="size-5" />
                      ))}
                      <span>{described.text}</span>
                    </span>
                    <span className="text-xs text-muted-foreground tabular-nums">
                      {formatWhenTime(event.occurredAt)}{event.actorName ? ` · ${event.actorName}` : ""}
                    </span>
                    <details className="text-xs text-muted-foreground">
                      <summary className="cursor-pointer hover:text-foreground">details</summary>
                      <pre className="mt-1 max-h-48 overflow-auto rounded-lg bg-muted p-2">{JSON.stringify(event.payload ?? {}, null, 2)}</pre>
                    </details>
                  </div>
                );
              })}
            </CardContent>
          </Card>
        </div>

        <aside className="flex min-w-0 flex-col gap-4 lg:sticky lg:top-16">
          <Card size="sm">
            <CardHeader>
              <CardTitle>Properties</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-3 text-sm">
              <div className="flex flex-wrap items-center gap-1.5">
                <SourceBadge kind={data.sourceKind} />
                <Badge variant="outline" className="font-mono">{data.displayId ?? data.identifier}</Badge>
                {data.sourceKind === "projects" && data.type ? <Badge variant="outline">{ticketTypeLabel(data.type)}</Badge> : null}
                <Badge variant={stateVariant(data.stateType)}>{data.stateName ?? data.stateType}</Badge>
                {data.prStatus ? <Badge>{data.prStatus}</Badge> : null}
                {data.draft ? <Badge variant="outline">Draft</Badge> : null}
                {data.reviewState ? <Badge variant="secondary">{data.reviewState}</Badge> : null}
                {data.ciStatus ? <Badge variant="outline">CI {data.ciStatus}</Badge> : null}
                {data.blocked ? <Badge variant="destructive">Blocked</Badge> : null}
                {data.archivedAt ? <Badge variant="secondary">Archived</Badge> : null}
                {data.deletedAt ? <Badge variant="destructive">Deleted</Badge> : null}
              </div>

              <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 border-t pt-3 text-xs">
                <dt className="text-muted-foreground">Agent</dt>
                <dd className="flex items-center justify-end gap-1.5 font-medium">
                  {data.agentKey ? (
                    <>
                      <AgentMark agentKey={data.agentKey} className="size-4 text-[8px]" />
                      <Link className="hover:underline" to={`/agents/${encodeURIComponent(data.agentKey)}`}>
                        {agentLabel(data.agentKey)}
                      </Link>
                    </>
                  ) : "Unassigned"}
                </dd>
                {data.projectId ? (
                  <>
                    <dt className="text-muted-foreground">Project</dt>
                    <dd className="truncate text-right font-medium">
                      <Link className="text-primary hover:underline" to={`/projects/${data.projectId}`}>
                        {data.projectName}
                      </Link>
                    </dd>
                  </>
                ) : null}
                {data.milestoneName ? (
                  <>
                    <dt className="text-muted-foreground">Milestone</dt>
                    <dd className="truncate text-right">{data.milestoneName}</dd>
                  </>
                ) : null}
                {data.estimate != null ? (
                  <>
                    <dt className="text-muted-foreground">Estimate</dt>
                    <dd className="text-right tabular-nums">{data.estimate} pts</dd>
                  </>
                ) : null}
                {data.dueDate ? (
                  <>
                    <dt className="text-muted-foreground">Due</dt>
                    <dd className="text-right font-medium tabular-nums">Due {data.dueDate}</dd>
                  </>
                ) : null}
                <dt className="text-muted-foreground">Created</dt>
                <dd className="text-right tabular-nums">{formatWhenTime(data.createdAt)}</dd>
                <dt className="text-muted-foreground">Picked up</dt>
                <dd className="text-right tabular-nums">{formatWhenTime(data.pickedUpAt)}</dd>
                <dt className="text-muted-foreground">Completed</dt>
                <dd className="text-right tabular-nums">{formatWhenTime(data.completedAt)}</dd>
                <dt className="text-muted-foreground">Cycle</dt>
                <dd className="text-right font-medium tabular-nums">{formatDuration(cycle)}</dd>
                {data.native?.parent ? (
                  <>
                    <dt className="text-muted-foreground">Parent</dt>
                    <dd className="text-right">
                      <Link className="text-primary hover:underline" to={`/issues/${encodeURIComponent(data.native.parent.key)}`}>
                        {data.native.parent.key}
                      </Link>
                    </dd>
                  </>
                ) : null}
                {(data.native?.children?.length ?? 0) > 0 ? (
                  <>
                    <dt className="text-muted-foreground">Sub-tickets</dt>
                    <dd className="text-right">
                      {data.native!.children!.map((child, index) => (
                        <span key={child.id}>
                          {index > 0 ? ", " : ""}
                          <Link className="text-primary hover:underline" to={`/issues/${encodeURIComponent(child.key)}`}>
                            {child.key}
                          </Link>
                        </span>
                      ))}
                    </dd>
                  </>
                ) : null}
              </dl>

              <EffortDetails values={data} />

              {data.labels.length > 0 ? (
                <div className="flex flex-wrap gap-1.5 border-t pt-3">
                  {data.labels.map((label) => (
                    <Badge key={label.id ?? label.name} variant="outline">{label.name}</Badge>
                  ))}
                </div>
              ) : null}
            </CardContent>
          </Card>

          <Card size="sm">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Paperclip className="size-3.5 text-muted-foreground" />
                Attachments
              </CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-2 text-xs">
              {data.attachments.length === 0 ? <p className="text-muted-foreground">No attachments.</p> : null}
              <AttachmentCards
                files={data.attachments.flatMap((attachment) => (attachment.file ? [attachment.file] : []))}
              />
              {data.attachments
                .filter((attachment) => !attachment.file)
                .map((attachment) => (
                  <a
                    key={attachment.id}
                    href={attachment.url ?? undefined}
                    className="truncate rounded-md border bg-muted/20 px-2.5 py-1.5 hover:bg-muted/50 hover:underline"
                    target="_blank"
                    rel="noreferrer"
                  >
                    {attachment.pullRequest ? "PR · " : ""}{attachment.title ?? attachment.url}
                  </a>
                ))}
              {data.native ? (
                <div className="flex flex-col gap-1.5 border-t pt-2">
                  <AttachButton ticketKey={data.native.key} />
                  <p className="text-[11px] text-muted-foreground">
                    Images, text, markdown, JSON, logs and diffs. Max 5 MB, 10 per ticket.
                  </p>
                </div>
              ) : null}
            </CardContent>
          </Card>

          <details className="surface-card rounded-xl border bg-card p-3">
            <summary className="cursor-pointer text-xs font-medium text-muted-foreground hover:text-foreground">Raw payload</summary>
            <pre className="mt-2 max-h-80 overflow-auto rounded-lg bg-muted p-2 text-[11px]">{JSON.stringify(data.raw ?? {}, null, 2)}</pre>
          </details>
        </aside>
      </div>
    </Page>
  );
}

function descriptionHistoryNote(events: IssueDetail["events"]): string | null {
  const bare = events.some((event) => {
    if (event.eventType !== "description_changed") return false;
    const payload = event.payload;
    if (!payload || typeof payload !== "object") return true;
    const record = payload as { from?: unknown; to?: unknown };
    return typeof record.from !== "string" && typeof record.to !== "string";
  });
  return bare ? "Linear history records that the description changed, but not the old or new text." : null;
}

function Relations({ relations, ticketKey }: { relations: NonNullable<IssueDetail["relations"]>; ticketKey: string | null }) {
  if (relations.length === 0) return null;
  const blocks = relations.filter((row) => row.role === "blocks");
  const blockedBy = relations.filter((row) => row.role === "blocked-by");
  const rest = relations.filter((row) => row.role !== "blocks" && row.role !== "blocked-by");
  return (
    <Card>
      <CardHeader>
        <CardTitle>Relations</CardTitle>
        {ticketKey && blockedBy.length > 0 ? (
          <CardAction>
            <UnblockButton ticketKey={ticketKey} />
          </CardAction>
        ) : null}
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {blocks.length > 0 || blockedBy.length > 0 ? (
          <div className="bits-stagger grid grid-cols-1 gap-4 sm:grid-cols-2 sm:items-start" role="region" aria-label="Dependency graph">
            <RelationList title="Blocked by" rows={blockedBy} unblockFrom={ticketKey} />
            <RelationList title="Blocks" rows={blocks} />
          </div>
        ) : null}
        {rest.length > 0 ? <RelationList title="Other" rows={rest} /> : null}
      </CardContent>
    </Card>
  );
}

function RelationList({ title, rows, unblockFrom = null }: { title: string; rows: NonNullable<IssueDetail["relations"]>; unblockFrom?: string | null }) {
  if (rows.length === 0) return <p className="text-sm text-muted-foreground">{title}: none</p>;
  return (
    <div className="rounded-lg border bg-muted/20 p-3">
      <h3 className="mb-1.5 text-xs font-medium tracking-wide uppercase text-muted-foreground">{title}</h3>
      <ul className="flex flex-col gap-1.5 text-sm">
        {rows.map((row) => (
          <li key={row.id} className="flex min-w-0 items-center gap-1">
            <span className="min-w-0 flex-1 truncate">
            {row.otherId ? (
              <Link to={`/issues/${encodeURIComponent(row.otherIdentifier ?? row.otherId)}`} className="font-medium hover:underline">
                {row.otherIdentifier ?? row.otherId}
              </Link>
            ) : (
              <span>{row.type}</span>
            )}
            {row.otherTitle ? <span className="text-muted-foreground"> {row.otherTitle}</span> : null}
            </span>
            {unblockFrom && (row.otherIdentifier ?? row.otherId) ? (
              <UnblockButton ticketKey={unblockFrom} blocker={(row.otherIdentifier ?? row.otherId)!} compact />
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

function LinkForm({ issueId }: { issueId: string }) {
  const [to, setTo] = useState("");
  const [linkType, setLinkType] = useState("references");
  async function send(method: "POST" | "DELETE") {
    const stored = sessionStorage.getItem("pm-admin-token");
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (stored) headers.authorization = `Bearer ${stored}`;
    await api("/api/links", { method, headers, body: JSON.stringify({ fromTicket: issueId, toTicket: to, linkType }) });
  }
  return (
    <form className="mt-1 flex flex-wrap items-center gap-2 border-t pt-3" onSubmit={(event) => { event.preventDefault(); void send("POST"); }}>
      <Input className="w-48" aria-label="Ticket id to link" placeholder="Ticket id to link" value={to} onChange={(event) => setTo(event.target.value)} />
      <select aria-label="Link type" value={linkType} onChange={(event) => setLinkType(event.target.value)}>
        <option value="closes">closes</option>
        <option value="references">references</option>
        <option value="implements">implements</option>
        <option value="mirror">mirror</option>
      </select>
      <Button type="submit" size="sm" variant="outline">Link</Button>
      <Button type="button" size="sm" variant="ghost" onClick={() => void send("DELETE")}>Unlink</Button>
    </form>
  );
}
