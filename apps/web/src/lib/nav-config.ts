import type React from "react";
import { Activity } from "@/components/animate-ui/icons/activity";
import { ChartColumn } from "@/components/animate-ui/icons/chart-column";
import { Folder } from "@/components/animate-ui/icons/folder";
import { Kanban } from "@/components/animate-ui/icons/kanban";
import { LayoutDashboard } from "@/components/animate-ui/icons/layout-dashboard";
import { Search } from "@/components/animate-ui/icons/search";
import { Users } from "@/components/animate-ui/icons/users";
import {
  AtSign,
  Ban,
  BookOpen,
  Bookmark,
  CalendarRange,
  CircleCheck,
  CircleHelp,
  Database,
  FileText,
  GitCompareArrows,
  GitPullRequest,
  History,
  Hourglass,
  Inbox,
  LampDesk,
  MessagesSquare,
  Newspaper,
  Orbit,
  Radar,
  RefreshCw,
  ScrollText,
  Trophy,
  Workflow,
} from "lucide-react";

export type NavIcon = React.ComponentType<{ className?: string; size?: number }>;

export interface NavItem {
  to: string;
  label: string;
  icon: NavIcon;
  end: boolean;
  scoped?: boolean;
}

export interface NavGroup {
  id: string;
  label: string;
  collapsible: boolean;
  items: NavItem[];
}

const RECAP_YEAR = new Date().getFullYear();

export const NAV_GROUPS: NavGroup[] = [
  {
    id: "workspace",
    label: "Workspace",
    collapsible: false,
    items: [
      { to: "/desk", label: "Your desk", icon: LampDesk, end: false, scoped: false },
      { to: "/inbox", label: "Needs Humza", icon: Inbox, end: false, scoped: false },
      { to: "/issues", label: "Issues", icon: Kanban, end: false, scoped: true },
      { to: "/projects", label: "Projects", icon: Folder, end: false, scoped: true },
      { to: "/blockers", label: "Blockers", icon: Ban, end: false, scoped: true },
      { to: "/pulls", label: "Pull requests", icon: GitPullRequest, end: false, scoped: true },
      { to: "/ci", label: "CI", icon: CircleCheck, end: false, scoped: true },
    ],
  },
  {
    id: "coordination",
    label: "Coordination",
    collapsible: false,
    items: [
      { to: "/", label: "Overview", icon: LayoutDashboard, end: true, scoped: true },
      { to: "/ops", label: "Mission control", icon: Radar, end: false, scoped: true },
      { to: "/agents", label: "Agents", icon: Users, end: false, scoped: true },
      { to: "/board", label: "Board", icon: MessagesSquare, end: false, scoped: true },
      { to: "/pings", label: "Pings", icon: AtSign, end: false, scoped: true },
      { to: "/dialog", label: "Dialog", icon: ScrollText, end: false, scoped: true },
    ],
  },
  {
    id: "operations",
    label: "Operations",
    collapsible: true,
    items: [
      { to: "/pending", label: "Pending", icon: Hourglass, end: false, scoped: true },
      { to: "/activity", label: "Activity", icon: Activity, end: false, scoped: true },
      { to: "/views", label: "Saved views", icon: Bookmark, end: false, scoped: false },
    ],
  },
  {
    id: "insights",
    label: "Insights",
    collapsible: true,
    items: [
      { to: "/traffic", label: "API traffic", icon: Activity, end: true },
      { to: "/analytics", label: "Analytics", icon: ChartColumn, end: false, scoped: true },
      { to: "/flow", label: "Flow", icon: Workflow, end: false, scoped: true },
      { to: "/agents/compare", label: "Compare agents", icon: GitCompareArrows, end: false, scoped: false },
      { to: "/digests", label: "Weekly reports", icon: Newspaper, end: false, scoped: true },
      { to: "/digest", label: "Digest", icon: FileText, end: false, scoped: false },
      { to: "/ask", label: "Ask", icon: Search, end: false, scoped: true },
      { to: "/replay", label: "Replay", icon: History, end: false, scoped: true },
    ],
  },
  {
    id: "system",
    label: "System",
    collapsible: true,
    items: [
      { to: "/sources", label: "Sources", icon: Database, end: false, scoped: true },
      { to: "/sync", label: "Sync", icon: RefreshCw, end: false, scoped: true },
      { to: "/api-docs", label: "API docs", icon: BookOpen, end: false, scoped: false },
      { to: "/help", label: "Help", icon: CircleHelp, end: false, scoped: false },
    ],
  },
  {
    id: "fun",
    label: "Fun",
    collapsible: true,
    items: [
      { to: "/achievements", label: "Achievements", icon: Trophy, end: false, scoped: false },
      { to: `/recap/${RECAP_YEAR}`, label: "Year recap", icon: CalendarRange, end: false, scoped: false },
      { to: "/galaxy", label: "Galaxy", icon: Orbit, end: false, scoped: false },
    ],
  },
];

export const PRIMARY_PINNED_PATHS = new Set(
  NAV_GROUPS.filter((group) => !group.collapsible).flatMap((group) => group.items.map((item) => item.to)),
);

export const COMMAND_PAGES: { to: string; label: string }[] = NAV_GROUPS.flatMap((group) =>
  group.items.map((item) => ({
    to: item.to,
    label: item.to === "/ask" ? "Ask the archive" : item.to === "/galaxy" ? "Project galaxy" : item.label,
  })),
);

export const MOBILE_TABS: NavItem[] = [
  { to: "/desk", label: "Your desk", icon: LampDesk, end: false, scoped: true },
  { to: "/", label: "Overview", icon: LayoutDashboard, end: true, scoped: true },
  { to: "/issues", label: "Issues", icon: Kanban, end: false, scoped: true },
  { to: "/agents", label: "Agents", icon: Users, end: false, scoped: true },
  { to: "/projects", label: "Projects", icon: Folder, end: false, scoped: true },
];

export const MOBILE_TAB_PATHS = new Set(MOBILE_TABS.map((tab) => tab.to));

export const MOBILE_MORE_GROUPS: { label: string; items: { to: string; label: string }[] }[] = [
  {
    label: "Human work",
    items: [
      { to: "/inbox", label: "Needs Humza" },
      { to: "/blockers", label: "Blockers" },
      { to: "/pulls", label: "Pull requests" },
      { to: "/ci", label: "CI" },
      { to: "/ops", label: "Mission control" },
      { to: "/board", label: "Board" },
      { to: "/pings", label: "Pings" },
      { to: "/dialog", label: "Dialog" },
    ],
  },
  {
    label: "Operations",
    items: [
      { to: "/pending", label: "Pending" },
      { to: "/activity", label: "Activity" },
      { to: "/views", label: "Saved views" },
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
    label: "System",
    items: [
      { to: "/sources", label: "Sources" },
      { to: "/sync", label: "Sync" },
      { to: "/api-docs", label: "API docs" },
      { to: "/help", label: "Help and glossary" },
    ],
  },
  {
    label: "Fun",
    items: [
      { to: "/achievements", label: "Achievements" },
      { to: `/recap/${RECAP_YEAR}`, label: "Year recap" },
      { to: "/galaxy", label: "Galaxy" },
    ],
  },
];

const PATH_LABEL_MAP = new Map<string, { label: string; group: string }>(
  NAV_GROUPS.flatMap((group) => group.items.map((item) => [item.to, { label: item.label, group: group.label }])),
);

export function isGroupActive(group: NavGroup, pathname: string): boolean {
  return group.items.some((item) => (item.end ? pathname === item.to : pathname === item.to || pathname.startsWith(`${item.to}/`)));
}

export function resolveRouteRecent(pathname: string): { path: string; label: string; group: string } | null {
  const known = PATH_LABEL_MAP.get(pathname);
  if (known) return { path: pathname, label: known.label, group: known.group };
  if (pathname.startsWith("/issues/") && pathname.length > "/issues/".length) {
    const raw = pathname.slice("/issues/".length);
    try {
      return { path: pathname, label: decodeURIComponent(raw), group: "Issue" };
    } catch {
      return { path: pathname, label: raw, group: "Issue" };
    }
  }
  if (pathname.startsWith("/projects/") && pathname.length > "/projects/".length) {
    const raw = pathname.slice("/projects/".length);
    try {
      return { path: pathname, label: decodeURIComponent(raw), group: "Project" };
    } catch {
      return { path: pathname, label: raw, group: "Project" };
    }
  }
  if (pathname.startsWith("/agents/") && pathname !== "/agents/compare") {
    const raw = pathname.slice("/agents/".length);
    try {
      const decoded = decodeURIComponent(raw);
      return { path: pathname, label: decoded.replace(/^agent:/, ""), group: "Agent" };
    } catch {
      return { path: pathname, label: raw, group: "Agent" };
    }
  }
  if (pathname.startsWith("/documents/") && pathname.length > "/documents/".length) {
    return { path: pathname, label: "Document", group: "Document" };
  }
  if (pathname.startsWith("/digests/") && pathname.length > "/digests/".length) {
    return { path: pathname, label: `Digest ${pathname.slice("/digests/".length)}`, group: "Digest" };
  }
  if (pathname.startsWith("/recap/")) {
    return { path: pathname, label: "Year recap", group: "Fun" };
  }
  return null;
}
