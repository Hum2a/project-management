import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { IssuePeekSheet } from "@/components/issue-peek-sheet";
import { IssueMeta, IssueTitle } from "@/components/issue-row";
import { isShortcutSuppressed, isTypingTarget } from "@/lib/keyboard";
import { registerFocusIssuesSearch } from "@/lib/shortcut-actions";
import { Page } from "@/components/page";
import { EmptyState, ErrorState, PageSkeleton } from "@/components/states";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useApi } from "@/lib/api";
import type { IssueItem, MetaResponse } from "@/lib/types";

const PRESET_KEY = "pm-issue-presets";

interface Preset {
  name: string;
  search: string;
}

export function IssuesPage() {
  const navigate = useNavigate();
  const searchRef = useRef<HTMLInputElement>(null);
  const rowRefs = useRef<(HTMLDivElement | null)[]>([]);
  const [params, setParams] = useSearchParams();
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [peekOpen, setPeekOpen] = useState(false);
  const [announcement, setAnnouncement] = useState("");

  useEffect(() => {
    registerFocusIssuesSearch(() => {
      searchRef.current?.focus();
      searchRef.current?.select();
    });
    return () => registerFocusIssuesSearch(null);
  }, []);
  const [presetName, setPresetName] = useState("");
  const [presets, setPresets] = useState<Preset[]>(() => readPresets());
  const meta = useApi<MetaResponse>("/api/meta");
  const query = params.toString();
  const list = useApi<{ page: number; pageSize: number; total: number; issues: IssueItem[] }>(`/api/issues?${query}`);
  const issues = list.data?.issues ?? [];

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
        if (issue) navigate(`/issues/${issue.identifier ?? issue.id}`);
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
    next.delete("page");
    setParams(next);
  }

  if (meta.loading || list.loading) return <PageSkeleton />;
  if (meta.error || list.error || !meta.data || !list.data) {
    return <Page title="Issues"><ErrorState message={meta.error ?? list.error ?? "No data"} /></Page>;
  }
  const page = list.data.page;
  const pages = Math.max(1, Math.ceil(list.data.total / list.data.pageSize));
  const peekIssue = issues[selectedIndex] ?? null;

  return (
    <Page title="Issues" description={`${list.data.total} matching the current filters. This URL is the saved view.`}>
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {announcement}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          ref={searchRef}
          className="w-56"
          placeholder="Search title or identifier"
          aria-label="Search issues"
          defaultValue={params.get("q") ?? ""}
          onKeyDown={(event) => {
            if (event.key === "Enter") setFilter("q", event.currentTarget.value);
          }}
        />
        <Filter label="Agent" value={params.get("agent") ?? "all"} onChange={(value) => setFilter("agent", value)} options={meta.data.agents.map((agent) => ({ value: agent, label: agent.replace(/^agent:/, "") }))} />
        <Filter label="Project" value={params.get("project") ?? "all"} onChange={(value) => setFilter("project", value)} options={meta.data.projects.map((project) => ({ value: project.id, label: project.name ?? project.id }))} />
        <Filter label="Milestone" value={params.get("milestone") ?? "all"} onChange={(value) => setFilter("milestone", value)} options={milestones.map((milestone) => ({ value: milestone.id, label: milestone.name ?? milestone.id }))} />
        <Filter label="State" value={params.get("state") ?? "all"} onChange={(value) => setFilter("state", value)} options={meta.data.states.map((state) => ({ value: state.name ?? state.type ?? "", label: state.name ?? state.type ?? "" }))} />
        <Filter label="Label" value={params.get("label") ?? "all"} onChange={(value) => setFilter("label", value)} options={meta.data.labels.map((label) => ({ value: label.name ?? label.id, label: label.name ?? label.id }))} />
        <Filter
          label="Archived"
          value={params.get("archived") ?? "all"}
          onChange={(value) => setFilter("archived", value)}
          options={[{ value: "hide", label: "Hide" }, { value: "only", label: "Only" }]}
        />
        <Button variant={params.get("blocked") === "1" ? "default" : "outline"} size="sm" onClick={() => setFilter("blocked", params.get("blocked") === "1" ? "all" : "1")}>Blocked</Button>
        <Button variant={params.get("stale") === "1" ? "default" : "outline"} size="sm" onClick={() => setFilter("stale", params.get("stale") === "1" ? "all" : "1")}>Stale</Button>
        <Button variant={params.get("deleted") === "show" ? "default" : "outline"} size="sm" onClick={() => setFilter("deleted", params.get("deleted") === "show" ? "all" : "show")}>Deleted</Button>
        <Input className="w-36" type="date" defaultValue={params.get("from") ?? ""} onChange={(event) => setFilter("from", event.target.value)} />
        <Input className="w-36" type="date" defaultValue={params.get("to") ?? ""} onChange={(event) => setFilter("to", event.target.value)} />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Input className="w-40" placeholder="Preset name" value={presetName} onChange={(event) => setPresetName(event.target.value)} />
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            const name = presetName.trim();
            if (!name) return;
            const next = [...presets.filter((preset) => preset.name !== name), { name, search: query }];
            setPresets(next);
            localStorage.setItem(PRESET_KEY, JSON.stringify(next));
            setPresetName("");
          }}
        >
          Save preset
        </Button>
        {presets.map((preset) => (
          <Button key={preset.name} size="sm" variant="ghost" asChild>
            <Link to={`/issues?${preset.search}`}>{preset.name}</Link>
          </Button>
        ))}
      </div>
      {list.data.issues.length === 0 ? (
        <EmptyState title="No issues match" description="Clear a filter or wait for the next sync." />
      ) : (
        <div
          role="listbox"
          aria-label="Issues"
          aria-activedescendant={issues[selectedIndex] ? `issue-option-${selectedIndex}` : undefined}
          className="flex flex-col gap-1 outline-none"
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
                className={`flex cursor-default flex-col gap-1 rounded-md border-b px-2 py-3 transition-colors ${
                  selected ? "bg-accent/50 ring-2 ring-ring" : "pb-3"
                }`}
                onMouseEnter={() => setSelectedIndex(index)}
                onClick={() => setSelectedIndex(index)}
                onDoubleClick={() => navigate(`/issues/${issue.identifier ?? issue.id}`)}
              >
                <IssueTitle issue={issue} />
                <IssueMeta issue={issue} />
              </div>
            );
          })}
        </div>
      )}
      <IssuePeekSheet
        issueRef={peekIssue ? { id: peekIssue.id, identifier: peekIssue.identifier } : null}
        open={peekOpen}
        onOpenChange={setPeekOpen}
      />
      <div className="flex items-center gap-2">
        <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setFilterPage(params, setParams, page - 1)}>Previous</Button>
        <span className="text-muted-foreground tabular-nums">{page} / {pages}</span>
        <Button size="sm" variant="outline" disabled={page >= pages} onClick={() => setFilterPage(params, setParams, page + 1)}>Next</Button>
      </div>
    </Page>
  );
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
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger size="sm" aria-label={label}>
        <SelectValue placeholder={label} />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="all">{label}</SelectItem>
        {options.filter((option) => option.value).map((option) => (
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
