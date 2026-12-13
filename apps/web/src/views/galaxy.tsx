import { lazy, Suspense } from "react";
import { Galaxy2D } from "@/components/galaxy/galaxy-2d";
import { Page } from "@/components/page";
import { ErrorState, PageSkeleton } from "@/components/states";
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
  const agents = useApi<{ agents: AgentRow[] }>("/api/agents");
  const projects = useApi<{ projects: ProjectRow[] }>("/api/projects");

  if (agents.loading || projects.loading) return <PageSkeleton />;
  if (agents.error || projects.error || !agents.data || !projects.data) {
    return <Page title="Galaxy"><ErrorState message={agents.error ?? projects.error ?? "No data"} /></Page>;
  }

  const use2d = mobile || reducedMotion || typeof WebGLRenderingContext === "undefined";

  return (
    <Page title="Project galaxy" description="Agents and projects sized by completed work. Click a node to drill in.">
      {use2d ? (
        <Galaxy2D agents={agents.data.agents} projects={projects.data.projects} />
      ) : (
        <Suspense fallback={<PageSkeleton />}>
          <GalaxyScene agents={agents.data.agents} projects={projects.data.projects} />
        </Suspense>
      )}
    </Page>
  );
}