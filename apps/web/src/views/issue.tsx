import { useState } from "react";
import { describeEvent } from "@pm/core";
import { AgentMark } from "@/components/agent-mark";
import { Link, useLocation } from "react-router";
import { Markdown } from "@/components/markdown";
import { NativeCommentActions, NativeTicketActions } from "@/components/native-ticket-actions";
import { storedAgentKey } from "@/lib/agent-auth";
import { Page } from "@/components/page";
import { stateVariant } from "@/components/issue-row";
import { ErrorState, PageSkeleton } from "@/components/states";
import { issueHref, SourceBadge } from "@/components/source-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { issueJsonHref } from "@/lib/export-href";
import { ticketIdFromPathname } from "@/lib/ticket-route";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { agentLabel } from "@/lib/agents";
import { api, useApi } from "@/lib/api";
import { formatDuration, formatWhenTime } from "@/lib/format";
import type { IssueDetail } from "@/lib/types";

export function IssuePage() {
  const { pathname } = useLocation();
  const id = ticketIdFromPathname(pathname);
  const { data, error, loading } = useApi<IssueDetail>(id ? `/api/issues/${encodeURIComponent(id)}` : null);
  if (loading) return <PageSkeleton />;
  if (error || !data) return <Page title="Issue"><ErrorState message={error ?? "Not found"} /></Page>;
  const cycle = data.pickedUpAt && data.completedAt ? new Date(data.completedAt).getTime() - new Date(data.pickedUpAt).getTime() : null;
  return (
    <Page
      title={`${data.identifier ?? ""} ${data.title ?? ""}`.trim()}
      actions={
        <div className="flex items-center gap-3">
          <Button size="sm" variant="outline" asChild>
            <a href={issueJsonHref(data.displayId ?? data.identifier ?? data.id)}>Export JSON</a>
          </Button>
          {data.url && data.sourceKind !== "projects" ? <a className="text-sm text-primary hover:underline" href={data.url}>Open in {data.sourceKind === "github" ? "GitHub" : "Linear"}</a> : null}
        </div>
      }
    >
      <div className="flex max-w-4xl flex-col" style={{ gap: "var(--layout-gap)" }}>
      <div className="flex flex-wrap items-center gap-1.5">
        <SourceBadge kind={data.sourceKind} />
        <Badge variant="outline">{data.displayId ?? data.identifier}</Badge>
        {data.prStatus ? <Badge>{data.prStatus}</Badge> : null}
        {data.draft ? <Badge variant="outline">Draft</Badge> : null}
        {data.reviewState ? <Badge variant="secondary">{data.reviewState}</Badge> : null}
        {data.ciStatus ? <Badge variant="outline">CI {data.ciStatus}</Badge> : null}
        <Badge variant={stateVariant(data.stateType)}>{data.stateName ?? data.stateType}</Badge>
        {data.agentKey ? <Badge variant="secondary">{agentLabel(data.agentKey)}</Badge> : null}
        {data.projectId ? <Badge variant="outline" asChild><Link to={`/projects/${data.projectId}`}>{data.projectName}</Link></Badge> : null}
        {data.milestoneName ? <Badge variant="outline">{data.milestoneName}</Badge> : null}
        {data.blocked ? <Badge variant="destructive">Blocked</Badge> : null}
        {data.archivedAt ? <Badge variant="secondary">Archived</Badge> : null}
        {data.deletedAt ? <Badge variant="destructive">Deleted</Badge> : null}
        {data.labels.map((label) => (
          <Badge key={label.id ?? label.name} variant="outline">{label.name}</Badge>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-x-6 gap-y-2 rounded-xl border bg-card px-4 py-3 text-sm text-muted-foreground tabular-nums lg:grid-cols-4">
        <span>Created {formatWhenTime(data.createdAt)}</span>
        <span>Picked up {formatWhenTime(data.pickedUpAt)}</span>
        <span>Completed {formatWhenTime(data.completedAt)}</span>
        <span>Cycle {formatDuration(cycle)}</span>
        {data.dueDate ? <span>Due {data.dueDate}</span> : null}
        {data.estimate != null ? <span>Estimate {data.estimate}</span> : null}
        {data.native?.parent ? (
          <span>
            Parent{" "}
            <Link className="text-primary hover:underline" to={`/issues/${encodeURIComponent(data.native.parent.key)}`}>
              {data.native.parent.key}
            </Link>
          </span>
        ) : null}
        {(data.native?.children?.length ?? 0) > 0 ? (
          <span>
            Sub-tickets{" "}
            {data.native!.children!.map((child, index) => (
              <span key={child.id}>
                {index > 0 ? ", " : ""}
                <Link className="text-primary hover:underline" to={`/issues/${encodeURIComponent(child.key)}`}>
                  {child.key}
                </Link>
              </span>
            ))}
          </span>
        ) : null}
      </div>
      {data.description ? (
        <Card>
          <CardHeader>
            <CardTitle>Description</CardTitle>
          </CardHeader>
          <CardContent>
            <Markdown value={data.description} />
            {descriptionHistoryNote(data.events) ? (
              <p className="mt-3 text-sm text-muted-foreground">{descriptionHistoryNote(data.events)}</p>
            ) : null}
          </CardContent>
        </Card>
      ) : null}
      <Relations relations={data.relations ?? []} />
      {data.native ? <NativeTicketActions issue={data} /> : null}
      <Card data-testid="issue-timeline">
        <CardHeader>
          <CardTitle>{data.kind === "pull_request" ? "Tickets this pull request touches" : "Linked pull requests and issues"}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-2">
          {(data.links ?? []).length === 0 ? <p className="text-muted-foreground">No links yet.</p> : null}
          {(data.links ?? []).map((link) => (
            <div key={`${link.id}-${link.linkType}-${link.detectedBy}`} className="flex flex-wrap items-center gap-2">
              <Badge variant="outline">{link.linkType}</Badge>
              {link.detectedBy === "pr_title" || link.detectedBy === "pr_branch" || link.detectedBy === "pr_body" || link.detectedBy === "commit_message" ? <Badge variant="secondary">inferred</Badge> : null}
              {link.ciStatus ? <Badge variant="outline">CI {link.ciStatus}</Badge> : null}
              <Link to={issueHref(link)} className="hover:underline">{link.displayId ?? link.identifier}</Link>
              <span className="truncate">{link.title}</span>
              <span className="text-xs text-muted-foreground">{link.stateName}{link.mergedAt ? " · merged" : ""}</span>
            </div>
          ))}
          {data.kind === "pull_request" ? (
            <p className="text-xs text-muted-foreground">
              {data.additions ?? 0} additions · {data.deletions ?? 0} deletions
              {data.mergedBy ? ` · merged by ${data.mergedBy}` : ""}
              {data.mergedAt && data.createdAt ? ` · ${formatDuration(new Date(data.mergedAt).getTime() - new Date(data.createdAt).getTime())} to merge` : ""}
            </p>
          ) : null}
          <LinkForm issueId={data.id} />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Timeline</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {data.events.length === 0 ? <p className="text-muted-foreground">No events recorded.</p> : null}
          {data.events.map((event) => {
            const described = describeEvent(event.eventType, event.payload);
            return (
              <div key={event.id} className="flex flex-col gap-0.5 border-b pb-2">
                <span className="flex flex-wrap items-center gap-1.5">
                  {described.agentKeys.map((key) => (
                    <AgentMark key={key} agentKey={key} className="size-5" />
                  ))}
                  <span>{described.text}</span>
                </span>
                <span className="text-xs text-muted-foreground">
                  {formatWhenTime(event.occurredAt)}{event.actorName ? ` · ${event.actorName}` : ""}
                </span>
                <details className="text-xs text-muted-foreground">
                  <summary className="cursor-pointer">details</summary>
                  <pre className="mt-1 max-h-48 overflow-auto">{JSON.stringify(event.payload ?? {}, null, 2)}</pre>
                </details>
              </div>
            );
          })}
        </CardContent>
      </Card>
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Comments</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {data.comments.length === 0 ? <p className="text-muted-foreground">No comments.</p> : null}
            {data.comments.map((comment) => (
              <div key={comment.id} className={comment.deletedAt ? "text-muted-foreground line-through" : ""}>
                <div className="text-xs text-muted-foreground">{comment.userName} · {formatWhenTime(comment.createdAt)}</div>
                {comment.body ? <Markdown value={comment.body} /> : null}
                {data.native && !comment.deletedAt && comment.authorAgent &&
                (comment.authorAgent === storedAgentKey() || storedAgentKey() === "humza") ? (
                  <NativeCommentActions ticketKey={data.native.key} commentId={comment.id} body={comment.body ?? ""} />
                ) : null}
              </div>
            ))}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Attachments</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-2">
            {data.attachments.length === 0 ? <p className="text-muted-foreground">No attachments.</p> : null}
            {data.attachments.map((attachment) => (
              <a key={attachment.id} href={attachment.url ?? undefined} className="hover:underline" target="_blank" rel="noreferrer">
                {attachment.pullRequest ? "PR · " : ""}{attachment.title ?? attachment.url}
              </a>
            ))}
          </CardContent>
        </Card>
      </div>
      <details className="rounded-xl border bg-card p-4">
        <summary className="cursor-pointer text-sm font-medium">Raw payload</summary>
        <pre className="mt-3 max-h-96 overflow-auto text-xs">{JSON.stringify(data.raw ?? {}, null, 2)}</pre>
      </details>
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

function Relations({ relations }: { relations: NonNullable<IssueDetail["relations"]> }) {
  if (relations.length === 0) return null;
  const blocks = relations.filter((row) => row.role === "blocks");
  const blockedBy = relations.filter((row) => row.role === "blocked-by");
  const rest = relations.filter((row) => row.role !== "blocks" && row.role !== "blocked-by");
  return (
    <Card>
      <CardHeader>
        <CardTitle>Relations</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {blocks.length > 0 || blockedBy.length > 0 ? (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 sm:items-start" role="region" aria-label="Dependency graph">
            <RelationList title="Blocked by" rows={blockedBy} />
            <RelationList title="Blocks" rows={blocks} />
          </div>
        ) : null}
        {rest.length > 0 ? <RelationList title="Other" rows={rest} /> : null}
      </CardContent>
    </Card>
  );
}

function RelationList({ title, rows }: { title: string; rows: NonNullable<IssueDetail["relations"]> }) {
  if (rows.length === 0) return <p className="text-sm text-muted-foreground">{title}: none</p>;
  return (
    <div>
      <h3 className="mb-1 text-sm font-medium">{title}</h3>
      <ul className="flex flex-col gap-1 text-sm">
        {rows.map((row) => (
          <li key={row.id}>
            {row.otherId ? (
              <Link to={`/issues/${encodeURIComponent(row.otherIdentifier ?? row.otherId)}`} className="hover:underline">
                {row.otherIdentifier ?? row.otherId}
              </Link>
            ) : (
              <span>{row.type}</span>
            )}
            {row.otherTitle ? <span className="text-muted-foreground"> {row.otherTitle}</span> : null}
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
    <form className="mt-2 flex flex-wrap items-center gap-2 border-t pt-3" onSubmit={(event) => { event.preventDefault(); void send("POST"); }}>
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

