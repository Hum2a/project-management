import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { applySearchToParams, groupIssues, isIssueGroup, priorityLabel, SEARCH_HINTS, type IssueGroupBy } from "@pm/core";
import { AgentMark } from "@/components/agent-mark";
import { HistoricalIssues } from "@/components/historical";
import { IssueBoard, IssueGroups } from "@/components/issue-layouts";
import { TimeTravelBar } from "@/components/time-travel-bar";
import { SavedViewsBar } from "@/components/saved-views-bar";
import { issuesCsvHref } from "@/lib/export-href";
import { IssuePeekSheet } from "@/components/issue-peek-sheet";
import { QuickAddTicket } from "@/components/quick-add-ticket";
import { MobileFrame } from "@/components/mobile-frame";
import { MobileIssues } from "@/components/mobile/issues";
import { IssueMeta, IssueTitle, stateVariant } from "@/components/issue-row";
import { issueHref } from "@/components/source-badge";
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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { registerFocusIssuesSearch } from "@/lib/shortcut-actions";
import { useApi, useSourcedApi } from "@/lib/api";
import { agentLabel } from "@/lib/agents";
import { formatDuration, formatWhen } from "@/lib/format";
import type { IssueItem, MetaResponse } from "@/lib/types";

const PRESET_KEY = "pm-issue-presets";
const COLUMN_KEY = "pm-issue-columns";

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

interface Preset {
  name: string;
  search: string;
}

export function IssuesPage() {
  const navigate = useNavigate();
  const searchRef = useRef<HTMLInputElement>(null);
  const rowRefs = useRef<(HTMLDivElement | null)[]>([]);
  const mode = useLayoutMode();
  const [params, setParams] = useSearchParams();
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [peekOpen, setPeekOpen] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const [presetName, setPresetName] = useState("");
  const [presets, setPresets] = useState<Preset[]>(() => readPresets());
  const [columns, setColumns] = useState<ColumnKey[]>(() => readColumns());
  const [hintsOpen, setHintsOpen] = useState(false);
  const queryText = params.get("q") ?? "";
  const [draft, setDraft] = useState(queryText);
  const meta = useApi<MetaResponse>("/api/meta");
  const viewMode = params.get("view");
  const table = viewMode === "table";
  const board = viewMode === "board";
  const groupBy: IssueGroupBy | null = isIssueGroup(params.get("group")) ? (params.get("group") as IssueGroupBy) : null;
  const listQuery = new URLSearchParams(params);
  if ((board || groupBy) && !listQuery.has("limit")) listQuery.set("limit", "200");
  const query = params.toString();
  const list = useSourcedApi<{ page: number; pageSize: number; total: number; issues: IssueItem[] }>(`/api/issues?${listQuery.toString()}`);
  const sourceIssues = list.data?.issues ?? [];
  const issues = useMemo(
    () => (board ? groupIssues(sourceIssues, "state").flatMap((group) => group.issues) : sourceIssues),
    [board, sourceIssues],
  );

  useEffect(() => {
    registerFocusIssuesSearch(() => {
      searchRef.current?.focus();
      searchRef.current?.select();
    });
    return () => registerFocusIssuesSearch(null);
  }, []);

  useEffect(() => {
    setDraft(queryText);
  }, [queryText]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query, list.data?.page, issues.length]);

  useEffect(() => {
    rowRefs.current[selectedIndex]?.scrollIntoView({ block: "nearest" });
  }, [selectedIndex, issues.length]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isTypingTarget(event.target) || isShortcutSuppressed()) return;
      if (issues.length === 0) return;

      const key = event.key;
      if (key === "j" || key === "ArrowDown") {
        event.preventDefault();
        setSelectedIndex((index) => {
          const next = Math.min(issues.length - 1, index + 1);
          announceIssue(issues[next], setAnnouncement);
          return next;
        });
        return;
      }
      if (key === "k" || key === "ArrowUp") {
        event.preventDefault();
        setSelectedIndex((index) => {
          const next = Math.max(0, index - 1);
          announceIssue(issues[next], setAnnouncement);
          return next;
        });
        return;
      }
      if (key === "Enter") {
        event.preventDefault();
        const issue = issues[selectedIndex];
        if (issue) navigate(issueHref(issue));
        return;
      }
      if (key === " " || key === "Spacebar") {
        event.preventDefault();
        setPeekOpen(true);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [issues, selectedIndex, navigate]);

  const milestones = useMemo(() => {
    const project = params.get("project");
    return (meta.data?.milestones ?? []).filter((milestone) => !project || milestone.projectId === project);
  }, [meta.data, params]);

  function setFilter(key: string, value: string) {
    const next = new URLSearchParams(params);
    if (!value || value === "all") next.delete(key);
    else next.set(key, value);
    if ((key === "from" || key === "to") && value) next.set("range", "custom");
    next.delete("page");
    setParams(next);
  }

  function commitSearch() {
    setParams(applySearchToParams(params, draft));
    setHintsOpen(false);
  }

  if (params.get("at")) return <HistoricalIssues />;
  if ((meta.loading && !meta.data) || (list.loading && !list.data)) return <PageSkeleton />;
  if (meta.error || list.error || !meta.data || !list.data) {
    return <Page title="Issues"><ErrorState message={meta.error ?? list.error ?? "No data"} /></Page>;
  }

  const page = list.data.page;
  const pages = Math.max(1, Math.ceil(list.data.total / list.data.pageSize));
  const peekIssue = issues[selectedIndex] ?? null;
  const hintPrefix = draft.match(/(?:^|\s)(-?[a-z]*)$/i)?.[1]?.replace(/^-/, "").toLowerCase() ?? "";
  const hints = SEARCH_HINTS.filter((hint) => hintPrefix.length === 0 || hint.replace(/^-/, "").startsWith(hintPrefix));
  if (mode === "mobile" && (board || groupBy)) {
    return (
      <MobileFrame title={board ? "Board" : "Issues"} description={`${list.data.total} matching the current filters.`}>
        <TimeTravelBar />
        <SavedViewsBar query={query} />
        {board ? (
          <IssueBoard
            issues={issues}
            selectedId={issues[selectedIndex]?.id ?? null}
            onSelect={(issue) => setSelectedIndex(issues.findIndex((row) => row.id === issue.id))}
          />
        ) : groupBy ? (
          <IssueGroups
            issues={sourceIssues}
            by={groupBy}
            selectedId={issues[selectedIndex]?.id ?? null}
            onSelect={(issue) => setSelectedIndex(issues.findIndex((row) => row.id === issue.id))}
            rowRef={() => undefined}
          />
        ) : null}
      </MobileFrame>
    );
  }
  if (mode === "mobile") {
    return (
      <MobileIssues
        top={<TimeTravelBar />}
        params={params}
        setParams={setParams}
        meta={meta.data}
        issues={list.data.issues}
        total={list.data.total}
        page={page}
        pages={pages}
      />
    );
  }
  return (
    <Page title="Issues" description={`${list.data.total} matching the current filters. This URL is the saved view.`} actions={<QuickAddTicket />}>
      <TimeTravelBar />
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {announcement}
      </div>
      <div className="flex flex-col gap-2.5 rounded-xl border bg-card p-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-72">
          <Input
            ref={searchRef}
            className="w-full"
            placeholder="Search or agent:muse state:review"
            aria-label="Search issues"
            value={draft}
            onFocus={() => setHintsOpen(true)}
            onBlur={() => window.setTimeout(() => setHintsOpen(false), 150)}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") commitSearch();
            }}
          />
          {hintsOpen ? (
            <div className="absolute z-30 mt-1 w-full rounded-lg border bg-popover p-2 text-xs text-muted-foreground shadow-md">
              <p>Operators combine with the text. Unknown ones stay as text. Prefix - to exclude.</p>
              <div className="mt-1 flex flex-wrap gap-1">
                {hints.slice(0, 8).map((hint) => (
                  <button
                    key={hint}
                    type="button"
                    className="rounded-md bg-muted px-1.5 py-0.5 text-foreground"
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => {
                      setDraft((current) => `${current.trim()} ${hint}`.trim());
                      searchRef.current?.focus();
                    }}
                  >
                    {hint}
                  </button>
                ))}
              </div>
            </div>
          ) : null}
        </div>
        <Button size="sm" variant={!table && !board ? "default" : "outline"} onClick={() => setFilter("view", "all")}>List</Button>
        <Button size="sm" variant={table ? "default" : "outline"} onClick={() => setFilter("view", "table")}>Table</Button>
        <Button size="sm" variant={board ? "default" : "outline"} onClick={() => setFilter("view", "board")}>Board</Button>
        <Button size="sm" variant="outline" asChild>
          <a href={issuesCsvHref(params)}>Export CSV</a>
        </Button>
        {!table && !board ? (
          <Filter
            label="Group"
            value={groupBy ?? "all"}
            onChange={(value) => setFilter("group", value)}
            options={[
              { value: "agent", label: "Agent" },
              { value: "project", label: "Project" },
              { value: "state", label: "State" },
              { value: "priority", label: "Priority" },
            ]}
          />
        ) : null}
        {table ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="sm" variant="outline">Columns</Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <DropdownMenuLabel>Visible columns</DropdownMenuLabel>
              {COLUMNS.map((column) => (
                <DropdownMenuCheckboxItem
                  key={column.key}
                  checked={column.key === "title" || columns.includes(column.key)}
                  disabled={column.key === "title"}
                  onCheckedChange={(checked) => {
                    const next = checked
                      ? [...columns, column.key]
                      : columns.filter((key) => key !== column.key);
                    const unique = COLUMNS.map((item) => item.key).filter((key) => next.includes(key));
                    setColumns(unique);
                    localStorage.setItem(COLUMN_KEY, JSON.stringify(unique));
                  }}
                  onSelect={(event) => event.preventDefault()}
                >
                  {column.label}
                </DropdownMenuCheckboxItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Filter label="Agent" value={params.get("agent") ?? "all"} onChange={(value) => setFilter("agent", value)} options={meta.data.agents.map((agent) => ({ value: agent, label: agentLabel(agent) }))} />
        <Filter label="Not agent" value={params.get("notAgent") ?? "all"} onChange={(value) => setFilter("notAgent", value)} options={meta.data.agents.map((agent) => ({ value: agent, label: agentLabel(agent) }))} />
        <Filter label="Project" value={params.get("project") ?? "all"} onChange={(value) => setFilter("project", value)} options={meta.data.projects.map((project) => ({ value: project.id, label: project.name ?? project.id }))} />
        <Filter label="Milestone" value={params.get("milestone") ?? "all"} onChange={(value) => setFilter("milestone", value)} options={milestones.map((milestone) => ({ value: milestone.id, label: milestone.name ?? milestone.id }))} />
        <Filter label="State" value={params.get("state") ?? "all"} onChange={(value) => setFilter("state", value)} options={meta.data.states.map((state) => ({ value: state.name ?? state.type ?? "", label: state.name ?? state.type ?? "" }))} />
        <Filter label="Not state" value={params.get("notState") ?? "all"} onChange={(value) => setFilter("notState", value)} options={meta.data.states.map((state) => ({ value: state.name ?? state.type ?? "", label: state.name ?? state.type ?? "" }))} />
        <Filter label="Label" value={params.get("label") ?? "all"} onChange={(value) => setFilter("label", value)} options={meta.data.labels.map((label) => ({ value: label.name ?? label.id, label: label.name ?? label.id }))} />
        <Filter
          label="Priority"
          value={params.get("priority") ?? "all"}
          onChange={(value) => setFilter("priority", value)}
          options={[
            { value: "1", label: "Urgent" },
            { value: "2", label: "High" },
            { value: "3", label: "Medium" },
            { value: "4", label: "Low" },
            { value: "0", label: "None" },
          ]}
        />
        <Filter label="Not priority" value={params.get("notPriority") ?? "all"} onChange={(value) => setFilter("notPriority", value)} options={[{ value: "1", label: "Urgent" }, { value: "2", label: "High" }, { value: "3", label: "Medium" }, { value: "4", label: "Low" }, { value: "0", label: "None" }]} />
        <Filter
          label="Estimate"
          value={params.get("estimate") ?? "all"}
          onChange={(value) => setFilter("estimate", value)}
          options={[{ value: "none", label: "None" }, ...meta.data.estimates.map((estimate) => ({ value: String(estimate), label: String(estimate) }))]}
        />
        <Filter label="Team" value={params.get("team") ?? "all"} onChange={(value) => setFilter("team", value)} options={meta.data.teams.map((team) => ({ value: team.key ?? team.id, label: team.key ?? team.name ?? team.id }))} />
        <Filter label="Assignee" value={params.get("assignee") ?? "all"} onChange={(value) => setFilter("assignee", value)} options={meta.data.assignees.map((assignee) => ({ value: assignee.id, label: assignee.name ?? assignee.id }))} />
        <Filter label="Cycle" value={params.get("cycle") ?? "all"} onChange={(value) => setFilter("cycle", value)} options={meta.data.cycles.map((cycle) => ({ value: cycle.id, label: cycle.name ?? (cycle.number != null ? `Cycle ${cycle.number}` : cycle.id) }))} />
        <Filter label="Has PR" value={params.get("hasPr") ?? "all"} onChange={(value) => setFilter("hasPr", value)} options={[{ value: "1", label: "Has PR" }, { value: "0", label: "No PR" }]} />
        <Filter
          label="Archived"
          value={params.get("archived") ?? "all"}
          onChange={(value) => setFilter("archived", value)}
          options={[{ value: "hide", label: "Hide" }, { value: "only", label: "Only" }]}
        />
        <Button variant={params.get("blocked") === "1" ? "default" : "outline"} size="sm" onClick={() => setFilter("blocked", params.get("blocked") === "1" ? "all" : "1")}>Blocked</Button>
        <Button variant={params.get("stale") === "1" ? "default" : "outline"} size="sm" onClick={() => setFilter("stale", params.get("stale") === "1" ? "all" : "1")}>Stale</Button>
        <Button variant={params.get("deleted") === "show" ? "default" : "outline"} size="sm" onClick={() => setFilter("deleted", params.get("deleted") === "show" ? "all" : "show")}>Deleted</Button>
        <Input className="w-36" type="date" aria-label="Created from" defaultValue={params.get("from") ?? ""} onChange={(event) => setFilter("from", event.target.value)} />
        <Input className="w-36" type="date" aria-label="Created to" defaultValue={params.get("to") ?? ""} onChange={(event) => setFilter("to", event.target.value)} />
      </div>
      <SavedViewsBar query={query} />
      <div className="flex flex-wrap items-center gap-2">
        <Input className="w-40" placeholder="Preset name" value={presetName} onChange={(event) => setPresetName(event.target.value)} />
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            const name = presetName.trim();
            if (!name) return;
            const next = [...presets.filter((preset) => preset.name !== name), { name, search: params.toString() }];
            setPresets(next);
            localStorage.setItem(PRESET_KEY, JSON.stringify(next));
            setPresetName("");
          }}
        >
          Save preset
        </Button>
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            const header = "identifier,title,state,agent";
            const lines = (list.data?.issues ?? []).map((issue) => [issue.identifier, issue.title, issue.stateName, issue.agentKey]
              .map((value) => `"${String(value ?? "").replaceAll("\"", "\"\"")}"`)
              .join(","));
            const blob = new Blob([[header, ...lines].join("\n")], { type: "text/csv" });
            const url = URL.createObjectURL(blob);
            const link = document.createElement("a");
            link.href = url;
            link.download = "issues.csv";
            link.click();
            URL.revokeObjectURL(url);
          }}
        >
          Export CSV
        </Button>
        {presets.map((preset) => (
          <Button key={preset.name} size="sm" variant="ghost" asChild>
            <Link to={`/issues?${preset.search}`}>{preset.name}</Link>
          </Button>
        ))}
      </div>
      </div>
      {(board || groupBy) && list.data.total > issues.length ? (
        <p className="text-xs text-muted-foreground">Showing the first {issues.length} of {list.data.total}.</p>
      ) : null}
      {list.data.issues.length === 0 ? (
        <EmptyState title="No issues match" description="Clear a filter or wait for the next sync." />
      ) : board ? (
        <IssueBoard
          issues={issues}
          selectedId={issues[selectedIndex]?.id ?? null}
          onSelect={(issue) => setSelectedIndex(issues.findIndex((row) => row.id === issue.id))}
        />
      ) : groupBy ? (
        <div role="listbox" aria-label="Issues" className="outline-none">
          <IssueGroups
            issues={sourceIssues}
            by={groupBy}
            selectedId={issues[selectedIndex]?.id ?? null}
            onSelect={(issue) => setSelectedIndex(issues.findIndex((row) => row.id === issue.id))}
            rowRef={(issue, node) => {
              const index = issues.findIndex((row) => row.id === issue.id);
              if (index >= 0) rowRefs.current[index] = node;
            }}
          />
        </div>
      ) : table ? (
        <IssueTable
          issues={list.data.issues}
          columns={columns}
          sort={params.get("sort") ?? "updated"}
          dir={params.get("dir") === "asc" ? "asc" : "desc"}
          onSort={(key) => {
            const next = new URLSearchParams(params);
            const current = params.get("sort") ?? "updated";
            const dir = params.get("dir") ?? "desc";
            if (current === key) next.set("dir", dir === "asc" ? "desc" : "asc");
            else {
              next.set("sort", key);
              next.set("dir", key === "title" || key === "identifier" || key === "agent" || key === "project" || key === "state" ? "asc" : "desc");
            }
            next.delete("page");
            setParams(next);
          }}
        />
      ) : (
        <div
          role="listbox"
          aria-label="Issues"
          aria-activedescendant={issues[selectedIndex] ? `issue-option-${selectedIndex}` : undefined}
          className="flex flex-col outline-none"
        >
          {issues.map((issue, index) => {
            const selected = index === selectedIndex;
            return (
              <div
                key={issue.id}
                id={`issue-option-${index}`}
                ref={(node) => {
                  rowRefs.current[index] = node;
                }}
                role="option"
                aria-selected={selected}
                tabIndex={-1}
                className={`flex cursor-default flex-col gap-1.5 rounded-lg border-b px-3 py-3 transition-colors last:border-b-0 lg:flex-row lg:items-center lg:justify-between lg:gap-4 ${
                  selected ? "bg-accent/60 ring-1 ring-ring/60 ring-inset" : ""
                }`}
                onMouseEnter={() => setSelectedIndex(index)}
                onClick={() => setSelectedIndex(index)}
                onDoubleClick={() => navigate(issueHref(issue))}
              >
                <div className="min-w-0 flex-1">
                  <IssueTitle issue={issue} />
                </div>
                <div className="shrink-0">
                  <IssueMeta issue={issue} />
                </div>
              </div>
            );
          })}
        </div>
      )}
      <IssuePeekSheet
        issueRef={peekIssue ? { id: peekIssue.id, identifier: peekIssue.identifier, displayId: peekIssue.displayId } : null}
        open={peekOpen}
        onOpenChange={setPeekOpen}
      />
      <div className="flex items-center justify-end gap-2">
        <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setFilterPage(params, setParams, page - 1)}>Previous</Button>
        <span className="text-muted-foreground tabular-nums">{page} / {pages}</span>
        <Button size="sm" variant="outline" disabled={page >= pages} onClick={() => setFilterPage(params, setParams, page + 1)}>Next</Button>
      </div>
    </Page>
  );
}

function IssueTable({
  issues,
  columns,
  sort,
  dir,
  onSort,
}: {
  issues: IssueItem[];
  columns: ColumnKey[];
  sort: string;
  dir: "asc" | "desc";
  onSort: (key: ColumnKey) => void;
}) {
  const visible = COLUMNS.filter((column) => column.key === "title" || columns.includes(column.key));
  return (
    <div className="overflow-hidden rounded-xl border">
      <Table>
        <TableHeader>
          <TableRow>
            {visible.map((column) => (
              <TableHead key={column.key}>
                <button type="button" className="inline-flex items-center gap-1 hover:underline" onClick={() => onSort(column.key)}>
                  {column.label}
                  {sort === column.key ? <span aria-hidden="true">{dir === "asc" ? "↑" : "↓"}</span> : null}
                </button>
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {issues.map((issue) => (
            <TableRow key={issue.id}>
              {visible.map((column) => (
                <TableCell key={column.key} className={column.key === "title" ? "max-w-80" : "whitespace-nowrap"}>
                  <Cell column={column.key} issue={issue} />
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

function Cell({ column, issue }: { column: ColumnKey; issue: IssueItem }) {
  if (column === "identifier" || column === "title") {
    return column === "title" ? <IssueTitle issue={issue} /> : <span className="text-muted-foreground">{issue.identifier}</span>;
  }
  if (column === "state") return <Badge variant={stateVariant(issue.stateType)}>{issue.stateName ?? issue.stateType ?? "—"}</Badge>;
  if (column === "agent") {
    return issue.agentKey ? (
      <span className="inline-flex items-center gap-1">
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

function cycleMs(issue: IssueItem): number | null {
  if (!issue.pickedUpAt || !issue.completedAt) return null;
  const ms = new Date(issue.completedAt).getTime() - new Date(issue.pickedUpAt).getTime();
  return Number.isFinite(ms) && ms >= 0 ? ms : null;
}

function setFilterPage(params: URLSearchParams, setParams: (next: URLSearchParams) => void, page: number) {
  const next = new URLSearchParams(params);
  if (page <= 1) next.delete("page");
  else next.set("page", String(page));
  setParams(next);
}

function Filter({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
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
        {choices.map((option) => (
          <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function announceIssue(issue: IssueItem | undefined, setAnnouncement: (value: string) => void) {
  if (!issue) return;
  setAnnouncement(`${issue.identifier ?? "Issue"}: ${issue.title ?? "Untitled"}`);
}

function readPresets(): Preset[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(PRESET_KEY) ?? "[]") as Preset[];
    return Array.isArray(parsed) ? parsed.filter((preset) => preset && typeof preset.name === "string") : [];
  } catch {
    return [];
  }
}

function readColumns(): ColumnKey[] {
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
