import { useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import { useTheme } from "next-themes";
import { toast } from "sonner";
import { SearchSnippet } from "@/components/search-snippet";
import { api } from "@/lib/api";
import { agentLabel } from "@/lib/agents";
import { pushCommandRecent, readCommandRecent, type CommandRecentItem } from "@/lib/command-recent";
import type { SearchResponse } from "@/lib/types";
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from "@/components/ui/command";

const PAGES = [
  { to: "/", label: "Overview" },
  { to: "/agents", label: "Agents" },
  { to: "/projects", label: "Projects" },
  { to: "/flow", label: "Flow" },
  { to: "/activity", label: "Activity" },
  { to: "/issues", label: "Issues" },
  { to: "/pulls", label: "Pull requests" },
  { to: "/ci", label: "CI" },
  { to: "/pending", label: "Pending" },
  { to: "/sources", label: "Sources" },
  { to: "/sync", label: "Sync" },
  { to: "/views", label: "Saved views" },
  { to: "/digest", label: "Digest" },
  { to: "/achievements", label: "Achievements" },
  { to: `/recap/${new Date().getFullYear()}`, label: "Year recap" },
  { to: "/galaxy", label: "Project galaxy" },
];

const ISSUE_PRESETS_KEY = "pm-issue-presets";

const EMPTY_RESULTS: SearchResponse = { issues: [], projects: [], agents: [], comments: [], documents: [] };

function readSavedViews(): { name: string; search: string }[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(ISSUE_PRESETS_KEY) ?? "[]") as { name: string; search: string }[];
    return Array.isArray(parsed) ? parsed.filter((row) => row?.name && row?.search) : [];
  } catch {
    return [];
  }
}

function daysAgoIso(days: number): string {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() - days);
  return date.toISOString().slice(0, 10);
}

export function CommandMenu({
  open,
  onOpenChange,
  onSync,
  onOpenShortcuts,
  onOpenAppearance,
  presentation = "dialog",
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSync: () => Promise<void>;
  onOpenShortcuts: () => void;
  onOpenAppearance: () => void;
  presentation?: "dialog" | "sheet";
}) {
  const navigate = useNavigate();
  const location = useLocation();
  const { theme, setTheme } = useTheme();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResponse>(EMPTY_RESULTS);
  const [recent, setRecent] = useState<CommandRecentItem[]>([]);

  useEffect(() => {
    if (!open) setQuery("");
    else setRecent(readCommandRecent());
  }, [open]);

  useEffect(() => {
    if (query.trim().length < 2) {
      setResults(EMPTY_RESULTS);
      return;
    }
    const handle = window.setTimeout(() => {
      api<SearchResponse>(`/api/search?q=${encodeURIComponent(query.trim())}`)
        .then((data) =>
          setResults({
            issues: data.issues ?? [],
            projects: data.projects ?? [],
            agents: data.agents ?? [],
            comments: data.comments ?? [],
            documents: data.documents ?? [],
            mode: data.mode,
          }),
        )
        .catch(() => setResults(EMPTY_RESULTS));
    }, 160);
    return () => window.clearTimeout(handle);
  }, [query]);

  const savedViews = useMemo(() => {
    if (query.trim()) return [];
    return readSavedViews();
  }, [query, open]);

  const quickFilters = useMemo(() => buildQuickFilters(query), [query]);

  function go(path: string, label: string, group: string) {
    pushCommandRecent({ path, label, group });
    onOpenChange(false);
    navigate(path);
  }

  async function exportCurrentView() {
    if (!location.pathname.startsWith("/issues")) {
      toast.error("Open Issues with filters first");
      return;
    }
    const search = location.search.replace(/^\?/, "");
    try {
      type Row = { identifier: string | null; title: string | null; stateName: string | null; agentKey: string | null };
      const issues: Row[] = [];
      let page = 1;
      let pages = 1;
      do {
        const data = await api<{ page: number; issues: Row[]; total: number; pageSize: number }>(
          `/api/issues?${search}${search ? "&" : ""}page=${page}`,
        );
        issues.push(...data.issues);
        pages = Math.ceil(data.total / data.pageSize);
        page += 1;
      } while (page <= pages && page <= 25);
      const rows = [
        ["identifier", "title", "state", "agent"],
        ...issues.map((issue) => [
          issue.identifier ?? "",
          (issue.title ?? "").replace(/"/g, '""'),
          issue.stateName ?? "",
          agentLabel(issue.agentKey),
        ]),
      ];
      const csv = rows.map((row) => row.map((cell) => `"${cell}"`).join(",")).join("\n");
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = "issues-export.csv";
      anchor.click();
      URL.revokeObjectURL(url);
      toast.success(`Exported ${issues.length} issues`);
      onOpenChange(false);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Export failed");
    }
  }

  function cycleTheme() {
    const order = ["light", "dark", "system"] as const;
    const index = order.indexOf((theme as (typeof order)[number]) ?? "dark");
    const next = order[(index + 1) % order.length] ?? "dark";
    setTheme(next);
    toast.success("Theme updated");
    onOpenChange(false);
  }

  const trimmed = query.trim().toLowerCase();
  const showDefault = trimmed.length < 2;

  const palette = (
    <>
      <CommandInput
        placeholder="Commands, issues, agents, comments…"
        value={query}
        onValueChange={setQuery}
        aria-label="Search the archive"
        fieldSize={presentation === "sheet" ? "lg" : "default"}
      />
      <CommandList className={presentation === "sheet" ? "max-h-none flex-1" : undefined}>
        <CommandEmpty>No matches.</CommandEmpty>

        {showDefault && recent.length > 0 ? (
          <CommandGroup heading="Recent">
            {recent.map((item) => (
              <CommandItem key={item.id} onSelect={() => go(item.path, item.label, item.group)}>
                <span className="text-muted-foreground">{item.group}</span>
                <span className="truncate">{item.label}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        ) : null}

        {showDefault ? (
          <CommandGroup heading="Actions">
            <CommandItem onSelect={() => void onSync().then(() => onOpenChange(false))}>Sync now</CommandItem>
            <CommandItem onSelect={cycleTheme}>Toggle theme (light / dark / system)</CommandItem>
            <CommandItem onSelect={() => { onOpenAppearance(); onOpenChange(false); }}>Appearance settings</CommandItem>
            <CommandItem onSelect={() => { onOpenShortcuts(); onOpenChange(false); }}>Keyboard shortcuts</CommandItem>
            <CommandItem onSelect={() => void exportCurrentView()}>Export current Issues view (CSV)</CommandItem>
            <CommandItem onSelect={() => go(`/issues?from=${daysAgoIso(7)}`, "Last 7 days", "Date range")}>
              Date range: last 7 days
            </CommandItem>
            <CommandItem onSelect={() => go(`/issues?from=${daysAgoIso(30)}`, "Last 30 days", "Date range")}>
              Date range: last 30 days
            </CommandItem>
            <CommandItem onSelect={() => go(`/issues?from=${daysAgoIso(90)}`, "Last 90 days", "Date range")}>
              Date range: last 90 days
            </CommandItem>
          </CommandGroup>
        ) : null}

        {quickFilters.length > 0 ? (
          <CommandGroup heading="Quick filters">
            {quickFilters.map((filter) => (
              <CommandItem key={filter.path} onSelect={() => go(filter.path, filter.label, "Filter")}>
                {filter.label}
              </CommandItem>
            ))}
          </CommandGroup>
        ) : null}

        {showDefault && savedViews.length > 0 ? (
          <>
            <CommandSeparator />
            <CommandGroup heading="Saved views">
              {savedViews.map((view) => (
                <CommandItem key={view.name} onSelect={() => go(`/issues?${view.search}`, view.name, "Saved view")}>
                  {view.name}
                </CommandItem>
              ))}
            </CommandGroup>
          </>
        ) : null}

        {showDefault ? (
          <CommandGroup heading="Views">
            {PAGES.map((page) => (
              <CommandItem key={page.to} onSelect={() => go(page.to, page.label, "View")}>
                {page.label}
              </CommandItem>
            ))}
          </CommandGroup>
        ) : null}

        {results.agents.length > 0 ? (
          <CommandGroup heading="Agents">
            {results.agents.map((agent) => {
              const key = agent.agentKey;
              if (!key) return null;
              return (
                <CommandItem
                  key={key}
                  onSelect={() => go(`/agents/${encodeURIComponent(key.replace(/^agent:/, ""))}`, agentLabel(key), "Agent")}
                >
                  <span>{agentLabel(agent.agentKey)}</span>
                  <span className="text-muted-foreground tabular-nums">{agent.done} issues</span>
                </CommandItem>
              );
            })}
          </CommandGroup>
        ) : null}

        {!showDefault ? (
          <CommandGroup heading="Search">
            <CommandItem onSelect={() => go(`/search?q=${encodeURIComponent(query.trim())}`, query.trim(), "Search")}>
              All results for “{query.trim()}”
              {results.mode === "prefix" ? <span className="text-muted-foreground">direct match</span> : null}
            </CommandItem>
          </CommandGroup>
        ) : null}

        {results.issues.length > 0 ? (
          <>
            <CommandSeparator />
            <CommandGroup heading="Issues">
              {results.issues.map((issue) => (
                <CommandItem
                  key={issue.id}
                  value={`${issue.identifier ?? ""} ${issue.title ?? ""}`}
                  onSelect={() => go(`/issues/${issue.identifier ?? issue.id}`, issue.identifier ?? issue.title ?? "Issue", "Issue")}
                >
                  <span className="text-muted-foreground">{issue.identifier}</span>
                  <span className="truncate">{issue.snippet ? <SearchSnippet value={issue.snippet} /> : issue.title}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          </>
        ) : null}

        {results.projects.length > 0 ? (
          <CommandGroup heading="Projects">
            {results.projects.map((project) => (
              <CommandItem key={project.id} onSelect={() => go(`/projects/${project.id}`, project.name ?? "Project", "Project")}>
                {project.name}
              </CommandItem>
            ))}
          </CommandGroup>
        ) : null}

        {(results.documents ?? []).length > 0 ? (
          <CommandGroup heading="Documents">
            {(results.documents ?? []).map((document) => (
              <CommandItem
                key={document.id}
                onSelect={() => go(`/documents/${document.id}`, document.title ?? "Document", "Document")}
              >
                <span className="truncate">{document.title ?? "Document"}</span>
                <span className="truncate text-muted-foreground"><SearchSnippet value={document.snippet} /></span>
              </CommandItem>
            ))}
          </CommandGroup>
        ) : null}

        {results.comments.length > 0 ? (
          <CommandGroup heading="Comments">
            {results.comments.map((comment) => (
              <CommandItem
                key={comment.id}
                onSelect={() =>
                  go(
                    `/issues/${comment.issueIdentifier ?? comment.issueId}`,
                    comment.issueIdentifier ?? comment.issueTitle ?? "Issue",
                    "Comment",
                  )
                }
              >
                <span className="text-muted-foreground">{comment.issueIdentifier}</span>
                <span className="truncate">{comment.snippet ? <SearchSnippet value={comment.snippet} /> : snippet(comment.body)}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        ) : null}
      </CommandList>
    </>
  );

  if (presentation === "sheet") {
    if (!open) return null;
    return (
      <div
        data-testid="search-sheet"
        className="fixed inset-0 z-50 flex flex-col bg-background pt-[env(safe-area-inset-top)]"
      >
        <div className="flex items-center justify-between px-4 py-2">
          <p className="text-sm font-medium">Search</p>
          <button type="button" className="min-h-11 px-3 text-sm" onClick={() => onOpenChange(false)}>
            Close
          </button>
        </div>
        <Command label="Search the archive" shouldFilter={false} className="flex min-h-0 flex-1 flex-col rounded-none bg-transparent">
          {palette}
        </Command>
      </div>
    );
  }

  return (
    <CommandDialog open={open} onOpenChange={onOpenChange}>
      <Command shouldFilter={false}>{palette}</Command>
    </CommandDialog>
  );
}


function snippet(body: string | null): string {
  if (!body) return "Comment";
  const plain = body.replace(/\s+/g, " ").trim();
  return plain.length > 72 ? `${plain.slice(0, 69)}…` : plain;
}

function buildQuickFilters(query: string): { label: string; path: string }[] {
  const q = query.trim().toLowerCase();
  if (!q) {
    return [
      { label: "Blocked issues", path: "/issues?blocked=1" },
      { label: "Stale issues", path: "/issues?stale=1" },
    ];
  }
  const filters: { label: string; path: string }[] = [];
  if (q.includes("blocked")) filters.push({ label: "Blocked issues", path: "/issues?blocked=1" });
  if (q.includes("stale")) filters.push({ label: "Stale issues", path: "/issues?stale=1" });
  const agentMatch = q.match(/(?:agent[:\s]+|issues by agent\s+)([\w-]+)/i);
  if (agentMatch?.[1]) {
    const key = agentMatch[1].startsWith("agent:") ? agentMatch[1] : `agent:${agentMatch[1]}`;
    filters.push({ label: `Issues for ${agentLabel(key)}`, path: `/issues?agent=${encodeURIComponent(key)}` });
  }
  const projectMatch = q.match(/issues in project\s+(.+)/i);
  if (projectMatch?.[1]) {
    filters.push({ label: `Search project “${projectMatch[1].trim()}”`, path: `/issues?q=${encodeURIComponent(projectMatch[1].trim())}` });
  }
  return filters;
}
