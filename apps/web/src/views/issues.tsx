import { useEffect, useMemo, useRef, useState } from "react";
import { registerFocusIssuesSearch } from "@/lib/shortcut-actions";
import { Link, useSearchParams } from "react-router";
import { IssueMeta, IssueTitle } from "@/components/issue-row";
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
  const searchRef = useRef<HTMLInputElement>(null);
  const [params, setParams] = useSearchParams();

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
  return (
    <Page title="Issues" description={`${list.data.total} matching the current filters. This URL is the saved view.`}>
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
        <div className="flex flex-col gap-3">
          {list.data.issues.map((issue) => (
            <div key={issue.id} className="flex flex-col gap-1 border-b pb-3">
              <IssueTitle issue={issue} />
              <IssueMeta issue={issue} />
            </div>
          ))}
        </div>
      )}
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

function readPresets(): Preset[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(PRESET_KEY) ?? "[]") as Preset[];
    return Array.isArray(parsed) ? parsed.filter((preset) => preset && typeof preset.name === "string") : [];
  } catch {
    return [];
  }
}
