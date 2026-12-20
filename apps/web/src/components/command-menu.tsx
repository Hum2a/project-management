import { Clock, Download, Palette, RefreshCw, Sun } from "@/components/animate-ui";
import { KeyRound, Settings, ShieldCheck, UserRound } from "lucide-react";
import { createElement, useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router";
import { useTheme } from "next-themes";
import { toast } from "sonner";
import { SearchSnippet } from "@/components/search-snippet";
import { api, useApi } from "@/lib/api";
import { agentLabel } from "@/lib/agents";
import { normalizeTicketRef } from "@/lib/qol";
import { COMMAND_RECENT_EVENT, pushCommandRecent, readCommandRecent, type CommandRecentItem } from "@/lib/command-recent";
import { COMMAND_PAGES, routeIcon } from "@/lib/nav-config";
import { withScope } from "@/lib/scope";
import { readOverseerNav, setOverseerNav } from "@/lib/theme-preferences";
import type { SavedView, SearchResponse } from "@/lib/types";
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


const EMPTY_RESULTS: SearchResponse = {
  issues: [],
  projects: [],
  agents: [],
  comments: [],
  documents: [],
  board: [],
  dialog: [],
  savedViews: [],
  labels: [],
};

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
  const [params] = useSearchParams();
  const { theme, setTheme } = useTheme();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResponse>(EMPTY_RESULTS);
  const [recent, setRecent] = useState<CommandRecentItem[]>([]);

  useEffect(() => {
    if (!open) setQuery("");
    else setRecent(readCommandRecent());
  }, [open]);

  useEffect(() => {
    const syncRecent = () => setRecent(readCommandRecent());
    window.addEventListener(COMMAND_RECENT_EVENT, syncRecent);
    return () => window.removeEventListener(COMMAND_RECENT_EVENT, syncRecent);
  }, []);

  useEffect(() => {
    if (query.trim().length < 2) {
      setResults(EMPTY_RESULTS);
      return;
    }
    const handle = window.setTimeout(() => {
      const encoded = encodeURIComponent(query.trim());
      api<SearchResponse>(`/api/search/all?q=${encoded}&limit=8`)
        .catch(() => api<SearchResponse>(`/api/search?q=${encoded}`))
        .then((data) =>
          setResults({
            issues: data.issues ?? [],
            projects: data.projects ?? [],
            agents: data.agents ?? [],
            comments: data.comments ?? [],
            documents: data.documents ?? [],
            board: data.board ?? [],
            dialog: data.dialog ?? [],
            savedViews: data.savedViews ?? [],
            labels: data.labels ?? [],
            mode: data.mode,
          }),
        )
        .catch(() => setResults(EMPTY_RESULTS));
    }, 160);
    return () => window.clearTimeout(handle);
  }, [query]);

  // Server-side saved views (the same list agents manage via /api/saved-views).
  const remoteViews = useApi<{ views: SavedView[] }>(open ? "/api/saved-views" : null);
  const savedViews = useMemo(() => {
    if (query.trim()) return [];
    return (remoteViews.data?.views ?? []).map((view) => ({ name: view.name, search: view.query }));
  }, [query, remoteViews.data]);

  const quickFilters = useMemo(() => buildQuickFilters(query), [query]);

  function go(path: string, label: string, group: string) {
    pushCommandRecent({ path, label, group });
    onOpenChange(false);
    navigate(withScope(path, params));
  }

  function exportCurrentView() {
    if (!location.pathname.startsWith("/issues")) {
      toast.error("Open Issues with filters first");
      return;
    }
    const params = new URLSearchParams(location.search);
    for (const key of ["page", "limit", "view", "group"]) params.delete(key);
    const anchor = document.createElement("a");
    anchor.href = params.size ? `/api/issues.csv?${params.toString()}` : "/api/issues.csv";
    anchor.download = "issues.csv";
    anchor.click();
    onOpenChange(false);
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
                <Clock />
                <span className="text-muted-foreground">{item.group}</span>
                <span className="truncate">{item.label}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        ) : null}

        {showDefault ? (
          <CommandGroup heading="Actions">
            <CommandItem onSelect={() => void onSync().then(() => onOpenChange(false))}><RefreshCw /> Sync now</CommandItem>
            <CommandItem onSelect={cycleTheme}><Sun /> Toggle theme (light / dark / system)</CommandItem>
            <CommandItem
              onSelect={() => {
                const next = !readOverseerNav();
                setOverseerNav(next);
                toast.success(next ? "Overseer navigation enabled" : "Showing all navigation groups");
                onOpenChange(false);
              }}
            >
              Toggle Overseer navigation
            </CommandItem>
            <CommandItem onSelect={() => { onOpenAppearance(); onOpenChange(false); }}><Palette /> Appearance settings</CommandItem>
            <CommandItem onSelect={() => go("/settings/profile", "Profile", "Settings")}><UserRound /> Profile</CommandItem>
            <CommandItem onSelect={() => go("/settings/account", "Account settings", "Settings")}><Settings /> Account settings</CommandItem>
            <CommandItem onSelect={() => go("/settings/appearance", "Appearance", "Settings")}><Palette /> Appearance page</CommandItem>
            <CommandItem onSelect={() => go("/settings/security", "Sessions & security", "Settings")}><ShieldCheck /> Sessions & security</CommandItem>
            <CommandItem onSelect={() => go("/settings/mcp", "MCP keys", "Settings")}><KeyRound /> MCP keys</CommandItem>
            <CommandItem onSelect={() => { onOpenShortcuts(); onOpenChange(false); }}>Keyboard shortcuts</CommandItem>
            <CommandItem onSelect={() => void exportCurrentView()}><Download /> Export current Issues view (CSV)</CommandItem>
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
            {COMMAND_PAGES.map((page) => (
              <CommandItem key={page.to} onSelect={() => go(page.to, page.label, "View")}>
                {createElement(routeIcon(page.to), {className: "size-4"})}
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

        {(results.board ?? []).length > 0 ? (
          <CommandGroup heading="Board posts">
            {(results.board ?? []).map((post) => (
              <CommandItem
                key={post.id}
                onSelect={() => go(`/board?author=${encodeURIComponent(post.author)}`, post.title, "Board")}
              >
                <span className="text-muted-foreground">{agentLabel(post.author)}</span>
                <span className="truncate">{post.title}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        ) : null}

        {(results.dialog ?? []).length > 0 ? (
          <CommandGroup heading="Dialog & pings">
            {(results.dialog ?? []).map((entry) => (
              <CommandItem
                key={entry.id}
                onSelect={() =>
                  go(
                    entry.ticket ? (normalizeTicketRef(entry.ticket)?.projectsHref ?? `/issues/${encodeURIComponent(entry.ticket)}`) : `/dialog?agent=${encodeURIComponent(entry.from)}`,
                    entry.ticket ?? `${agentLabel(entry.from)} → ${agentLabel(entry.to)}`,
                    "Dialog",
                  )
                }
              >
                <span className="text-muted-foreground">
                  {agentLabel(entry.from)} → {agentLabel(entry.to)}
                </span>
                <span className="truncate">{snippet(entry.message)}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        ) : null}

        {(results.savedViews ?? []).length > 0 ? (
          <CommandGroup heading="Saved views">
            {(results.savedViews ?? []).map((view) => (
              <CommandItem
                key={view.id}
                onSelect={() => go(view.query ? `/issues?${view.query}` : "/issues", view.name, "Saved view")}
              >
                <span className="truncate">{view.name}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        ) : null}

        {(results.labels ?? []).length > 0 ? (
          <CommandGroup heading="Labels">
            {(results.labels ?? []).map((label) => (
              <CommandItem
                key={label.id}
                onSelect={() => go(`/issues?label=${encodeURIComponent(label.name)}`, label.name, "Label")}
              >
                {label.color ? (
                  <span
                    className="size-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: label.color }}
                    aria-hidden="true"
                  />
                ) : null}
                <span className="truncate">{label.name}</span>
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
