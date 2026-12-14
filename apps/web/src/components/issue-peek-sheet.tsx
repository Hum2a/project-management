import { Link } from "react-router";
import { stateVariant } from "@/components/issue-row";
import { Markdown } from "@/components/markdown";
import { PageSkeleton } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { agentLabel } from "@/lib/agents";
import { useApi } from "@/lib/api";
import { formatDuration, formatWhenTime } from "@/lib/format";
import type { IssueDetail } from "@/lib/types";

export function IssuePeekSheet({
  issueRef,
  open,
  onOpenChange,
}: {
  issueRef: { id: string; identifier: string | null; displayId?: string | null } | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const path = issueRef && open ? `/api/issues/${encodeURIComponent(issueRef.displayId ?? issueRef.identifier ?? issueRef.id)}` : null;
  const { data, loading, error } = useApi<IssueDetail>(path);

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-lg">
        <SheetHeader className="border-b px-4 py-3 text-left">
          <SheetTitle className="text-base leading-snug">
            {issueRef?.displayId ?? issueRef?.identifier ? `${issueRef.displayId ?? issueRef.identifier} ` : ""}
            {data?.title ?? "Issue preview"}
          </SheetTitle>
          <SheetDescription className="sr-only">Side peek preview of the selected issue.</SheetDescription>
        </SheetHeader>
        <ScrollArea className="flex-1 px-4 py-3">
          {loading ? <PageSkeleton /> : null}
          {error ? <p className="text-destructive">{error}</p> : null}
          {data ? <IssuePeekBody issue={data} /> : null}
        </ScrollArea>
        {issueRef ? (
          <div className="flex gap-2 border-t p-4">
            <Button asChild size="sm">
              <Link to={`/issues/${encodeURIComponent(issueRef.displayId ?? issueRef.identifier ?? issueRef.id)}`} onClick={() => onOpenChange(false)}>
                Open issue
              </Link>
            </Button>
            {data?.url ? (
              <Button asChild size="sm" variant="outline">
                <a href={data.url} target="_blank" rel="noreferrer">
                  Linear
                </a>
              </Button>
            ) : null}
          </div>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}

function IssuePeekBody({ issue }: { issue: IssueDetail }) {
  const cycle =
    issue.pickedUpAt && issue.completedAt
      ? new Date(issue.completedAt).getTime() - new Date(issue.pickedUpAt).getTime()
      : null;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap gap-1.5">
        <Badge variant={stateVariant(issue.stateType)}>{issue.stateName ?? issue.stateType}</Badge>
        {issue.agentKey ? <Badge variant="secondary">{agentLabel(issue.agentKey)}</Badge> : null}
        {issue.blocked ? <Badge variant="destructive">Blocked</Badge> : null}
      </div>
      <div className="grid grid-cols-1 gap-1 text-sm text-muted-foreground">
        <span>Updated {formatWhenTime(issue.updatedAt)}</span>
        <span>Cycle {formatDuration(cycle)}</span>
      </div>
      {issue.description ? (
        <div>
          <h3 className="mb-1 text-sm font-medium">Description</h3>
          <Markdown value={issue.description} />
        </div>
      ) : null}
      {issue.comments.length > 0 ? (
        <div>
          <h3 className="mb-2 text-sm font-medium">Latest comments</h3>
          <ul className="flex flex-col gap-2 text-sm">
            {issue.comments.slice(-3).map((comment) => (
              <li key={comment.id}>
                <span className="text-xs text-muted-foreground">{comment.userName}</span>
                {comment.body ? <Markdown value={comment.body} /> : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}