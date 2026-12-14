import { useMemo, useState } from "react";
import { Link } from "react-router";
import { Calendar, CheckCircle2, FolderKanban, Layers, PlayCircle, Search } from "lucide-react";
import { Page } from "@/components/page";
import { QuickAddTicket } from "@/components/quick-add-ticket";
import { KpiCard, StatusDot, ToolbarCard, type StatusTone } from "@/components/ui-kit";
import { EmptyState, ErrorState, PageSkeleton } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { useSourcedApi } from "@/lib/api";
import { formatWhen, percent } from "@/lib/format";
import type { ProjectRow } from "@/lib/types";

function projectTone(state: string | null): StatusTone {
  const s = (state ?? "").toLowerCase();
  if (s.includes("complete") || s.includes("done")) return "success";
  if (s.includes("start") || s.includes("progress") || s.includes("active")) return "info";
  if (s.includes("cancel") || s.includes("pause")) return "danger";
  return "neutral";
}

function projectProgress(project: ProjectRow): number {
  const ratio = project.issueCount === 0 ? 0 : percent(project.completedCount, project.issueCount);
  return project.progress == null ? ratio : project.progress <= 1 ? Math.round(project.progress * 100) : Math.round(project.progress);
}

export function ProjectsPage() {
  const { data, error, loading } = useSourcedApi<{ projects: ProjectRow[] }>("/api/projects");
  const [search, setSearch] = useState("");
  const [stateFilter, setStateFilter] = useState("all");
  const [sortBy, setSortBy] = useState<"progress" | "issues" | "name">("issues");

  const projects = data?.projects ?? [];
  const states = useMemo(
    () => [...new Set(projects.map((project) => project.state).filter((value): value is string => Boolean(value)))].sort(),
    [projects],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return [...projects]
      .filter((project) => {
        if (stateFilter !== "all" && (project.state ?? "") !== stateFilter) return false;
        if (q && !(project.name ?? "").toLowerCase().includes(q)) return false;
        return true;
      })
      .sort((a, b) => {
        if (sortBy === "name") return (a.name ?? "").localeCompare(b.name ?? "");
        if (sortBy === "progress") return projectProgress(b) - projectProgress(a);
        return b.issueCount - a.issueCount;
      });
  }, [projects, search, stateFilter, sortBy]);

  if (loading) return <PageSkeleton />;
  if (error || !data) return <Page title="Projects"><ErrorState message={error ?? "No data"} /></Page>;

  const totalIssues = projects.reduce((sum, p) => sum + p.issueCount, 0);
  const totalDone = projects.reduce((sum, p) => sum + p.completedCount, 0);
  const totalStarted = projects.reduce((sum, p) => sum + p.startedCount, 0);
  const overallPct = totalIssues === 0 ? 0 : percent(totalDone, totalIssues);

  return (
    <Page
      title="Projects"
      description="Scope, delivery progress, and active work across all synced initiatives."
      actions={<QuickAddTicket />}
    >
      {projects.length > 0 ? (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <KpiCard compact label="Projects" value={projects.length} icon={<FolderKanban className="size-4" />} tone="info" />
          <KpiCard compact label="Total issues" value={totalIssues} icon={<Layers className="size-4" />} />
          <KpiCard compact label="In flight" value={totalStarted} icon={<PlayCircle className="size-4" />} tone="warning" />
          <KpiCard
            compact
            label="Overall done"
            value={`${overallPct}%`}
            hint={`${totalDone} of ${totalIssues} completed`}
            icon={<CheckCircle2 className="size-4" />}
            tone="success"
          />
        </div>
      ) : null}

      {projects.length > 0 ? (
        <ToolbarCard>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-48 flex-1 sm:max-w-72">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                className="pl-8"
                aria-label="Filter projects"
                placeholder="Filter projects…"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <Button size="sm" variant={stateFilter === "all" ? "default" : "outline"} onClick={() => setStateFilter("all")}>
                All ({projects.length})
              </Button>
              {states.map((state) => (
                <Button
                  key={state}
                  size="sm"
                  variant={stateFilter === state ? "default" : "outline"}
                  onClick={() => setStateFilter(state)}
                  className="capitalize"
                >
                  {state}
                </Button>
              ))}
            </div>
            <select
              aria-label="Sort projects"
              className="sm:ml-auto"
              value={sortBy}
              onChange={(event) => setSortBy(event.target.value as "progress" | "issues" | "name")}
            >
              <option value="issues">Sort: Most issues</option>
              <option value="progress">Sort: Highest progress</option>
              <option value="name">Sort: Name</option>
            </select>
          </div>
        </ToolbarCard>
      ) : null}

      {projects.length === 0 ? (
        <EmptyState title="No projects" description="Projects appear after the first Linear sync." />
      ) : filtered.length === 0 ? (
        <EmptyState title="No matching projects" description="Try clearing the search or state filter." />
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {filtered.map((project) => {
            const linear = projectProgress(project);
            const remaining = Math.max(0, project.issueCount - project.completedCount);
            const tone = projectTone(project.state);
            return (
              <Link key={project.id} to={`/projects/${project.id}`} className="group min-w-0">
                <Card className="h-full transition-all hover:bg-accent/30 hover:ring-ring/40 focus-visible:ring-2 focus-visible:ring-ring">
                  <CardHeader className="gap-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 flex-1 items-center gap-2">
                        <StatusDot tone={tone} />
                        <CardTitle className="min-w-0 flex-1 truncate group-hover:text-primary">{project.name}</CardTitle>
                      </div>
                      {project.state ? (
                        <Badge variant="outline" className="shrink-0 capitalize">
                          {project.state}
                        </Badge>
                      ) : null}
                    </div>
                    <CardDescription className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                      <span className="tabular-nums">{project.completedCount}/{project.issueCount} done</span>
                      <span>·</span>
                      <span className="tabular-nums">{project.startedCount} started</span>
                      {remaining > 0 ? (
                        <>
                          <span>·</span>
                          <span className="tabular-nums">{remaining} left</span>
                        </>
                      ) : null}
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="mt-auto flex flex-col gap-2.5">
                    <div className="flex items-center gap-3">
                      <Progress value={linear} className="flex-1" aria-label={`${linear}% complete`} />
                      <span className="text-xs font-medium text-foreground tabular-nums">{linear}%</span>
                    </div>
                    {project.targetDate ? (
                      <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                        <Calendar className="size-3" />
                        <span>Target {formatWhen(project.targetDate)}</span>
                      </div>
                    ) : null}
                  </CardContent>
                </Card>
              </Link>
            );
          })}
        </div>
      )}
    </Page>
  );
}
