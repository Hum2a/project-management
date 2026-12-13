export interface IssueItem {
  id: string;
  identifier: string | null;
  title: string | null;
  stateName: string | null;
  stateType: string | null;
  priority: number | null;
  estimate: number | null;
  agentKey: string | null;
  projectId: string | null;
  projectName: string | null;
  milestoneName: string | null;
  assigneeName: string | null;
  createdAt: string | null;
  completedAt: string | null;
  archivedAt: string | null;
  deletedAt: string | null;
  url: string | null;
  blocked: boolean;
  startedAt: string | null;
  updatedAt: string | null;
  pickedUpAt: string | null;
}

export interface OverviewResponse {
  totals: {
    created: number;
    completed: number;
    inFlight: number;
    inProgress: number;
    inReview: number;
    archived: number;
    canceled: number;
    deleted: number;
    blocked: number;
    stale: number;
  };
  compare: { thisCreated: number; lastCreated: number; thisCompleted: number; lastCompleted: number };
  streak: { currentDays: number; longestDays: number };
  weeks: { week: string; created: number; completed: number }[];
  github: { pending: number; linkedPullRequests: number; status: string };
  sync: { phase: string; updatedAt: string | null; lastError: string | null };
}

export interface AgentRow {
  agentKey: string;
  done: number;
  inProgress: number;
  inReview: number;
  wip: number;
  canceled: number;
  thisWeek: number;
  lastWeek: number;
  medianCycleMs: number | null;
  medianLeadMs: number | null;
}

export interface AgentProfile {
  agentKey: string;
  done: number;
  inProgress: number;
  inReview: number;
  wip: number;
  canceled: number;
  medianCycleMs: number | null;
  medianLeadMs: number | null;
  heatmap: { date: string; count: number }[];
  throughput: { week: string; done: number }[];
  cycleBuckets: { label: string; count: number }[];
  leadBuckets: { label: string; count: number }[];
  projects: { projectId: string | null; projectName: string; done: number; inProgress: number; inReview: number }[];
  wipItems: IssueItem[];
  recentCompletions: IssueItem[];
  handoffs: {
    occurredAt: string | null;
    issueId: string | null;
    identifier: string | null;
    title: string | null;
    from: string | null;
    to: string | null;
    direction: string;
  }[];
  pullRequests: { title: string | null; url: string | null; identifier: string | null; issueId: string | null }[];
}

export interface ProjectRow {
  id: string;
  name: string | null;
  state: string | null;
  progress: number | null;
  archivedAt: string | null;
  targetDate: string | null;
  issueCount: number;
  completedCount: number;
  startedCount: number;
}

export interface ProjectDetail extends ProjectRow {
  description: string | null;
  url: string | null;
  milestones: { id: string; name: string | null; targetDate: string | null; issueCount: number; completedCount: number }[];
  status: { stateName: string | null; stateType: string | null; count: number }[];
  burnup: { week: string; scope: number; completed: number }[];
  contributors: { agentKey: string; done: number; inProgress: number }[];
  eta: { remaining: number; weeklyVelocity: number; weeks: number | null; projectedDate: string | null };
  blocked: IssueItem[];
}

export interface FlowResponse {
  cfd: { week: string; backlog: number; started: number; review: number; completed: number; canceled: number }[];
  throughput: { week: string; created: number; completed: number }[];
  backlogAge: { label: string; count: number }[];
  stale: IssueItem[];
  blocked: IssueItem[];
  note: string;
}

export interface ActivityEvent {
  id: string;
  eventType: string | null;
  occurredAt: string | null;
  actorName: string | null;
  source: string | null;
  payload: unknown;
  issueId: string | null;
  identifier: string | null;
  title: string | null;
  agentKey: string | null;
}

export interface Patterns {
  byHour: { hour: number; count: number }[];
  byDow: { dow: number; label: string; count: number }[];
}

export interface MetaResponse {
  agents: string[];
  projects: { id: string; name: string | null }[];
  milestones: { id: string; name: string | null; projectId: string | null }[];
  states: { name: string | null; type: string | null }[];
  labels: { id: string; name: string | null }[];
  teams: { id: string; key: string | null; name: string | null }[];
  assignees: { id: string; name: string | null }[];
  cycles: { id: string; name: string | null; number: number | null }[];
  estimates: number[];
}

export interface IssueDetail extends IssueItem {
  description: string | null;
  estimate: number | null;
  pickedUpAt: string | null;
  canceledAt: string | null;
  teamName: string | null;
  labels: { id?: string; name?: string }[];
  events: { id: string; eventType: string; occurredAt: string; actorName: string | null; source: string; payload: unknown }[];
  comments: { id: string; body: string | null; userName: string | null; createdAt: string | null; deletedAt: string | null }[];
  attachments: {
    id: string;
    title: string | null;
    url: string | null;
    sourceType: string | null;
    createdAt: string | null;
    deletedAt: string | null;
    pullRequest: boolean;
  }[];
}

export interface SearchResponse {
  mode?: "empty" | "prefix" | "fulltext";
  issues: { id: string; identifier: string | null; title: string | null; agentKey: string | null; snippet?: string | null }[];
  projects: { id: string; name: string | null }[];
  agents: { agentKey: string | null; done: number }[];
  comments: {
    id: string;
    body: string | null;
    issueId: string;
    issueIdentifier: string | null;
    issueTitle: string | null;
    snippet?: string | null;
  }[];
  documents?: {
    id: string;
    title: string | null;
    projectId: string | null;
    snippet: string | null;
  }[];
}
