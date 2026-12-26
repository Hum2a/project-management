import { lazy, Suspense, type ReactNode } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router";
import { RequireSession } from "@/components/require-session";
import { PageSkeleton } from "@/components/states";
import { SessionProvider } from "@/lib/session";
import { ErrorBoundary } from "@/components/error-boundary";

// Shell (sidebar, command menu, Radix) loads only for signed-in routes,
// keeping it out of the entry chunk and off /login (PRJ-759).
const Shell = lazy(() => import("@/components/shell").then((module) => ({ default: module.Shell })));

const LoginPage = lazy(() => import("@/views/login").then((module) => ({ default: module.LoginPage })));
const AccountSettingsPage = lazy(() =>
  import("@/views/account-settings").then((module) => ({ default: module.AccountSettingsPage })),
);
const SpaceServiceManagementPage = lazy(() => import("@/views/space-service-management").then((module) => ({ default: module.SpaceServiceManagementPage })));
const ProfilePage = lazy(() => import("@/views/settings-profile").then((module) => ({ default: module.ProfilePage })));
const AppearancePage = lazy(() => import("@/views/settings-appearance").then((module) => ({ default: module.AppearancePage })));
const SecurityPage = lazy(() => import("@/views/settings-security").then((module) => ({ default: module.SecurityPage })));
const McpSettingsPage = lazy(() => import("@/views/settings-mcp").then((module) => ({ default: module.McpSettingsPage })));
const OverviewPage = lazy(() => import("@/views/overview").then((module) => ({ default: module.OverviewPage })));
const DeskPage = lazy(() => import("@/views/desk").then((module) => ({ default: module.DeskPage })));
const SwarmPage = lazy(() => import("@/views/swarm").then((module) => ({ default: module.SwarmPage })));
const InboxPage = lazy(() => import("@/views/inbox").then((module) => ({ default: module.InboxPage })));
const OpsPage = lazy(() => import("@/views/ops").then((module) => ({ default: module.OpsPage })));
const AgentsPage = lazy(() => import("@/views/agents").then((module) => ({ default: module.AgentsPage })));
const AgentPage = lazy(() => import("@/views/agent").then((module) => ({ default: module.AgentPage })));
const ProjectsPage = lazy(() => import("@/views/projects").then((module) => ({ default: module.ProjectsPage })));
const CategoriesPage = lazy(() => import("@/views/categories").then((module) => ({ default: module.CategoriesPage })));
const ProjectPage = lazy(() => import("@/views/project").then((module) => ({ default: module.ProjectPage })));
const FlowPage = lazy(() => import("@/views/flow").then((module) => ({ default: module.FlowPage })));
const ActivityPage = lazy(() => import("@/views/activity").then((module) => ({ default: module.ActivityPage })));
const IssuesPage = lazy(() => import("@/views/issues").then((module) => ({ default: module.IssuesPage })));
const BlockersPage = lazy(() => import("@/views/blockers").then((module) => ({ default: module.BlockersPage })));
const BoardPage = lazy(() => import("@/views/board").then((module) => ({ default: module.BoardPage })));
const PingsPage = lazy(() => import("@/views/pings").then((module) => ({ default: module.PingsPage })));
const DialogPage = lazy(() => import("@/views/dialog").then((module) => ({ default: module.DialogPage })));
const IssuePage = lazy(() => import("@/views/issue").then((module) => ({ default: module.IssuePage })));
const ContentPage = lazy(() => import("@/views/content").then((module) => ({ default: module.ContentPage })));
const ContentItemPage = lazy(() => import("@/views/content-item").then((module) => ({ default: module.ContentItemPage })));
const ContentTakesPage = lazy(() => import("@/views/content-takes").then((module) => ({ default: module.ContentTakesPage })));
const ContentAnalyticsPage = lazy(() => import("@/views/content-analytics").then((module) => ({ default: module.ContentAnalyticsPage })));
const ContentCostsPage = lazy(() => import("@/views/content-costs").then((module) => ({ default: module.ContentCostsPage })));
const ContentPlanningPage = lazy(() => import("@/views/content-planning").then((module) => ({ default: module.ContentPlanningPage })));
const ContentArchivePage = lazy(() => import("@/views/content-archive").then((module) => ({ default: module.ContentArchivePage })));
const ContentArchiveEntryPage = lazy(() => import("@/views/content-archive").then((module) => ({ default: module.ContentArchiveEntryPage })));
const ContentCharactersPage = lazy(() => import("@/views/content-characters").then((module) => ({ default: module.ContentCharactersPage })));
const ContentCharacterPage = lazy(() => import("@/views/content-character").then((module) => ({ default: module.ContentCharacterPage })));
const ContentLibraryPage = lazy(() => import("@/views/content-library").then((module) => ({ default: module.ContentLibraryPage })));
const ContentAssetPage = lazy(() => import("@/views/content-asset").then((module) => ({ default: module.ContentAssetPage })));
const ContentAccountsPage = lazy(() => import("@/views/content-accounts").then((module) => ({ default: module.ContentAccountsPage })));
const HealthPage = lazy(() => import("@/views/health").then((module) => ({ default: module.HealthPage })));
const SyncPage = lazy(() => import("@/views/sync").then((module) => ({ default: module.SyncPage })));
const SavedViewsPage = lazy(() => import("@/views/saved-views").then((module) => ({ default: module.SavedViewsPage })));
const DigestPage = lazy(() => import("@/views/digest").then((module) => ({ default: module.DigestPage })));
const AchievementsPage = lazy(() => import("@/views/achievements").then((module) => ({ default: module.AchievementsPage })));
const RecapPage = lazy(() => import("@/views/recap").then((module) => ({ default: module.RecapPage })));
const GalaxyPage = lazy(() => import("@/views/galaxy").then((module) => ({ default: module.GalaxyPage })));
const SearchPage = lazy(() => import("@/views/search").then((module) => ({ default: module.SearchPage })));
const DocumentPage = lazy(() => import("@/views/document").then((module) => ({ default: module.DocumentPage })));
const SourcesPage = lazy(() => import("@/views/sources").then((module) => ({ default: module.SourcesPage })));
const PullsPage = lazy(() => import("@/views/pulls").then((module) => ({ default: module.PullsPage })));
const CiPage = lazy(() => import("@/views/ci").then((module) => ({ default: module.CiPage })));
const ComparePage = lazy(() => import("@/views/compare").then((module) => ({ default: module.ComparePage })));
const TrafficPage = lazy(() => import("@/views/traffic"));
const AnalyticsPage = lazy(() => import("@/views/analytics").then((module) => ({ default: module.AnalyticsPage })));
const PendingPage = lazy(() => import("@/views/pending").then((module) => ({ default: module.PendingPage })));
const ReplayPage = lazy(() => import("@/views/replay").then((module) => ({ default: module.ReplayPage })));
const DigestsPage = lazy(() => import("@/views/digests").then((module) => ({ default: module.DigestsPage })));
const DigestWeekPage = lazy(() => import("@/views/digests").then((module) => ({ default: module.DigestWeekPage })));
const AskPage = lazy(() => import("@/views/ask").then((module) => ({ default: module.AskPage })));
const HelpPage = lazy(() => import("@/views/help").then((module) => ({ default: module.HelpPage })));
const ApiDocsPage = lazy(() => import("@/views/api-docs").then((module) => ({ default: module.ApiDocsPage })));
const SecretsPage = lazy(() => import("@/views/secrets").then((module) => ({ default: module.SecretsPage })));

const NotFoundPage = lazy(() => import("@/views/not-found").then((module) => ({ default: module.NotFoundPage })));

function PageRoute({ children }: { children: ReactNode }) {
  return (
    <ErrorBoundary>
      <Suspense fallback={<PageSkeleton />}>{children}</Suspense>
    </ErrorBoundary>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <SessionProvider>
      <Routes>
        <Route path="login" element={<PageRoute><LoginPage /></PageRoute>} />
        <Route path="settings/spaces" element={<RequireSession><PageRoute><SpaceServiceManagementPage /></PageRoute></RequireSession>} />
        <Route element={<RequireSession><Suspense fallback={<PageSkeleton />}><Shell /></Suspense></RequireSession>}>
          <Route index element={<PageRoute><OverviewPage /></PageRoute>} />
          <Route path="desk" element={<PageRoute><DeskPage /></PageRoute>} />
          <Route path="swarm" element={<PageRoute><SwarmPage /></PageRoute>} />
          <Route path="inbox" element={<PageRoute><InboxPage /></PageRoute>} />
          <Route path="ops" element={<PageRoute><OpsPage /></PageRoute>} />
          <Route path="agents" element={<PageRoute><AgentsPage /></PageRoute>} />
          <Route path="agents/compare" element={<PageRoute><ComparePage /></PageRoute>} />
          <Route path="agents/:key" element={<PageRoute><AgentPage /></PageRoute>} />
          <Route path="projects" element={<PageRoute><ProjectsPage /></PageRoute>} />
          <Route path="categories" element={<PageRoute><CategoriesPage /></PageRoute>} />
          <Route path="projects/:id" element={<PageRoute><ProjectPage /></PageRoute>} />
          <Route path="traffic" element={<PageRoute><TrafficPage /></PageRoute>} />
          <Route path="analytics" element={<PageRoute><AnalyticsPage /></PageRoute>} />
          <Route path="flow" element={<PageRoute><FlowPage /></PageRoute>} />
          <Route path="activity" element={<PageRoute><ActivityPage /></PageRoute>} />
          <Route path="replay" element={<PageRoute><ReplayPage /></PageRoute>} />
          <Route path="issues" element={<PageRoute><IssuesPage /></PageRoute>} />
          <Route path="blockers" element={<PageRoute><BlockersPage /></PageRoute>} />
          <Route path="board" element={<PageRoute><BoardPage /></PageRoute>} />
          <Route path="pings" element={<PageRoute><PingsPage /></PageRoute>} />
          <Route path="dialog" element={<PageRoute><DialogPage /></PageRoute>} />
          <Route path="issues/*" element={<PageRoute><IssuePage /></PageRoute>} />
          <Route path="content" element={<PageRoute><ContentPage /></PageRoute>} />
          <Route path="content/library/:id/takes" element={<PageRoute><ContentTakesPage /></PageRoute>} />
          <Route path="content/plan" element={<PageRoute><ContentPlanningPage /></PageRoute>} />
          <Route path="content/costs" element={<PageRoute><ContentCostsPage /></PageRoute>} />
          <Route path="content/analytics" element={<PageRoute><ContentAnalyticsPage /></PageRoute>} />
          <Route path="content/archive" element={<PageRoute><ContentArchivePage /></PageRoute>} />
          <Route path="content/archive/:id" element={<PageRoute><ContentArchiveEntryPage /></PageRoute>} />
          <Route path="content/characters" element={<PageRoute><ContentCharactersPage /></PageRoute>} />
          <Route path="content/characters/:id" element={<PageRoute><ContentCharacterPage /></PageRoute>} />
          <Route path="content/library" element={<PageRoute><ContentLibraryPage /></PageRoute>} />
          <Route path="content/library/:id" element={<PageRoute><ContentAssetPage /></PageRoute>} />
          <Route path="content/accounts" element={<PageRoute><ContentAccountsPage /></PageRoute>} />
          <Route path="content/:id" element={<PageRoute><ContentItemPage /></PageRoute>} />
          <Route path="health" element={<PageRoute><HealthPage /></PageRoute>} />
          <Route path="sync" element={<PageRoute><SyncPage /></PageRoute>} />
          <Route path="views" element={<PageRoute><SavedViewsPage /></PageRoute>} />
          <Route path="digest" element={<PageRoute><DigestPage /></PageRoute>} />
          <Route path="digests" element={<PageRoute><DigestsPage /></PageRoute>} />
          <Route path="digests/:week" element={<PageRoute><DigestWeekPage /></PageRoute>} />
          <Route path="ask" element={<PageRoute><AskPage /></PageRoute>} />
          <Route path="achievements" element={<PageRoute><AchievementsPage /></PageRoute>} />
          <Route path="recap/:year" element={<PageRoute><RecapPage /></PageRoute>} />
          <Route path="galaxy" element={<PageRoute><GalaxyPage /></PageRoute>} />
          <Route path="search" element={<PageRoute><SearchPage /></PageRoute>} />
          <Route path="documents/:id" element={<PageRoute><DocumentPage /></PageRoute>} />
          <Route path="sources" element={<PageRoute><SourcesPage /></PageRoute>} />
          <Route path="pulls" element={<PageRoute><PullsPage /></PageRoute>} />
          <Route path="ci" element={<PageRoute><CiPage /></PageRoute>} />
          <Route path="pending" element={<PageRoute><PendingPage /></PageRoute>} />
          <Route path="api-docs" element={<PageRoute><ApiDocsPage /></PageRoute>} />
          <Route path="secrets" element={<PageRoute><SecretsPage /></PageRoute>} />
          <Route path="help" element={<PageRoute><HelpPage /></PageRoute>} />
          <Route path="settings" element={<Navigate to="/settings/profile" replace />} />
          <Route path="settings/profile" element={<PageRoute><ProfilePage /></PageRoute>} />
          <Route path="settings/account" element={<PageRoute><AccountSettingsPage /></PageRoute>} />
          <Route path="settings/appearance" element={<PageRoute><AppearancePage /></PageRoute>} />
          <Route path="settings/security" element={<PageRoute><SecurityPage /></PageRoute>} />
          <Route path="settings/mcp" element={<PageRoute><McpSettingsPage /></PageRoute>} />
          <Route path="*" element={<PageRoute><NotFoundPage /></PageRoute>} />
        </Route>
      </Routes>
      </SessionProvider>
    </BrowserRouter>
  );
}
