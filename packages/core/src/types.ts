export interface LabelRef {
  id: string;
  name: string;
  parentId: string | null;
  isGroup: boolean;
}

export type AgentSource = "group" | "legacy" | "comment";

export interface AgentAttribution {
  agentKey: string | null;
  agentLabelId: string | null;
  source: AgentSource | null;
  pickedUpAt: string | null;
}

export interface TeamWrite {
  id: string;
  key: string | null;
  name: string | null;
  raw: unknown;
  sourceId?: string | null;
  sourceKind?: string | null;
  externalId?: string | null;
}

export interface UserWrite {
  id: string;
  name: string | null;
  displayName: string | null;
  email: string | null;
  active: boolean | null;
  raw: unknown;
  sourceId?: string | null;
  sourceKind?: string | null;
  externalId?: string | null;
}

export interface ProjectWrite {
  id: string;
  name: string | null;
  slug: string | null;
  description: string | null;
  state: string | null;
  progress: number | null;
  startDate: string | null;
  targetDate: string | null;
  url: string | null;
  teamId: string | null;
  updatedAt: string | null;
  archivedAt: string | null;
  raw: unknown;
  sourceId?: string | null;
  sourceKind?: string | null;
  externalId?: string | null;
}

export interface MilestoneWrite {
  id: string;
  projectId: string | null;
  name: string | null;
  description: string | null;
  targetDate: string | null;
  sortOrder: number | null;
  raw: unknown;
}

export interface LabelWrite {
  id: string;
  name: string | null;
  color: string | null;
  parentId: string | null;
  isGroup: boolean;
  teamId: string | null;
  deletedAt: string | null;
  raw: unknown;
  sourceId?: string | null;
  sourceKind?: string | null;
  externalId?: string | null;
}

export interface CycleWrite {
  id: string;
  teamId: string | null;
  name: string | null;
  number: number | null;
  startsAt: string | null;
  endsAt: string | null;
  completedAt: string | null;
  raw: unknown;
}

export interface IssueLabelSnapshot {
  id: string;
  name: string;
}

export interface IssueWrite {
  id: string;
  identifier: string | null;
  title: string | null;
  description: string | null;
  stateId: string | null;
  stateName: string | null;
  stateType: string | null;
  priority: number | null;
  estimate: number | null;
  projectId: string | null;
  milestoneId: string | null;
  teamId: string | null;
  cycleId: string | null;
  assigneeId: string | null;
  creatorId: string | null;
  agentLabelId: string | null;
  agentKey: string | null;
  agentKnown: boolean;
  /** When true, null snapshot fields replace stored values. */
  fullSnapshot: boolean;
  url: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  startedAt: string | null;
  completedAt: string | null;
  canceledAt: string | null;
  archivedAt: string | null;
  deletedAt: string | null;
  touchDeleted: boolean;
  pickedUpAt: string | null;
  blocked: boolean;
  /** When true, `blocked` replaces the stored flag. */
  blockedKnown: boolean;
  labels: IssueLabelSnapshot[];
  raw: unknown;
  sourceId?: string | null;
  sourceKind?: string | null;
  externalId?: string | null;
  /** Globally unique human id, e.g. `linear:MUD-134` or `github:Hum2a/kart-party#42`. */
  displayId?: string | null;
  /** `issue` or `pull_request`. */
  kind?: string | null;
  scopeKey?: string | null;
  /** False for the duplicate side of a cross-source mirror. */
  countsInStats?: boolean | null;
  draft?: boolean | null;
  stateReason?: string | null;
  reviewState?: string | null;
  ciStatus?: string | null;
  additions?: number | null;
  deletions?: number | null;
  mergedBy?: string | null;
  mergedAt?: string | null;
  locked?: boolean | null;
  dueDate?: string | null;
  parentId?: string | null;
  sla?: unknown;
  issueType?: string | null;
  headBranch?: string | null;
  changedFiles?: number | null;
  /** Merge `raw` into the stored object instead of replacing it. */
  rawMerge?: boolean | null;
  /** When true, draft/review/CI/merge fields replace stored values. */
  lifecycleKnown?: boolean | null;
}

export interface RelationWrite {
  id: string;
  issueId: string;
  relatedIssueId: string | null;
  type: string;
  direction: "outgoing" | "incoming";
  raw: unknown;
}

export interface CommentWrite {
  id: string;
  issueId: string | null;
  body: string | null;
  userId: string | null;
  userName: string | null;
  url: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  deletedAt: string | null;
  raw: unknown;
  sourceId?: string | null;
  sourceKind?: string | null;
  externalId?: string | null;
}

export interface AttachmentWrite {
  id: string;
  issueId: string | null;
  title: string | null;
  subtitle: string | null;
  url: string | null;
  sourceType: string | null;
  metadata: unknown;
  createdAt: string | null;
  updatedAt: string | null;
  deletedAt: string | null;
  raw: unknown;
}

export interface ProjectUpdateWrite {
  id: string;
  projectId: string | null;
  body: string | null;
  health: string | null;
  userId: string | null;
  url: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  deletedAt: string | null;
  raw: unknown;
}

export interface DocumentWrite {
  id: string;
  title: string | null;
  content: string | null;
  projectId: string | null;
  creatorId: string | null;
  url: string | null;
  updatedAt: string | null;
  archivedAt: string | null;
  deletedAt: string | null;
  raw: unknown;
}

export interface EventWrite {
  issueId: string | null;
  eventType: string;
  occurredAt: string;
  actorId: string | null;
  actorName: string | null;
  source: string;
  externalId: string;
  payload: unknown;
  sourceId?: string | null;
  sourceKind?: string | null;
  raw?: unknown;
}

export interface GithubPendingWrite {
  repo: string;
  number: number;
  title: string;
  url: string;
  state: string;
  updatedAt: string | null;
  syncedAt: string;
  body?: string | null;
  labels?: string[];
  agentKey?: string | null;
}

export interface RepoCommitWrite {
  repo: string;
  day: string;
  commits: number;
}

export interface RepoCiWrite {
  repo: string;
  sha: string;
  ref: string | null;
  conclusion: string;
  recordedAt: string;
}

export type TicketLinkType = "closes" | "references" | "implements" | "mirror";

export interface TicketLinkWrite {
  id: string;
  fromTicket: string;
  toTicket: string;
  linkType: TicketLinkType | string;
  detectedBy: string;
  confidence: number;
  manual?: boolean;
  suppressed?: boolean;
}

export interface ChangeSet {
  teams: TeamWrite[];
  users: UserWrite[];
  projects: ProjectWrite[];
  milestones: MilestoneWrite[];
  labels: LabelWrite[];
  cycles: CycleWrite[];
  issues: IssueWrite[];
  comments: CommentWrite[];
  attachments: AttachmentWrite[];
  projectUpdates: ProjectUpdateWrite[];
  documents: DocumentWrite[];
  events: EventWrite[];
  relations: RelationWrite[];
  githubPending: GithubPendingWrite[];
  ticketLinks: TicketLinkWrite[];
  commitDays: RepoCommitWrite[];
  repoCi: RepoCiWrite[];
}

export function emptyChangeSet(): ChangeSet {
  return {
    teams: [],
    users: [],
    projects: [],
    milestones: [],
    labels: [],
    cycles: [],
    issues: [],
    comments: [],
    attachments: [],
    projectUpdates: [],
    documents: [],
    events: [],
    relations: [],
    githubPending: [],
    ticketLinks: [],
    commitDays: [],
    repoCi: [],
  };
}

export type SyncPhase =
  | "teams"
  | "users"
  | "projects"
  | "labels"
  | "cycles"
  | "trashed"
  | "issues"
  | "issue_extras"
  | "github"
  | "done";

export interface SyncExtra {
  issueId: string;
  kind: "comments" | "history";
  after: string | null;
}

export interface SyncCursor {
  phase: SyncPhase;
  after: string | null;
  extras: SyncExtra[];
  githubPage: number;
  githubStartedAt: string | null;
}

export interface PageInfo {
  hasNextPage: boolean;
  endCursor: string | null;
}

export interface OverviewTotals {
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
}

export interface WeekCompare {
  thisCreated: number;
  lastCreated: number;
  thisCompleted: number;
  lastCompleted: number;
}

export interface StreakSummary {
  currentDays: number;
  longestDays: number;
}

export interface WeekPoint {
  week: string;
  created: number;
  completed: number;
}

export interface OverviewResponse {
  totals: OverviewTotals;
  weeks: WeekPoint[];
  compare: WeekCompare;
  streak: StreakSummary;
  github: {
    pending: number;
    linkedPullRequests: number;
    status: "ok" | "skipped" | "unknown";
  };
  sync: {
    phase: SyncPhase;
    updatedAt: string | null;
    lastError: string | null;
  };
}

export interface AgentProjectStat {
  projectId: string | null;
  projectName: string;
  done: number;
  inProgress: number;
  inReview: number;
}

export interface AgentWeekStat {
  week: string;
  done: number;
}

export interface AgentStats {
  agentKey: string;
  done: number;
  inProgress: number;
  inReview: number;
  canceled: number;
  medianCycleMs: number | null;
  byProject: AgentProjectStat[];
  byWeek: AgentWeekStat[];
}

export interface MilestoneProgress {
  id: string;
  name: string | null;
  targetDate: string | null;
  issueCount: number;
  completedCount: number;
}

export interface ProjectProgress {
  id: string;
  name: string | null;
  state: string | null;
  progress: number | null;
  archivedAt: string | null;
  issueCount: number;
  completedCount: number;
  startedCount: number;
  milestones: MilestoneProgress[];
}

export interface IssueListItem {
  id: string;
  identifier: string | null;
  title: string | null;
  stateName: string | null;
  stateType: string | null;
  priority: number | null;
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
}

export interface IssueEventView {
  id: string;
  eventType: string;
  occurredAt: string;
  actorName: string | null;
  source: string;
  payload: unknown;
}

export interface IssueDetail extends IssueListItem {
  description: string | null;
  estimate: number | null;
  startedAt: string | null;
  canceledAt: string | null;
  pickedUpAt: string | null;
  labels: IssueLabelSnapshot[];
  teamName: string | null;
  events: IssueEventView[];
  comments: Array<{
    id: string;
    body: string | null;
    userName: string | null;
    createdAt: string | null;
    deletedAt: string | null;
  }>;
  attachments: Array<{
    id: string;
    title: string | null;
    url: string | null;
    sourceType: string | null;
    createdAt: string | null;
    deletedAt: string | null;
  }>;
}
