import { useState } from "react";
import { Link } from "react-router";
import { groupIssues, priorityLabel, type IssueGroupBy } from "@pm/core";
import { AgentMark } from "@/components/agent-mark";
import { IssueSelectCheckbox } from "@/components/bulk-triage";
import { CollapsibleSection } from "@/components/collapsible-section";
import type { MouseEvent } from "react";
import { issueHref } from "@/components/source-badge";
import { agentLabel } from "@/lib/agents";
import type { IssueItem } from "@/lib/types";

export function IssueBoard({
  issues,
  selectedId,
  onSelect,
  bulkIds,
  onBulkToggle,
}: {
  issues: IssueItem[];
  selectedId: string | null;
  onSelect: (issue: IssueItem) => void;
  bulkIds?: ReadonlySet<string>;
  onBulkToggle?: (issue: IssueItem, event: MouseEvent<HTMLInputElement>) => void;
}) {
  const columns = groupIssues(issues, "state");
  return (
    <div className="bits-stagger flex gap-3 overflow-x-auto pb-2" role="region" aria-label="Issue board" data-readonly="true">
      {columns.map((column) => (
        <CollapsibleSection
          key={column.key}
          aria-label={`${column.label} column`}
          collapseKey={`board:${column.key}`}
          className="w-64 shrink-0 gap-2 rounded-xl border bg-muted/30 p-2"
          contentClassName="gap-2"
          header={
            <header className="flex min-w-0 flex-1 items-center justify-between gap-2 px-1 text-xs font-medium">
              <span className="min-w-0 truncate">{column.label}</span>
              <span className="tabular-nums text-muted-foreground">{column.issues.length}</span>
            </header>
          }
        >
          {column.issues.map((issue) => (
            <article
              key={issue.id}
              data-motion-card=""
              className={`rounded-lg border bg-background p-2 transition-all duration-200 ${issue.id === selectedId ? "ring-2 ring-ring" : ""}`}
              onClick={() => onSelect(issue)}
            >
              <div className="flex items-center gap-2 text-xs">
                {bulkIds && onBulkToggle ? (
                  <IssueSelectCheckbox issue={issue} checked={bulkIds.has(issue.id)} onToggle={(event) => onBulkToggle(issue, event)} />
                ) : null}
                <AgentMark agentKey={issue.agentKey} className="size-4 text-[8px]" />
                <span className="text-muted-foreground">{issue.identifier ?? "—"}</span>
                <span className="ml-auto">{priorityLabel(issue.priority)}</span>
              </div>
              <Link to={issueHref(issue)} className="mt-1 block text-sm font-medium">
                {issue.title ?? "Untitled"}
              </Link>
            </article>
          ))}
        </CollapsibleSection>
      ))}
    </div>
  );
}

export function IssueGroups({
  issues,
  by,
  selectedId,
  onSelect,
  rowRef,
  bulkIds,
  onBulkToggle,
}: {
  issues: IssueItem[];
  by: IssueGroupBy;
  selectedId: string | null;
  onSelect: (issue: IssueItem) => void;
  rowRef: (issue: IssueItem, node: HTMLDivElement | null) => void;
  bulkIds?: ReadonlySet<string>;
  onBulkToggle?: (issue: IssueItem, event: MouseEvent<HTMLInputElement>) => void;
}) {
  const groups = groupIssues(issues, by).map((group) => ({
    ...group,
    label: by === "agent" && group.label !== "No agent" ? agentLabel(group.label) : group.label,
  }));
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  return (
    <div className="flex flex-col gap-3">
      {groups.map((group) => {
        const open = !collapsed[group.key];
        return (
          <section key={group.key}>
            <button
              type="button"
              className="flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-sm font-medium hover:bg-accent"
              aria-expanded={open}
              onClick={() => setCollapsed((current) => ({ ...current, [group.key]: open }))}
            >
              <span aria-hidden="true">{open ? "▾" : "▸"}</span>
              <span>{group.label}</span>
              <span className="text-xs tabular-nums text-muted-foreground">{group.issues.length}</span>
            </button>
            {open ? (
              <div className="bits-stagger mt-1 flex flex-col">
                {group.issues.map((issue) => (
                  <div
                    key={issue.id}
                    ref={(node) => rowRef(issue, node)}
                    role="option"
                    aria-selected={issue.id === selectedId}
                    className={`flex items-center gap-2.5 rounded-md px-2 py-2 ${issue.id === selectedId ? "bg-accent/50 ring-2 ring-ring" : ""}`}
                    onMouseEnter={() => onSelect(issue)}
                    onClick={() => onSelect(issue)}
                  >
                    {bulkIds && onBulkToggle ? (
                      <IssueSelectCheckbox issue={issue} checked={bulkIds.has(issue.id)} onToggle={(event) => onBulkToggle(issue, event)} />
                    ) : null}
                    <Link to={issueHref(issue)} className="min-w-0 truncate text-sm font-medium">
                      {issue.identifier ? `${issue.identifier} ` : ""}
                      {issue.title ?? "Untitled"}
                    </Link>
                  </div>
                ))}
              </div>
            ) : null}
          </section>
        );
      })}
    </div>
  );
}
