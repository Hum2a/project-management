export interface SavedView {
  id: string;
  name: string;
  query: string;
  icon: string | null;
  pinned: boolean;
  sort: number;
  updatedAt: string | null;
}

export interface IssueItem {
  type?: string;
  id: string;
  identifier: string | null;
  displayId?: string | null;
  sourceKind?: string | null;
  sourceId?: string | null;
  kind?: string | null;
  scopeKey?: string | null;
  title: string | null;
  stateName: string | null;
  stateType: string | null;
  priority: number | null;
  estimate: number | null;
  difficulty?: string | null;
  estimatedHours?: number | null;
  actualHours?: number | null;
  complexity?: string | null;
  tShirtSize?: string | null;
  uncertainty?: string | null;
  effortNotes?: string | null;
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
  mergedAt?: string | null;
  draft?: boolean | null;
  reviewState?: string | null;
  ciStatus?: string | null;
}

export interface IssueStatsResponse {
  total: number;
  open: number;
  done: number;
  blocked: number;
  archived: number;
  deleted: number;
  inFlight?: number;
  inProgress?: number;
  inReview?: number;
  canceled?: number;
  stale?: number;
  bySource: { key: string | null; count: number }[];
  byState: { key: string | null; count: number }[];
  openByAgent: { key: string | null; count: number }[];
  byAgent?: {
    key: string;
    open: number;
    inProgress: number;
    inReview: number;
    done: number;
    blocked: number;
    canceled: number;
  }[];
  byPriority?: { key: string | null; count: number }[];
  byProject?: {
    key: string;
    name: string;
    open: number;
    done: number;
    total: number;
  }[];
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
  bySource?: { sourceKind: string; count: number }[];
  prsMerged?: number;
  prsOpen?: number;
  ticketsWithoutPr?: IssueItem[];
  prsWithoutTicket?: IssueItem[];
  sync: { phase: string; updatedAt: string | null; lastError: string | null };
}

export interface AgentRow {
  agentKey: string;
  product?: string | null;
  nickname?: string | null;
  displayName?: string;
  done: number;
  inProgress: number;
  inReview: number;
  wip: number;
  canceled: number;
  thisWeek: number;
  lastWeek: number;
  medianCycleMs: number | null;
  medianLeadMs: number | null;
  prsOpened?: number;
  prsMerged?: number;
}

export interface AgentProfile {
  agentKey: string;
  product?: string | null;
  nickname?: string | null;
  displayName?: string;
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
  prsOpened?: number;
  prsMerged?: number;
  bySource?: { sourceKind: string; done: number; active: number }[];
}

export interface ProjectRow {
  id: string;
  name: string | null;
  slug?: string | null;
  state: string | null;
  progress: number | null;
  archivedAt: string | null;
  targetDate: string | null;
  issueCount: number;
  completedCount: number;
  startedCount: number;
  /** PRJ-618 signals; optional so older payloads/fixtures still typecheck. */
  openCount?: number;
  inProgressCount?: number;
  blockedCount?: number;
  staleCount?: number;
  backlogCount?: number;
  lastActivityAt?: string | null;
  topAgents?: { agentKey: string | null; open: number }[];
  needsAttention?: boolean;
  attentionReasons?: string[];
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
  commits?: { week: string; commits: number }[];
  activity?: {
    kind: "update" | "document" | "milestone" | "issue";
    id: string;
    at: string | null;
    health: string | null;
    body: string | null;
    title: string | null;
    url: string | null;
    identifier?: string | null;
  }[];
}

export interface VelocityResponse {
  unit: "issues" | "points";
  timeZone: string;
  agents: string[];
  unestimated: number;
  series: Record<string, string | number | null>[];
}

export interface CycleResponse {
  timeZone: string;
  missingPickup: number;
  note: string;
  weeks: {
    week: string;
    cycleP50: number | null;
    cycleP85: number | null;
    cycleP95: number | null;
    leadP50: number | null;
    leadP85: number | null;
    leadP95: number | null;
  }[];
  points: { id: string; identifier: string | null; completedAt: string | null; cycleMs: number }[];
}

export interface FlowResponse {
  cfd: { week: string; backlog: number; started: number; review: number; completed: number; canceled: number }[];
  throughput: { week: string; created: number; completed: number }[];
  backlogAge: { label: string; count: number }[];
  stale: IssueItem[];
  blocked: IssueItem[];
  wip?: (IssueItem & { ageMs: number; stale: boolean })[];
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
  include?: string[];
  agents: string[];
  agentIdentities?: { key: string; product: string; nickname: string; displayName: string }[];
  agentProducts?: string[];
  agentGroups?: { product: string; agents: { key: string; product: string; nickname: string; displayName: string }[] }[];
  projects: { id: string; name: string | null }[];
  milestones: { id: string; name: string | null; projectId: string | null }[];
  states: { name: string | null; type: string | null }[];
  labels: { id: string; name: string | null }[];
  teams: { id: string; key: string | null; name: string | null }[];
  assignees: { id: string; name: string | null }[];
  cycles: { id: string; name: string | null; number: number | null }[];
  estimates: number[];
  sources?: { id: string; kind: string | null; name: string | null }[];
  scopes?: { id: string; label: string; sourceKind: string }[];
}

export interface TicketFileAttachment {
  id: string;
  ticketKey: string;
  commentId: string | null;
  filename: string;
  contentType: string;
  sizeBytes: number;
  sha256: string | null;
  url: string;
  downloadUrl: string;
  markdown: string;
  uploaderAgent: string | null;
  uploaderLogin: string | null;
  createdAt: string | null;
}

export interface IssueDetail extends IssueItem {
  description: string | null;
  estimate: number | null;
  pickedUpAt: string | null;
  canceledAt: string | null;
  teamName: string | null;
  labels: { id?: string; name?: string }[];
  events: { id: string; eventType: string; occurredAt: string; actorName: string | null; source: string; payload: unknown }[];
  relations?: {
    id: string;
    type: string;
    role: string;
    otherId: string | null;
    otherIdentifier: string | null;
    otherTitle: string | null;
  }[];
  comments: { id: string; body: string | null; userName: string | null; authorAgent?: string | null; authorLogin?: string | null; createdAt: string | null; deletedAt: string | null; attachments?: TicketFileAttachment[] }[];
  native?: {
    key: string;
    number: number;
    creatorAgent: string | null;
    creatorLogin: string | null;
    authVia: string | null;
    status: string | null;
    origin: string | null;
    originRepo: string | null;
    originNumber: number | null;
    originUrl: string | null;
    originId?: string | null;
    originIdentifier?: string | null;
    labels?: string[];
    watchers?: string[];
    parent?: { id: string; key: string; title: string | null; stateName: string | null } | null;
    children?: { id: string; key: string; title: string | null; stateName: string | null }[];
  } | null;
  attachments: {
    id: string;
    title: string | null;
    url: string | null;
    sourceType: string | null;
    createdAt: string | null;
    deletedAt: string | null;
    pullRequest: boolean;
    /** Set for uploaded files (PRJ-631); null/absent for link attachments. */
    file?: TicketFileAttachment | null;
  }[];
  raw?: unknown;
  additions?: number | null;
  deletions?: number | null;
  mergedBy?: string | null;
  dueDate?: string | null;
  issueType?: string | null;
  parentId?: string | null;
  prStatus?: string | null;
  links?: {
    linkType: string;
    detectedBy: string | null;
    confidence: number | null;
    direction: string;
    id: string;
    displayId: string | null;
    identifier: string | null;
    title: string | null;
    kind: string;
    stateName: string | null;
    stateType: string | null;
    mergedAt: string | null;
    url: string | null;
    sourceKind: string | null;
    draft: boolean | null;
    ciStatus?: string | null;
  }[];
}

export interface SearchResponse {
  mode?: "empty" | "prefix" | "fulltext";
  issues: { id: string; identifier: string | null; displayId?: string | null; title: string | null; agentKey: string | null; snippet?: string | null }[];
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
  board?: {
    id: string;
    author: string;
    kind: string;
    title: string;
    createdAt: string;
  }[];
  dialog?: {
    id: string;
    from: string;
    to: string;
    record: string;
    channel: string | null;
    ticket: string | null;
    message: string;
    createdAt: string;
  }[];
  savedViews?: {
    id: string;
    name: string;
    query: string;
    icon: string | null;
    pinned: boolean;
  }[];
  labels?: {
    id: string;
    name: string;
    color: string | null;
  }[];
}
