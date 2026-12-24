import { applySearchToParams, priorityLabel, ticketTypeLabel } from "@pm/core";
import { Input } from "@/components/ui/input";
import { EmptyState } from "@/components/states";
import { issueHref } from "@/components/source-badge";
import { TicketTypePicker } from "@/components/ticket-type-picker";
import { agentLabel } from "@/lib/agents";
import { useEffect, useState, type MouseEvent, type ReactNode } from "react";
import { IssueSelectCheckbox } from "@/components/bulk-triage";
import { Link } from "react-router";
import { IssueMeta } from "@/components/issue-row";
import { MobileFrame } from "@/components/mobile-frame";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import { issuesCsvHref } from "@/lib/export-href";
import type { IssueItem, MetaResponse } from "@/lib/types";

const CHIPS = [
  { id: "all", label: "All" },
  { id: "started", label: "In progress" },
  { id: "review", label: "In review" },
  { id: "completed", label: "Done" },
  { id: "blocked", label: "Blocked" },
] as const;

export function MobileIssues({
  params,
  setParams,
  meta,
  issues,
  total,
  page,
  pages,
  top,
  insights,
  bulkBar,
  bulkIds,
  onBulkToggle,
}: {
  params: URLSearchParams;
  setParams: (next: URLSearchParams) => void;
  meta: MetaResponse;
  issues: IssueItem[];
  total: number;
  page: number;
  pages: number;
  top?: ReactNode;
  insights?: ReactNode;
  bulkBar?: ReactNode;
  bulkIds?: ReadonlySet<string>;
  onBulkToggle?: (issue: IssueItem, event: MouseEvent<HTMLInputElement>) => void;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(() => new URLSearchParams(params));
  const query = params.get("q") ?? "";
  const [search, setSearch] = useState(query);
  useEffect(() => setSearch(query), [query]);
  const filterLabels: Record<string, string> = {
    agent: "Agent", notAgent: "Exclude agents", project: "Project", notProject: "Exclude projects",
    state: "Status", notState: "Exclude statuses", label: "Label", notLabel: "Exclude labels",
    type: "Type", priority: "Priority", notPriority: "Exclude priorities", blocked: "Blocked",
    stale: "Stale", deleted: "Deleted", noagent: "Unassigned", nopickup: "No pickup",
    unknownagent: "Unknown agent", noproject: "No project", milestone: "Milestone",
    notMilestone: "Exclude milestones", hasPr: "Pull request", estimate: "Estimate", team: "Team",
    notTeam: "Exclude teams", assignee: "Assignee", notAssignee: "Exclude assignees",
    cycle: "Cycle", notCycle: "Exclude cycles", archived: "Archive", from: "From", to: "To",
  };
  const filters = [...params].filter(([key, value]) => Object.hasOwn(filterLabels, key) && value);
  const hasSearch = Boolean(query || filters.length || params.get("range"));

  function clearFilters() {
    const next = new URLSearchParams(params);
    for (const key of [...Object.keys(filterLabels), "q", "range", "page"]) next.delete(key);
    setSearch("");
    setParams(next);
    setOpen(false);
  }

  function filterText(key: string, value: string) {
    if (key === "agent" && !value.includes(",")) return agentLabel(value);
    if (key === "project") return meta.projects.find((project) => project.id === value)?.name ?? value;
    if (key === "type") return ticketTypeLabel(value);
    if (key === "priority" && /^\d$/.test(value)) return priorityLabel(Number(value));
    if (key === "state") return ({ started: "In progress", review: "In review", completed: "Done" } as Record<string, string>)[value] ?? value;
    return value;
  }

  function applyChip(id: string) {
    const next = new URLSearchParams(params);
    next.delete("page");
    next.delete("state");
    next.delete("blocked");
    if (id === "started") next.set("state", "started");
    if (id === "review") next.set("state", "review");
    if (id === "completed") next.set("state", "completed");
    if (id === "blocked") next.set("blocked", "1");
    setParams(next);
  }

  function pressed(id: string) {
    if (id === "all") return !params.get("state") && params.get("blocked") !== "1";
    if (id === "started") return params.get("state") === "started";
    if (id === "review") return params.get("state") === "review";
    if (id === "completed") return params.get("state") === "completed";
    return params.get("blocked") === "1";
  }

  return (
    <MobileFrame title="Issues" description={`${total.toLocaleString()} ${total === 1 ? "issue" : "issues"}`}>
      {top ? <div className="mb-3">{top}</div> : null}
      <form className="mb-3 flex gap-2" onSubmit={(event) => {
        event.preventDefault();
        const next = applySearchToParams(params, search);
        setSearch(next.get("q") ?? "");
        setParams(next);
      }}>
        <Input
          type="search"
          aria-label="Search issues"
          placeholder="Search by title or ID"
          className="min-h-11 min-w-0 flex-1 text-base"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <Button type="submit" className="min-h-11">Search</Button>
      </form>
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex flex-1 gap-2 overflow-x-auto pb-3" role="group" aria-label="Quick status filters">
          {CHIPS.map((chip) => (
            <button
              key={chip.id}
              type="button"
              aria-pressed={pressed(chip.id)}
              className={cn(
                "min-h-11 shrink-0 rounded-full px-4 text-sm",
                pressed(chip.id) ? "bg-primary text-primary-foreground" : "bg-muted text-foreground",
              )}
              onClick={() => applyChip(chip.id)}
            >
              {chip.label}
            </button>
          ))}
        </div>
        <Button
          type="button"
          variant="outline"
          data-testid="filters-button"
          className="min-h-11 shrink-0"
          onClick={() => {
            setDraft(new URLSearchParams(params));
            setOpen(true);
          }}
        >
          Filters{filters.length ? ` (${filters.length})` : ""}
        </Button>
      </div>
      {hasSearch ? (
        <div className="mb-3 flex flex-wrap items-center gap-2" role="group" aria-label="Applied filters">
          {filters.map(([key, value], index) => (
            <Button key={`${key}-${index}`} variant="secondary" size="sm" className="min-h-11 max-w-full"
              aria-label={`Remove ${filterLabels[key]} filter`}
              onClick={() => {
                const next = new URLSearchParams(params);
                next.delete(key, value);
                next.delete("page");
                if (key === "from" || key === "to") next.delete("range");
                setParams(next);
              }}>
              <span className="truncate">{filterLabels[key]}{value === "1" && ["blocked", "stale", "noagent", "nopickup", "unknownagent", "noproject"].includes(key) ? "" : ` · ${filterText(key, value)}`}</span>
              <span aria-hidden>×</span>
            </Button>
          ))}
          <Button variant="ghost" size="sm" className="min-h-11" onClick={clearFilters}>Clear filters</Button>
        </div>
      ) : null}
      {insights ? <div className="mb-3">{insights}</div> : null}
      {bulkBar ? <div className="mb-3">{bulkBar}</div> : null}
      {issues.length === 0 ? (
        <EmptyState
          title={hasSearch ? "No matching issues" : "No issues"}
          description={hasSearch ? "Try a different search or remove a filter." : "Tickets will appear here when available."}
          action={hasSearch ? <Button variant="outline" onClick={clearFilters}>Reset search and filters</Button> : undefined}
        />
      ) : null}
      <div className="bits-stagger flex flex-col gap-3">
        {issues.map((issue) => (
          <div key={issue.id} className="flex min-w-0 items-start gap-2.5 rounded-xl border p-3 transition-all duration-200">
            {bulkIds && onBulkToggle ? (
              <span className="flex min-h-11 items-center">
                <IssueSelectCheckbox issue={issue} checked={bulkIds.has(issue.id)} onToggle={(event) => onBulkToggle(issue, event)} />
              </span>
            ) : null}
            <Link
              data-testid="issue-card"
              to={issueHref(issue)}
              className="flex min-h-14 min-w-0 flex-1 flex-col gap-2"
            >
              <span className="flex min-w-0 items-baseline gap-2">
                <span className="shrink-0 font-medium text-muted-foreground">{issue.identifier}</span>
                <span className="min-w-0 break-words font-medium">{issue.title}</span>
              </span>
              <IssueMeta issue={issue} />
            </Link>
          </div>
        ))}
      </div>
      {pages > 1 ? <div className="mt-4 flex items-center gap-2">
        <Button className="min-h-11" variant="outline" disabled={page <= 1} onClick={() => setPage(params, setParams, page - 1)}>
          Previous
        </Button>
        <span className="text-muted-foreground tabular-nums">
          {page} / {pages}
        </span>
        <Button className="min-h-11" variant="outline" disabled={page >= pages} onClick={() => setPage(params, setParams, page + 1)}>
          Next
        </Button>
      </div> : null}
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent
          side="bottom"
          data-testid="filters-drawer"
          className="h-[min(40rem,85dvh)] overflow-hidden data-[side=bottom]:max-h-[85dvh]"
        >
          <SheetHeader>
            <SheetTitle>Filters</SheetTitle>
            <SheetDescription>Choose which issues to show.</SheetDescription>
          </SheetHeader>
          <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4">
            <Choice label="Agent" value={draft.get("agent") ?? "all"} options={[{ value: "all", label: "All" }, ...meta.agents.map((agent) => ({ value: agent, label: agentLabel(agent) }))]} onChange={(value) => setDraftKey(draft, setDraft, "agent", value)} />
            <Choice label="Project" value={draft.get("project") ?? "all"} options={[{ value: "all", label: "All" }, ...meta.projects.map((project) => ({ value: project.id, label: project.name ?? project.id }))]} onChange={(value) => setDraftKey(draft, setDraft, "project", value)} />
            <Choice label="State" value={draft.get("state") ?? "all"} options={[{ value: "all", label: "All" }, ...meta.states.filter((state) => state.name).map((state) => ({ value: state.name ?? "", label: state.name ?? "" }))]} onChange={(value) => setDraftKey(draft, setDraft, "state", value)} />
            <div className="grid gap-1.5">
              <span className="text-sm font-medium">Ticket type</span>
              <TicketTypePicker mode="filter" value={draft.get("type") ?? ""} onChange={(value) => setDraftKey(draft, setDraft, "type", value)} />
            </div>
            <Choice label="Priority" value={draft.get("priority") ?? "all"} options={[{ value: "all", label: "All" }, ...[1, 2, 3, 4, 0].map((value) => ({ value: String(value), label: priorityLabel(value) }))]} onChange={(value) => setDraftKey(draft, setDraft, "priority", value)} />
            <Choice label="Label" value={draft.get("label") ?? "all"} options={[{ value: "all", label: "All" }, ...meta.labels.map((label) => ({ value: label.name ?? label.id, label: label.name ?? label.id }))]} onChange={(value) => setDraftKey(draft, setDraft, "label", value)} />
          </div>
          <SheetFooter className="pb-[calc(env(safe-area-inset-bottom)+1rem)]">
            <Button
              className="min-h-11"
              onClick={() => {
                const next = new URLSearchParams(draft);
                next.delete("page");
                setParams(next);
                setOpen(false);
              }}
            >
              Show issues
            </Button>
            <Button
              variant="outline"
              className="min-h-11"
              onClick={clearFilters}
            >
              Reset
            </Button>
            <Button variant="ghost" asChild className="min-h-11">
              <a href={issuesCsvHref(params)}>Export CSV</a>
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>
    </MobileFrame>
  );
}

function setPage(params: URLSearchParams, setParams: (next: URLSearchParams) => void, page: number) {
  const next = new URLSearchParams(params);
  if (page <= 1) next.delete("page");
  else next.set("page", String(page));
  setParams(next);
}

function setDraftKey(
  draft: URLSearchParams,
  setDraft: (next: URLSearchParams) => void,
  key: string,
  value: string,
) {
  const next = new URLSearchParams(draft);
  if (!value || value === "all") next.delete(key);
  else next.set(key, value);
  setDraft(next);
}

function Choice({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
}) {
  return (
    <label className="grid gap-1.5 text-sm font-medium">
      {label}
      <select
        className="min-h-11 min-w-0 rounded-md border bg-background px-3 text-base"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        {!options.some((option) => option.value === value) ? <option value={value}>{value}</option> : null}
        {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
    </label>
  );
}
