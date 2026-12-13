import { useState } from "react";
import { Link } from "react-router";
import { groupIssues, priorityLabel, type IssueGroupBy } from "@pm/core";
import { AgentMark } from "@/components/agent-mark";
import { issueHref } from "@/components/source-badge";
import { agentLabel } from "@/lib/agents";
import type { IssueItem } from "@/lib/types";

export function IssueBoard({
  issues,
  selectedId,
  onSelect,
}: {
  issues: IssueItem[];
  selectedId: string | null;
  onSelect: (issue: IssueItem) => void;
}) {
  const columns = groupIssues(issues, "state");
  return (
    <div className="flex gap-3 overflow-x-auto pb-2" role="region" aria-label="Issue board" data-readonly="true">
      {columns.map((column) => (
        <section key={column.key} className="flex w-64 shrink-0 flex-col gap-2 rounded-xl border bg-muted/30 p-2">
          <header className="flex items-center justify-between px-1 text-xs font-medium">
            <span>{column.label}</span>
            <span className="tabular-nums text-muted-foreground">{column.issues.length}</span>
          </header>
          {column.issues.map((issue) => (
            <article
              key={issue.id}
              className={`rounded-lg border bg-background p-2 ${issue.id === selectedId ? "ring-2 ring-ring" : ""}`}
              onClick={() => onSelect(issue)}
            >
              <div className="flex items-center gap-2 text-xs">
                <AgentMark agentKey={issue.agentKey} className="size-4 text-[8px]" />
                <span className="text-muted-foreground">{issue.identifier ?? "—"}</span>
                <span className="ml-auto">{priorityLabel(issue.priority)}</span>
              </div>
              <Link to={issueHref(issue)} className="mt-1 block text-sm font-medium">
                {issue.title ?? "Untitled"}
              </Link>
            </article>
          ))}
        </section>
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
}: {
  issues: IssueItem[];
  by: IssueGroupBy;
  selectedId: string | null;
  onSelect: (issue: IssueItem) => void;
  rowRef: (issue: IssueItem, node: HTMLDivElement | null) => void;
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
              <div className="mt-1 flex flex-col">
                {group.issues.map((issue) => (
                  <div
                    key={issue.id}
                    ref={(node) => rowRef(issue, node)}
                    role="option"
                    aria-selected={issue.id === selectedId}
                    className={`rounded-md px-2 py-2 ${issue.id === selectedId ? "bg-accent/50 ring-2 ring-ring" : ""}`}
                    onMouseEnter={() => onSelect(issue)}
                    onClick={() => onSelect(issue)}
                  >
                    <Link to={issueHref(issue)} className="text-sm font-medium">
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
