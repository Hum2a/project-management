import { TicketTypePicker } from "@/components/ticket-type-picker";
import { CollapsiblePanel } from "@/components/collapsible-section";
import { useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { applySearchToParams, groupIssues, isIssueGroup, priorityLabel, SEARCH_HINTS, type IssueGroupBy } from "@pm/core";
import { ArrowUpDown, ChevronDown, ChevronUp, Download, Eye, Kanban, RotateCcw, Search, SlidersHorizontal } from "@/components/animate-ui";
import { Columns3, LayoutList, Table2, X } from "lucide-react";
import { AgentMark } from "@/components/agent-mark";
import { HistoricalIssues } from "@/components/historical";
import { IssueBoard, IssueGroups } from "@/components/issue-layouts";
import { TimeTravelBar } from "@/components/time-travel-bar";
import { SavedViewsBar } from "@/components/saved-views-bar";
import { IssuePeekSheet } from "@/components/issue-peek-sheet";
import { BulkTriageBar, IssueSelectCheckbox } from "@/components/bulk-triage";
import { toggleSelection } from "@/lib/desk";
import { pushPreference, usePreferenceRefresh } from "@/lib/preferences-sync";
import { QuickAddTicket } from "@/components/quick-add-ticket";
import { MobileFrame } from "@/components/mobile-frame";
import { MobileIssues } from "@/components/mobile/issues";
import { IssueMeta, IssueTitle, stateVariant } from "@/components/issue-row";
import { issueHref } from "@/components/source-badge";
import { ToolbarCard } from "@/components/ui-kit";
import { useLayoutMode } from "@/hooks/use-layout";
import { isShortcutSuppressed, isTypingTarget } from "@/lib/keyboard";
import { Page } from "@/components/page";
import { EmptyState, ErrorState, PageSkeleton } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { registerFocusIssuesSearch } from "@/lib/shortcut-actions";
import { issuesCsvHref } from "@/lib/export-href";
import { useApi, useSourcedApi } from "@/lib/api";
import { agentLabel, groupedAgentOptions } from "@/lib/agents";
import { formatDuration, formatWhen } from "@/lib/format";
import type { IssueItem, MetaResponse } from "@/lib/types";

const COLUMN_KEY = "pm-issue-columns";

const SORT_OPTIONS = [
  { value: "updated", label: "Updated" },
  { value: "created", label: "Created" },
  { value: "priority", label: "Priority" },
  { value: "state", label: "State" },
  { value: "agent", label: "Agent" },
  { value: "project", label: "Project" },
  { value: "title", label: "Title" },
  { value: "identifier", label: "Identifier" },
  { value: "estimate", label: "Estimate" },
  { value: "completed", label: "Completed" },
] as const;

const PAGE_SIZE_OPTIONS = [20, 40, 60, 100] as const;

const COLUMNS = [
  { key: "identifier", label: "Identifier" },
  { key: "title", label: "Title" },
  { key: "state", label: "State" },
  { key: "agent", label: "Agent" },
  { key: "project", label: "Project" },
  { key: "priority", label: "Priority" },
  { key: "estimate", label: "Estimate" },
  { key: "created", label: "Created" },
  { key: "updated", label: "Updated" },
  { key: "completed", label: "Completed" },
  { key: "cycle", label: "Cycle time" },
] as const;

type ColumnKey = (typeof COLUMNS)[number]["key"];

const ADVANCED_FILTER_KEYS = [
  "notAgent",
  "milestone",
  "notState",
  "label",
  "notPriority",
  "estimate",
  "team",
  "assignee",
  "cycle",
  "hasPr",
  "archived",
  "from",
  "to",
] as const;

const ALL_FILTER_KEYS = [
  "q",
  "agent",
  "project",
  "state",
  "type",
  "priority",
  "blocked",
  "stale",
  "deleted",
  "noagent",
  "nopickup",
  "unknownagent",
  "noproject",
  ...ADVANCED_FILTER_KEYS,
] as const;


export function IssueTable({
  issues,
  columns,
  sort,
  dir,
  onSort,
  onPeek,
  bulkIds,
  onBulkToggle,
  onSelectAll,
}: {
  issues: IssueItem[];
  columns: ColumnKey[];
  sort: string;
  dir: "asc" | "desc";
  onSort: (key: ColumnKey) => void;
  onPeek: (issue: IssueItem) => void;
  bulkIds: ReadonlySet<string>;
  onBulkToggle: (issue: IssueItem, event: MouseEvent<HTMLInputElement>) => void;
  onSelectAll: () => void;
}) {
  const visible = COLUMNS.filter((column) => column.key === "title" || columns.includes(column.key));
  return (
    <CollapsiblePanel label="Issue table" className="surface-card overflow-hidden rounded-xl border bg-card">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="w-10">
              <input
                type="checkbox"
                className="size-4 accent-primary"
                aria-label="Select all on this page"
                checked={issues.length > 0 && issues.every((issue) => bulkIds.has(issue.id))}
                onChange={onSelectAll}
              />
            </TableHead>
            {visible.map((column) => (
              <TableHead key={column.key}>
                <button type="button" className="inline-flex items-center gap-1 hover:text-foreground hover:underline" onClick={() => onSort(column.key)}>
                  {column.label}
                  {sort === column.key ? <span aria-hidden="true">{dir === "asc" ? "↑" : "↓"}</span> : null}
                </button>
              </TableHead>
            ))}
            <TableHead className="w-10"><span className="sr-only">Quick look</span></TableHead>
          </TableRow>
        </TableHeader>
        <TableBody className="bits-stagger">
          {issues.map((issue) => (
            <TableRow key={issue.id} className="hover:bg-muted/40">
              <TableCell>
                <IssueSelectCheckbox issue={issue} checked={bulkIds.has(issue.id)} onToggle={(event) => onBulkToggle(issue, event)} />
              </TableCell>
              {visible.map((column) => (
                <TableCell key={column.key} className={column.key === "title" ? "max-w-80" : "whitespace-nowrap"}>
                  <Cell column={column.key} issue={issue} />
                </TableCell>
              ))}
              <TableCell className="w-10">
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  aria-label={`Quick look at ${issue.displayId ?? issue.identifier ?? issue.title ?? "issue"}`}
                  title="Quick look (Space)"
                  onClick={() => onPeek(issue)}
                >
                  <Eye className="size-4" />
                </Button>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </CollapsiblePanel>
  );
}

export function Cell({ column, issue }: { column: ColumnKey; issue: IssueItem }) {
  if (column === "identifier" || column === "title") {
    return column === "title" ? <IssueTitle issue={issue} /> : <span className="font-mono text-xs text-muted-foreground">{issue.identifier}</span>;
  }
  if (column === "state") return <Badge variant={stateVariant(issue.stateType)}>{issue.stateName ?? issue.stateType ?? "—"}</Badge>;
  if (column === "agent") {
    return issue.agentKey ? (
      <span className="inline-flex items-center gap-1.5">
        <AgentMark agentKey={issue.agentKey} className="size-4 text-[8px]" />
        {agentLabel(issue.agentKey)}
      </span>
    ) : "—";
  }
  if (column === "project") return issue.projectName ?? "—";
  if (column === "priority") return priorityLabel(issue.priority);
  if (column === "estimate") return issue.estimate == null ? "—" : String(issue.estimate);
  if (column === "created") return formatWhen(issue.createdAt);
  if (column === "updated") return formatWhen(issue.updatedAt);
  if (column === "completed") return formatWhen(issue.completedAt);
  return formatDuration(cycleMs(issue));
}

export function cycleMs(issue: IssueItem): number | null {
  if (!issue.pickedUpAt || !issue.completedAt) return null;
  const ms = new Date(issue.completedAt).getTime() - new Date(issue.pickedUpAt).getTime();
  return Number.isFinite(ms) && ms >= 0 ? ms : null;
}

export function setFilterPage(params: URLSearchParams, setParams: (next: URLSearchParams) => void, page: number) {
  const next = new URLSearchParams(params);
  if (page <= 1) next.delete("page");
  else next.set("page", String(page));
  setParams(next);
}

export function Filter({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string; group?: string }[];
}) {
  const choices = options.filter((option) => option.value);
  if (value !== "all" && !choices.some((option) => option.value === value)) {
    choices.unshift({ value, label: value });
  }
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger size="sm" aria-label={label}>
        <SelectValue placeholder={label} />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="all">{label}</SelectItem>
        {[...new Set(choices.map((option) => option.group ?? ""))].map((group) => {
          const inGroup = choices.filter((option) => (option.group ?? "") === group);
          const items = inGroup.map((option) => (
            <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
          ));
          return group ? (
            <SelectGroup key={group}>
              <SelectLabel>{group}</SelectLabel>
              {items}
            </SelectGroup>
          ) : (
            items
          );
        })}
      </SelectContent>
    </Select>
  );
}

export function announceIssue(issue: IssueItem | undefined, setAnnouncement: (value: string) => void) {
  if (!issue) return;
  setAnnouncement(`${issue.identifier ?? "Issue"}: ${issue.title ?? "Untitled"}`);
}

export function readColumns(): ColumnKey[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(COLUMN_KEY) ?? "null") as unknown;
    if (!Array.isArray(parsed)) return COLUMNS.map((column) => column.key);
    const known = new Set(COLUMNS.map((column) => column.key));
    const selected = parsed.filter((key): key is ColumnKey => typeof key === "string" && known.has(key as ColumnKey));
    return selected.length > 0 ? selected : COLUMNS.map((column) => column.key);
  } catch {
    return COLUMNS.map((column) => column.key);
  }
}
