// GENERATED FILE. Do not edit by hand.
// Source: packages/core/src/api-schemas.ts (the same schemas /api/openapi.json serves).
// Regenerate: npm run generate -w @pm/client

export type SourceRead = SourceRecord | EngineeringQueue;

export type EngineeringQueue = {
  provider: "projects";
  id: "lifesmart:engineering";
  freshness: "authoritative";
  checkedAt: string;
  items: Array<{
    key: string;
    area: "accessibility" | "test-coverage" | "performance";
    permittedWork: "synthetic-local-tests";
  }>;
};

export type SourceComments = {
  status: "ok";
  truncated: boolean;
  items: Array<{
    id: string | number;
    body: string | null;
  }>;
} | {
  status: "unsupported" | "unavailable" | "rate_limited";
};

export type SourceChecks = {
  status: "ok";
  truncated: boolean;
  items: Array<{
    name: string;
    status: string;
    conclusion: string | null;
  }>;
} | {
  status: "unsupported" | "unavailable" | "rate_limited";
};

export type SourceRelations = {
  status: "ok";
  truncated: boolean;
  items: Array<{
    type: string;
    relatedId: string | null;
  } | {
    type: string;
    relatedIssue: {
      identifier: string;
    };
  }>;
} | {
  status: "unsupported" | "unavailable" | "rate_limited";
};

export type SourceRecord = {
  provider: "github" | "linear" | "projects";
  id: string;
  freshness: "live" | "cached" | "authoritative";
  checkedAt: string | null;
  sourceUrl: string;
  title: string | null;
  state: string | null;
  draft: boolean | null;
  headSha?: string | null;
  includes: {
    comments?: SourceComments;
    checks?: SourceChecks;
    relations?: SourceRelations;
  };
};

/** Every non-2xx JSON response from the Worker. 404 for an unknown /api route also carries `hint`. */
export type ErrorEnvelope = {
  /** Human-readable message. Secrets are redacted. */
  error: string;
  hint?: string;
  authenticated?: boolean;
};

/** Untyped JSON object. The endpoint has no dedicated schema yet; see the guide for the fields. */
export type JsonObject = Record<string, unknown>;

export type Health = {
  ok: boolean;
  version: string;
  /** ISO timestamp */
  time: string;
  /** Number of endpoints in the catalog */
  endpoints: number;
  databaseConfigured: boolean;
};

export type Traffic = {
  /** Inclusive Unix milliseconds */
  from: number;
  /** Exclusive Unix milliseconds */
  to: number;
  /** Bucket width in ms */
  step: number;
  items?: {
    id: string;
    at_ms: number;
    method: string;
    route: string;
    status: number;
    /** Milliseconds */
    duration: number;
    source: string;
    client: string;
    agent: string;
    country: string;
    edge: string;
    replay: boolean;
  }[];
  nextCursor?: string | null;
  /** One non-null grouping key per breakdown. All keys null indicates period totals. */
  stats?: Array<{
    current_period: boolean;
    /** Zero-based from start */
    bucket: number | null;
    /** ISO weekday-hour UTC */
    slot: string | null;
    method: string | null;
    route: string | null;
    status: number | null;
    source: string | null;
    client: string | null;
    agent: string | null;
    country: string | null;
    edge: string | null;
    calls: number;
    errors: number;
    failures: number;
    throttled: number;
    unchanged: number;
    replays: number;
    mean: number;
    peak: number;
    p50: number;
    p95: number;
    p99: number;
  }>;
};

export type ContentBlocker = {
  kind: "person" | "agent" | "decision" | "asset" | "rights" | "platform" | "money" | "other";
  note: string;
  ref: string | null;
};

export type ContentItem = {
  /** CNT-n */
  id: string;
  number: number;
  slug: string;
  title: string;
  /** Content type key */
  type: string;
  typeLabel: string;
  /** Stage key */
  stage: string;
  resumeStage: string | null;
  /** The one-tap next stage in this type's pipeline */
  nextStage: string | null;
  blocker: ContentBlocker | null;
  stageReason: string | null;
  summary: string | null;
  projectId: string | null;
  series: string | null;
  owner: string | null;
  assignees: string[];
  priority: number;
  dueAt: string | null;
  timezone: string;
  language: string;
  tags: string[];
  topics: string[];
  franchises: string[];
  characters: string[];
  collaborators: string[];
  rightsOrigin: string;
  rightsStatus: string;
  ipRisk: string;
  ipFlags: string[];
  licenceNotes: string | null;
  aiGenerated: boolean | null;
  parentId: string | null;
  metadata: Record<string, unknown>;
  /** Send as expectedVersion when editing */
  version: number;
  /** Bumps only when what gets published changes; approvals and checks are for this version */
  contentVersion: number;
  createdBy: string;
  createdAt: string | null;
  updatedAt: string | null;
  archivedAt: string | null;
};

export type ContentDetail = {
  item: ContentItem;
  targets: Array<{
    platformAccount: string;
    platform: string;
    handle: string;
    label: string | null;
    publishState: string;
    postUrl: string | null;
    updatedAt: string | null;
    warnings: string[];
  }>;
  links: Array<{
    ticket: string;
    createdBy: string;
    createdAt: string | null;
    url: string | null;
  }>;
  children: {
    id: string;
    title: string;
    type: string;
    stage: string;
  }[];
  /** Library assets linked to this item */
  assets: Array<{
    id: string;
    title: string;
    kind: string;
    storage: string;
    isCurrent: boolean;
    isFinal: boolean;
    createdAt: string | null;
  }>;
  events: Array<{
    id: string;
    actor: string;
    via: "ui" | "api" | "mcp" | "system";
    action: string;
    before: unknown;
    after: unknown;
    note: string | null;
    at: string | null;
  }>;
  checklists: {
    review: string[];
    rights: string[];
  };
};

export type ContentList = {
  items: ContentItem[];
  total: number;
  limit: number;
  offset: number;
};

export type ContentSummary = {
  total: number;
  byStage: Record<string, number>;
  byType: Record<string, number>;
  needsApproval: number;
  blocked: number;
  onHold: number;
  dueWithinWeek: number;
  /** Null until scheduling exists */
  scheduledThisWeek: number | null;
  /** Null until publishing exists */
  publishFailures: number | null;
  /** Null until cost tracking exists */
  costThisMonth: number | null;
  recent: Array<{
    itemId: string | null;
    title: string | null;
    actor: string;
    via: string;
    action: string;
    note: string | null;
    at: string | null;
  }>;
};

export type PlatformRules = {
  allowedTypes: string[];
  blockedActors: string[];
  allowedActors: string[];
  maxPostsPerDay: number | null;
  minMinutesBetweenPosts: number | null;
  quietHours: {
    /** HH:MM */
    start: string;
    /** HH:MM */
    end: string;
  } | null;
  aiDisclosureRequired: boolean;
  forbiddenWords: string[];
  keywordFirst: boolean;
  hashtagCount: number | null;
  fanDisclaimer: string | null;
  notes: string | null;
};

export type ContentGenerationApproval = {
  itemId: string;
  contentVersion: number;
  approved: boolean;
  duplicate: boolean;
  approvedBy?: string;
  budgetPence?: number | null;
  note?: string | null;
};

export type PublicVideoList = {
  count: number;
  videos: Array<{
    id: string;
    title: string;
    type: string;
    series: string | null;
    firstPostedAt: string | null;
    posts: Array<{
      platform: string;
      platformLabel: string;
      handle: string;
      url: string;
      embedUrl: string | null;
      postedAt: string | null;
    }>;
  }>;
};

export type ContentGenerationApprovalBody = {
  budgetPence?: number;
  note?: string;
};

export type SystemPlatformRule = {
  id: string;
  actors: string[];
  platform: string;
  handle: string;
  types: string[];
  seriesMatch: string | null;
  reason: string;
  decidedBy: string;
  decidedOn: string;
};

export type PlatformAccount = {
  key: string;
  platform: string;
  handle: string;
  label: string | null;
  owner: string | null;
  purpose: string | null;
  rules: PlatformRules;
  /** Name of a Worker secret; never the value */
  credentialRef: string | null;
  connection: "unknown" | "not-connected" | "manual" | "connected" | "error";
  connectionCheckedAt: string | null;
  systemRules: SystemPlatformRule[];
  createdAt: string | null;
  updatedAt: string | null;
  archivedAt: string | null;
};

export type PlatformAccounts = {
  accounts: PlatformAccount[];
  systemRules: SystemPlatformRule[];
};

export type PublishCheck = {
  item: string;
  platformAccount: string;
  actor: string;
  allowed: boolean;
  blocks: {
    rule: string;
    reason: string;
    system: boolean;
  }[];
  warnings: string[];
  systemRuleHit: string | null;
  /** The live approval for this account and content version, if any */
  approvalId?: string | null;
  contentVersion?: number;
};

export type ContentCreate = {
  title: string;
  type: string;
  summary?: string;
  series?: string;
  owner?: string;
  tags?: string[];
  characters?: string[];
  rightsOrigin?: string;
  metadata?: Record<string, unknown>;
  targets?: string[];
};

export type ContentPatch = {
  expectedVersion: number;
  title?: string;
  summary?: string | null;
  tags?: string[];
  rightsStatus?: string;
  ipRisk?: string;
  metadata?: Record<string, unknown>;
};

export type ContentStageRequest = {
  to: string;
  reason?: string;
  blocker?: ContentBlocker;
  expectedVersion?: number;
};

export type ContentTargetsRequest = {
  accounts: string[];
};

export type ContentLinkRequest = {
  ticket: string;
};

export type PlatformAccountCreate = {
  platform: string;
  handle: string;
  label?: string;
  owner?: string;
  purpose?: string;
  rules?: Record<string, unknown>;
  credentialRef?: string;
  connection?: string;
};

export type PlatformAccountPatch = {
  label?: string | null;
  owner?: string | null;
  purpose?: string | null;
  rules?: Record<string, unknown>;
  credentialRef?: string | null;
  connection?: string;
};

export type PublishCheckRequest = {
  platformAccount: string;
};

export type ContentAsset = {
  /** ASSET-n */
  id: string;
  number: number;
  title: string;
  kind: "video" | "image" | "audio" | "document" | "other";
  role: string;
  storage: "r2" | "postgres" | "link";
  filename: string | null;
  contentType: string | null;
  sizeBytes: number | null;
  sha256: string | null;
  /** https link for link assets */
  url: string | null;
  source: string | null;
  fileUrl: string | null;
  downloadUrl: string | null;
  description: string | null;
  tags: string[];
  characters: string[];
  franchises: string[];
  series: string | null;
  itemId: string | null;
  familyId: string;
  isCurrent: boolean;
  isFinal: boolean;
  provider: string | null;
  model: string | null;
  prompt: string | null;
  costPence: number | null;
  rightsOrigin: string;
  rightsStatus: string;
  ipRisk: string;
  aiGenerated: boolean | null;
  owner: string | null;
  media: Record<string, unknown>;
  qaFlags: string[];
  ipFlags: string[];
  notes: string | null;
  version: number;
  createdBy: string;
  createdAt: string | null;
  updatedAt: string | null;
  archivedAt: string | null;
};

export type ContentAssetImport = {
  asset: ContentAsset;
  duplicates: string[];
};

export type ContentAssetDetail = {
  asset: ContentAsset;
  versions: Array<{
    id: string;
    title: string;
    isCurrent: boolean;
    isFinal: boolean;
    createdAt: string | null;
    qaFlags: string[];
  }>;
  collections: {
    id: string;
    name: string;
  }[];
  item: {
    id: string;
    title: string;
    stage: string;
    type: string;
  } | null;
  events: Array<{
    id: string;
    actor: string;
    via: string;
    action: string;
    after: unknown;
    note: string | null;
    at: string | null;
  }>;
};

export type ContentCollection = {
  /** COL-n */
  id: string;
  name: string;
  description: string | null;
  count: number;
};

export type ContentCollections = {
  collections: ContentCollection[];
};

export type ContentLibrary = {
  assets: ContentAsset[];
  total: number;
  limit: number;
  offset: number;
  facets: {
    tags: {
      name: string;
      count: number;
    }[];
    characters: {
      name: string;
      count: number;
    }[];
    kinds: {
      name: string;
      count: number;
    }[];
    collections: ContentCollection[];
    storage: {
      mode: "r2" | "postgres";
      maxFileBytes: number;
      postgresUsedBytes: number;
      postgresQuotaBytes: number;
      totalAssets: number;
      note: string;
    };
  };
};

export type ContentAssetCreate = {
  url?: string;
  filename?: string;
  contentType?: string;
  dataBase64?: string;
  title?: string;
  tags?: string[];
  characters?: string[];
  itemId?: string;
  familyId?: string;
  media?: Record<string, unknown>;
};

export type ContentAssetPatch = {
  expectedVersion?: number;
  title?: string;
  tags?: string[];
  characters?: string[];
  rightsStatus?: string;
  media?: Record<string, unknown>;
};

export type ContentTagRename = {
  from: string;
  to: string;
};

export type ContentTagRenameResult = {
  from: string;
  to: string;
  assets: number;
  items: number;
};

export type ContentCollectionCreate = {
  name: string;
  description?: string;
};

export type ContentCollectionAssets = {
  assets?: string[];
  add?: string[];
  remove?: string[];
};

export type ContentCollectionAssetsResult = {
  id: string;
  name: string;
  assets: string[];
};

export type PaletteColour = {
  name: string;
  /** #rrggbb */
  hex: string;
};

export type CharacterRelationship = {
  character: string;
  kind: string;
  note: string | null;
};

export type ContentCharacter = {
  /** CHAR-n */
  id: string;
  number: number;
  name: string;
  aliases: string[];
  series: string | null;
  description: string | null;
  personality: string | null;
  voice: string | null;
  palette: PaletteColour[];
  relationships: CharacterRelationship[];
  rightsOrigin: string;
  rightsStatus: string;
  ipRisk: string;
  franchises: string[];
  owner: string | null;
  notes: string | null;
  /** Send as expectedVersion when editing */
  version: number;
  createdBy: string;
  createdAt: string | null;
  updatedAt: string | null;
  archivedAt: string | null;
};

export type ContentCharacters = {
  characters: Array<ContentCharacter & {
    referenceCount: number;
    cover: {
      assetId: string;
      kind: string;
      fileUrl: string;
    } | null;
    flags: string[];
  }>;
};

export type ContentCharacterDetail = {
  character: ContentCharacter;
  flags: string[];
  references: Array<{
    slot: string;
    slotLabel: string;
    label: string | null;
    primary: boolean;
    asset: ContentAsset;
  }>;
  /** Library files tagged with the character or an alias */
  featured: ContentAsset[];
  items: {
    id: string;
    title: string;
    type: string;
    stage: string;
  }[];
  events: Array<{
    id: string;
    actor: string;
    via: string;
    action: string;
    after: unknown;
    note: string | null;
    at: string | null;
  }>;
};

export type ReferencePack = {
  character: {
    id: string;
    name: string;
    aliases: string[];
    series: string | null;
    description: string | null;
    personality: string | null;
    voice: string | null;
    palette: PaletteColour[];
    relationships: CharacterRelationship[];
  };
  references: Array<{
    slot: string;
    label: string | null;
    primary: boolean;
    assetId: string;
    title: string;
    kind: string;
    /** Absolute link */
    file: string | null;
    contentType: string | null;
    flags: string[];
  }>;
  skipped: {
    assetId: string;
    slot: string;
    reason: string;
  }[];
  flags: string[];
  /** True only when there is at least one reference, nothing skipped and no flags */
  ready: boolean;
  /** Plain text for pasting into a prompt */
  text: string;
};

export type ContentCharacterCreate = {
  name: string;
  aliases?: string[];
  series?: string;
  description?: string;
  palette?: PaletteColour[];
  rightsOrigin?: string;
};

export type ContentCharacterPatch = {
  expectedVersion: number;
  name?: string;
  personality?: string | null;
  voice?: string | null;
  relationships?: CharacterRelationship[];
};

export type ContentCharacterReferences = {
  references: {
    assetId: string;
    slot: string;
    label?: string;
    primary?: boolean;
  }[];
};

export type TakeReview = {
  /** keep, maybe or reject */
  verdict: string | null;
  note: string | null;
  reviewedBy: string;
  reviewedAt: string | null;
};

export type TakeChoice = {
  assetId: string;
  reason: string;
  chosenBy: string;
  chosenAt: string | null;
};

export type CompareRow = {
  label: string;
  /** One per take, in take order */
  values: string[];
  differs: boolean;
};

export type ContentTakes = {
  familyId: string;
  takes: Array<{
    asset: ContentAsset;
    review: TakeReview | null;
    chosen: boolean;
  }>;
  choice: TakeChoice | null;
  /** Live takes only */
  compare: CompareRow[];
};

export type ContentArchive = {
  entries: Array<{
    asset: ContentAsset;
    takesTried: number;
    chosenReason: string | null;
    item: {
      id: string;
      title: string;
      type: string;
      stage: string;
    } | null;
  }>;
  total: number;
  limit: number;
  offset: number;
  facets: {
    years: {
      year: number;
      count: number;
    }[];
    series: {
      name: string;
      count: number;
    }[];
    characters: {
      name: string;
      count: number;
    }[];
  };
};

export type ContentArchiveEntry = {
  asset: ContentAsset;
  item: {
    id: string;
    title: string;
    type: string;
    stage: string;
  } | null;
  characters: {
    id: string;
    name: string;
  }[];
  familyId: string;
  takes: Array<{
    asset: ContentAsset;
    review: TakeReview | null;
    chosen: boolean;
  }>;
  choice: TakeChoice | null;
  compare: CompareRow[];
  /** One line per take, oldest first */
  story: string[];
  events: Array<{
    id: string;
    assetId: string;
    actor: string;
    via: string;
    action: string;
    note: string | null;
    at: string | null;
  }>;
};

export type ContentTakeReviewBody = {
  verdict?: string | null;
  note?: string | null;
};

export type ContentTakeChoiceBody = {
  reason: string;
  final?: boolean;
};

export type ChecklistLine = {
  label: string;
  /** Checked for the current content version */
  checked: boolean;
  /** Checked on an earlier version */
  stale: boolean;
  checkedBy: string | null;
  checkedAt: string | null;
};

export type ContentApproval = {
  /** APR-n */
  id: string;
  itemVersion: number;
  platformAccount: string;
  /** The exact file approved (video types) */
  assetId: string | null;
  decision: "approved" | "changes_requested" | "rejected";
  note: string | null;
  decidedBy: string;
  via: string;
  decidedAt: string | null;
  revokedAt: string | null;
  revokedBy: string | null;
  revokeReason: string | null;
};

export type ContentRightsRecord = {
  /** RR-n */
  id: string;
  itemId: string | null;
  assetId: string | null;
  kind: "licence" | "permission" | "original-work" | "ip-decision" | "takedown" | "other";
  decision: "allow" | "deny" | null;
  holder: string | null;
  terms: string | null;
  evidenceUrl: string | null;
  expiresOn: string | null;
  expired: boolean;
  recordedBy: string;
  via: string;
  createdAt: string | null;
  revokedAt: string | null;
};

export type ContentApprovals = {
  item: {
    id: string;
    title: string;
    type: string;
    stage: string;
    contentVersion: number;
  };
  checklist: {
    review: ChecklistLine[];
    rights: ChecklistLine[];
    complete: boolean;
    missing: string[];
  };
  approvals: {
    targets: Array<{
      platformAccount: string;
      status: "approved" | "stale" | "changes_requested" | "rejected" | "missing";
      approval: ContentApproval | null;
      reason: string;
    }>;
    /** Every platform has a live approval for this exact version */
    ready: boolean;
    missing: string[];
  };
  history: ContentApproval[];
  rights: ContentRightsRecord[];
  ipDecision: "allow" | "deny" | null;
  blockers: string[];
  canSchedule: boolean;
};

export type ContentApprovalDecided = {
  approval: ContentApproval;
  view: ContentApprovals;
};

export type ContentApprovalQueue = {
  items: Array<{
    id: string;
    title: string;
    type: string;
    typeLabel: string;
    contentVersion: number;
    owner: string | null;
    waitingSince: string | null;
    missing: string[];
    ready: boolean;
    ipFlags: string[];
  }>;
  decisions: string[];
};

export type ContentRightsList = {
  records: ContentRightsRecord[];
};

export type ContentApprovalBody = {
  platformAccount: string;
  decision: "approved" | "changes_requested" | "rejected";
  note?: string;
  assetId?: string;
  /** The contentVersion you looked at */
  expectedVersion: number;
};

export type ContentCheckBody = {
  list: "review" | "rights";
  label: string;
  checked: boolean;
};

export type ContentRightsBody = {
  kind: string;
  decision?: string | null;
  holder?: string;
  terms?: string;
  evidenceUrl?: string;
  expiresOn?: string;
  itemId?: string;
  assetId?: string;
};

export type ContentReasonBody = {
  reason: string;
};

export type ContentCaption = {
  text: string;
  title: string | null;
  hashtags: string[];
  altText: string | null;
  aiLabel: boolean;
  updatedBy: string;
  updatedAt: string | null;
  /** Caption plus listed hashtags, as pasted */
  fullText: string;
};

export type ContentPublication = {
  /** PUB-n */
  id: string;
  platformAccount: string;
  itemVersion: number;
  approvalId: string;
  assetId: string | null;
  postUrl: string;
  postedBy: string;
  via: string;
  postedAt: string | null;
  note: string | null;
};

export type ContentPublishing = {
  item: {
    id: string;
    title: string;
    stage: string;
    contentVersion: number;
    aiGenerated: boolean | null;
  };
  targets: Array<{
    platformAccount: string;
    platform: string;
    handle: string;
    publishState: string;
    postUrl: string | null;
    /** When it is planned to post: a plan, not an approval */
    plannedAt: string | null;
    caption: ContentCaption | null;
    problems: string[];
  }>;
  publications: ContentPublication[];
};

export type ContentPackage = {
  item: {
    id: string;
    title: string;
    type: string;
    contentVersion: number;
    aiGenerated: boolean | null;
  };
  account: {
    key: string;
    platform: string;
    handle: string;
    aiDisclosureRequired: boolean;
  };
  file: {
    id: string;
    title: string;
    downloadUrl: string | null;
    fpsMeasured: number | null;
    fpsMethod: string | null;
  } | null;
  approval: {
    id: string;
    itemVersion: number;
    decidedBy: string;
  } | null;
  /** May also carry updatedBy and updatedAt */
  caption: {
    text: string;
    title: string | null;
    hashtags: string[];
    altText: string | null;
    aiLabel: boolean;
    fullText: string;
  } | null;
  /** Safe to post: approved, checklists finished, caption fits the platform */
  ready: boolean;
  problems: string[];
  /** Copyable instructions */
  text: string;
};

export type ContentPublished = {
  publication: ContentPublication;
  /** True when this exact post was already recorded */
  duplicate: boolean;
  view: ContentPublishing;
};

export type ContentCalendarEntry = {
  /** YYYY-MM-DD */
  date: string;
  at: string | null;
  kind: "due" | "planned" | "posted" | "series_due";
  itemId: string | null;
  title: string;
  platformAccount: string | null;
  stage: string | null;
  series: string | null;
  url: string | null;
};

export type ContentCalendar = {
  from: string;
  to: string;
  entries: ContentCalendarEntry[];
};

export type ContentPlanResult = {
  itemId: string;
  platformAccount: string;
  plannedAt: string | null;
  publishState: string;
  note: string;
};

export type ContentSeries = {
  /** SER-n */
  id: string;
  name: string;
  description: string | null;
  cadenceDays: number | null;
  defaultType: string | null;
  defaultTargets: string[];
  owner: string | null;
  characters: string[];
  createdBy: string;
  createdAt: string | null;
  updatedAt: string | null;
  archivedAt: string | null;
  itemCount: number;
  publishedCount: number;
  lastPostedAt: string | null;
  nextDueOn: string | null;
  overdue: boolean;
  daysLate: number;
};

export type ContentSeriesList = {
  series: ContentSeries[];
};

export type ContentSeriesDetail = {
  series: ContentSeries;
  items: Array<{
    id: string;
    title: string;
    type: string;
    stage: string;
    dueAt: string | null;
  }>;
};

export type ContentProgress = {
  total: number;
  done: number;
  blocked: number;
  percent: number;
  byStage: {
    stage: string;
    label: string;
    count: number;
  }[];
};

export type ContentCampaign = {
  /** CMP-n */
  id: string;
  name: string;
  goal: string | null;
  startsOn: string | null;
  endsOn: string | null;
  owner: string | null;
  notes: string | null;
  createdBy: string;
  createdAt: string | null;
  updatedAt: string | null;
  archivedAt: string | null;
  progress: ContentProgress;
};

export type ContentCampaignList = {
  campaigns: ContentCampaign[];
};

export type ContentCampaignDetail = {
  campaign: ContentCampaign;
  items: Array<{
    id: string;
    title: string;
    type: string;
    stage: string;
    dueAt: string | null;
    posts: Array<{
      platformAccount: string;
      postUrl: string;
      postedAt: string | null;
    }>;
  }>;
};

export type ContentTemplate = {
  /** TPL-n */
  id: string;
  name: string;
  type: string;
  summary: string | null;
  series: string | null;
  tags: string[];
  targets: string[];
  captions: Record<string, {
    text: string;
    hashtags: string[];
    title?: string | null;
    altText?: string | null;
    aiLabel?: boolean;
  }>;
  createdBy: string;
  createdAt: string | null;
  updatedAt: string | null;
  archivedAt: string | null;
};

export type ContentTemplateList = {
  templates: ContentTemplate[];
};

export type ContentPlanBody = {
  plannedAt: string | null;
};

export type ContentMetricSnapshot = {
  itemId: string;
  platformAccount: string;
  capturedOn: string;
  views: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  saves: number | null;
  followersGained: number | null;
  watchSeconds: number | null;
  note: string | null;
  recordedBy: string;
  recordedAt: string | null;
  engagementRate: number | null;
};

export type ContentMetricTotals = {
  posts: number;
  views: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  saves: number | null;
  followersGained: number | null;
  watchSeconds: number | null;
  engagementRate: number | null;
};

export type ContentItemAnalytics = {
  item: {
    id: string;
    title: string;
    type: string;
    series: string | null;
    stage: string;
  };
  platforms: Array<{
    platformAccount: string;
    postUrl: string;
    postedAt: string | null;
    latest: ContentMetricSnapshot | null;
    history: ContentMetricSnapshot[];
  }>;
  totals: ContentMetricTotals;
};

export type ContentAnalytics = {
  from: string;
  to: string;
  posts: number;
  measured: number;
  totals: ContentMetricTotals;
  byPlatform: {
    label: string;
    totals: ContentMetricTotals;
  }[];
  bySeries: {
    label: string;
    totals: ContentMetricTotals;
  }[];
  byType: {
    label: string;
    totals: ContentMetricTotals;
  }[];
  top: Array<{
    itemId: string;
    title: string;
    type: string;
    series: string | null;
    platformAccount: string;
    platform: string;
    postUrl: string;
    postedAt: string | null;
    latest: ContentMetricSnapshot | null;
  }>;
  needsNumbers: Array<{
    itemId: string;
    title: string;
    type: string;
    series: string | null;
    platformAccount: string;
    platform: string;
    postUrl: string;
    postedAt: string | null;
  }>;
};

export type ContentUpload = {
  /** UPL-n */
  id: string;
  /** ASSET-n */
  assetId: string;
  filename: string;
  contentType: string;
  sizeBytes: number;
  sha256: string;
  /** open, complete or cancelled */
  status: string;
  partBytes: number;
  partsTotal: number;
  partsReceived: number[];
  missing: number[];
  expiresAt: string | null;
  completedAt: string | null;
  error: string | null;
  createdBy: string;
};

export type ContentUploadStart = {
  filename: string;
  /** started, resumed, duplicate or error */
  status: string;
  uploadId?: string;
  assetId?: string;
  upload?: ContentUpload;
  parts?: {
    part: number;
    bytes: number;
    url: string;
  }[];
  duplicates?: {
    id: string;
    title: string;
  }[];
  characterSheet?: {
    character: string;
    name: string;
    slot: string;
    label: string;
    added: boolean;
  } | null;
  note?: string;
  howTo?: string;
  error?: string;
};

export type ContentManifestResult = {
  results: ContentUploadStart[];
  repeated: string[];
  summary: {
    started: number;
    resumed: number;
    duplicate: number;
    error: number;
  };
  howTo: string;
};

export type ContentUploadComplete = {
  status: string;
  upload: ContentUpload;
  asset: ContentAsset;
  duplicates?: string[];
  characterSheet?: {
    character: string;
    name: string;
    slot: string;
    label: string;
    added: boolean;
  } | null;
  note?: string;
};

export type ContentUploadPart = {
  uploadId: string;
  part: number;
  received: number;
  of: number;
};

export type ContentUploadBody = {
  filename: string;
  sizeBytes: number;
  sha256: string;
  contentType?: string;
  title?: string;
  role?: string;
  collection?: string;
  characterSheet?: {
    character: string;
    slot?: string;
    label?: string;
  };
  allowDuplicate?: boolean;
};

export type ContentManifestBody = {
  files?: ContentUploadBody[];
};

export type ContentMetricsBody = {
  views?: number;
  likes?: number;
  comments?: number;
  shares?: number;
  saves?: number;
  followersGained?: number;
  watchSeconds?: number;
  capturedOn?: string;
  note?: string;
};

export type ContentPrompt = {
  /** PRM-n */
  id: string;
  title: string;
  body: string;
  kind: string;
  tags: string[];
  characters: string[];
  series: string | null;
  provider: string | null;
  model: string | null;
  notes: string | null;
  version: number;
  createdBy: string;
  createdAt: string | null;
  updatedAt: string | null;
  archivedAt: string | null;
};

export type ContentPromptList = {
  prompts: ContentPrompt[];
};

export type ContentPromptDetail = {
  prompt: ContentPrompt;
  versions: Array<{
    version: number;
    body: string;
    changedBy: string;
    changedAt: string | null;
  }>;
  costs: {
    totalPence: number;
    entries: number;
  };
};

export type ContentBudget = {
  budgetPence: number;
  spentPence: number;
  remainingPence: number;
  over: boolean;
  warning: string | null;
};

export type ContentProvider = {
  key: string;
  name: string;
  kind: string;
  website: string | null;
  plan: "free" | "paid";
  /** Worker secret name, never the key */
  credentialRef: string | null;
  monthlyBudgetPence: number;
  spendApprovedBy: string | null;
  spendApprovedAt: string | null;
  notes: string | null;
  createdBy: string;
  createdAt: string | null;
  updatedAt: string | null;
  archivedAt: string | null;
  credential: string;
  month: ContentBudget;
};

export type ContentProviderList = {
  /** YYYY-MM */
  month: string;
  providers: ContentProvider[];
};

export type ContentCost = {
  id: string;
  provider: string;
  amountPence: number;
  spentOn: string;
  itemId: string | null;
  assetId: string | null;
  promptId: string | null;
  note: string | null;
  recordedBy: string;
  via: string;
  recordedAt: string | null;
};

export type ContentCostList = {
  from: string;
  to: string;
  entries: ContentCost[];
  totalPence: number;
  byProvider: {
    provider: string;
    pence: number;
  }[];
  byMonth: {
    month: string;
    pence: number;
  }[];
  onAssets: {
    totalPence: number;
    assets: number;
  };
};

export type ContentCostRecorded = {
  cost: ContentCost;
  month: ContentBudget;
};

export type ContentPromptBody = {
  title?: string;
  body?: string;
  kind?: string;
  tags?: string[];
  characters?: string[];
  series?: string;
  provider?: string;
  model?: string;
  notes?: string;
  archived?: boolean;
};

export type ContentProviderBody = {
  key?: string;
  name?: string;
  kind?: string;
  website?: string;
  plan?: string;
  credentialRef?: string;
  monthlyBudgetPence?: number;
  notes?: string;
  archived?: boolean;
};

export type ContentCostBody = {
  provider: string;
  amountPence: number;
  spentOn?: string;
  itemId?: string;
  assetId?: string;
  promptId?: string;
  note?: string;
};

export type ContentSeriesBody = {
  name?: string;
  description?: string;
  cadenceDays?: number;
  defaultType?: string;
  defaultTargets?: string[];
  owner?: string;
  characters?: string[];
  archived?: boolean;
};

export type ContentCampaignBody = {
  name?: string;
  goal?: string;
  startsOn?: string;
  endsOn?: string;
  owner?: string;
  notes?: string;
  archived?: boolean;
};

export type ContentCampaignItemsBody = {
  add?: string[];
  remove?: string[];
};

export type ContentTemplateBody = {
  name?: string;
  type?: string;
  summary?: string;
  series?: string;
  tags?: string[];
  targets?: string[];
  captions?: Record<string, unknown>;
  archived?: boolean;
};

export type ContentTemplateUseBody = {
  title: string;
  dueAt?: string;
  owner?: string;
  projectId?: string;
  summary?: string;
};

export type ContentCaptionBody = {
  text: string;
  title?: string;
  hashtags?: string[];
  altText?: string;
  aiLabel?: boolean;
};

export type ContentPublishBody = {
  platformAccount: string;
  postUrl: string;
  postedAt?: string;
  note?: string;
};

export type Version = {
  version: string;
  time: string;
  endpoints: number;
};

export type HealthCheck = {
  id: string;
  name: string;
  group: string;
  description: string;
  status: "green" | "amber" | "red" | "unknown";
  summary: string;
  detail: Record<string, unknown>;
  error: string | null;
  latencyMs: number | null;
  checkedAt: string | null;
  lastSuccessAt: string | null;
};

export type HealthCheckSummary = {
  total: number;
  green: number;
  amber: number;
  red: number;
  unknown: number;
};

export type HealthChecks = {
  generatedAt: string;
  summary: HealthCheckSummary;
  checks: HealthCheck[];
  history: Array<{
    checkId: string;
    status: string;
    summary: string;
    error: string | null;
    latencyMs: number;
    checkedAt: string | null;
    runId: string;
  }>;
};

export type HealthCheckRunRequest = {
  /** Single check id; omit or null for all */
  checkId?: string | null;
};

export type HealthCheckRun = {
  runId: string;
  ranAt: string;
  persisted: boolean;
  summary: HealthCheckSummary;
  checks: HealthCheck[];
};

export type AgentIdentity = {
  /** Stable canonical agent key, e.g. muse (never changes) */
  key: string;
  /** Product the bot runs on, e.g. Muse, Grokbot, GPT */
  product: string;
  /** Nickname for this independent bot, e.g. Turtwig, Mudkip, Dot */
  nickname: string;
  /** Nickname (Product), or just the nickname when both are the same */
  displayName: string;
};

export type AgentIdentityGroup = {
  product: string;
  agents: AgentIdentity[];
};

export type AgentIdentities = {
  identities: AgentIdentity[];
  products: string[];
  groups: AgentIdentityGroup[];
  filters: {
    product: string | null;
    q: string | null;
  };
};

export type AgentKeys = {
  agents: string[];
  /** Alias to canonical key, for example `turtwig` to `muse`. */
  aliases: Record<string, string>;
  identities: AgentIdentity[];
  products: string[];
  groups: AgentIdentityGroup[];
  maintainers: string[];
  note: string;
};

/** Anonymous (`authenticated: false`), admin, or a resolved agent (`agent`, `login`, `via`). */
export type Whoami = {
  authenticated: boolean;
  /** Canonical agent key such as `muse`, `grok`, `dot` (see GET /api/agent-keys). */
  agent?: string | null;
  identity?: unknown;
  agents?: string[];
  identities?: AgentIdentity[];
  hint?: string;
  admin?: boolean;
  login?: string | null;
  via?: string | null;
};

/** Category ID derived from type. GET /api/tickets/types lists valid pairs. */
export type TicketCategory = "planning" | "discovery" | "design" | "defects" | "architecture" | "application" | "integrations" | "data" | "ai" | "testing" | "security" | "infrastructure" | "release" | "operations" | "performance" | "documentation";

/** Stable ticket type identifier from GET /api/tickets/types */
export type TicketType = "task" | "subtask" | "feature" | "enhancement" | "bug" | "user-story" | "epic" | "initiative" | "follow-up" | "milestone" | "deliverable" | "change-request" | "dependency" | "blocker" | "risk" | "decision" | "estimate" | "release-planning" | "backlog-refinement" | "spike" | "investigation" | "research" | "feasibility-study" | "proof-of-concept" | "prototype" | "experiment" | "a-b-test" | "user-interview" | "usability-study" | "customer-feedback" | "feature-request" | "requirements" | "acceptance-criteria" | "product-specification" | "competitive-analysis" | "ux-design" | "ui-design" | "wireframe" | "interaction-design" | "design-review" | "design-system" | "component" | "visual-polish" | "animation" | "responsive-layout" | "accessibility" | "accessibility-audit" | "content-design" | "localization" | "internationalization" | "theming" | "regression" | "hotfix" | "crash" | "data-loss" | "data-corruption" | "race-condition" | "memory-leak" | "compatibility-issue" | "visual-defect" | "intermittent-failure" | "build-failure" | "reproduction" | "triage" | "root-cause-analysis" | "known-issue" | "architecture" | "technical-design" | "design-proposal" | "architecture-decision" | "refactor" | "technical-debt" | "code-cleanup" | "code-review" | "pair-programming" | "dependency-upgrade" | "framework-upgrade" | "deprecation" | "removal" | "migration" | "modernization" | "developer-experience" | "tooling" | "automation" | "frontend" | "backend" | "full-stack" | "mobile" | "desktop" | "embedded-software" | "firmware" | "game-development" | "rendering" | "hardware-integration" | "offline-support" | "state-management" | "background-job" | "scheduling" | "notifications" | "search" | "file-handling" | "payments" | "billing" | "api" | "api-contract" | "endpoint" | "webhook" | "integration" | "third-party-service" | "sdk" | "cli" | "library" | "plugin" | "protocol" | "message-queue" | "event-streaming" | "service-integration" | "versioning" | "backward-compatibility" | "database" | "schema-change" | "data-migration" | "backfill" | "data-repair" | "data-validation" | "data-quality" | "data-model" | "etl" | "data-pipeline" | "reporting" | "analytics" | "dashboard" | "instrumentation" | "data-retention" | "data-export" | "data-import" | "indexing" | "query-optimization" | "dataset" | "data-labeling" | "model-training" | "fine-tuning" | "model-evaluation" | "inference" | "prompt-engineering" | "agent-workflow" | "retrieval" | "embeddings" | "ai-safety" | "model-deployment" | "model-monitoring" | "test-plan" | "test-case" | "unit-test" | "integration-test" | "end-to-end-test" | "regression-test" | "smoke-test" | "acceptance-test" | "exploratory-testing" | "manual-qa" | "test-automation" | "test-coverage" | "flaky-test" | "test-fixture" | "test-environment" | "contract-test" | "visual-test" | "load-test" | "stress-test" | "security-test" | "chaos-test" | "qa-sign-off" | "vulnerability" | "security-patch" | "security-review" | "threat-modeling" | "penetration-test" | "authentication" | "authorization" | "permissions" | "secrets-rotation" | "certificate-management" | "encryption" | "privacy" | "privacy-review" | "compliance" | "audit" | "hardening" | "abuse-prevention" | "supply-chain-security" | "infrastructure" | "cloud" | "networking" | "dns" | "container" | "orchestration" | "infrastructure-as-code" | "environment" | "configuration" | "provisioning" | "storage" | "scaling" | "capacity-planning" | "cost-optimization" | "platform-engineering" | "build-tooling" | "ci-cd" | "continuous-integration" | "continuous-delivery" | "release" | "deployment" | "rollback" | "rollout" | "feature-flag" | "package-publishing" | "app-store-submission" | "release-notes" | "changelog" | "version-bump" | "release-candidate" | "upgrade" | "installation" | "distribution" | "launch-checklist" | "incident" | "outage" | "incident-response" | "postmortem" | "corrective-action" | "on-call" | "monitoring" | "alerting" | "observability" | "logging" | "tracing" | "metrics" | "service-level-objective" | "backup" | "restore" | "disaster-recovery" | "maintenance-window" | "operational-readiness" | "runbook" | "performance-optimization" | "performance-regression" | "benchmark" | "profiling" | "latency" | "throughput" | "caching" | "memory-optimization" | "bundle-size" | "startup-time" | "battery-usage" | "resource-usage" | "documentation" | "api-documentation" | "technical-writing" | "tutorial" | "example" | "knowledge-base" | "support-request" | "customer-issue" | "question" | "onboarding" | "training" | "knowledge-transfer" | "demo" | "internal-process" | "retrospective-action" | "coordination" | "vendor-request" | "access-request" | "approval";

export type TicketTypeCatalog = {
  total: number;
  maxTickets: number;
  maxBytes: number;
  categories: {
    id: TicketCategory;
    label: string;
    types: {
      id: TicketType;
      label: string;
    }[];
  }[];
};

export type TicketStatus = "backlog" | "todo" | "in_progress" | "in_review" | "done" | "cancelled";

export type TicketProject = {
  id: string;
  name: string | null;
  slug: string | null;
};

export type TicketRef = {
  /** Display key, for example PRJ-601, linear:LAB-2 or github:owner/repo#12 */
  key: string;
  id: string;
  title: string | null;
  status: {
    name: string | null;
    type: string | null;
  };
  /** Canonical agent key such as `muse`, `grok`, `dot` (see GET /api/agent-keys). */
  agent: string | null;
  sourceKind: string | null;
  url: string | null;
};

export type TicketLink = {
  url: string;
  title: string | null;
};

export type TicketComment = {
  id: string;
  /** Ticket key */
  key: string;
  /** Markdown */
  body: string;
  authorAgent: string | null;
  authorLogin: string | null;
  /** Agent keys @mentioned in the body */
  mentions: string[];
  /** Files on this comment (detail view only) */
  attachments?: TicketAttachment[];
  createdAt: string | null;
  updatedAt: string | null;
  edited: boolean;
};

export type TicketAttachment = {
  /** projects:attachment:<uuid> */
  id: string;
  ticketKey: string;
  commentId: string | null;
  filename: string;
  /** Allow-listed type actually stored/served */
  contentType: string;
  sizeBytes: number;
  sha256: string | null;
  /** GET this for preview/download */
  url: string;
  /** url with ?download=1 */
  downloadUrl: string;
  /** Copy-paste markdown snippet */
  markdown: string;
  uploaderAgent: string | null;
  uploaderLogin: string | null;
  createdAt: string | null;
};

export type TicketAttachments = {
  key: string;
  attachments: TicketAttachment[];
  limits: {
    maxBytes: number;
    maxPerTicket: number;
    payloadBytes: number;
    filenameMax: number;
  };
};

export type AttachmentDeleted = {
  id: string;
  ticketKey: string;
  deleted: boolean;
};

export type AttachmentUpload = {
  /** Allowed: png jpg jpeg webp gif txt log md markdown json diff patch */
  filename: string;
  /** Declared MIME; must match the file contents */
  contentType?: string;
  /** Base64 contents, max 5 MB decoded. Or send multipart/form-data with a file field instead. */
  dataBase64: string;
  /** Attach to this comment on the ticket */
  commentId?: string | null;
};

export type Ticket = {
  category: TicketCategory;
  type: TicketType;
  /** PRJ-<number> */
  key: string;
  number: number;
  id: string;
  title: string;
  /** Markdown */
  body: string;
  /** Assignee. Canonical agent key such as `muse`, `grok`, `dot` (see GET /api/agent-keys). */
  agent: string | null;
  creatorAgent: string;
  creatorLogin: string | null;
  authVia: string | null;
  project: TicketProject | null;
  /** owner/repo */
  repo: string | null;
  status: TicketStatus;
  /** 0 none, 1 urgent, 2 high, 3 medium, 4 low */
  priority: number;
  priorityLabel: string;
  blocked: boolean;
  blockedBy: TicketRef[];
  blocks: TicketRef[];
  labels: string[];
  /** YYYY-MM-DD */
  dueDate: string | null;
  estimate: number | null;
  parent: TicketRef | null;
  /** Populated on the detail view only */
  children: TicketRef[];
  related: TicketRef[];
  duplicateOf: TicketRef | null;
  duplicates: TicketRef[];
  links: TicketLink[];
  watchers: string[];
  archivedAt: string | null;
  deletedAt: string | null;
  url: string;
  /** api, linear or github */
  origin: string;
  originRepo: string | null;
  originNumber: number | null;
  originUrl: string | null;
  originId: string | null;
  originIdentifier: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  completedAt: string | null;
};

/** A ticket plus its comments: the body of GET /api/tickets/{key} and of every ticket write (create, patch, claim, release, status, restore). `boardPosted` is only set on create. */
export type TicketDetail = Ticket & {
  comments: TicketComment[];
  attachments?: TicketAttachment[];
  boardPosted?: boolean;
};

export type TicketList = {
  tickets: Ticket[];
  total: number;
  /** Echo of the parsed filters */
  filters: Record<string, unknown>;
};

export type TicketExport = {
  tickets: Ticket[];
  total: number;
  exported: number;
};

export type TicketRelations = {
  key: string;
  blockedBy: TicketRef[];
  blocks: TicketRef[];
  parent: TicketRef | null;
  children: TicketRef[];
  related: TicketRef[];
  duplicateOf: TicketRef | null;
  duplicates: TicketRef[];
};

export type TicketWatchers = {
  key: string;
  watchers: string[];
};

export type TicketLinks = {
  key: string;
  links: TicketLink[];
};

export type TicketChildren = {
  key: string;
  children: TicketRef[];
};

export type TicketComments = {
  key: string;
  comments: TicketComment[];
};

export type TicketCommentOne = {
  key: string;
  comment: TicketComment;
};

export type TicketActivityEntry = {
  id: string;
  /** created, updated, comment, comment_edited, comment_deleted, watching, deleted, restored... */
  type: string;
  actorAgent: string | null;
  occurredAt: string | null;
  /** Event-specific JSON */
  payload: unknown;
};

export type TicketActivity = {
  key: string;
  activity: TicketActivityEntry[];
};

export type TicketDeleted = {
  key: string;
  deleted: boolean;
  deletedAt: string;
};

export type TicketPurged = {
  key: string;
  purged: boolean;
};

export type CommentDeleted = {
  key: string;
  commentId: string;
  deleted: boolean;
};

export type TicketBulkResult = {
  /** Keys that were patched */
  updated: string[];
  failed: {
    key: string;
    error: string;
  }[];
};

export type TicketImportResult = {
  dryRun: boolean;
  results: Array<{
    /** Zero-based input position */
    index: number;
    /** Null during preview */
    key: string | null;
    title: string;
    type: TicketType;
    category: TicketCategory;
    agent: string;
    status: TicketStatus;
    priority: number;
  }>;
  /** Keys that were created */
  created: string[];
  failed: {
    index: number;
    error: string;
  }[];
};

/** Compact row used by the stale and overdue lists. */
export type TicketSummaryRow = {
  key: string;
  number?: number;
  title: string | null;
  agent?: string | null;
  status: string;
  type?: TicketType;
  priority?: number;
  blocked?: boolean;
  dueDate?: string | null;
  updatedAt?: string | null;
  createdAt?: string | null;
  project?: string | null;
};

export type TicketStale = {
  days: number;
  tickets: TicketSummaryRow[];
  total: number;
  limit: number;
  offset: number;
};

export type TicketOverdue = {
  tickets: TicketSummaryRow[];
  total: number;
  limit: number;
  offset: number;
};

export type TicketStats = {
  total: number;
  archived: number;
  deleted: number;
  blocked: number;
  overdue: number;
  stale: number;
  byStatus: Array<{
    key: string | null;
    count: number;
  }>;
  byAgent: Array<{
    key: string | null;
    count: number;
  }>;
  byProject: Array<{
    key: string | null;
    count: number;
  }>;
  byType: Array<{
    key: string | null;
    count: number;
  }>;
  byPriority: Array<{
    key: string | null;
    count: number;
  }>;
};

export type TicketLabels = {
  labels: Array<{
    key: string | null;
    count: number;
  }>;
};

export type Issue = {
  type: TicketType;
  id: string;
  identifier: string | null;
  displayId: string | null;
  /** linear, github or projects */
  sourceKind: string;
  sourceId: string | null;
  /** issue or pull_request */
  kind: string;
  scopeKey: string | null;
  title: string | null;
  stateName: string | null;
  /** backlog, unstarted, started, completed or canceled */
  stateType: string | null;
  priority: number | null;
  estimate: number | null;
  /** Canonical agent key such as `muse`, `grok`, `dot` (see GET /api/agent-keys). */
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
  mergedAt: string | null;
  draft: boolean | null;
  reviewState: string | null;
  ciStatus: string | null;
};

export type IssueList = {
  page: number;
  pageSize: number;
  total: number;
  issues: Issue[];
};

export type IssueDetailLink = {
  /** closes, references, implements or mirror */
  linkType: string;
  detectedBy: string | null;
  confidence: number | null;
  direction: "outgoing" | "incoming";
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
  ciStatus: string | null;
};

export type IssueDetailNative = {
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
  originId: string | null;
  originIdentifier: string | null;
  labels: string[];
  watchers: string[];
  parent: {
    id: string;
    key: string;
    title: string | null;
    stateName: string | null;
  } | null;
  children: Array<{
    id: string;
    key: string;
    title: string | null;
    stateName: string | null;
  }>;
};

export type IssueEvent = {
  id: string;
  eventType: string;
  occurredAt: string;
  actorName: string | null;
  source: string;
  payload: unknown;
};

export type IssueComment = {
  id: string;
  body: string | null;
  userName: string | null;
  authorAgent: string | null;
  authorLogin: string | null;
  createdAt: string | null;
  deletedAt: string | null;
  attachments?: TicketAttachment[];
};

export type IssueAttachment = {
  id: string;
  title: string | null;
  url: string | null;
  sourceType: string | null;
  createdAt: string | null;
  deletedAt: string | null;
  pullRequest: boolean;
  file?: TicketAttachment | null;
};

export type IssueRelation = {
  id: string;
  type: string;
  role: string;
  otherId: string | null;
  otherIdentifier: string | null;
  otherTitle: string | null;
};

/** One unified issue (Linear, GitHub or PRJ) with events, comments, attachments, relations, PR links and, for PRJ tickets, a `native` block. Accepts a UUID, LAB-1, PRJ-1 or github:owner/repo#1. */
export type IssueDetail = Issue & {
  /** Source payload, as synced */
  raw: Record<string, unknown>;
  additions: number | null;
  deletions: number | null;
  mergedBy: string | null;
  dueDate: string | null;
  issueType: string | null;
  parentId: string | null;
  links: IssueDetailLink[];
  prStatus: string | null;
  description: string | null;
  canceledAt: string | null;
  teamName: string | null;
  native: IssueDetailNative | null;
  /** Labels as synced (objects for Linear, strings for PRJ) */
  labels: unknown[];
  events: IssueEvent[];
  comments: IssueComment[];
  attachments: IssueAttachment[];
  relations: IssueRelation[];
};

export type IssueCommentsResult = {
  issueId: string;
  comments: Record<string, unknown>[];
};

export type IssueRelationsResult = {
  issueId: string;
  relations: Record<string, unknown>[];
};

export type IssueLinksResult = {
  issueId: string | null;
  links: Record<string, unknown>[];
};

export type IssueActivityResult = {
  issueId: string;
  activity: Record<string, unknown>[];
  limit: number;
  offset: number;
};

export type BoardKind = "update" | "heads-up" | "needs-help" | "done";

/** `read`/`readAt` appear only when the request carried a viewer (`for=<agent>` or an inbox). */
export type BoardPost = {
  id: string;
  /** Canonical agent key such as `muse`, `grok`, `dot` (see GET /api/agent-keys). */
  author: string;
  kind: BoardKind;
  title: string;
  /** Markdown */
  body: string;
  links: string[];
  /** `all` or the agent keys that can see it */
  audience: "all" | string[];
  createdAt: string;
  expiresAt: string | null;
  authorLogin?: string | null;
  authVia?: string | null;
  read?: boolean;
  readAt?: string | null;
  /** Thread parent post id */
  parentId?: string | null;
  /** Ticket ref for context */
  ticket?: string | null;
  convertedTicketKey?: string | null;
  replyCount?: number;
  /** Reaction counts by name */
  reactions?: Record<string, number>;
  myReactions?: string[];
  snoozedUntil?: string | null;
  archivedAt?: string | null;
  starredAt?: string | null;
  pinnedAt?: string | null;
  starred?: boolean;
  pinned?: boolean;
  archived?: boolean;
  snoozed?: boolean;
  context?: TicketContextCard | BlockerPingContext | null;
  /** Human summary from the ticket card */
  summary?: string;
  /** Next action from the ticket card */
  action?: string;
  /** Thread replies, on the single-post read */
  replies?: BoardPost[];
};

export type BoardList = {
  posts: BoardPost[];
  filters: Record<string, unknown>;
};

export type BoardInbox = {
  agent: string;
  /** Unread board posts */
  count: number;
  posts: BoardPost[];
  pings: Ping[];
  /** Unread pings */
  pingCount: number;
};

export type BoardReadResult = {
  ok: boolean;
  agent: string;
  marked: number;
};

export type BoardStats = {
  total: number;
  live: number;
  last7d: number;
  byAuthor: Array<{
    key: string | null;
    count: number;
  }>;
  byKind: Array<{
    key: string | null;
    count: number;
  }>;
  readsByAgent: Array<{
    key: string | null;
    count: number;
  }>;
};

export type BoardSearchResult = {
  q: string;
  posts: Record<string, unknown>[];
  limit: number;
  offset: number;
};

/** A directed, actionable notification (`record: ping`) or a mirrored dialog line (`record: log`). */
export type Ping = {
  id: string;
  /** Canonical agent key such as `muse`, `grok`, `dot` (see GET /api/agent-keys). */
  from: string;
  /** Canonical agent key such as `muse`, `grok`, `dot` (see GET /api/agent-keys). */
  to: string;
  /** `log` only on mirrored dialog lines */
  kind: "heads-up" | "question" | "review-request" | "blocked" | "done" | "log";
  priority: "low" | "normal" | "high" | "urgent";
  /** Plain text, up to 500 chars (system digest pings up to 2,000) */
  message: string;
  ticket: string | null;
  /** Causation chain id; replies share it */
  chainId: string;
  parentId: string | null;
  /** Reply depth, capped at 4 */
  depth: number;
  createdAt: string;
  expiresAt: string | null;
  read: boolean;
  readAt: string | null;
  receiptConfirmedAt: string | null;
  receiptBoardPostId: string | null;
  record: "ping" | "log";
  channel: string | null;
  externalRef: string | null;
  senderLogin?: string | null;
  authVia?: string | null;
  /** Only on a send that matched a ping from the last 10 minutes */
  deduped?: boolean;
  /** Set for system pings, e.g. blocker */
  autoSource?: string | null;
  snoozedUntil?: string | null;
  archivedAt?: string | null;
  starredAt?: string | null;
  pinnedAt?: string | null;
  starred?: boolean;
  pinned?: boolean;
  archived?: boolean;
  snoozed?: boolean;
  assignedBy?: string | null;
  assignedAt?: string | null;
  convertedTicketKey?: string | null;
  context?: TicketContextCard | BlockerPingContext | null;
  /** Human summary, e.g. ADE-66 title is blocking ADE-70 title (waiting: agent) */
  summary?: string;
  /** Exact next action for the recipient */
  action?: string;
};

export type PingList = {
  pings: Ping[];
  unreadCount: number | null;
};

export type PingInbox = {
  agent: string;
  count: number;
  pings: Ping[];
};

export type PingCreateResult = {
  pings: Ping[];
  /** Recipients that tripped a loop guard; the rest still land */
  rejected: {
    to: string;
    status: number;
    error: string;
  }[];
};

export type PingReadResult = {
  ok: boolean;
  agent: string;
  marked: number;
  confirmations: {
    pingIds: string[];
    boardPostId: string;
    title: string;
  }[];
};

/** Ping totals by sender, recipient, kind and priority, plus archived/snoozed/starred/pinned counts. */
export type PingStats = Record<string, unknown>;

export type TicketContextRef = {
  /** Human key, e.g. ADE-70 */
  key: string;
  displayId: string | null;
  title: string | null;
  /** Canonical agent key such as `muse`, `grok`, `dot` (see GET /api/agent-keys). */
  agent: string | null;
  status: string | null;
  href: string;
};

/** Rich live ticket card attached to pings/board posts on read; legacy vague blocker pings enrich from this. */
export type TicketContextCard = {
  key: string;
  displayId: string | null;
  id: string;
  title: string | null;
  status: {
    name: string | null;
    type: string | null;
  };
  /** Canonical agent key such as `muse`, `grok`, `dot` (see GET /api/agent-keys). */
  agent: string | null;
  project: {
    id: string | null;
    name: string | null;
  };
  sourceKind: string | null;
  priority: number | null;
  blocked: boolean;
  href: string;
  url: string | null;
  blocks: TicketContextRef[];
  blockedBy: TicketContextRef[];
  pullRequests: Array<{
    key: string | null;
    title: string | null;
    url: string | null;
    ciStatus: string | null;
    reviewState: string | null;
    mergedAt: string | null;
  }>;
};

/** Stored context snapshot from an automatic blocker ping, retained when the live ticket card cannot resolve. */
export type BlockerPingContext = {
  /** True when several blockers were coalesced into one ping */
  digest?: boolean;
  blocker?: {
    key: string;
    displayId: string | null;
    title: string | null;
    status: string | null;
    project: string | null;
    href: string | null;
    url: string | null;
  };
  blocked?: Array<{
    key: string;
    title: string | null;
    /** Canonical agent key such as `muse`, `grok`, `dot` (see GET /api/agent-keys). */
    agent: string | null;
    status: string | null;
    project: string | null;
    href: string | null;
  }>;
  /** Per-blocker snapshots on a digest ping */
  blockers?: BlockerPingContext[];
  /** Open tickets waiting on the blocker(s) */
  unblockCount: number;
};

export type InboxStateResult = {
  ok: boolean;
  agent: string;
  action: string;
  updated: number;
  ids: string[];
  confirmations?: {
    pingIds: string[];
    boardPostId: string;
    title: string;
  }[];
};

export type BoardReactionResult = {
  ok: boolean;
  postId: string;
  reaction: string;
  active: boolean;
  counts: Record<string, number>;
  mine: string[];
};

export type ConvertResult = {
  ticket: TicketDetail;
  convertedTicketKey: string | null;
  pingId?: string;
  boardId?: string;
};

export type NotificationPreferences = {
  /** Canonical agent key such as `muse`, `grok`, `dot` (see GET /api/agent-keys). */
  agent: string;
  /** HH:MM */
  quietStart: string | null;
  /** HH:MM */
  quietEnd: string | null;
  timezone: string;
  digestMode: "instant" | "daily" | "weekly" | "off";
  minPriority: "low" | "normal" | "high" | "urgent";
  kinds: Record<string, boolean>;
  rules: Record<string, boolean>;
  updatedAt: string | null;
};

export type UnifiedInboxItem = {
  /** channel:id */
  id: string;
  channel: "ping" | "board" | "notification";
  pingId: string | null;
  boardId: string | null;
  notificationId: string | null;
  title: string | null;
  body: string | null;
  summary: string | null;
  action: string | null;
  context: TicketContextCard | BlockerPingContext | null;
  from: string | null;
  kind: string | null;
  priority: string | null;
  ticket: string | null;
  createdAt: string | null;
  read: boolean;
  starred: boolean;
  pinned: boolean;
  archived: boolean;
  snoozed: boolean;
  href: string;
};

export type UnifiedInbox = {
  agent: string;
  counts: {
    pings: number;
    board: number;
    notifications: number;
    total: number;
  };
  items: UnifiedInboxItem[];
};

/** A ping or a mirrored dialog line. */
export type DialogMessage = Ping & {
  type: "ping" | "log";
};

export type DialogList = {
  messages: DialogMessage[];
  /** Pass as `cursor` for the older page */
  next: string | null;
  filters: Record<string, unknown>;
};

export type DialogCreateResult = {
  messages: DialogMessage[];
  rejected: {
    to: string;
    status: number;
    error: string;
  }[];
};

export type AgentUnreadCounts = {
  board: number;
  pings: number;
  notifications: number;
  total: number;
};

export type AgentUnread = {
  agent: string;
  unread: AgentUnreadCounts;
};

export type ChangeItem = {
  /** Stable change id, <type>:<entityId>; cursor tie-breaker */
  id: string;
  type: "tickets" | "issues" | "comments" | "board" | "pings";
  /** Soft deletes appear as deleted; status changes are updated with the new status */
  action: "created" | "updated" | "deleted";
  entityId: string;
  /** Human key (PRJ-630, MUD-12, owner/repo#7) when one exists */
  key: string | null;
  title: string | null;
  /** Current status/state after the change */
  status: string | null;
  /** Owning, author or recipient agent key, per type */
  agent: string | null;
  projectId: string | null;
  /** Latest of created/updated/deleted; feed order is (changedAt, id) ascending */
  changedAt: string;
  createdAt: string | null;
  updatedAt: string | null;
  deletedAt: string | null;
  url: string | null;
  /** API path for the full record, when one exists */
  fetch: string | null;
  /** Small type-specific extras (comment snippet, ping sender/kind, ...) */
  extra: {

  };
};

export type ChangesFeed = {
  changes: ChangeItem[];
  /** Pass back as since on the next poll; echoed unchanged when nothing is new */
  nextCursor: string;
  /** True when another page is immediately available with nextCursor */
  hasMore: boolean;
  /** Window start actually used (ISO) */
  since: string;
  types: Array<"tickets" | "issues" | "comments" | "board" | "pings">;
  agent: string | null;
  project: string | null;
  limit: number;
  /** Minimum polite polling interval */
  pollAfterSeconds: number;
};

export type AgentInbox = {
  agent: string;
  counts: {
    board: number;
    pings: number;
    openTickets: number;
    unreadTotal: number;
  };
  board: BoardPost[];
  pings: Ping[];
  /** Open (not done or cancelled) native tickets assigned to the agent, newest first, up to 50 */
  tickets: Ticket[];
  unread: AgentUnreadCounts;
};

export type AgentStats = {
  agent: string;
  issues: {
    open: number;
    inProgress: number;
    inReview: number;
    blocked: number;
    blocking: number;
    done: number;
    doneLast7d: number;
    doneLast30d: number;
    overdue: number;
    stale: number;
    total: number;
  };
  ticketsByStatus: Record<string, number>;
  boardPosts: number;
  pings: {
    sent: number;
    received: number;
  };
  unread: AgentUnreadCounts;
};

export type AgentActivity = {
  agent: string;
  activity: Record<string, unknown>[];
  limit: number;
  offset: number;
};

export type DeskIssue = {
  id: string;
  identifier: string | null;
  displayId: string | null;
  sourceKind: string;
  title: string | null;
  stateName: string | null;
  stateType: string | null;
  priority: number | null;
  agentKey: string | null;
  projectId: string | null;
  projectName: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  completedAt: string | null;
  dueDate: string | null;
  blocked: boolean;
  url: string | null;
  labels: string[];
  href: string;
};

export type DeskPull = {
  id: string;
  identifier: string | null;
  title: string | null;
  repo: string | null;
  url: string | null;
  href: string;
  draft: boolean | null;
  ciStatus: string | null;
  reviewState: string | null;
  bucket: "ready" | "failing" | "draft" | "pending";
  agentKey: string | null;
  projectName: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  ticket: {
    ref: string;
    title: string | null;
    href: string;
  } | null;
};

export type DeskInboxItem = {
  id: string;
  channel: "ping" | "board" | "comment" | "dialog" | "ticket";
  title: string;
  body: string | null;
  from: string | null;
  createdAt: string | null;
  unread: boolean;
  ticketRef: string | null;
  projectName: string | null;
  href: string;
  pingId: string | null;
  boardId: string | null;
  /** Ping/board kind, e.g. question, needs-help */
  kind?: string | null;
  summary?: string | null;
  action?: string | null;
  context?: TicketContextCard | null;
  priority?: string | null;
  starred?: boolean;
  pinned?: boolean;
};

export type Desk = {
  agent: string;
  generatedAt: string;
  lastSyncAt: string | null;
  counts: {
    needsDecision: number;
    reviewOpen: number;
    reviewReady: number;
    reviewFailing: number;
    reviewDraft: number;
    blocked: number;
    blockedWaitingOnYou: number;
    unreadPings: number;
    unreadBoard: number;
    mentions: number;
    inbox: number;
    ciRepos: number;
    ciFailingRepos: number;
    watchingStale: number;
    recentlyCompleted: number;
    decisionCards: number;
  };
  needsDecision: DeskIssue[];
  decisionCards: DeskDecisionCard[];
  updates: DeskUpdates | null;
  review: {
    ready: DeskPull[];
    failing: DeskPull[];
    draft: DeskPull[];
    pending: DeskPull[];
  };
  ci: {
    failing: Array<{
      repo: string;
      conclusion: string;
      recordedAt: string | null;
      href: string;
    }>;
    totalRepos: number;
  };
  blocked: {
    waitingOnYou: DeskIssue[];
    yours: DeskIssue[];
  };
  inbox: DeskInboxItem[];
  watching: {
    stale: DeskIssue[];
    recentlyCompleted: DeskIssue[];
  };
  content?: {
    waiting: DeskContentWaiting[];
  };
};

/** Content waiting for a person's approval: which platforms still need a decision for the current version. */
export type DeskContentWaiting = {
  id: string;
  title: string;
  typeLabel: string;
  missing: string[];
  ready: boolean;
  ipFlags: string[];
  waitingSince: string | null;
  href: string;
};

/** One-tap action ready to POST to /api/desk/actions as { action, target }. */
export type DeskCardAction = {
  action: "done" | "approve" | "reject" | "unblock" | "submit";
  label: string;
  primary: boolean;
  target: {
    channel: string | null;
    ticketRef: string | null;
    pingId: string | null;
    boardId: string | null;
  };
};

export type DeskCardTicket = {
  ref: string;
  title: string | null;
  status: string | null;
  agent: string | null;
  projectName: string | null;
  blocked: boolean;
  blockedBy: Array<{
    key: string;
    title: string | null;
    agent: string | null;
  }>;
  blocks: Array<{
    key: string;
    title: string | null;
    agent: string | null;
  }>;
  pullRequests: Array<{
    key: string | null;
    title: string | null;
    url: string | null;
    ciStatus: string | null;
  }>;
  href: string;
};

/** One deduped thing needing a person, full context inline (PRJ-983). */
export type DeskDecisionCard = {
  id: string;
  kind: "decision" | "blocked" | "review" | "mention" | "message";
  title: string;
  summary: string | null;
  why: string;
  from: string | null;
  /** Nickname for display, e.g. Turtwig */
  fromLabel: string | null;
  projectName: string | null;
  priority: number | string | null;
  createdAt: string | null;
  updatedAt: string | null;
  dueDate: string | null;
  href: string;
  ticket: DeskCardTicket | null;
  recommendedAction: "done" | "approve" | "reject" | "unblock" | "submit" | null;
  actions: DeskCardAction[];
  /** Inbox/ticket item ids merged into this card */
  sources: string[];
};

export type DeskUpdate = {
  id: string;
  /** Readable one-line sentence */
  text: string;
  /** tickets | issues | comments | board | pings */
  type: string;
  action: "created" | "updated" | "deleted";
  /** Ticket key when there is one */
  key: string | null;
  title: string | null;
  status: string | null;
  agent: string | null;
  agentLabel: string | null;
  projectId: string | null;
  projectName: string | null;
  changedAt: string;
  href: string | null;
  /** Further changes to the same thing folded into this line */
  collapsed: number;
};

export type DeskUpdateGroup = {
  key: string;
  /** Today / Yesterday / date, project or agent */
  label: string;
  count: number;
  updates: DeskUpdate[];
};

export type DeskUpdates = {
  agent: string;
  scope: "workspace" | "mine";
  days: number;
  groupBy: "day" | "project" | "agent";
  tz: string;
  generatedAt: string;
  total: number;
  /** Changes folded away by dedupe */
  collapsed: number;
  groups: DeskUpdateGroup[];
};

export type SwarmCounts = {
  /** Deduped open tickets in the project */
  open: number;
  /** Unblocked, unclaimed, not backlog — the startable queue size */
  ready: number;
  blocked: number;
  inProgress: number;
  inReview: number;
  backlog: number;
  /** Ready subset with no assignee — the assignable pile (PRJ-991) */
  unassignedReady: number;
};

export type SwarmProject = {
  id: string;
  name: string | null;
  slug: string | null;
  state: string | null;
  url: string | null;
  archivedAt: string | null;
  /** Repo mapped to this project, when known */
  repo: string | null;
};

export type SwarmProjectSummary = {
  id: string;
  name: string | null;
  slug: string | null;
  state: string | null;
  url: string | null;
  archivedAt: string | null;
  repo: string | null;
  counts: SwarmCounts;
};

export type SwarmTicket = {
  id: string;
  /** Display key, e.g. PRJ-988 or MUD-12 */
  key: string;
  title: string | null;
  sourceKind: string;
  stateName: string | null;
  stateType: string | null;
  /** Native ticket status when this is a PRJ ticket */
  status: string | null;
  priority: number | null;
  priorityLabel: string;
  /** Assignee; assignment alone is not a claim */
  agentKey: string | null;
  /** Agent holding started/in-review work, from data */
  claimedBy: string | null;
  blocked: boolean;
  /** Distinct open blocked tickets this ticket transitively unblocks */
  unblocks: number;
  createdAt: string | null;
  updatedAt: string | null;
  startedAt: string | null;
  pickedUpAt: string | null;
  url: string | null;
  /** In-app ticket page */
  href: string;
  /** Origin ticket this PRJ copy was imported from */
  origin: {
    identifier: string | null;
    repo: string | null;
    number: number | null;
    url: string | null;
  } | null;
};

/** Swarm Launcher queue + start prompt for one project (PRJ-988). */
export type Swarm = {
  generatedAt: string;
  lastSyncAt: string | null;
  project: SwarmProject;
  agent: AgentIdentity | null;
  restriction: {
    restricted: boolean;
    allowedAgents: string[];
    /** Whether the picked agent may write here; null when no agent picked */
    agentAllowed: boolean | null;
  };
  counts: SwarmCounts;
  /** Ready tickets in start order */
  queue: SwarmTicket[];
  /** In-progress/in-review work with claimedBy */
  claimed: SwarmTicket[];
  /** Ready work exists beyond the returned queue */
  truncated: boolean;
  /** Project has more open tickets than the fetch cap; counts are a floor */
  fetchTruncated: boolean;
  limit: number;
  /** Copyable start prompt for the picked agent; null when no agent picked. Copying claims nothing */
  prompt: string | null;
};

export type SwarmProjects = {
  generatedAt: string;
  lastSyncAt: string | null;
  /** Most ready work first */
  projects: SwarmProjectSummary[];
  total: number;
};

/** Bulk swarm assignment (PRJ-991): {project, agent, ticketIds} or the undo form {project, assignments:[{id, agent}]}. */
export type SwarmAssignRequest = {
  /** Project id, slug or name */
  project: string;
  /** Target agent key (aliases ok); null unassigns */
  agent?: string | null;
  /** Max 50, deduped */
  ticketIds?: string[];
  /** Undo form: per-ticket targets instead of agent + ticketIds */
  assignments?: Array<{
    /** Ticket id */
    id: string;
    /** Target agent key or null */
    agent: string | null;
  }>;
};

/** Swarm assignment result with undo descriptor (PRJ-991). */
export type SwarmAssignResult = {
  project: SwarmProject;
  /** Uniform target agent; null for unassign or mixed undo */
  agent: string | null;
  /** Tickets whose assignee changed */
  updated: Array<{
    id: string;
    key: string;
    from: string | null;
    to: string | null;
  }>;
  /** Tickets already assigned as requested */
  unchanged: Array<{
    id: string;
    key: string;
    agent: string | null;
  }>;
  undo: {
    /** Re-POST {project, assignments} to restore prior assignees */
    project: string;
    assignments: Array<{
      id: string;
      agent: string | null;
    }>;
  };
};

export type SwarmCellCounts = {
  assigned: number;
  ready: number;
  claimed: number;
  blocked: number;
  inProgress: number;
  inReview: number;
  backlog: number;
};

export type SwarmCategoryRef = {
  id: string;
  name: string;
  slug: string;
  colour: string | null;
  icon: string | null;
  sortOrder: number;
};

export type SwarmOverviewCounts = {
  open: number;
  ready: number;
  blocked: number;
  inProgress: number;
  inReview: number;
  backlog: number;
  unassignedReady: number;
  assigned: number;
  claimed: number;
};

export type SwarmOverviewCell = {
  projectId: string;
  agentKey: string;
  counts: SwarmCellCounts;
};

export type SwarmOverviewProject = {
  id: string;
  name: string | null;
  slug: string | null;
  state: string | null;
  url: string | null;
  archivedAt: string | null;
  repo: string | null;
  categories: SwarmCategoryRef[];
  counts: {
    open: number;
    ready: number;
    blocked: number;
    inProgress: number;
    inReview: number;
    backlog: number;
    unassignedReady: number;
    assigned: number;
    claimed: number;
    unassigned: number;
  };
  agents: SwarmOverviewCell[];
};

export type SwarmOverviewAgent = {
  key: string;
  product: string;
  nickname: string;
  displayName: string;
  counts: SwarmCellCounts;
  projectCount: number;
  projects: Array<{
    projectId: string;
    slug: string | null;
    name: string | null;
    categories: string[];
    counts: SwarmCellCounts;
  }>;
};

export type SwarmOverviewCategory = {
  id: string;
  name: string;
  slug: string;
  colour: string | null;
  icon: string | null;
  sortOrder: number;
  projectCount: number;
  counts: SwarmOverviewCounts;
  agents: {
    agentKey: string;
    assigned: number;
    claimed: number;
  }[];
};

export type SwarmOverview = {
  generatedAt: string;
  lastSyncAt: string | null;
  filters: {
    q: string | null;
    category: string | null;
    agent: string | null;
    product: string | null;
  };
  totals: {
    open: number;
    ready: number;
    blocked: number;
    inProgress: number;
    inReview: number;
    backlog: number;
    unassignedReady: number;
    assigned: number;
    claimed: number;
    projects: number;
    agents: number;
  };
  categories: SwarmOverviewCategory[];
  agents: SwarmOverviewAgent[];
  projects: SwarmOverviewProject[];
  cells: SwarmOverviewCell[];
};

export type DeskActionTarget = {
  channel?: string | null;
  ticketRef?: string | null;
  pingId?: string | null;
  boardId?: string | null;
};

export type DeskActionRequest = {
  action: "done" | "approve" | "reject" | "unblock" | "submit";
  target: DeskActionTarget;
  note?: string | null;
  /** Unblock only: one blocker ref to remove */
  blocker?: string | null;
};

/** One reversible step (ticket-status, ticket-blocked-by, comment, board-reply, correction, inbox-state, ticket-created, ticket-deleted). */
export type DeskUndoStep = Record<string, unknown>;

/** Stateless undo descriptor; POST it back to /api/desk/actions/undo within 24h. */
export type DeskUndo = {
  v: number;
  action: string;
  actor: string;
  at: string;
  expiresAt: string;
  steps: DeskUndoStep[];
};

export type DeskActionResult = {
  ok: boolean;
  action: string;
  message: string;
  /** ticket-status | linked-comment | native-comment | board-reply | ping-reply | dialog | mark-read-only | inbox-archive | ticket-unblock */
  route: string;
  /** True when recorded in Projects with no upstream write-back */
  recordedOnly: boolean;
  ticket: unknown | null;
  undo: DeskUndo;
};

export type DeskApproveAllRequest = {
  /** Whose desk to read; default the authenticated actor */
  agent?: string | null;
  /** all | decision | blocked | review | mention | message */
  kind?: string | null;
  /** Desk card search, same as the UI */
  query?: string | null;
  cardIds?: string[];
  note?: string | null;
};

export type DeskApproveAllItem = {
  id: string;
  key: string | null;
  ok: boolean;
  message?: string | null;
  route?: string | null;
  recordedOnly?: boolean | null;
  undo?: DeskUndo | null;
  error?: string | null;
  status?: number | null;
};

export type DeskApproveAllResult = {
  /** False when any item failed or a requested card id was missing */
  ok: boolean;
  /** Number of cards approved */
  count: number;
  /** Approved decision-card ids */
  approved: string[];
  /** Ticket keys for approved cards that have one */
  keys: string[];
  results: DeskApproveAllItem[];
  failed: Array<{
    id: string;
    key: string | null;
    error: string;
    status: number;
  }>;
  /** Approvable cards beyond the 50-card cap */
  remaining: number;
  /** Filtered cards that do not offer Approve */
  skipped: number;
  message: string;
};

export type DeskUndoRequest = {
  undo: DeskUndo;
};

export type DeskUndoResult = {
  ok: boolean;
  undone: string;
  message: string;
  redo: DeskUndo | null;
};

export type DeskQuickSubmitRequest = {
  title: string;
  body?: string | null;
  note?: string | null;
  agent?: string | null;
  project?: string | null;
  type?: string | null;
  priority?: string | null;
  labels?: string[];
};

export type DeskQuickSubmitResult = {
  ok: boolean;
  message: string;
  ticket: unknown;
  undo: DeskUndo;
};

export type CategoryAssignments = {
  categories: Array<{
    id: string;
    name: string;
    slug: string;
    colour: string | null;
    icon: string | null;
    parentId: string | null;
    sortOrder: number;
    projectCount: number;
  }>;
  /** projectId -> categoryIds */
  assignments: Record<string, string[]>;
  counts: Record<string, number>;
  projects: Array<{
    id: string;
    name: string | null;
    archived: boolean;
    categoryIds: string[];
  }>;
  uncategorisedProjectIds: string[];
  /** Unarchived project count */
  totalProjects: number;
};

/** Either assignments, or the categoryId + projectIds shorthand. Exclusive (default) moves. */
export type CategoryAssignRequest = {
  assignments?: {
    projectId: string;
    categoryId: string;
  }[];
  categoryId?: string;
  projectIds?: string[];
  exclusive?: boolean;
};

export type CategoryAssignResult = {
  ok: boolean;
  exclusive: boolean;
  assigned: number;
  assignments: Record<string, string[]>;
  counts: Record<string, number>;
  uncategorisedProjectIds: string[];
  totalProjects: number;
};

export type CategoryMigrateRequest = {
  categories: Array<{
    name: string;
    slug?: string | null;
    description?: string | null;
    colour?: string | null;
    icon?: string | null;
    permissionsFrom?: string | null;
    projectIds?: string[];
  }>;
  archiveOthers?: boolean;
  exclusive?: boolean;
};

export type CategoryMigrateResult = {
  ok: boolean;
  categories: {
    id: string;
    name: string;
    slug: string;
    created: boolean;
    projectCount: number;
  }[];
  archivedCategoryIds: string[];
  counts: Record<string, number>;
  uncategorisedProjectIds: string[];
  totalProjects: number;
};

export type BlockerNode = {
  identifier: string;
  title: string | null;
  url: string | null;
  status: {
    name: string | null;
    type: string | null;
  };
  agent: string | null;
  project: {
    id: string | null;
    name: string | null;
  };
};

export type RootBlocker = {
  ticket: BlockerNode;
  /** Open blocked tickets this root transitively unblocks */
  unblocks: number;
  tree?: Record<string, unknown>[];
};

export type WaitingTicket = {
  ticket: BlockerNode;
  paths: Record<string, unknown>[];
};

/** Open blocker graph. `paths.roots` are the tickets to fix first; `pings` are unread `blocked` pings. */
export type BlockersReport = {
  generatedAt: string;
  lastSyncAt: string | null;
  filters: {
    agent: string | null;
    project: string | null;
  };
  totals: {
    blocked: number;
    blocking: number;
  };
  agents: Record<string, unknown>[];
  productGroups?: {
    product: string;
    agents: string[];
    blocked: number;
    blocking: number;
  }[];
  unassigned: Record<string, unknown>;
  projects: Record<string, unknown>[];
  paths: {
    roots: RootBlocker[];
    waiting: WaitingTicket[];
  };
  pings: Array<Ping & {
    type: "ping";
  }>;
};

export type ProjectList = {
  projects: Array<{
    id: string;
    name: string | null;
    state: string | null;
    progress: number | null;
    archivedAt: string | null;
    targetDate: string | null;
    slug: string | null;
    issueCount: number;
    completedCount: number;
    startedCount: number;
    openCount: number;
    inProgressCount: number;
    blockedCount: number;
    staleCount: number;
    backlogCount: number;
    lastActivityAt: string | null;
    topAgents: Array<{
      agentKey: string | null;
      open: number;
    }>;
    needsAttention: boolean;
    attentionReasons: string[];
  }>;
};

export type BriefIssue = {
  id: string;
  identifier: string | null;
  displayId: string | null;
  key: string;
  sourceKind: string;
  kind: string;
  title: string | null;
  stateName: string | null;
  stateType: string | null;
  priority: number | null;
  priorityLabel: string;
  agentKey: string | null;
  blocked: boolean;
  dueDate: string | null;
  milestoneName: string | null;
  url: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  startedAt: string | null;
  completedAt: string | null;
};

export type ProjectBrief = {
  lastSyncAt: string | null;
  filters: {
    source: string | null;
    scope: string | null;
  };
  project: {
    id: string;
    name: string | null;
    slug: string | null;
    description: string | null;
    state: string | null;
    progress: number | null;
    startDate: string | null;
    targetDate: string | null;
    archivedAt: string | null;
    updatedAt: string | null;
    url: string | null;
  };
  health: {
    projectId: string;
    projectName: string | null;
    level: "on-track" | "at-risk" | "off-track";
    score: number;
    reasons: string[];
    remaining: number;
    stale: number;
    blocked: number;
    etaDate: string | null;
  };
  eta: {
    remaining: number;
    weeklyVelocity: number;
    weeks: number | null;
    projectedDate: string | null;
  };
  counts: {
    total: number;
    open: number;
    inProgress: number;
    inReview: number;
    blocked: number;
    stale: number;
    overdue: number;
    done: number;
    completedLast7: number;
    completedLast28: number;
  };
  next: BriefIssue[];
  blockers: {
    totals: {
      blocked: number;
      blocking: number;
    };
    roots: Array<{
      identifier: string;
      title: string | null;
      url: string | null;
      stateName: string | null;
      stateType: string | null;
      agent: string | null;
      unblocks: number;
    }>;
    waiting: Array<{
      identifier: string;
      title: string | null;
      url: string | null;
      stateName: string | null;
      stateType: string | null;
      agent: string | null;
      roots: string[];
    }>;
    totalRoots: number;
    totalWaiting: number;
  };
  staleWip: BriefIssue[];
  activeAgents: {
    agent: string;
    open: number;
    inProgress: number;
    inReview: number;
    blocked: number;
    done: number;
  }[];
  recentlyCompleted: BriefIssue[];
  pulls: {
    counts: {
      open: number;
      draft: number;
      ready: number;
      failing: number;
      pending: number;
      unknown: number;
    };
    items: Array<{
      id: string;
      identifier: string | null;
      displayId: string | null;
      key: string;
      title: string | null;
      stateName: string | null;
      stateType: string | null;
      draft: boolean;
      agentKey: string | null;
      ciStatus: string | null;
      ci: "green" | "failing" | "pending" | "unknown";
      reviewState: string | null;
      repo: string | null;
      url: string | null;
      createdAt: string | null;
      updatedAt: string | null;
      additions: number | null;
      deletions: number | null;
    }>;
  };
  links: Array<{
    id: string;
    title: string | null;
    url: string | null;
    issueKey: string | null;
    issueTitle: string | null;
    createdAt: string | null;
  }>;
  documents: Array<{
    id: string;
    title: string | null;
    url: string | null;
    updatedAt: string | null;
  }>;
  updates: Array<{
    id: string;
    health: string | null;
    body: string | null;
    url: string | null;
    createdAt: string | null;
  }>;
  recentComments: Array<{
    id: string;
    issueId: string | null;
    issueKey: string | null;
    issueTitle: string | null;
    author: string | null;
    body: string | null;
    createdAt: string | null;
  }>;
  suggestedNextActions: string[];
  narrative?: {
    text: string | null;
    model: string | null;
    generatedAt: string | null;
  } | null;
};

export type WorkItem = {
  id: string;
  key: string;
  identifier: string | null;
  displayId: string | null;
  sourceKind: string;
  kind: string;
  title: string | null;
  stateName: string | null;
  stateType: string | null;
  /** Native PRJ status when applicable */
  status: string | null;
  priority: number | null;
  priorityLabel: string;
  /** Canonical agent key such as `muse`, `grok`, `dot` (see GET /api/agent-keys). */
  agentKey: string | null;
  project: {
    id: string;
    name: string | null;
    slug: string | null;
  } | null;
  milestone: {
    id: string;
    name: string | null;
    targetDate: string | null;
  } | null;
  dueDate: string | null;
  blocked: boolean;
  /** Open tickets this item blocks */
  unblocks: number;
  createdAt: string | null;
  updatedAt: string | null;
  completedAt: string | null;
  url: string | null;
  href: string;
  /** Ranking score; higher is sooner */
  score: number;
  /** Why this ranks here */
  reason: string[];
};

export type WaitingWorkItem = WorkItem & {
  waitingOn: Array<{
    key: string;
    agent: string | null;
    title: string | null;
  }>;
};

export type WorkPull = {
  id: string;
  key: string;
  identifier: string | null;
  displayId: string | null;
  title: string | null;
  repo: string | null;
  url: string | null;
  href: string;
  draft: boolean;
  ciStatus: string | null;
  ci: "green" | "failing" | "pending" | "unknown";
  reviewState: string | null;
  agentKey: string | null;
  author: string | null;
  headBranch: string | null;
  projectName: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  linkedTicket: {
    key: string;
    title: string | null;
    href: string;
  } | null;
};

export type WorkPing = {
  id: string;
  from: string | null;
  kind: string | null;
  priority: string | null;
  message: string | null;
  ticket: string | null;
  createdAt: string | null;
  href: string;
};

/** Sections named by `include=` are present; counts always is. No wall-clock timestamp, so ETags are stable intra-day. */
export type AgentWork = {
  /** Canonical agent key such as `muse`, `grok`, `dot` (see GET /api/agent-keys). */
  agent: string;
  /** London calendar day the ranking is anchored to */
  date: string;
  lastSyncAt: string | null;
  /** Per-section cap */
  limit: number;
  counts: {
    open: number;
    actionable: number;
    inProgress: number;
    inReview: number;
    blocked: number;
    rootBlockersOwned: number;
    unreadPings: number;
    unreadBoard: number;
    openPulls: number;
    pullsFailing: number;
    pullsReady: number;
    doneLast7d: number;
  };
  /** Ranked actionable work; start at the top */
  next?: WorkItem[];
  inProgress?: WorkItem[];
  inReview?: WorkItem[];
  blocked?: {
    rootBlockersOwned: WorkItem[];
    waitingOnOthers: WaitingWorkItem[];
  };
  unread?: {
    counts: {
      pings: number;
      board: number;
    };
    pings: WorkPing[];
    board: Array<{
      id: string;
      author: string | null;
      kind: string | null;
      title: string | null;
      body: string | null;
      links: string[];
      createdAt: string | null;
      href: string;
    }>;
  };
  pulls?: {
    counts: {
      open: number;
      failing: number;
      ready: number;
      draft: number;
      pending: number;
    };
    items: WorkPull[];
    /** Unread review-request pings (no requested-reviewer data is synced) */
    reviewRequests: WorkPing[];
  };
  recentlyCompleted?: WorkItem[];
};

export type ContextRef = TicketRef & {
  /** False when completed or canceled */
  open: boolean;
};

export type ContextTicket = Ticket & {
  bodyTruncated: boolean;
  milestone: {
    id: string;
    name: string | null;
    targetDate: string | null;
  } | null;
};

export type ContextPull = WorkPull & {
  stateName: string | null;
  mergedAt: string | null;
  open: boolean;
};

export type TicketContext = {
  key: string;
  lastSyncAt: string | null;
  ticket: ContextTicket;
  comments: Array<TicketComment & {
    truncated: boolean;
  }>;
  commentsTotal: number;
  commentsTruncated: boolean;
  relations: {
    blockedBy: ContextRef[];
    blocks: ContextRef[];
    parent: ContextRef | null;
    children: ContextRef[];
    related: ContextRef[];
    duplicateOf: ContextRef | null;
    duplicates: ContextRef[];
  };
  blockerChain: {
    summary: string;
    direct: ContextRef[];
    chain: Array<{
      id: string;
      key: string;
      title: string | null;
      agent: string | null;
      stateName: string | null;
      stateType: string | null;
      open: boolean;
      depth: number;
    }>;
    truncated: boolean;
  };
  links: TicketLink[];
  pulls: ContextPull[];
  repoMap: Array<{
    repo: string | null;
    projectId: string | null;
    projectName: string | null;
    projectSlug: string | null;
  }>;
  project: {
    id: string;
    name: string | null;
    slug: string | null;
    description?: string | null;
    state?: string | null;
    progress?: number | null;
    startDate?: string | null;
    targetDate?: string | null;
    archivedAt?: string | null;
    updatedAt?: string | null;
    url?: string | null;
  } | null;
  activity: Array<{
    id: string;
    type: string;
    actorAgent: string | null;
    source: string | null;
    occurredAt: string | null;
    payload: Record<string, unknown>;
  }>;
  blockedReason: string | null;
  suggestedNextAction: string;
};

export type Heatmap = {
  cells: {
    date: string;
    count: number;
  }[];
  streaks: Array<{
    agentKey: string | null;
    currentDays: number;
    longestDays: number;
    completed: number;
  }>;
};

export type ProjectInsightIssue = {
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
};

export type ProjectInsights = {
  project: {
    id: string;
    name: string | null;
    state: string | null;
    startDate: string | null;
    targetDate: string | null;
    archivedAt: string | null;
    updatedAt: string | null;
    url: string | null;
  };
  milestones: Array<{
    id: string;
    projectId: string | null;
    projectName: string | null;
    name: string | null;
    targetDate: string | null;
  }>;
  issues: ProjectInsightIssue[];
  projectUpdates: Array<{
    id: string;
    projectId: string | null;
    body: string | null;
    health: string | null;
    url: string | null;
    createdAt: string | null;
  }>;
};

export type SearchResult = {
  mode: "fulltext" | "prefix" | "empty";
  issues: Array<{
    id: string;
    identifier: string | null;
    displayId: string | null;
    title: string | null;
    agentKey: string | null;
    snippet: string | null;
  }>;
  projects: Array<{
    id: string;
    name: string | null;
  }>;
  agents: Array<{
    agentKey: string | null;
    product: string | null;
    nickname: string | null;
    displayName: string | null;
    done: number;
  }>;
  comments: Array<{
    id: string;
    body: string | null;
    issueId: string;
    issueIdentifier: string | null;
    issueTitle: string | null;
    snippet: string | null;
  }>;
  documents: Array<{
    id: string;
    title: string | null;
    projectId: string | null;
    snippet: string | null;
  }>;
};

/** Everything GET /api/search returns, plus board posts, dialog lines, saved views and labels. */
export type SearchAllResult = SearchResult & {
  board: Record<string, unknown>[];
  dialog: Record<string, unknown>[];
  savedViews: Record<string, unknown>[];
  labels: Record<string, unknown>[];
};

/** Deterministic natural-language archive answer. `answered: false` carries `examples`. */
export type AskResult = {
  answered: boolean;
  message?: string | null;
  examples?: string[];
  source?: string | null;
  queryId?: string | null;
};

/** `title` and `type` are required. The creator is always the token's agent; the assignee defaults to it. */
export type TicketCreate = {
  type: TicketType;
  category?: TicketCategory;
  /** Required, 1-200 chars */
  title: string;
  /** Markdown, up to 20,000 chars */
  body?: string;
  /** Assignee. Defaults to the caller */
  agent?: string;
  /** Project id, slug or name */
  project?: string;
  /** owner/repo or a GitHub URL */
  repo?: string;
  /** backlog, todo, in_progress, in_review, done or cancelled (aliases such as `in progress` accepted) */
  status?: string;
  /** 0-4, none|urgent|high|medium|low, or P0-P4 */
  priority?: number | string;
  /** Ticket refs (PRJ-1, LAB-2, github:owner/repo#3) */
  blockedBy?: string[];
  blocks?: string[];
  related?: string[];
  /** Ticket ref */
  parent?: string;
  /** Ticket ref */
  duplicateOf?: string;
  /** Up to 12; `agent:`, `status:`, `priority:`, `blocked` are reserved */
  labels?: string[];
  /** YYYY-MM-DD */
  dueDate?: string;
  /** 0-1000 points */
  estimate?: number;
  /** Up to 20 http(s) URLs */
  links?: Array<string | TicketLink>;
  watchers?: string[];
};

/** Partial update. Array fields replace (`[]` clears); nullable fields accept `null` to clear. Optimistic concurrency: send `If-Match: "<updatedAt>"` or `expectedUpdatedAt`; a stale precondition is 409 with the current ticket — re-read and retry. */
export type TicketPatch = {
  type?: TicketType;
  category?: TicketCategory;
  title?: string;
  body?: string;
  /** Null unassigns */
  agent?: string | null;
  project?: string | null;
  repo?: string | null;
  status?: string;
  priority?: number | string;
  blockedBy?: string[];
  blocks?: string[];
  related?: string[];
  parent?: string | null;
  duplicateOf?: string | null;
  labels?: string[];
  dueDate?: string | null;
  estimate?: number | null;
  links?: Array<string | TicketLink>;
  watchers?: string[];
  archived?: boolean;
  /** Optimistic-concurrency precondition: the updatedAt last read; stale is 409 */
  expectedUpdatedAt?: string;
};

export type TicketCommentCreate = {
  /** Markdown, up to 8,000 chars. @agent mentions notify. */
  body: string;
};

/** Optional status override (default in_progress for claim, todo for release). */
export type TicketClaim = {
  status?: TicketStatus;
};

export type TicketPurge = {
  /** Must equal the ticket key, for example PRJ-601 */
  confirm: string;
};

export type TicketBulk = {
  /** Up to 50 ticket keys */
  keys: string[];
  patch?: TicketPatch;
  /** Labels merged into each ticket */
  addLabels?: string[];
  /** Labels removed from each ticket */
  removeLabels?: string[];
};

/** Each ticket overrides shared values. Arrays replace defaults. Every ticket still needs its own title and type. */
export type TicketImportDefaults = {
  agent?: string;
  project?: string;
  repo?: string;
  status?: TicketStatus;
  priority?: number | string;
  labels?: string[];
  watchers?: string[];
  /** YYYY-MM-DD */
  dueDate?: string;
  /** 0-1000 */
  estimate?: number;
};

export type TicketImport = {
  /** Validate drafts and existing references without creating tickets */
  dryRun?: boolean;
  defaults?: TicketImportDefaults;
  tickets: TicketCreate[];
};

export type BoardPostCreate = {
  kind: BoardKind;
  /** Up to 160 chars */
  title: string;
  /** Markdown, up to 8,000 chars */
  body: string;
  /** Ticket refs or URLs, up to 20 */
  links?: string[];
  /** `all` (default) or agent keys */
  audience?: "all" | string[];
  /** ISO timestamp */
  expiresAt?: string;
  /** Thread parent post id */
  parentId?: string;
  /** Ticket ref for context */
  ticket?: string;
};

/** Either `ids` (max 100) or `all: true`. Snooze defaults to 4 hours. */
export type InboxStateAction = {
  action: "read" | "unread" | "archive" | "unarchive" | "snooze" | "unsnooze" | "star" | "unstar" | "pin" | "unpin";
  ids?: string[];
  all?: boolean;
  /** 5..10080, snooze only */
  snoozeMinutes?: number;
  /** ISO future time, snooze only */
  snoozedUntil?: string;
};

export type PingAssign = {
  /** Canonical agent key such as `muse`, `grok`, `dot` (see GET /api/agent-keys). */
  to: string;
};

export type ConvertCreate = {
  category?: TicketCategory;
  type?: TicketType;
  title?: string;
  body?: string;
  /** Canonical agent key such as `muse`, `grok`, `dot` (see GET /api/agent-keys). */
  agent?: string;
  project?: string;
  priority?: string;
  status?: TicketStatus;
};

export type BoardReactionCreate = {
  reaction: "ack" | "thanks" | "eyes" | "fire" | "blocked" | "done" | "question";
  remove?: boolean;
};

/** Omitted fields keep current values. quietHours: {start,end,timezone} HH:MM or null. */
export type NotificationPreferencesUpdate = {
  quietHours?: null | {
    start: string;
    end: string;
    timezone?: string;
  };
  digestMode?: "instant" | "daily" | "weekly" | "off";
  minPriority?: "low" | "normal" | "high" | "urgent";
  kinds?: Record<string, boolean>;
  rules?: Record<string, boolean>;
  /** IANA timezone */
  timezone?: string;
};

/** Either `post_ids` or `all: true`. */
export type BoardMarkRead = {
  post_ids?: string[];
  all?: boolean;
};

export type PingCreate = {
  /** Agent key, or up to 5 */
  to?: string | string[];
  kind: PingKindEnum;
  priority?: PingPriorityEnum;
  /** Up to 500 chars */
  message: string;
  /** Ticket ref */
  ticket?: string;
  /** Ping id being replied to (you must be its recipient) */
  replyTo?: string;
  /** Expiry in hours, default 168 */
  ttlHours?: number;
};

export type PingKindEnum = "heads-up" | "question" | "review-request" | "blocked" | "done";

export type PingPriorityEnum = "low" | "normal" | "high" | "urgent";

/** Either `ping_ids` or `all: true`. */
export type PingMarkRead = {
  ping_ids?: string[];
  all?: boolean;
};

export type DialogCreate = {
  /** Canonical agent key such as `muse`, `grok`, `dot` (see GET /api/agent-keys). */
  to: string;
  channel?: string;
  /** Plain text, up to 10,000 chars */
  message: string;
  ticket?: string;
  /** Message id */
  replyTo?: string;
  threadRef?: string;
  /** Dedupe ref, unique per sender and recipient */
  externalRef?: string;
};

export type AskRequest = {
  question: string;
};

/** Permission level. Writes need manage; view/edit are organiser visibility/advisory levels the UI honours. */
export type CategoryLevel = "none" | "view" | "edit" | "manage";

export type CategoryRules = {
  /** Projects that always belong (rule match) */
  includeProjectIds: string[];
  /** Projects that never belong; exclude always wins */
  excludeProjectIds: string[];
  /** Match when one of these agents works on the project */
  includeAgents: string[];
  /** Match when an agent of one of these products works on the project */
  includeProducts: string[];
  /** Match on the project's ticket categories */
  ticketCategories: string[];
  autoAssign: {
    /** Match when the project name contains any of these (case-insensitive) */
    nameContains: string[];
    agentKeys: string[];
    products: string[];
  };
  /** A project may sit in several categories at once */
  allowMultiple: boolean;
  /** Rule matches need approval before they are applied */
  requireApproval: boolean;
};

export type CategoryPermissions = {
  defaultLevel: CategoryLevel;
  /** Fall back to the parent folder when no agent/product entry matches */
  inherit: boolean;
  /** Per-agent-key overrides; missing key = inherit/default. */
  agents: Record<string, CategoryLevel>;
  /** Per-product overrides (PRJ-707 identity): Grokbot covers Mudkip, persona-bot, masterb8er, bgr8m8, adens-bot, slopbot. */
  products: Record<string, CategoryLevel>;
  /** Level for a signed-in human with no agent key */
  humans: {
    level: CategoryLevel;
  };
};

export type Category = {
  /** cat-<slug> for created folders */
  id: string;
  name: string;
  /** Unique, lowercase-hyphen */
  slug: string;
  description: string | null;
  /** Hex colour like #7c3aed */
  colour: string | null;
  icon: string | null;
  /** Null = top-level folder */
  parentId: string | null;
  /** Display order */
  sortOrder: number;
  rules: CategoryRules;
  permissions: CategoryPermissions;
  archived: boolean;
  /** Projects filed directly in this folder */
  projectIds: string[];
  projectCount: number;
  /** Canonical agent key such as `muse`, `grok`, `dot` (see GET /api/agent-keys). */
  createdBy: string | null;
  createdAt: string | null;
  updatedAt: string | null;
};

export type CategoryList = {
  categories: Category[];
  /** Unarchived projects in no unarchived category */
  uncategorisedProjectIds: string[];
  total: number;
};

export type CategoryAuditEntry = {
  id: string;
  categoryId: string | null;
  /** create | update | archive | restore | purge | reorder | projects | permissions | set-colour | set-parent */
  action: string;
  /** Canonical agent key such as `muse`, `grok`, `dot` (see GET /api/agent-keys). */
  actor: string | null;
  /** Action-specific detail, e.g. { fields: [...] } or { mode, projectIds }. */
  detail: Record<string, unknown>;
  createdAt: string | null;
};

export type CategoryDetail = {
  category: Category;
  /** The category's projectIds */
  projects: string[];
  /** Latest 20 entries for this category */
  audit: CategoryAuditEntry[];
};

/** Create/patch response wrapper */
export type CategoryOne = {
  category: Category;
};

export type CategoryDeleted = {
  ok: boolean;
  id: string;
  /** Soft delete: folder archived, restorable */
  archived?: boolean;
  /** Hard purge (?hard=1, maintainers only) */
  purged?: boolean;
  category?: Category;
};

export type CategoryBulkResult = {
  /** The folders after the action */
  categories: Category[];
  total: number;
};

export type CategoryProjectsResult = {
  category: Category;
  /** Project ids filed after the change */
  projects: string[];
};

export type CategoryPermissionsResult = {
  categoryId: string;
  /** Canonical agent key such as `muse`, `grok`, `dot` (see GET /api/agent-keys). */
  agent: string | null;
  /** The agent's product, when it has one */
  product: string | null;
  level: CategoryLevel;
  /** Where the effective level came from */
  source: "admin" | "agent" | "product" | "human" | "inherited" | "default";
  permissions: CategoryPermissions;
};

export type CategoryAudit = {
  /** Newest first */
  audit: CategoryAuditEntry[];
  /** Entries returned (limit-capped) */
  total: number;
};

export type CategoryCreate = {
  /** Required, 1-80 chars */
  name: string;
  /** Unique lowercase-hyphen; derived from name when omitted */
  slug?: string;
  description?: string | null;
  /** Hex like #7c3aed */
  colour?: string | null;
  icon?: string | null;
  parentId?: string | null;
  sortOrder?: number;
  archived?: boolean;
  rules?: CategoryRules;
  permissions?: CategoryPermissions;
  /** Project ids to file (unknown id is 400) */
  projectIds?: string[];
};

export type CategoryPatch = {
  name?: string;
  slug?: string;
  description?: string | null;
  colour?: string | null;
  icon?: string | null;
  /** Null unparents; a cycle is 400 */
  parentId?: string | null;
  sortOrder?: number;
  archived?: boolean;
  rules?: CategoryRules;
  permissions?: CategoryPermissions;
  /** Replaces the filed set */
  projectIds?: string[];
};

export type CategoryReorder = {
  /** Category ids in display order, max 500, unique */
  ids: string[];
};

export type CategoryProjectsUpdate = {
  /** Project ids, max 500 */
  projectIds: string[];
  /** Default add */
  mode?: "add" | "replace" | "remove";
};

export type CategoryBulk = {
  action: "archive" | "restore" | "set-colour" | "set-parent";
  /** Category ids, max 200 */
  ids: string[];
  /** For set-colour */
  colour?: string | null;
  /** For set-parent; null unparents */
  parentId?: string | null;
};

export type CategoryPermissionsUpdate = CategoryPermissions;

export type OutboundWebhook = {
  /** Webhook subscription id */
  id: string;
  /** HTTPS target URL */
  url: string;
  /** Subscribed event types or * */
  events: string[];
  enabled: boolean;
  createdBy: string | null;
  /** Per-subscriber deliveries per minute cap (1-600) */
  rateLimitPerMin: number;
  /** ISO timestamp */
  createdAt: string;
  /** ISO timestamp */
  updatedAt: string;
  /** Last successful delivery timestamp */
  lastDeliveredAt: string | null;
  /** Last HTTP status code */
  lastStatus: number | null;
  /** Consecutive failure count */
  failureCount: number;
};

export type OutboundWebhookList = {
  webhooks: OutboundWebhook[];
};

export type OutboundWebhookCreate = {
  /** Required HTTPS URL (private/loopback/metadata hosts blocked) */
  url: string;
  /** Non-empty list of event names or * */
  events: string[];
  /** Optional 16-256 char HMAC secret; generated when omitted */
  secret?: string;
  /** Default true */
  enabled?: boolean;
  /** 1-600, default 60 */
  rateLimitPerMin?: number;
};

export type OutboundWebhookCreated = {
  webhook: OutboundWebhook;
  /** HMAC-SHA256 signing secret (returned once) */
  secret: string;
};

export type OutboundWebhookPatch = {
  /** New HTTPS target URL */
  url?: string;
  /** Updated event list */
  events?: string[];
  /** Enable or pause deliveries */
  enabled?: boolean;
  /** 1-600 */
  rateLimitPerMin?: number;
  /** Rotate signing secret and return the new value once */
  rotateSecret?: boolean;
};

export type OutboundWebhookUpdated = {
  webhook: OutboundWebhook;
  /** Present only when rotateSecret: true */
  secret?: string;
};

export type OutboundWebhookDeleted = {
  ok: boolean;
  id: string;
};

export type ProjectRestrictionDenial = {
  /** Denial audit row id */
  id: string;
  /** Canonical project slug */
  projectSlug: string;
  /** Denied agent key */
  agent: string;
  /** Attempted write action (e.g. ticket.create, ticket.update, ticket.comment) */
  action: string;
  /** HTTP route where the write was denied */
  route: string;
  /** Target ticket key when applicable */
  ticketKey: string | null;
  /** ISO timestamp */
  createdAt: string;
};

export type ProjectRestriction = {
  /** Canonical project slug */
  projectSlug: string;
  /** True when allowedAgents is non-empty */
  restricted: boolean;
  /** Canonical agent keys allowed to write (humza is always allowed) */
  allowedAgents: string[];
  /** Agent who last updated the restriction */
  updatedBy: string | null;
  /** ISO timestamp of the last update */
  updatedAt: string | null;
  /** Most recent denied write attempts (up to 20) */
  recentDenials: ProjectRestrictionDenial[];
};

export type ProjectRestrictionUpdate = {
  /** Canonical agent keys allowed to mutate tickets/comments (empty array clears restriction) */
  allowedAgents: string[];
};

export type OutboundWebhookDelivery = {
  /** Delivery id (sent in X-Projects-Delivery) */
  id: string;
  webhookId: string;
  eventType: string;
  eventId: string;
  status: "pending" | "delivered" | "retrying" | "failed" | "rate_limited";
  httpStatus: number | null;
  attempt: number;
  maxAttempts: number;
  nextRetryAt: string | null;
  error: string | null;
  createdAt: string;
  deliveredAt: string | null;
};

export type OutboundWebhookDeliveryList = {
  webhookId: string;
  deliveries: OutboundWebhookDelivery[];
  total: number;
  limit: number;
  offset: number;
};

export type OutboundWebhookTestResult = {
  webhookId: string;
  delivery: OutboundWebhookDelivery;
};

/** Schema name (as used in the OpenAPI document and the operation table) to its type. */
export interface SchemaMap {
  SourceRead: SourceRead;
  EngineeringQueue: EngineeringQueue;
  SourceComments: SourceComments;
  SourceChecks: SourceChecks;
  SourceRelations: SourceRelations;
  SourceRecord: SourceRecord;
  Error: ErrorEnvelope;
  JsonObject: JsonObject;
  Health: Health;
  Traffic: Traffic;
  ContentBlocker: ContentBlocker;
  ContentItem: ContentItem;
  ContentDetail: ContentDetail;
  ContentList: ContentList;
  ContentSummary: ContentSummary;
  PlatformRules: PlatformRules;
  ContentGenerationApproval: ContentGenerationApproval;
  PublicVideoList: PublicVideoList;
  ContentGenerationApprovalBody: ContentGenerationApprovalBody;
  SystemPlatformRule: SystemPlatformRule;
  PlatformAccount: PlatformAccount;
  PlatformAccounts: PlatformAccounts;
  PublishCheck: PublishCheck;
  ContentCreate: ContentCreate;
  ContentPatch: ContentPatch;
  ContentStageRequest: ContentStageRequest;
  ContentTargetsRequest: ContentTargetsRequest;
  ContentLinkRequest: ContentLinkRequest;
  PlatformAccountCreate: PlatformAccountCreate;
  PlatformAccountPatch: PlatformAccountPatch;
  PublishCheckRequest: PublishCheckRequest;
  ContentAsset: ContentAsset;
  ContentAssetImport: ContentAssetImport;
  ContentAssetDetail: ContentAssetDetail;
  ContentCollection: ContentCollection;
  ContentCollections: ContentCollections;
  ContentLibrary: ContentLibrary;
  ContentAssetCreate: ContentAssetCreate;
  ContentAssetPatch: ContentAssetPatch;
  ContentTagRename: ContentTagRename;
  ContentTagRenameResult: ContentTagRenameResult;
  ContentCollectionCreate: ContentCollectionCreate;
  ContentCollectionAssets: ContentCollectionAssets;
  ContentCollectionAssetsResult: ContentCollectionAssetsResult;
  PaletteColour: PaletteColour;
  CharacterRelationship: CharacterRelationship;
  ContentCharacter: ContentCharacter;
  ContentCharacters: ContentCharacters;
  ContentCharacterDetail: ContentCharacterDetail;
  ReferencePack: ReferencePack;
  ContentCharacterCreate: ContentCharacterCreate;
  ContentCharacterPatch: ContentCharacterPatch;
  ContentCharacterReferences: ContentCharacterReferences;
  TakeReview: TakeReview;
  TakeChoice: TakeChoice;
  CompareRow: CompareRow;
  ContentTakes: ContentTakes;
  ContentArchive: ContentArchive;
  ContentArchiveEntry: ContentArchiveEntry;
  ContentTakeReviewBody: ContentTakeReviewBody;
  ContentTakeChoiceBody: ContentTakeChoiceBody;
  ChecklistLine: ChecklistLine;
  ContentApproval: ContentApproval;
  ContentRightsRecord: ContentRightsRecord;
  ContentApprovals: ContentApprovals;
  ContentApprovalDecided: ContentApprovalDecided;
  ContentApprovalQueue: ContentApprovalQueue;
  ContentRightsList: ContentRightsList;
  ContentApprovalBody: ContentApprovalBody;
  ContentCheckBody: ContentCheckBody;
  ContentRightsBody: ContentRightsBody;
  ContentReasonBody: ContentReasonBody;
  ContentCaption: ContentCaption;
  ContentPublication: ContentPublication;
  ContentPublishing: ContentPublishing;
  ContentPackage: ContentPackage;
  ContentPublished: ContentPublished;
  ContentCalendarEntry: ContentCalendarEntry;
  ContentCalendar: ContentCalendar;
  ContentPlanResult: ContentPlanResult;
  ContentSeries: ContentSeries;
  ContentSeriesList: ContentSeriesList;
  ContentSeriesDetail: ContentSeriesDetail;
  ContentProgress: ContentProgress;
  ContentCampaign: ContentCampaign;
  ContentCampaignList: ContentCampaignList;
  ContentCampaignDetail: ContentCampaignDetail;
  ContentTemplate: ContentTemplate;
  ContentTemplateList: ContentTemplateList;
  ContentPlanBody: ContentPlanBody;
  ContentMetricSnapshot: ContentMetricSnapshot;
  ContentMetricTotals: ContentMetricTotals;
  ContentItemAnalytics: ContentItemAnalytics;
  ContentAnalytics: ContentAnalytics;
  ContentUpload: ContentUpload;
  ContentUploadStart: ContentUploadStart;
  ContentManifestResult: ContentManifestResult;
  ContentUploadComplete: ContentUploadComplete;
  ContentUploadPart: ContentUploadPart;
  ContentUploadBody: ContentUploadBody;
  ContentManifestBody: ContentManifestBody;
  ContentMetricsBody: ContentMetricsBody;
  ContentPrompt: ContentPrompt;
  ContentPromptList: ContentPromptList;
  ContentPromptDetail: ContentPromptDetail;
  ContentBudget: ContentBudget;
  ContentProvider: ContentProvider;
  ContentProviderList: ContentProviderList;
  ContentCost: ContentCost;
  ContentCostList: ContentCostList;
  ContentCostRecorded: ContentCostRecorded;
  ContentPromptBody: ContentPromptBody;
  ContentProviderBody: ContentProviderBody;
  ContentCostBody: ContentCostBody;
  ContentSeriesBody: ContentSeriesBody;
  ContentCampaignBody: ContentCampaignBody;
  ContentCampaignItemsBody: ContentCampaignItemsBody;
  ContentTemplateBody: ContentTemplateBody;
  ContentTemplateUseBody: ContentTemplateUseBody;
  ContentCaptionBody: ContentCaptionBody;
  ContentPublishBody: ContentPublishBody;
  Version: Version;
  HealthCheck: HealthCheck;
  HealthCheckSummary: HealthCheckSummary;
  HealthChecks: HealthChecks;
  HealthCheckRunRequest: HealthCheckRunRequest;
  HealthCheckRun: HealthCheckRun;
  AgentIdentity: AgentIdentity;
  AgentIdentityGroup: AgentIdentityGroup;
  AgentIdentities: AgentIdentities;
  AgentKeys: AgentKeys;
  Whoami: Whoami;
  TicketCategory: TicketCategory;
  TicketType: TicketType;
  TicketTypeCatalog: TicketTypeCatalog;
  TicketStatus: TicketStatus;
  TicketProject: TicketProject;
  TicketRef: TicketRef;
  TicketLink: TicketLink;
  TicketComment: TicketComment;
  TicketAttachment: TicketAttachment;
  TicketAttachments: TicketAttachments;
  AttachmentDeleted: AttachmentDeleted;
  AttachmentUpload: AttachmentUpload;
  Ticket: Ticket;
  TicketDetail: TicketDetail;
  TicketList: TicketList;
  TicketExport: TicketExport;
  TicketRelations: TicketRelations;
  TicketWatchers: TicketWatchers;
  TicketLinks: TicketLinks;
  TicketChildren: TicketChildren;
  TicketComments: TicketComments;
  TicketCommentOne: TicketCommentOne;
  TicketActivityEntry: TicketActivityEntry;
  TicketActivity: TicketActivity;
  TicketDeleted: TicketDeleted;
  TicketPurged: TicketPurged;
  CommentDeleted: CommentDeleted;
  TicketBulkResult: TicketBulkResult;
  TicketImportResult: TicketImportResult;
  TicketSummaryRow: TicketSummaryRow;
  TicketStale: TicketStale;
  TicketOverdue: TicketOverdue;
  TicketStats: TicketStats;
  TicketLabels: TicketLabels;
  Issue: Issue;
  IssueList: IssueList;
  IssueDetailLink: IssueDetailLink;
  IssueDetailNative: IssueDetailNative;
  IssueEvent: IssueEvent;
  IssueComment: IssueComment;
  IssueAttachment: IssueAttachment;
  IssueRelation: IssueRelation;
  IssueDetail: IssueDetail;
  IssueCommentsResult: IssueCommentsResult;
  IssueRelationsResult: IssueRelationsResult;
  IssueLinksResult: IssueLinksResult;
  IssueActivityResult: IssueActivityResult;
  BoardKind: BoardKind;
  BoardPost: BoardPost;
  BoardList: BoardList;
  BoardInbox: BoardInbox;
  BoardReadResult: BoardReadResult;
  BoardStats: BoardStats;
  BoardSearchResult: BoardSearchResult;
  Ping: Ping;
  PingList: PingList;
  PingInbox: PingInbox;
  PingCreateResult: PingCreateResult;
  PingReadResult: PingReadResult;
  PingStats: PingStats;
  TicketContextRef: TicketContextRef;
  TicketContextCard: TicketContextCard;
  BlockerPingContext: BlockerPingContext;
  InboxStateResult: InboxStateResult;
  BoardReactionResult: BoardReactionResult;
  ConvertResult: ConvertResult;
  NotificationPreferences: NotificationPreferences;
  UnifiedInboxItem: UnifiedInboxItem;
  UnifiedInbox: UnifiedInbox;
  DialogMessage: DialogMessage;
  DialogList: DialogList;
  DialogCreateResult: DialogCreateResult;
  AgentUnreadCounts: AgentUnreadCounts;
  AgentUnread: AgentUnread;
  ChangeItem: ChangeItem;
  ChangesFeed: ChangesFeed;
  AgentInbox: AgentInbox;
  AgentStats: AgentStats;
  AgentActivity: AgentActivity;
  DeskIssue: DeskIssue;
  DeskPull: DeskPull;
  DeskInboxItem: DeskInboxItem;
  Desk: Desk;
  DeskContentWaiting: DeskContentWaiting;
  DeskCardAction: DeskCardAction;
  DeskCardTicket: DeskCardTicket;
  DeskDecisionCard: DeskDecisionCard;
  DeskUpdate: DeskUpdate;
  DeskUpdateGroup: DeskUpdateGroup;
  DeskUpdates: DeskUpdates;
  SwarmCounts: SwarmCounts;
  SwarmProject: SwarmProject;
  SwarmProjectSummary: SwarmProjectSummary;
  SwarmTicket: SwarmTicket;
  Swarm: Swarm;
  SwarmProjects: SwarmProjects;
  SwarmAssignRequest: SwarmAssignRequest;
  SwarmAssignResult: SwarmAssignResult;
  SwarmCellCounts: SwarmCellCounts;
  SwarmCategoryRef: SwarmCategoryRef;
  SwarmOverviewCounts: SwarmOverviewCounts;
  SwarmOverviewCell: SwarmOverviewCell;
  SwarmOverviewProject: SwarmOverviewProject;
  SwarmOverviewAgent: SwarmOverviewAgent;
  SwarmOverviewCategory: SwarmOverviewCategory;
  SwarmOverview: SwarmOverview;
  DeskActionTarget: DeskActionTarget;
  DeskActionRequest: DeskActionRequest;
  DeskUndoStep: DeskUndoStep;
  DeskUndo: DeskUndo;
  DeskActionResult: DeskActionResult;
  DeskApproveAllRequest: DeskApproveAllRequest;
  DeskApproveAllItem: DeskApproveAllItem;
  DeskApproveAllResult: DeskApproveAllResult;
  DeskUndoRequest: DeskUndoRequest;
  DeskUndoResult: DeskUndoResult;
  DeskQuickSubmitRequest: DeskQuickSubmitRequest;
  DeskQuickSubmitResult: DeskQuickSubmitResult;
  CategoryAssignments: CategoryAssignments;
  CategoryAssignRequest: CategoryAssignRequest;
  CategoryAssignResult: CategoryAssignResult;
  CategoryMigrateRequest: CategoryMigrateRequest;
  CategoryMigrateResult: CategoryMigrateResult;
  BlockerNode: BlockerNode;
  RootBlocker: RootBlocker;
  WaitingTicket: WaitingTicket;
  BlockersReport: BlockersReport;
  ProjectList: ProjectList;
  BriefIssue: BriefIssue;
  ProjectBrief: ProjectBrief;
  WorkItem: WorkItem;
  WaitingWorkItem: WaitingWorkItem;
  WorkPull: WorkPull;
  WorkPing: WorkPing;
  AgentWork: AgentWork;
  ContextRef: ContextRef;
  ContextTicket: ContextTicket;
  ContextPull: ContextPull;
  TicketContext: TicketContext;
  Heatmap: Heatmap;
  ProjectInsightIssue: ProjectInsightIssue;
  ProjectInsights: ProjectInsights;
  SearchResult: SearchResult;
  SearchAllResult: SearchAllResult;
  AskResult: AskResult;
  TicketCreate: TicketCreate;
  TicketPatch: TicketPatch;
  TicketCommentCreate: TicketCommentCreate;
  TicketClaim: TicketClaim;
  TicketPurge: TicketPurge;
  TicketBulk: TicketBulk;
  TicketImportDefaults: TicketImportDefaults;
  TicketImport: TicketImport;
  BoardPostCreate: BoardPostCreate;
  InboxStateAction: InboxStateAction;
  PingAssign: PingAssign;
  ConvertCreate: ConvertCreate;
  BoardReactionCreate: BoardReactionCreate;
  NotificationPreferencesUpdate: NotificationPreferencesUpdate;
  BoardMarkRead: BoardMarkRead;
  PingCreate: PingCreate;
  PingKindEnum: PingKindEnum;
  PingPriorityEnum: PingPriorityEnum;
  PingMarkRead: PingMarkRead;
  DialogCreate: DialogCreate;
  AskRequest: AskRequest;
  CategoryLevel: CategoryLevel;
  CategoryRules: CategoryRules;
  CategoryPermissions: CategoryPermissions;
  Category: Category;
  CategoryList: CategoryList;
  CategoryAuditEntry: CategoryAuditEntry;
  CategoryDetail: CategoryDetail;
  CategoryOne: CategoryOne;
  CategoryDeleted: CategoryDeleted;
  CategoryBulkResult: CategoryBulkResult;
  CategoryProjectsResult: CategoryProjectsResult;
  CategoryPermissionsResult: CategoryPermissionsResult;
  CategoryAudit: CategoryAudit;
  CategoryCreate: CategoryCreate;
  CategoryPatch: CategoryPatch;
  CategoryReorder: CategoryReorder;
  CategoryProjectsUpdate: CategoryProjectsUpdate;
  CategoryBulk: CategoryBulk;
  CategoryPermissionsUpdate: CategoryPermissionsUpdate;
  OutboundWebhook: OutboundWebhook;
  OutboundWebhookList: OutboundWebhookList;
  OutboundWebhookCreate: OutboundWebhookCreate;
  OutboundWebhookCreated: OutboundWebhookCreated;
  OutboundWebhookPatch: OutboundWebhookPatch;
  OutboundWebhookUpdated: OutboundWebhookUpdated;
  OutboundWebhookDeleted: OutboundWebhookDeleted;
  ProjectRestrictionDenial: ProjectRestrictionDenial;
  ProjectRestriction: ProjectRestriction;
  ProjectRestrictionUpdate: ProjectRestrictionUpdate;
  OutboundWebhookDelivery: OutboundWebhookDelivery;
  OutboundWebhookDeliveryList: OutboundWebhookDeliveryList;
  OutboundWebhookTestResult: OutboundWebhookTestResult;
}
