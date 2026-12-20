import { Orbit, Users, FolderOpen as FolderKanban } from "@/components/animate-ui";
import { lazy, Suspense, useState } from "react";
import { CollapsiblePanel } from "@/components/collapsible-section";
import { Galaxy2D } from "@/components/galaxy/galaxy-2d";
import { Page } from "@/components/page";
import { ErrorState, PageSkeleton } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useIsMobile } from "@/hooks/use-mobile";
import { useReducedMotion } from "@/hooks/use-reduced-motion";
import { useApi } from "@/lib/api";
import type { AgentRow, ProjectRow } from "@/lib/types";

const GalaxyScene = lazy(() =>
  import("@/components/galaxy/galaxy-scene").then((module) => ({ default: module.GalaxyScene })),
);

export function GalaxyPage() {
  const mobile = useIsMobile();
  const reducedMotion = useReducedMotion();
  const [prefer2d, setPrefer2d] = useState(false);
  const agents = useApi<{ agents: AgentRow[] }>("/api/agents");
  const projects = useApi<{ projects: ProjectRow[] }>("/api/projects");

  if (agents.loading || projects.loading) return <PageSkeleton />;
  if (agents.error || projects.error || !agents.data || !projects.data) {
    return <Page title="Galaxy"><ErrorState message={agents.error ?? projects.error ?? "No data"} /></Page>;
  }

  const can3d = !mobile && !reducedMotion && typeof WebGLRenderingContext !== "undefined";
  const use2d = !can3d || prefer2d;

  return (
    <Page
      title="Project galaxy"
      description="Interactive map of agents and projects sized by completed work. Click any node to drill in."
      actions={
        <div className="flex items-center gap-2">
          <Badge variant="outline" className="gap-1 tabular-nums">
            <Users className="size-3" />
            {agents.data.agents.length} agents
          </Badge>
          <Badge variant="outline" className="gap-1 tabular-nums">
            <FolderKanban className="size-3" />
            {projects.data.projects.length} projects
          </Badge>
          {can3d ? (
            <Button size="sm" variant="outline" onClick={() => setPrefer2d((value) => !value)}>
              <Orbit className="size-3.5" />
              {use2d ? "Switch to 3D" : "Switch to 2D"}
            </Button>
          ) : null}
        </div>
      }
    >
      <CollapsiblePanel label="Project galaxy" className="surface-card overflow-hidden rounded-xl border bg-card">
        {use2d ? (
          <Galaxy2D agents={agents.data.agents} projects={projects.data.projects} />
        ) : (
          <Suspense fallback={<PageSkeleton />}>
            <GalaxyScene agents={agents.data.agents} projects={projects.data.projects} />
          </Suspense>
        )}
      </CollapsiblePanel>
    </Page>
  );
}
