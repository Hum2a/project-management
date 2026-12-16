import type {
  InsightCycle,
  InsightEvent,
  InsightIssue,
  InsightMilestone,
  InsightProject,
  StreakRow,
} from "@pm/core";
import { useSourcedApi } from "@/lib/api";

export interface InsightsResponse {
  issues: InsightIssue[];
  projects: InsightProject[];
  milestones: InsightMilestone[];
  cycles: InsightCycle[];
  projectUpdates: {
    id: string;
    projectId: string | null;
    body: string | null;
    health: string | null;
    url: string | null;
    createdAt: string | null;
  }[];
  documents: {
    id: string;
    title: string | null;
    projectId: string | null;
    url: string | null;
    updatedAt: string | null;
  }[];
  relations: {
    id: string;
    issueId: string | null;
    relatedIssueId: string | null;
    type: string | null;
    direction: string | null;
  }[];
  events: InsightEvent[];
  sync: { lastError: string | null; updatedAt: string | null; issueCount: number };
}

export function useInsights() {
  return useSourcedApi<InsightsResponse>("/api/insights");
}

export interface HeatmapResponse {
  cells: { date: string; count: number }[];
  streaks: StreakRow[];
}

/** Small Overview payload: completion heatmap + streaks only. */
export function useHeatmap() {
  return useSourcedApi<HeatmapResponse>("/api/heatmap");
}

export interface ProjectInsightIssue {
  id: string;
  identifier: string | null;
  displayId: string | null;
  title: string | null;
  stateName: string | null;
  stateType: string | null;
  estimate: number | null;
  projectId: string | null;
  blocked: boolean;
  createdAt: string | null;
  startedAt: string | null;
  completedAt: string | null;
  updatedAt: string | null;
  deletedAt: string | null;
}

export interface ProjectInsightsResponse {
  project: InsightProject;
  milestones: InsightMilestone[];
  issues: ProjectInsightIssue[];
  projectUpdates: {
    id: string;
    projectId: string | null;
    body: string | null;
    health: string | null;
    url: string | null;
    createdAt: string | null;
  }[];
}

/** Project-scoped chart slice: health + burndown/forecast/scope inputs. */
export function useProjectInsights(id: string | null) {
  return useSourcedApi<ProjectInsightsResponse>(
    id ? `/api/projects/${encodeURIComponent(id)}/insights` : null,
  );
}

/** Fill the fields the shared @pm/core chart helpers expect but these charts do not use. */
export function toInsightIssues(issues: readonly ProjectInsightIssue[] | undefined): InsightIssue[] | undefined {
  if (!issues) return undefined;
  return issues.map((issue) => ({
    ...issue,
    priority: null,
    agentKey: null,
    projectName: null,
    milestoneId: null,
    milestoneName: null,
    cycleId: null,
    labels: [],
    pickedUpAt: null,
    canceledAt: null,
    archivedAt: null,
    url: null,
    parentId: null,
  }));
}

export function issueLink(issue: Pick<InsightIssue, "id" | "identifier" | "displayId">): string {
  return `/issues/${encodeURIComponent(issue.displayId ?? issue.identifier ?? issue.id)}`;
}
