import { createContext, useContext, useEffect, useState } from "react";
import { Link, NavLink, Outlet, useLocation, useSearchParams } from "react-router";
import { Folder } from "@/components/animate-ui/icons/folder";
import { Kanban } from "@/components/animate-ui/icons/kanban";
import { LayoutDashboard } from "@/components/animate-ui/icons/layout-dashboard";
import { Users } from "@/components/animate-ui/icons/users";
import { CommandMenu } from "@/components/command-menu";
import { ShortcutsDialog } from "@/components/shortcuts-dialog";
import { ThemeSettingsSheet } from "@/components/theme-settings-sheet";
import { api, useApi } from "@/lib/api";
import { withScope } from "@/lib/scope";
import type { SavedView } from "@/lib/types";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

const TABS = [
  { to: "/", label: "Overview", icon: LayoutDashboard, end: true },
  { to: "/issues", label: "Issues", icon: Kanban, end: false },
  { to: "/agents", label: "Agents", icon: Users, end: false },
  { to: "/projects", label: "Projects", icon: Folder, end: false },
] as const;

const MORE = [
  { to: "/replay", label: "Replay" },
  { to: "/views", label: "Saved views" },
  { to: "/digest", label: "Digest" },
  { to: "/digests", label: "Weekly reports" },
  { to: "/ask", label: "Ask the archive" },
  { to: "/sync", label: "Sync" },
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
        <Outlet />
        {detail ? null : <PinnedViews />}
        {detail ? null : (
          <nav
            role="tablist"
            aria-label="Primary"
            className="grid shrink-0 grid-cols-5 border-t bg-background pb-[env(safe-area-inset-bottom)]"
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
            className="fixed inset-x-0 bottom-14 z-40 border-t bg-background px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
          >
            {MORE.map((item) => (
              <Link
                key={item.to}
                to={item.to}
                className="flex min-h-11 items-center text-sm"
                onClick={() => setMoreOpen(false)}
              >
                {item.label}
              </Link>
            ))}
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
