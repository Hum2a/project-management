import { Ellipsis } from "@/components/animate-ui";
import { createElement, createContext, lazy, Suspense, useContext, useEffect, useState } from "react";
import { NavLink, Outlet, useLocation, useSearchParams } from "react-router";
import { APP_VERSION } from "@pm/core";
import { CommandMenu } from "@/components/command-menu";
import { ShortcutsDialog } from "@/components/shortcuts-dialog";
import { ThemeSettingsSheet } from "@/components/theme-settings-sheet";
import { AwaitingReceipt } from "@/components/awaiting-receipt";
import { LinearCapacityIndicator } from "@/components/linear-capacity";
import { IdentityChip } from "@/components/write-auth";
import { AccountMenu } from "@/components/account-menu";
import { NavBadge, useUnreadCounts } from "@/components/unread-badges";
// Lazy so the quick-add dialog deps stay out of the entry/shared chunk (bundle budget).
const QuickAddTicket = lazy(() =>
  import("@/components/quick-add-ticket").then((module) => ({ default: module.QuickAddTicket })),
);
import { useRefresh } from "@/lib/refresh";
import { api, useApi } from "@/lib/api";
import { COMMAND_RECENT_EVENT, pushCommandRecent, readCommandRecent, type CommandRecentItem } from "@/lib/command-recent";
import { routeIcon, MOBILE_MORE_GROUPS, MOBILE_TAB_PATHS, MOBILE_TABS, resolveRouteRecent } from "@/lib/nav-config";
import { withScope } from "@/lib/scope";
import type { SavedView } from "@/lib/types";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

const ChromeContext = createContext<{ openSearch: () => void }>({ openSearch: () => undefined });

export function useChrome() {
  return useContext(ChromeContext);
}

function PinnedViews() {
  const [tick, setTick] = useState(0);
  const saved = useApi<{ views: SavedView[] }>(tick ? `/api/saved-views?t=${tick}` : "/api/saved-views");
  const pinned = (saved.data?.views ?? []).filter((view) => view.pinned);
  useEffect(() => {
    const refresh = () => setTick((value) => value + 1);
    window.addEventListener("pm-saved-views", refresh);
    return () => window.removeEventListener("pm-saved-views", refresh);
  }, []);
  if (pinned.length === 0) return null;
  return (
    <div className="flex gap-2 overflow-x-auto border-t px-3 py-2" role="region" aria-label="Pinned views">
      {pinned.map((view) => (
        <NavLink
          key={view.id}
          to={view.query ? `/issues?${view.query}` : "/issues"}
          className="shrink-0 rounded-full border px-3 py-1 text-xs"
        >
          {view.icon ? <span aria-hidden="true">{view.icon} </span> : null}
          {view.name}
        </NavLink>
      ))}
    </div>
  );
}

function isDetail(pathname: string) {
  if (pathname === "/agents/compare") return false;
  return /^\/(issues|agents|projects)\/[^/]+$/.test(pathname);
}

export function MobileShell() {
  const [searchOpen, setSearchOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [themeOpen, setThemeOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [recentPages, setRecentPages] = useState<CommandRecentItem[]>(() => readCommandRecent());
  const { pathname } = useLocation();
  const [params] = useSearchParams();
  const detail = isDetail(pathname);
  const { refresh } = useRefresh();
  const moreRecent = recentPages.filter((item) => !MOBILE_TAB_PATHS.has(item.path)).slice(0, 4);
  const unreadCounts = useUnreadCounts();

  useEffect(() => {
    const entry = resolveRouteRecent(pathname);
    if (entry) pushCommandRecent(entry);
  }, [pathname]);

  useEffect(() => {
    const syncRecent = () => setRecentPages(readCommandRecent());
    window.addEventListener(COMMAND_RECENT_EVENT, syncRecent);
    return () => window.removeEventListener(COMMAND_RECENT_EVENT, syncRecent);
  }, []);

  async function runSync() {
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
    }
  }

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setSearchOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <ChromeContext.Provider value={{ openSearch: () => setSearchOpen(true) }}>
      <div data-testid="shell" data-layout="mobile" className="flex h-dvh flex-col overflow-hidden bg-background">
        {/* Keep the height chain intact: the routed page must be able to
            shrink (min-h-0) so its own scroller works and the tab bar
            stays pinned at the bottom instead of being pushed off-screen. */}
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/60 px-4 py-1.5 pt-[max(0.375rem,env(safe-area-inset-top))]">
          <IdentityChip compact />
          <div className="flex items-center gap-1">
            <AwaitingReceipt />
            <LinearCapacityIndicator compact />
            <AccountMenu />
          </div>
        </div>
        <div className="flex min-h-0 flex-1 flex-col [&>*]:min-h-0">
          <Outlet />
        </div>
        {detail ? null : (
          <Suspense fallback={null}>
            <QuickAddTicket fab />
          </Suspense>
        )}
        {detail ? null : <PinnedViews />}
        {detail ? null : (
          <nav
            role="tablist"
            aria-label="Primary"
            className="grid shrink-0 grid-cols-6 border-t bg-background pb-[env(safe-area-inset-bottom)]"
          >
            {MOBILE_TABS.map((tab) => (
              <NavLink
                key={tab.to}
                to={withScope(tab.to, params)}
                end={tab.end}
                role="tab"
                className={({ isActive }) =>
                  cn(
                    "flex min-h-14 flex-col items-center justify-center gap-0.5 text-[11px]",
                    isActive ? "text-foreground" : "text-muted-foreground",
                  )
                }
              >
                <span className="relative">
                  <tab.icon className="size-5" size={20} />
                  {unreadCounts[tab.to] ? (
                    <span className="absolute -top-1.5 -right-3 inline-flex min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[9px] font-semibold text-primary-foreground tabular-nums">
                      {(unreadCounts[tab.to] ?? 0) > 99 ? "99+" : unreadCounts[tab.to]}
                    </span>
                  ) : null}
                </span>
                {tab.label}
              </NavLink>
            ))}
            <button
              type="button"
              role="tab"
              aria-selected={moreOpen}
              className={cn(
                "flex min-h-14 flex-col items-center justify-center gap-0.5 text-[11px]",
                moreOpen ? "text-foreground" : "text-muted-foreground",
              )}
              onClick={() => setMoreOpen((open) => !open)}
            >
              <Ellipsis className="size-5" />
              More
            </button>
          </nav>
        )}
        {moreOpen ? (
          <div
            data-testid="mobile-more"
            role="dialog"
            aria-label="More"
            className="fixed inset-x-0 bottom-14 z-40 max-h-[72dvh] overflow-y-auto rounded-t-2xl border-t bg-background/95 px-4 py-4 shadow-lg backdrop-blur-md pb-[max(1rem,env(safe-area-inset-bottom))]"
          >
            <div className="flex flex-col gap-4">
              {moreRecent.length > 0 ? (
                <div className="flex flex-col gap-1" data-testid="mobile-more-recent">
                  <p className="px-2 text-[11px] font-medium tracking-wider uppercase text-muted-foreground">Recent</p>
                  <div className="flex flex-wrap gap-1.5">
                    {moreRecent.map((item) => (
                      <NavLink
                        key={item.id}
                        to={item.path}
                        className="inline-flex min-h-9 items-center rounded-full border border-border/60 bg-card px-3 text-xs text-muted-foreground hover:text-foreground"
                        onClick={() => setMoreOpen(false)}
                      >
                        <span className="max-w-44 truncate">{item.label}</span>
                      </NavLink>
                    ))}
                  </div>
                </div>
              ) : null}
              {MOBILE_MORE_GROUPS.map((group) => (
                <div key={group.label} className="flex flex-col gap-1">
                  <p className="px-2 text-[11px] font-medium tracking-wider uppercase text-muted-foreground">{group.label}</p>
                  <div className="grid grid-cols-2 gap-1.5">
                    {group.items.map((item) => (
                      <NavLink
                        key={item.to}
                        to={item.to}
                        className={({ isActive }) =>
                          cn(
                            "flex min-h-11 items-center gap-2 rounded-lg border px-3 text-sm transition-colors",
                            isActive
                              ? "border-primary/40 bg-accent font-medium text-foreground"
                              : "border-border/60 bg-card text-muted-foreground hover:text-foreground",
                          )
                        }
                        onClick={() => setMoreOpen(false)}
                      >
                        {createElement(routeIcon(item.to), {className: "size-4 shrink-0"})}
                        {item.label}
                        <NavBadge count={unreadCounts[item.to]} />
                      </NavLink>
                    ))}
                  </div>
                </div>
              ))}
              <div className="flex items-center justify-between border-t border-border/60 pt-3 text-xs text-muted-foreground">
                <span>Projects · humza.website</span>
                <span className="rounded-full border bg-muted/40 px-2 py-0.5 font-mono text-[11px] tabular-nums">
                  v{APP_VERSION}
                </span>
              </div>
            </div>
          </div>
        ) : null}
        <CommandMenu
          open={searchOpen}
          onOpenChange={setSearchOpen}
          presentation="sheet"
          onSync={runSync}
          onOpenShortcuts={() => setShortcutsOpen(true)}
          onOpenAppearance={() => setThemeOpen(true)}
        />
        <ShortcutsDialog open={shortcutsOpen} onOpenChange={setShortcutsOpen} />
        <ThemeSettingsSheet open={themeOpen} onOpenChange={setThemeOpen} />
      </div>
    </ChromeContext.Provider>
  );
}
