import type {
  InsightCycle,
  InsightEvent,
  InsightIssue,
  InsightMilestone,
  InsightProject,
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

export function issueLink(issue: InsightIssue): string {
  return `/issues/${encodeURIComponent(issue.displayId ?? issue.identifier ?? issue.id)}`;
}
