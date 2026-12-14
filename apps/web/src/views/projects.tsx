import { Link } from "react-router";
import { Page } from "@/components/page";
import { EmptyState, ErrorState, PageSkeleton } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { useSourcedApi } from "@/lib/api";
import { formatWhen, percent } from "@/lib/format";
import type { ProjectRow } from "@/lib/types";

export function ProjectsPage() {
  const { data, error, loading } = useSourcedApi<{ projects: ProjectRow[] }>("/api/projects");
  if (loading) return <PageSkeleton />;
  if (error || !data) return <Page title="Projects"><ErrorState message={error ?? "No data"} /></Page>;
  return (
    <Page title="Projects" description="Scope, progress, and who is still in flight.">
      {data.projects.length === 0 ? (
        <EmptyState title="No projects" description="Projects appear after the first Linear sync." />
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {data.projects.map((project) => {
            const ratio = project.issueCount === 0 ? 0 : percent(project.completedCount, project.issueCount);
            const linear = project.progress == null ? ratio : project.progress <= 1 ? Math.round(project.progress * 100) : Math.round(project.progress);
            return (
              <Link key={project.id} to={`/projects/${project.id}`} className="min-w-0">
                <Card className="h-full transition-colors hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring">
                  <CardHeader>
                    <div className="flex items-center justify-between gap-2">
                      <CardTitle className="min-w-0 flex-1 truncate">{project.name}</CardTitle>
                      {project.state ? <Badge variant="outline" className="shrink-0">{project.state}</Badge> : null}
                    </div>
                    <CardDescription>
                      {project.completedCount}/{project.issueCount} done · {project.startedCount} started
                      {project.targetDate ? ` · target ${formatWhen(project.targetDate)}` : ""}
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="mt-auto flex items-center gap-3">
                    <Progress value={linear} className="flex-1" aria-label={`${linear}% complete`} />
                    <span className="text-xs text-muted-foreground tabular-nums">{linear}%</span>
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
