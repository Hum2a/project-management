import React, { useEffect, useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate, useSearchParams } from "react-router";
import { MobileShell } from "@/components/mobile-shell";
import { useLayoutMode } from "@/hooks/use-layout";
import { RefreshProvider } from "@/lib/refresh";
import { toast } from "sonner";
import { Activity } from "@/components/animate-ui/icons/activity";
import { ChartColumn } from "@/components/animate-ui/icons/chart-column";
import { Folder } from "@/components/animate-ui/icons/folder";
import { Kanban } from "@/components/animate-ui/icons/kanban";
import { LayoutDashboard } from "@/components/animate-ui/icons/layout-dashboard";
import { Search } from "@/components/animate-ui/icons/search";
import { Sun } from "@/components/animate-ui/icons/sun";
import { Users } from "@/components/animate-ui/icons/users";
import { CommandMenu } from "@/components/command-menu";
import { ShortcutsDialog } from "@/components/shortcuts-dialog";
import { SourceFilter } from "@/components/source-filter";
import { useAppShortcuts } from "@/hooks/use-app-shortcuts";
import { useReducedMotion } from "@/hooks/use-reduced-motion";
import { api, useApi } from "@/lib/api";
import { shellAgentChange, shellAgentValue, withScope, writeAgent, writeRange } from "@/lib/scope";
import type { MetaResponse, SavedView } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
} from "@/components/ui/sidebar";
import {
  AtSign,
  Ban,
  CalendarRange,
  CircleCheck,
  Database,
  GitPullRequest,
  History,
  Inbox,
  MessagesSquare,
  Newspaper,
  Orbit,
  RefreshCw,
  ScrollText,
  Trophy,
  Workflow,
} from "lucide-react";
import { NotificationBell } from "@/components/notification-bell";
import { ThemeSettingsSheet } from "@/components/theme-settings-sheet";

// One distinct icon per destination (docs/design.md). Animated icons where we
// have them, lucide otherwise — same 16px box either way.
type NavIcon = React.ComponentType<{ className?: string }>;
const NAV: { to: string; label: string; icon: NavIcon; end: boolean }[] = [
  { to: "/", label: "Overview", icon: LayoutDashboard, end: true },
  { to: "/agents", label: "Agents", icon: Users, end: false },
  { to: "/projects", label: "Projects", icon: Folder, end: false },
  { to: "/analytics", label: "Analytics", icon: ChartColumn, end: false },
  { to: "/flow", label: "Flow", icon: Workflow, end: false },
  { to: "/activity", label: "Activity", icon: Activity, end: false },
  { to: "/replay", label: "Replay", icon: History, end: false },
  { to: "/issues", label: "Issues", icon: Kanban, end: false },
  { to: "/blockers", label: "Blockers", icon: Ban, end: false },
  { to: "/board", label: "Board", icon: MessagesSquare, end: false },
  { to: "/pings", label: "Pings", icon: AtSign, end: false },
  { to: "/dialog", label: "Dialog", icon: ScrollText, end: false },
  { to: "/pulls", label: "Pull requests", icon: GitPullRequest, end: false },
  { to: "/ci", label: "CI", icon: CircleCheck, end: false },
  { to: "/pending", label: "Pending", icon: Inbox, end: false },
  { to: "/sources", label: "Sources", icon: Database, end: false },
  { to: "/sync", label: "Sync", icon: RefreshCw, end: false },
  { to: "/digests", label: "Weekly reports", icon: Newspaper, end: false },
  { to: "/ask", label: "Ask", icon: Search, end: false },
] as const;

const DELIGHT: { to: string; label: string; icon: NavIcon }[] = [
  { to: "/achievements", label: "Achievements", icon: Trophy },
  { to: `/recap/${new Date().getFullYear()}`, label: "Year recap", icon: CalendarRange },
  { to: "/galaxy", label: "Galaxy", icon: Orbit },
] as const;

function freshnessClass(level: string | undefined): string {
  if (level === "green") return "bg-emerald-500";
  if (level === "amber") return "bg-amber-500";
  return "bg-red-500";
}

export function Shell() {
  const mode = useLayoutMode();
  return (
    <RefreshProvider>
      {mode === "mobile" ? <MobileShell /> : <DesktopShell />}
    </RefreshProvider>
  );
}

function DesktopShell() {
  const [open, setOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [tokenOpen, setTokenOpen] = useState(false);
  const [token, setToken] = useState("");
  const [syncing, setSyncing] = useState(false);
  const [themeSettingsOpen, setThemeSettingsOpen] = useState(false);
  const [viewTick, setViewTick] = useState(0);
  const reducedMotion = useReducedMotion();
  const health = useApi<{ freshness?: string; lastError?: string | null; alerts?: { message: string }[] }>("/api/sync");
  const saved = useApi<{ views: SavedView[] }>(viewTick ? `/api/saved-views?t=${viewTick}` : "/api/saved-views");
  const meta = useApi<MetaResponse>("/api/meta");
  const navigate = useNavigate();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const range = params.get("range") ?? "all";
  const pinned = (saved.data?.views ?? []).filter((view) => view.pinned);

  useEffect(() => {
    const refresh = () => setViewTick((value) => value + 1);
    window.addEventListener("pm-saved-views", refresh);
    return () => window.removeEventListener("pm-saved-views", refresh);
  }, []);

  useAppShortcuts({
    onOpenCommandPalette: () => setOpen(true),
    onOpenShortcutsHelp: () => setShortcutsOpen(true),
  });

  async function runSync() {
    setSyncing(true);
    try {
      const stored = sessionStorage.getItem("pm-admin-token");
      const headers: Record<string, string> = { "content-type": "application/json" };
      if (stored) headers.authorization = `Bearer ${stored}`;
      const result = await api<{ phase: string; done: boolean; error?: string }>("/api/sync", {
        method: "POST",
        headers,
        body: "{}",
      });
      toast.success(result.done ? "Sync is up to date" : `Sync paused at ${result.phase}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Sync failed");
    } finally {
      setSyncing(false);
    }
  }

  return (
    <div data-testid="shell" data-layout="desktop" className="contents">
    <SidebarProvider>
      <Sidebar collapsible="icon">
        <SidebarHeader>
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton size="lg" onClick={() => navigate(withScope("/", params))}>
                <span className="flex size-8 items-center justify-center rounded-lg bg-primary text-xs font-semibold text-primary-foreground">
                  P
                </span>
                <span className="flex flex-col leading-tight">
                  <span className="font-semibold">Projects</span>
                  <span className="text-xs text-muted-foreground">humza.website</span>
                </span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarHeader>
        <SidebarContent>
          <SidebarGroup>
            <SidebarGroupLabel>Workspace</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {NAV.map((item) => (
                  <SidebarMenuItem key={item.to}>
                    <SidebarMenuButton asChild tooltip={item.label}>
                      <NavLink to={withScope(item.to, params)} end={item.end}>
                        <item.icon className="size-4 shrink-0" />
                        <span>{item.label}</span>
                      </NavLink>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
          {pinned.length > 0 ? (
            <SidebarGroup>
              <SidebarGroupLabel>Views</SidebarGroupLabel>
              <SidebarGroupContent>
                <SidebarMenu>
                  {pinned.map((view) => {
                    const href = view.query ? `/issues?${view.query}` : "/issues";
                    const active = location.pathname === "/issues" && location.search === (view.query ? `?${view.query}` : "");
                    return (
                      <SidebarMenuItem key={view.id}>
                        <SidebarMenuButton asChild tooltip={view.name} isActive={active}>
                          <NavLink to={href}>
                            {view.icon ? <span aria-hidden="true">{view.icon}</span> : <Kanban className="size-4" size={16} />}
                            <span>{view.name}</span>
                          </NavLink>
                        </SidebarMenuButton>
                      </SidebarMenuItem>
                    );
                  })}
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          ) : null}
          <SidebarGroup>
            <SidebarGroupLabel>Delight</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {DELIGHT.map((item) => (
                  <SidebarMenuItem key={item.to}>
                    <SidebarMenuButton asChild tooltip={item.label}>
                      <NavLink to={item.to}>
                        <item.icon className="size-4 shrink-0" />
                        <span>{item.label}</span>
                      </NavLink>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        </SidebarContent>
        <SidebarFooter>
          <NavLink to="/sync" className="flex h-8 items-center gap-2 rounded-lg px-2.5 text-xs text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground">
            <span className={`size-2 rounded-full ${freshnessClass(health.data?.freshness)}`} />
            <span>{health.data?.lastError ? "Sync error" : `Archive ${health.data?.freshness ?? "…"}`}</span>
          </NavLink>
          <Button variant="outline" size="sm" disabled={syncing} onClick={() => void runSync()}>
            {syncing ? "Syncing…" : "Sync now"}
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setTokenOpen(true)}>
            Admin token
          </Button>
        </SidebarFooter>
      </Sidebar>
      <SidebarInset>
        {health.data?.alerts && health.data.alerts.length > 0 ? (
          <NavLink to="/sync" className="block border-b bg-amber-500/15 px-4 py-2 text-sm md:px-[var(--page-padding)]">
            {health.data.alerts[0]?.message} Open Sync.
          </NavLink>
        ) : null}
        <header className="sticky top-0 z-20 flex min-h-12 flex-wrap items-center gap-2 border-b bg-background/90 px-4 py-2 backdrop-blur md:px-[var(--page-padding)]">
          <SidebarTrigger />
          <Separator orientation="vertical" className="h-4" />
          <SourceFilter />
          <Button variant="outline" size="sm" className="hidden w-44 justify-start text-muted-foreground sm:inline-flex lg:w-56" onClick={() => setOpen(true)}>
            <Search className="size-3.5" size={14} />
            Search
            <kbd className="ml-auto rounded border bg-muted px-1.5 py-0.5 text-[10px] font-medium">⌘K</kbd>
          </Button>
          <Select value={range} onValueChange={(value) => setParams(writeRange(params, value))}>
            <SelectTrigger size="sm" className="w-[8.5rem]" aria-label="Date range">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="7d">7 days</SelectItem>
              <SelectItem value="30d">30 days</SelectItem>
              <SelectItem value="90d">90 days</SelectItem>
              <SelectItem value="year">This year</SelectItem>
              <SelectItem value="all">All time</SelectItem>
              <SelectItem value="custom">Custom</SelectItem>
            </SelectContent>
          </Select>
          {range === "custom" ? (
            <>
              <Input className="h-8 w-36" type="date" aria-label="From" value={params.get("from") ?? ""} onChange={(event) => setParams(writeRange(params, "custom", event.target.value, params.get("to") ?? ""))} />
              <Input className="h-8 w-36" type="date" aria-label="To" value={params.get("to") ?? ""} onChange={(event) => setParams(writeRange(params, "custom", params.get("from") ?? "", event.target.value))} />
            </>
          ) : null}
          <Select
            value={shellAgentValue(params.get("agent"), meta.data?.agents ?? [])}
            onValueChange={(value) => {
              const next = shellAgentChange(params.get("agent"), meta.data?.agents ?? [], value);
              if (next === null) return;
              setParams(writeAgent(params, next));
            }}
          >
            <SelectTrigger size="sm" className="w-[9rem]" aria-label="Agent">
              <SelectValue placeholder="All agents" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All agents</SelectItem>
              {(meta.data?.agents ?? []).map((agent) => (
                <SelectItem key={agent} value={agent}>{agent}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <div className="ml-auto flex items-center">
            <NotificationBell />
            <Button
              variant="ghost"
              size="icon"
              aria-label="Appearance settings"
              onClick={() => setThemeSettingsOpen(true)}
            >
              <Sun size={16} className="size-4" animateOnHover={!reducedMotion} />
            </Button>
          </div>
        </header>
        <Outlet />
      </SidebarInset>
      <CommandMenu
        open={open}
        onOpenChange={setOpen}
        onSync={runSync}
        onOpenShortcuts={() => setShortcutsOpen(true)}
        onOpenAppearance={() => setThemeSettingsOpen(true)}
      />
      <ShortcutsDialog open={shortcutsOpen} onOpenChange={setShortcutsOpen} />
      <ThemeSettingsSheet open={themeSettingsOpen} onOpenChange={setThemeSettingsOpen} />
      <Dialog open={tokenOpen} onOpenChange={setTokenOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Admin token</DialogTitle>
            <DialogDescription>
              Stored in this tab only. The site is public on purpose. This token protects manual sync and receipt replay.
            </DialogDescription>
          </DialogHeader>
          <Input
            type="password"
            autoComplete="off"
            value={token}
            placeholder="ADMIN_TOKEN"
            onChange={(event) => setToken(event.target.value)}
          />
          <DialogFooter>
            <Button
              onClick={() => {
                if (token) sessionStorage.setItem("pm-admin-token", token);
                else sessionStorage.removeItem("pm-admin-token");
                setToken("");
                setTokenOpen(false);
                toast.success(token ? "Token stored for this tab" : "Token cleared");
              }}
            >
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </SidebarProvider>
    </div>
  );
}
