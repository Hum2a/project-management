import { createContext, lazy, Suspense, useContext, useEffect, useState } from "react";
import { Link, NavLink, Outlet, useLocation, useSearchParams } from "react-router";
import { APP_VERSION } from "@pm/core";
import { Folder } from "@/components/animate-ui/icons/folder";
import { Kanban } from "@/components/animate-ui/icons/kanban";
import { LayoutDashboard } from "@/components/animate-ui/icons/layout-dashboard";
import { Users } from "@/components/animate-ui/icons/users";
import { CommandMenu } from "@/components/command-menu";
import { ShortcutsDialog } from "@/components/shortcuts-dialog";
import { ThemeSettingsSheet } from "@/components/theme-settings-sheet";
import { LinearCapacityIndicator } from "@/components/linear-capacity";
import { IdentityChip } from "@/components/write-auth";
// Lazy so the quick-add dialog deps stay out of the entry/shared chunk (bundle budget).
const QuickAddTicket = lazy(() =>
  import("@/components/quick-add-ticket").then((module) => ({ default: module.QuickAddTicket })),
);
import { useRefresh } from "@/lib/refresh";
import { api, useApi } from "@/lib/api";
import { withScope } from "@/lib/scope";
import type { SavedView } from "@/lib/types";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { LampDesk } from "lucide-react";

function DeskIcon({ className, size }: { className?: string; size?: number }) {
  return <LampDesk className={className} size={size} />;
}

const TABS = [
  { to: "/desk", label: "Your desk", icon: DeskIcon, end: false },
  { to: "/", label: "Overview", icon: LayoutDashboard, end: true },
  { to: "/issues", label: "Issues", icon: Kanban, end: false },
  { to: "/agents", label: "Agents", icon: Users, end: false },
  { to: "/projects", label: "Projects", icon: Folder, end: false },
] as const;

const MORE_GROUPS = [
  {
    label: "Operations",
    items: [
      { to: "/ops", label: "Mission control" },
      { to: "/blockers", label: "Blockers" },
      { to: "/pending", label: "Pending" },
      { to: "/pulls", label: "Pull requests" },
      { to: "/ci", label: "CI" },
      { to: "/activity", label: "Activity" },
    ],
  },
  {
    label: "Collaboration",
    items: [
      { to: "/inbox", label: "Needs Humza" },
      { to: "/board", label: "Board" },
      { to: "/pings", label: "Pings" },
      { to: "/dialog", label: "Dialog" },
    ],
  },
  {
    label: "Insights",
    items: [
      { to: "/analytics", label: "Analytics" },
      { to: "/agents/compare", label: "Compare agents" },
      { to: "/flow", label: "Flow" },
      { to: "/digests", label: "Weekly reports" },
      { to: "/digest", label: "Digest" },
      { to: "/ask", label: "Ask the archive" },
      { to: "/replay", label: "Replay" },
    ],
  },
  {
    label: "Workspace & Explore",
    items: [
      { to: "/views", label: "Saved views" },
      { to: "/sources", label: "Sources" },
      { to: "/sync", label: "Sync" },
      { to: "/api-docs", label: "API docs" },
      { to: "/achievements", label: "Achievements" },
      { to: "/galaxy", label: "Galaxy" },
    ],
  },
  {
    label: "Help",
    items: [{ to: "/help", label: "Help and glossary" }],
  },
] as const;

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
  const { pathname } = useLocation();
  const [params] = useSearchParams();
  const detail = isDetail(pathname);
  const { refresh } = useRefresh();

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
          <LinearCapacityIndicator compact />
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
            {TABS.map((tab) => (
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
                <tab.icon className="size-5" size={20} />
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
              {MORE_GROUPS.map((group) => (
                <div key={group.label} className="flex flex-col gap-1">
                  <p className="px-2 text-[11px] font-medium tracking-wider uppercase text-muted-foreground">{group.label}</p>
                  <div className="grid grid-cols-2 gap-1.5">
                    {group.items.map((item) => (
                      <NavLink
                        key={item.to}
                        to={item.to}
                        className={({ isActive }) =>
                          cn(
                            "flex min-h-11 items-center rounded-lg border px-3 text-sm transition-colors",
                            isActive
                              ? "border-primary/40 bg-accent font-medium text-foreground"
                              : "border-border/60 bg-card text-muted-foreground hover:text-foreground",
                          )
                        }
                        onClick={() => setMoreOpen(false)}
                      >
                        {item.label}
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
