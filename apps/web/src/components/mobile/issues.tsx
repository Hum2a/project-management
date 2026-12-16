import { useState, type MouseEvent, type ReactNode } from "react";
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
  bulkBar?: ReactNode;
  bulkIds?: ReadonlySet<string>;
  onBulkToggle?: (issue: IssueItem, event: MouseEvent<HTMLInputElement>) => void;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(() => new URLSearchParams(params));
  const review = meta.states.find((state) => /review/i.test(state.name ?? ""))?.name ?? null;

  function applyChip(id: string) {
    const next = new URLSearchParams(params);
    next.delete("page");
    next.delete("state");
    next.delete("blocked");
    if (id === "started") next.set("state", "started");
    if (id === "review" && review) next.set("state", review);
    if (id === "completed") next.set("state", "completed");
    if (id === "blocked") next.set("blocked", "1");
    setParams(next);
  }

  function pressed(id: string) {
    if (id === "all") return !params.get("state") && params.get("blocked") !== "1";
    if (id === "started") return params.get("state") === "started";
    if (id === "review") return review != null && params.get("state") === review;
    if (id === "completed") return params.get("state") === "completed";
    return params.get("blocked") === "1";
  }

  return (
    <MobileFrame title="Issues" description={`${total} from the archive`}>
      {top ? <div className="mb-3">{top}</div> : null}
      <a className="mb-3 inline-flex min-h-11 items-center text-sm underline" href={issuesCsvHref(params)}>Export CSV</a>
      <div className="flex gap-2 overflow-x-auto pb-3">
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
        <button
          type="button"
          data-testid="filters-button"
          className="min-h-11 shrink-0 rounded-full bg-muted px-4 text-sm"
          onClick={() => {
            setDraft(new URLSearchParams(params));
            setOpen(true);
          }}
        >
          Filters
        </button>
      </div>
      {bulkBar ? <div className="mb-3">{bulkBar}</div> : null}
      <div className="flex flex-col gap-3">
        {issues.map((issue) => (
          <div key={issue.id} className="flex min-w-0 items-start gap-2.5 rounded-xl border p-3">
            {bulkIds && onBulkToggle ? (
              <span className="flex min-h-11 items-center">
                <IssueSelectCheckbox issue={issue} checked={bulkIds.has(issue.id)} onToggle={(event) => onBulkToggle(issue, event)} />
              </span>
            ) : null}
            <Link
              data-testid="issue-card"
              to={`/issues/${issue.identifier ?? issue.id}`}
              className="flex min-h-14 min-w-0 flex-1 flex-col gap-2"
            >
              <span className="flex min-w-0 items-baseline gap-2">
                <span className="shrink-0 font-medium text-muted-foreground">{issue.identifier}</span>
                <span className="truncate font-medium">{issue.title}</span>
              </span>
              <IssueMeta issue={issue} />
            </Link>
          </div>
        ))}
      </div>
      <div className="mt-4 flex items-center gap-2">
        <Button className="min-h-11" variant="outline" disabled={page <= 1} onClick={() => setPage(params, setParams, page - 1)}>
          Previous
        </Button>
        <span className="text-muted-foreground tabular-nums">
          {page} / {pages}
        </span>
        <Button className="min-h-11" variant="outline" disabled={page >= pages} onClick={() => setPage(params, setParams, page + 1)}>
          Next
        </Button>
      </div>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent
          side="bottom"
          data-testid="filters-drawer"
          className="h-[min(40rem,85dvh)] overflow-hidden data-[side=bottom]:max-h-[85dvh]"
        >
          <SheetHeader>
            <SheetTitle>Filters</SheetTitle>
            <SheetDescription>Same archive query as the desktop filters. The URL stays the saved view.</SheetDescription>
          </SheetHeader>
          <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4">
            <Choice label="Agent" value={draft.get("agent") ?? "all"} options={[{ value: "all", label: "All" }, ...meta.agents.map((agent) => ({ value: agent, label: agent.replace(/^agent:/, "") }))]} onChange={(value) => setDraftKey(draft, setDraft, "agent", value)} />
            <Choice label="Project" value={draft.get("project") ?? "all"} options={[{ value: "all", label: "All" }, ...meta.projects.map((project) => ({ value: project.id, label: project.name ?? project.id }))]} onChange={(value) => setDraftKey(draft, setDraft, "project", value)} />
            <Choice label="State" value={draft.get("state") ?? "all"} options={[{ value: "all", label: "All" }, ...meta.states.filter((state) => state.name).map((state) => ({ value: state.name ?? "", label: state.name ?? "" }))]} onChange={(value) => setDraftKey(draft, setDraft, "state", value)} />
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
              onClick={() => {
                setParams(new URLSearchParams());
                setOpen(false);
              }}
            >
              Reset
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
    <fieldset className="flex flex-col gap-2">
      <legend className="text-sm font-medium">{label}</legend>
      <div className="flex flex-wrap gap-2">
        {options.filter((option) => option.value).map((option) => (
          <button
            key={option.value}
            type="button"
            aria-pressed={value === option.value}
            className={cn(
              "min-h-11 rounded-full px-3 text-sm",
              value === option.value ? "bg-primary text-primary-foreground" : "bg-muted",
            )}
            onClick={() => onChange(option.value)}
          >
            {option.label}
          </button>
        ))}
      </div>
    </fieldset>
  );
}
