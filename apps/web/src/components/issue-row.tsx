import { ticketTypeLabel } from "@pm/core";
import { Link } from "react-router";
import { AgentMark } from "@/components/agent-mark";
import { EffortBadges } from "@/components/ticket-effort-badges";
import { issueHref, SourceBadge } from "@/components/source-badge";
import { Badge } from "@/components/ui/badge";
import type { IssueItem } from "@/lib/types";
import { agentLabel } from "@/lib/agents";
import { formatWhen } from "@/lib/format";

export function stateVariant(type: string | null): "default" | "secondary" | "outline" | "destructive" {
  if (type === "completed") return "default";
  if (type === "canceled") return "destructive";
  if (type === "started") return "secondary";
  return "outline";
}

export function IssueTitle({ issue }: { issue: Pick<IssueItem, "id" | "identifier" | "displayId" | "sourceKind" | "title"> }) {
  return (
    <Link to={issueHref(issue)} className="group flex min-w-0 items-baseline gap-2">
      <SourceBadge kind={issue.sourceKind} />
      <span className="shrink-0 font-medium text-muted-foreground">{issue.displayId ?? issue.identifier}</span>
      <span className="truncate group-hover:underline">{issue.title}</span>
    </Link>
  );
}

export function IssueMeta({ issue }: { issue: IssueItem }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {issue.sourceKind === "projects" && issue.type ? <Badge variant="outline">{ticketTypeLabel(issue.type)}</Badge> : null}
      <Badge variant={stateVariant(issue.stateType)}>{issue.stateName ?? issue.stateType ?? "Unknown"}</Badge>
      <EffortBadges values={issue} compact />
      {issue.blocked ? <Badge variant="destructive">Blocked</Badge> : null}
      {issue.archivedAt ? <Badge variant="outline">Archived</Badge> : null}
      {issue.deletedAt ? <Badge variant="outline">Deleted</Badge> : null}
      {issue.agentKey ? (
        <span className="inline-flex items-center gap-1 text-muted-foreground">
          <AgentMark agentKey={issue.agentKey} className="size-4 text-[8px]" />
          {agentLabel(issue.agentKey)}
        </span>
      ) : null}
      {issue.projectName ? <span className="max-w-40 truncate text-muted-foreground">{issue.projectName}</span> : null}
      <span className="text-muted-foreground tabular-nums">{formatWhen(issue.updatedAt ?? issue.createdAt)}</span>
    </div>
  );
}
