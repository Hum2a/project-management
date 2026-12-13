import { useState } from "react";
import { describeEvent } from "@pm/core";
import { AgentMark } from "@/components/agent-mark";
import { Link, useParams } from "react-router";
import { Markdown } from "@/components/markdown";
import { Page } from "@/components/page";
import { stateVariant } from "@/components/issue-row";
import { ErrorState, PageSkeleton } from "@/components/states";
import { issueHref, SourceBadge } from "@/components/source-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { issueJsonHref } from "@/lib/export-href";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { agentLabel } from "@/lib/agents";
import { api, useApi } from "@/lib/api";
import { formatDuration, formatWhenTime } from "@/lib/format";
import type { IssueDetail } from "@/lib/types";

export function IssuePage() {
  const { id = "" } = useParams();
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
          {data.url ? <a className="text-sm text-primary hover:underline" href={data.url}>Open in {data.sourceKind === "github" ? "GitHub" : "Linear"}</a> : null}
        </div>
      }
    >
      <div className="flex flex-wrap gap-1.5">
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
        {data.labels.map((label) => (
          <Badge key={label.id ?? label.name} variant="outline">{label.name}</Badge>
        ))}
      </div>
      <div className="grid gap-2 text-muted-foreground sm:grid-cols-2 lg:grid-cols-4">
        <span>Created {formatWhenTime(data.createdAt)}</span>
        <span>Picked up {formatWhenTime(data.pickedUpAt)}</span>
        <span>Completed {formatWhenTime(data.completedAt)}</span>
        <span>Cycle {formatDuration(cycle)}</span>
      </div>
      {data.description ? (
        <Card>
          <CardHeader>
            <CardTitle>Description</CardTitle>
          </CardHeader>
          <CardContent><Markdown value={data.description} /></CardContent>
        </Card>
      ) : null}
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
      <div className="grid gap-3 lg:grid-cols-2">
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
      <details className="rounded-xl border p-3">
        <summary className="cursor-pointer text-sm font-medium">Raw payload</summary>
        <pre className="mt-3 max-h-96 overflow-auto text-xs">{JSON.stringify(data.raw ?? {}, null, 2)}</pre>
      </details>
    </Page>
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
    <form className="mt-2 flex flex-wrap items-center gap-2" onSubmit={(event) => { event.preventDefault(); void send("POST"); }}>
      <input className="h-8 rounded-md border bg-transparent px-2 text-sm" placeholder="Ticket id to link" value={to} onChange={(event) => setTo(event.target.value)} />
      <select className="h-8 rounded-md border bg-transparent px-2 text-sm" value={linkType} onChange={(event) => setLinkType(event.target.value)}>
        <option value="closes">closes</option>
        <option value="references">references</option>
        <option value="implements">implements</option>
        <option value="mirror">mirror</option>
      </select>
      <button type="submit" className="text-sm text-primary">Link</button>
      <button type="button" className="text-sm text-muted-foreground" onClick={() => void send("DELETE")}>Unlink</button>
    </form>
  );
}

