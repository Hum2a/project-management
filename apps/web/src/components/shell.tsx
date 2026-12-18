import { AgentSelectItems } from "@/components/agent-options";
import { ShinyText } from "@/components/react-bits";
import { Search, Sun, ChevronRight, CircleQuestionMark as CircleHelp, Clock, KeyRound, Layers, RefreshCw, RotateCcw, Kanban } from "@/components/animate-ui";
import React, { useEffect, useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate, useSearchParams } from "react-router";
import { APP_VERSION } from "@pm/core";
import { MobileShell } from "@/components/mobile-shell";
import { useLayoutMode } from "@/hooks/use-layout";
import { RefreshProvider } from "@/lib/refresh";
import { toast } from "sonner";
import { CommandMenu } from "@/components/command-menu";
import { ShortcutsDialog } from "@/components/shortcuts-dialog";
import { SourceFilter } from "@/components/source-filter";
import { StatusDot, type StatusTone } from "@/components/ui-kit";
import { useAppShortcuts } from "@/hooks/use-app-shortcuts";
import { api, useApi } from "@/lib/api";
import { COMMAND_RECENT_EVENT, pushCommandRecent, readCommandRecent, type CommandRecentItem } from "@/lib/command-recent";
import { isGroupActive, NAV_GROUPS, PRIMARY_PINNED_PATHS, resolveRouteRecent } from "@/lib/nav-config";
import { shellAgentChange, shellAgentValue, withScope, writeAgent, writeRange } from "@/lib/scope";
import { OVERSEER_NAV_EVENT, readOverseerNav } from "@/lib/theme-preferences";
import type { MetaResponse, SavedView } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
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
import { Keyboard } from "lucide-react";
import { AccountMenu } from "@/components/account-menu";
import { AwaitingReceipt } from "@/components/awaiting-receipt";
import { NotificationBell } from "@/components/notification-bell";
import { NavBadge, useUnreadCounts } from "@/components/unread-badges";
import { LinearCapacityIndicator } from "@/components/linear-capacity";
import { useRefresh } from "@/lib/refresh";
import { ThemeSettingsSheet } from "@/components/theme-settings-sheet";
import { IdentityChip, WriteAuthProvider } from "@/components/write-auth";

function freshnessTone(level: string | undefined): StatusTone {
  if (level === "green") return "success";
  if (level === "amber") return "warning";
  return "danger";
}

export function Shell() {
  const mode = useLayoutMode();
  return (
    <RefreshProvider>
      <WriteAuthProvider>{mode === "mobile" ? <MobileShell /> : <DesktopShell />}</WriteAuthProvider>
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
  const [overseerNav, setOverseerNav] = useState(() => readOverseerNav());
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const [recentPages, setRecentPages] = useState<CommandRecentItem[]>(() => readCommandRecent());
  const { refresh } = useRefresh();
  const health = useApi<{ freshness?: string; lastError?: string | null; alerts?: { message: string }[] }>("/api/sync");
  const saved = useApi<{ views: SavedView[] }>(viewTick ? `/api/saved-views?t=${viewTick}` : "/api/saved-views");
  const meta = useApi<MetaResponse>("/api/meta?include=shell");
  const unreadCounts = useUnreadCounts();
  const navigate = useNavigate();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const range = params.get("range") ?? "all";
  const agentParam = params.get("agent") ?? "all";
  const pinned = (saved.data?.views ?? []).filter((view) => view.pinned);
  const hasScopeFilter = range !== "all" || agentParam !== "all" || Boolean(params.get("source"));
  const navRecent = recentPages.filter((item) => !PRIMARY_PINNED_PATHS.has(item.path)).slice(0, 4);

  useEffect(() => {
    const refreshViews = () => setViewTick((value) => value + 1);
    const refreshOverseer = () => setOverseerNav(readOverseerNav());
    const refreshRecent = () => setRecentPages(readCommandRecent());
    window.addEventListener("pm-saved-views", refreshViews);
    window.addEventListener(OVERSEER_NAV_EVENT, refreshOverseer);
    window.addEventListener(COMMAND_RECENT_EVENT, refreshRecent);
    return () => {
      window.removeEventListener("pm-saved-views", refreshViews);
      window.removeEventListener(OVERSEER_NAV_EVENT, refreshOverseer);
      window.removeEventListener(COMMAND_RECENT_EVENT, refreshRecent);
    };
  }, []);

  useEffect(() => {
    const entry = resolveRouteRecent(location.pathname);
    if (entry) pushCommandRecent(entry);
  }, [location.pathname]);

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
      refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Sync failed");
    } finally {
      setSyncing(false);
    }
  }

  function resetScope() {
    const next = new URLSearchParams(params);
    next.delete("range");
    next.delete("from");
    next.delete("to");
    next.delete("agent");
    next.delete("source");
    setParams(next);
  }

  const hasToken = typeof sessionStorage !== "undefined" && Boolean(sessionStorage.getItem("pm-admin-token"));

  return (
    <div data-testid="shell" data-layout="desktop" className="contents">
      <SidebarProvider>
        <Sidebar collapsible="icon">
          <SidebarHeader className="border-b border-sidebar-border/70 pb-2.5">
            <SidebarMenu>
              <SidebarMenuItem>
                <SidebarMenuButton size="lg" onClick={() => navigate(withScope("/", params))}>
                  <span className="bits-logo flex size-8 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-primary to-primary/75 text-xs font-semibold text-primary-foreground shadow-xs">
                    P
                  </span>
                  <span className="flex min-w-0 flex-col leading-tight">
                    <span className="flex items-center gap-1.5">
                      <span className="truncate font-semibold tracking-tight"><ShinyText>Projects</ShinyText></span>
                      <span className="shrink-0 rounded-full border border-sidebar-border bg-sidebar-accent/70 px-1.5 py-0.2 font-mono text-[10px] font-medium text-muted-foreground tabular-nums">
                        v{APP_VERSION}
                      </span>
                    </span>
                    <span className="truncate text-xs text-muted-foreground">humza.website</span>
                  </span>
                </SidebarMenuButton>
              </SidebarMenuItem>
            </SidebarMenu>
          </SidebarHeader>
          <SidebarContent className="gap-0">
            {NAV_GROUPS.filter((group) => !group.collapsible).map((group) => (
              <SidebarGroup key={group.id} className="py-1.5">
                <SidebarGroupLabel className="text-[11px] font-medium tracking-wider uppercase text-muted-foreground/80">
                  {group.label}
                </SidebarGroupLabel>
                <SidebarGroupContent>
                  <SidebarMenu>
                    {/* PRJ-708: Categories sits under Projects. Injected here
                        rather than nav-config so the organiser ships as one
                        self-contained change; fold into NAV_GROUPS later. */}
                    {group.items.flatMap((item) =>
                      item.to === "/projects"
                        ? [item, { to: "/categories", label: "Categories", icon: Layers, end: false, scoped: false }]
                        : [item],
                    ).map((item) => (
                      <SidebarMenuItem key={item.to}>
                        <SidebarMenuButton asChild tooltip={item.label}>
                          <NavLink to={item.scoped ? withScope(item.to, params) : item.to} end={item.end}>
                            <item.icon className="size-4 shrink-0" />
                            <span>{item.label}</span>
                            <NavBadge count={unreadCounts[item.to]} />
                          </NavLink>
                        </SidebarMenuButton>
                      </SidebarMenuItem>
                    ))}
                  </SidebarMenu>
                </SidebarGroupContent>
              </SidebarGroup>
            ))}
            {navRecent.length > 0 ? (
              <SidebarGroup className="py-1.5" data-testid="nav-recent">
                <SidebarGroupLabel className="text-[11px] font-medium tracking-wider uppercase text-muted-foreground/80">
                  Recent
                </SidebarGroupLabel>
                <SidebarGroupContent>
                  <SidebarMenu>
                    {navRecent.map((item) => (
                      <SidebarMenuItem key={item.id}>
                        <SidebarMenuButton asChild tooltip={`${item.group}: ${item.label}`}>
                          <NavLink to={item.path}>
                            <Clock className="size-4 shrink-0" />
                            <span className="truncate">{item.label}</span>
                          </NavLink>
                        </SidebarMenuButton>
                      </SidebarMenuItem>
                    ))}
                  </SidebarMenu>
                </SidebarGroupContent>
              </SidebarGroup>
            ) : null}
            {pinned.length > 0 ? (
              <SidebarGroup className="py-1.5">
                <SidebarGroupLabel className="text-[11px] font-medium tracking-wider uppercase text-muted-foreground/80">
                  Saved views
                </SidebarGroupLabel>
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
            {NAV_GROUPS.filter((group) => group.collapsible).map((group) => {
              const activeInGroup = isGroupActive(group, location.pathname);
              const isOpen = expandedGroups[group.id] ?? (!overseerNav || activeInGroup);
              return (
                <SidebarGroup key={group.id} className="py-1" data-testid={`nav-group-${group.id}`}>
                  <SidebarGroupLabel asChild>
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      className="flex w-full items-center justify-between text-[11px] font-medium tracking-wider uppercase text-muted-foreground/80 transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      onClick={() => setExpandedGroups((prev) => ({ ...prev, [group.id]: !isOpen }))}
                    >
                      <span>{group.label}</span>
                      <ChevronRight className={`size-3.5 transition-transform ${isOpen ? "rotate-90" : ""}`} aria-hidden />
                    </button>
                  </SidebarGroupLabel>
                  {isOpen ? (
                    <SidebarGroupContent>
                      <SidebarMenu>
                        {group.items.map((item) => (
                          <SidebarMenuItem key={item.to}>
                            <SidebarMenuButton asChild tooltip={item.label}>
                              <NavLink to={item.scoped ? withScope(item.to, params) : item.to} end={item.end}>
                                <item.icon className="size-4 shrink-0" />
                                <span>{item.label}</span>
                                <NavBadge count={unreadCounts[item.to]} />
                              </NavLink>
                            </SidebarMenuButton>
                          </SidebarMenuItem>
                        ))}
                      </SidebarMenu>
                    </SidebarGroupContent>
                  ) : null}
                </SidebarGroup>
              );
            })}
          </SidebarContent>
          <SidebarFooter className="border-t border-sidebar-border/70 pt-2">
            <div className="flex items-center justify-between gap-1 group-data-[collapsible=icon]:flex-col">
              <NavLink
                to="/sync"
                className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-lg px-2 text-xs text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
              >
                <StatusDot
                  tone={health.data?.lastError ? "danger" : freshnessTone(health.data?.freshness)}
                  pulse={health.data?.freshness === "green" && !health.data?.lastError}
                />
                <span className="truncate group-data-[collapsible=icon]:hidden">
                  {health.data?.lastError ? "Sync error" : `Archive ${health.data?.freshness ?? "…"}`}
                </span>
              </NavLink>
              <div className="flex shrink-0 items-center gap-0.5">
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label="Sync now"
                      disabled={syncing}
                      onClick={() => void runSync()}
                    >
                      <RefreshCw className={`size-3.5 ${syncing ? "animate-spin" : ""}`} />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>{syncing ? "Syncing…" : "Sync now"}</TooltipContent>
                </Tooltip>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label="Admin only: manual sync token"
                      onClick={() => setTokenOpen(true)}
                    >
                      <KeyRound className={`size-3.5 ${hasToken ? "text-primary" : ""}`} />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>{hasToken ? "Admin token set (manual sync only)" : "Admin only: set manual-sync token"}</TooltipContent>
                </Tooltip>
              </div>
            </div>
          </SidebarFooter>
        </Sidebar>
        <SidebarInset>
          {health.data?.alerts && health.data.alerts.length > 0 ? (
            <NavLink
              to="/sync"
              className="flex items-center gap-2 border-b bg-[color-mix(in_oklch,var(--status-warning)_14%,transparent)] px-4 py-2 text-sm md:px-[var(--page-padding)]"
            >
              <StatusDot tone="warning" />
              <span className="min-w-0 truncate">{health.data.alerts[0]?.message}</span>
              <span className="ml-auto shrink-0 font-medium underline underline-offset-2">Open Sync</span>
            </NavLink>
          ) : null}
          <header className="sticky top-0 z-20 flex min-h-12 flex-wrap items-center gap-2 border-b border-border/80 bg-background/85 px-4 py-2 backdrop-blur-md md:px-[var(--page-padding)]">
            <SidebarTrigger />
            <Separator orientation="vertical" className="h-4" />
            <SourceFilter />
            <Button
              variant="outline"
              size="sm"
              className="hidden w-44 justify-start bg-muted/35 text-muted-foreground hover:bg-muted/60 sm:inline-flex lg:w-48"
              onClick={() => setOpen(true)}
            >
              <Search className="size-3.5" size={14} />
              <span>Search or jump…</span>
              <kbd className="ml-auto rounded border bg-background px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">⌘K</kbd>
            </Button>
            <div className="flex flex-wrap items-center gap-1.5">
              <Select value={range} onValueChange={(value) => setParams(writeRange(params, value))}>
                <SelectTrigger size="sm" className="w-[8.25rem]" aria-label="Date range">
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
                <SelectTrigger size="sm" className="w-[8.75rem]" aria-label="Agent">
                  <SelectValue placeholder="All agents" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All agents</SelectItem>
                  <AgentSelectItems agents={meta.data?.agents ?? []} />
                </SelectContent>
              </Select>
              {hasScopeFilter ? (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button variant="ghost" size="icon-sm" aria-label="Reset scope" onClick={resetScope}>
                      <RotateCcw className="size-3.5" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>Reset global scope</TooltipContent>
                </Tooltip>
              ) : null}
            </div>
            <div className="ml-auto flex items-center gap-1.5">
              <IdentityChip />
              <LinearCapacityIndicator />
              <AwaitingReceipt />
              <NotificationBell />
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button variant="ghost" size="icon" asChild aria-label="Help">
                    <NavLink to="/help">
                      <CircleHelp className="size-4" />
                    </NavLink>
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Help</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label="Keyboard shortcuts"
                    onClick={() => setShortcutsOpen(true)}
                  >
                    <Keyboard className="size-4" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Keyboard shortcuts (?)</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label="Appearance settings"
                    onClick={() => setThemeSettingsOpen(true)}
                  >
                    <Sun size={16} className="size-4" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Appearance</TooltipContent>
              </Tooltip>
              <AccountMenu />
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
              <DialogTitle>Admin only — manual sync token</DialogTitle>
              <DialogDescription>
                Separate from write sign-in. Stored in this tab only. This token protects manual sync and receipt replay; ticket writes use the Acting as / Read-only chip in the header.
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
