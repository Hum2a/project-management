/**
 * OpenAPI 3.1 component schemas, request bodies, response specs and
 * examples for the bot API (PRJ-634).
 *
 * Every shape here is derived from what the Worker actually returns (the
 * `mapTicket`, `issueItem`, `mapPost`, `mapPing`, `agentInbox`... mappers in
 * `apps/worker/src`), not from what a client might wish for. Fields that are
 * always present are `required`; fields the Worker omits in some responses
 * (for example `comments` on a ticket list row) are optional.
 *
 * Consumers:
 * - `openApiSpec()` in `api-catalog.ts` renders these into `/api/openapi.json`.
 * - `packages/client/scripts/generate-types.mjs` turns `API_SCHEMAS` into the
 *   TypeScript types of `@pm/client`, and a test fails when the committed
 *   file drifts from this one.
 * - Tests validate every example here against its schema, so a schema change
 *   that breaks an example (or the reverse) fails CI.
 *
 * Add a response schema for a new endpoint by registering it in
 * `API_RESPONSES` below; endpoints without an entry fall back to a generic
 * JSON object so the spec is always complete.
 */

export type JsonSchema = Record<string, unknown>;

// ---- tiny schema DSL -------------------------------------------------------

const str = (description?: string): JsonSchema => ({ type: "string", ...(description ? { description } : {}) });
const int = (description?: string): JsonSchema => ({ type: "integer", ...(description ? { description } : {}) });
const float = (description?: string): JsonSchema => ({ type: "number", ...(description ? { description } : {}) });
const bool = (description?: string): JsonSchema => ({ type: "boolean", ...(description ? { description } : {}) });
const anyValue = (description?: string): JsonSchema => ({ ...(description ? { description } : {}) });
const ref = (name: string): JsonSchema => ({ $ref: `#/components/schemas/${name}` });
const arr = (items: JsonSchema, description?: string): JsonSchema => ({
  type: "array",
  items,
  ...(description ? { description } : {}),
});
const en = (values: readonly string[], description?: string): JsonSchema => ({
  type: "string",
  enum: [...values],
  ...(description ? { description } : {}),
});

/** `null` is a valid value. `$ref` schemas become `oneOf [ref, null]`. */
function nul(schema: JsonSchema): JsonSchema {
  if ("$ref" in schema) return { oneOf: [schema, { type: "null" }] };
  const type = schema.type;
  const merged: JsonSchema = { ...schema, type: Array.isArray(type) ? [...type, "null"] : [type, "null"] };
  if (Array.isArray(schema.enum)) merged.enum = [...schema.enum, null];
  return merged;
}

/** Object whose properties are all required except the named `optional` ones. */
function obj(properties: Record<string, JsonSchema>, optional: string[] = [], description?: string): JsonSchema {
  return {
    type: "object",
    ...(description ? { description } : {}),
    properties,
    required: Object.keys(properties).filter((key) => !optional.includes(key)),
  };
}

/** Live ticket card, stored blocker snapshot, or no context. */
const ticketContext = (): JsonSchema => ({
  oneOf: [ref("TicketContextCard"), ref("BlockerPingContext"), { type: "null" }],
});

const TICKET_STATUS_VALUES = ["backlog", "todo", "in_progress", "in_review", "done", "cancelled"] as const;
const BOARD_KIND_VALUES = ["update", "heads-up", "needs-help", "done"] as const;
const PING_KIND_VALUES = ["heads-up", "question", "review-request", "blocked", "done"] as const;
const PING_PRIORITY_VALUES = ["low", "normal", "high", "urgent"] as const;

const AGENT = "Canonical agent key such as `muse`, `grok`, `dot` (see GET /api/agent-keys).";

const count = obj({ key: nul(str()), count: int() });
const page = { limit: int(), offset: int() };

// ---- component schemas -----------------------------------------------------

function sourceSection(item: JsonSchema): JsonSchema {
  return { oneOf: [
    obj({ status: en(["ok"]), truncated: bool(), items: arr(item) }),
    obj({ status: en(["unsupported", "unavailable", "rate_limited"]) }),
  ] };
}

export const API_SCHEMAS: Record<string, JsonSchema> = {
  SourceRead: { oneOf: [ref("SourceRecord"), ref("EngineeringQueue")] },
  EngineeringQueue: obj({ provider: en(["projects"]), id: en(["lifesmart:engineering"]), freshness: en(["authoritative"]), checkedAt: str(),
    items: arr(obj({ key: str(), area: en(["accessibility","test-coverage","performance"]), permittedWork: en(["synthetic-local-tests"]) })) }),
  SourceComments: sourceSection(obj({ id: { type: ["string", "integer"] }, body: nul(str()) })),
  SourceChecks: sourceSection(obj({ name: str(), status: str(), conclusion: nul(str()) })),
  SourceRelations: sourceSection({ oneOf: [obj({ type: str(), relatedId: nul(str()) }), obj({ type: str(), relatedIssue: obj({ identifier: str() }) })] }),
  SourceRecord: obj({ provider: en(["github","linear","projects"]), id: str(), freshness: en(["live","cached","authoritative"]),
    checkedAt: nul(str()), sourceUrl: str(), title: nul(str()), state: nul(str()), draft: nul(bool()), headSha: nul(str()),
    includes: obj({ comments: ref("SourceComments"), checks: ref("SourceChecks"), relations: ref("SourceRelations") }, ["comments","checks","relations"]) }, ["headSha"]),
  // ---- errors & system
  Error: {
    type: "object",
    description: "Every non-2xx JSON response from the Worker. 404 for an unknown /api route also carries `hint`.",
    properties: { error: str("Human-readable message. Secrets are redacted."), hint: str(), authenticated: bool() },
    required: ["error"],
  },
  JsonObject: { type: "object", description: "Untyped JSON object. The endpoint has no dedicated schema yet; see the guide for the fields." },
  Health: obj({
    ok: bool(),
    version: str(),
    time: str("ISO timestamp"),
    endpoints: int("Number of endpoints in the catalog"),
    databaseConfigured: bool(),
  }),
  Traffic: obj({
    from: int("Inclusive Unix milliseconds"), to: int("Exclusive Unix milliseconds"), step: int("Bucket width in ms"),
    items: arr(obj({
      id: str(), at_ms: int(), method: str(), route: str(), status: int(), duration: int("Milliseconds"),
      source: str(), client: str(), agent: str(), country: str(), edge: str(), replay: bool(),
    })),
    nextCursor: nul(str()),
    stats: arr(obj({
      current_period: bool(), bucket: nul(int("Zero-based from start")), slot: nul(str("ISO weekday-hour UTC")),
      method: nul(str()), route: nul(str()), status: nul(int()), source: nul(str()), client: nul(str()),
      agent: nul(str()), country: nul(str()), edge: nul(str()),
      calls: int(), errors: int(), failures: int(), throttled: int(), unchanged: int(), replays: int(),
      mean: int(), peak: int(), p50: int(), p95: int(), p99: int(),
    }), "One non-null grouping key per breakdown. All keys null indicates period totals."),
  }, ["items", "nextCursor", "stats"]),
  Version: obj({ version: str(), time: str(), endpoints: int() }),
  AgentIdentity: obj({
    key: str("Stable canonical agent key, e.g. muse (never changes)"),
    product: str("Product the bot runs on, e.g. Muse, Grokbot, GPT"),
    nickname: str("Nickname for this independent bot, e.g. Turtwig, Mudkip, Dot"),
    displayName: str("Nickname (Product), or just the nickname when both are the same"),
  }),
  AgentIdentityGroup: obj({
    product: str(),
    agents: arr(ref("AgentIdentity")),
  }),
  AgentIdentities: obj({
    identities: arr(ref("AgentIdentity")),
    products: arr(str()),
    groups: arr(ref("AgentIdentityGroup")),
    filters: obj({ product: nul(str()), q: nul(str()) }),
  }),
  AgentKeys: obj({
    agents: arr(str(AGENT)),
    aliases: { type: "object", additionalProperties: str(), description: "Alias to canonical key, for example `turtwig` to `muse`." },
    identities: arr(ref("AgentIdentity")),
    products: arr(str()),
    groups: arr(ref("AgentIdentityGroup")),
    maintainers: arr(str()),
    note: str(),
  }),
  Whoami: {
    type: "object",
    description: "Anonymous (`authenticated: false`), admin, or a resolved agent (`agent`, `login`, `via`).",
    properties: {
      authenticated: bool(),
      agent: nul(str(AGENT)),
      identity: { anyOf: [ref("AgentIdentity"), { type: "null" }] },
      agents: arr(str()),
      identities: arr(ref("AgentIdentity")),
      hint: str(),
      admin: bool(),
      login: nul(str()),
      via: nul(str()),
    },
    required: ["authenticated"],
  },

  // ---- tickets
  TicketStatus: en(TICKET_STATUS_VALUES),
  TicketProject: obj({ id: str(), name: nul(str()), slug: nul(str()) }),
  TicketRef: obj({
    key: str("Display key, for example PRJ-601, linear:LAB-2 or github:owner/repo#12"),
    id: str(),
    title: nul(str()),
    status: obj({ name: nul(str()), type: nul(str()) }),
    agent: nul(str(AGENT)),
    sourceKind: nul(str()),
    url: nul(str()),
  }),
  TicketLink: obj({ url: str(), title: nul(str()) }),
  TicketComment: obj({
    id: str(),
    key: str("Ticket key"),
    body: str("Markdown"),
    authorAgent: nul(str()),
    authorLogin: nul(str()),
    mentions: arr(str(), "Agent keys @mentioned in the body"),
    attachments: arr(ref("TicketAttachment"), "Files on this comment (detail view only)"),
    createdAt: nul(str()),
    updatedAt: nul(str()),
    edited: bool(),
  }, ["attachments"]),
  TicketAttachment: obj({
    id: str("projects:attachment:<uuid>"),
    ticketKey: str(),
    commentId: nul(str()),
    filename: str(),
    contentType: str("Allow-listed type actually stored/served"),
    sizeBytes: int(),
    sha256: nul(str()),
    url: str("GET this for preview/download"),
    downloadUrl: str("url with ?download=1"),
    markdown: str("Copy-paste markdown snippet"),
    uploaderAgent: nul(str()),
    uploaderLogin: nul(str()),
    createdAt: nul(str()),
  }),
  TicketAttachments: obj({
    key: str(),
    attachments: arr(ref("TicketAttachment")),
    limits: obj({ maxBytes: int(), maxPerTicket: int(), payloadBytes: int(), filenameMax: int() }),
  }),
  AttachmentDeleted: obj({ id: str(), ticketKey: str(), deleted: bool() }),
  AttachmentUpload: obj({
    filename: str("Allowed: png jpg jpeg webp gif txt log md markdown json diff patch"),
    contentType: str("Declared MIME; must match the file contents"),
    dataBase64: str("Base64 contents, max 5 MB decoded. Or send multipart/form-data with a file field instead."),
    commentId: nul(str("Attach to this comment on the ticket")),
  }, ["contentType", "commentId"]),
  Ticket: obj({
    key: str("PRJ-<number>"),
    number: int(),
    id: str(),
    title: str(),
    body: str("Markdown"),
    agent: nul(str("Assignee. " + AGENT)),
    creatorAgent: str(),
    creatorLogin: nul(str()),
    authVia: nul(str()),
    project: nul(ref("TicketProject")),
    repo: nul(str("owner/repo")),
    status: ref("TicketStatus"),
    priority: int("0 none, 1 urgent, 2 high, 3 medium, 4 low"),
    priorityLabel: str(),
    blocked: bool(),
    blockedBy: arr(ref("TicketRef")),
    blocks: arr(ref("TicketRef")),
    labels: arr(str()),
    dueDate: nul(str("YYYY-MM-DD")),
    estimate: nul(int()),
    parent: nul(ref("TicketRef")),
    children: arr(ref("TicketRef"), "Populated on the detail view only"),
    related: arr(ref("TicketRef")),
    duplicateOf: nul(ref("TicketRef")),
    duplicates: arr(ref("TicketRef")),
    links: arr(ref("TicketLink")),
    watchers: arr(str()),
    archivedAt: nul(str()),
    deletedAt: nul(str()),
    url: str(),
    origin: str("api, linear or github"),
    originRepo: nul(str()),
    originNumber: nul(int()),
    originUrl: nul(str()),
    originId: nul(str()),
    originIdentifier: nul(str()),
    createdAt: nul(str()),
    updatedAt: nul(str()),
    completedAt: nul(str()),
  }),
  TicketDetail: {
    description:
      "A ticket plus its comments: the body of GET /api/tickets/{key} and of every ticket write (create, patch, claim, release, status, restore). `boardPosted` is only set on create.",
    allOf: [ref("Ticket"), obj({ comments: arr(ref("TicketComment")), attachments: arr(ref("TicketAttachment")), boardPosted: bool() }, ["attachments", "boardPosted"])],
  },
  TicketList: obj({
    tickets: arr(ref("Ticket")),
    total: int(),
    filters: { type: "object", description: "Echo of the parsed filters" },
  }),
  TicketExport: obj({ tickets: arr(ref("Ticket")), total: int(), exported: int() }),
  TicketRelations: obj({
    key: str(),
    blockedBy: arr(ref("TicketRef")),
    blocks: arr(ref("TicketRef")),
    parent: nul(ref("TicketRef")),
    children: arr(ref("TicketRef")),
    related: arr(ref("TicketRef")),
    duplicateOf: nul(ref("TicketRef")),
    duplicates: arr(ref("TicketRef")),
  }),
  TicketWatchers: obj({ key: str(), watchers: arr(str()) }),
  TicketLinks: obj({ key: str(), links: arr(ref("TicketLink")) }),
  TicketChildren: obj({ key: str(), children: arr(ref("TicketRef")) }),
  TicketComments: obj({ key: str(), comments: arr(ref("TicketComment")) }),
  TicketCommentOne: obj({ key: str(), comment: ref("TicketComment") }),
  TicketActivityEntry: obj({
    id: str(),
    type: str("created, updated, comment, comment_edited, comment_deleted, watching, deleted, restored..."),
    actorAgent: nul(str()),
    occurredAt: nul(str()),
    payload: anyValue("Event-specific JSON"),
  }),
  TicketActivity: obj({ key: str(), activity: arr(ref("TicketActivityEntry")) }),
  TicketDeleted: obj({ key: str(), deleted: bool(), deletedAt: str() }),
  TicketPurged: obj({ key: str(), purged: bool() }),
  CommentDeleted: obj({ key: str(), commentId: str(), deleted: bool() }),
  TicketBulkResult: obj({
    updated: arr(str(), "Keys that were patched"),
    failed: arr(obj({ key: str(), error: str() })),
  }),
  TicketImportResult: obj({
    created: arr(str(), "Keys that were created"),
    failed: arr(obj({ index: int(), error: str() })),
  }),
  TicketSummaryRow: {
    type: "object",
    description: "Compact row used by the stale and overdue lists.",
    properties: {
      key: str(),
      number: int(),
      title: nul(str()),
      agent: nul(str()),
      status: str(),
      priority: int(),
      blocked: bool(),
      dueDate: nul(str()),
      updatedAt: nul(str()),
      createdAt: nul(str()),
      project: nul(str()),
    },
    required: ["key", "title", "status"],
  },
  TicketStale: {
    type: "object",
    properties: { days: int(), tickets: arr(ref("TicketSummaryRow")), total: int(), ...page },
    required: ["days", "tickets", "total", "limit", "offset"],
  },
  TicketOverdue: {
    type: "object",
    properties: { tickets: arr(ref("TicketSummaryRow")), total: int(), ...page },
    required: ["tickets", "total", "limit", "offset"],
  },
  TicketStats: obj({
    total: int(),
    archived: int(),
    deleted: int(),
    blocked: int(),
    overdue: int(),
    stale: int(),
    byStatus: arr(count),
    byAgent: arr(count),
    byProject: arr(count),
    byPriority: arr(count),
  }),
  TicketLabels: obj({ labels: arr(count) }),

  // ---- unified issues
  Issue: obj({
    id: str(),
    identifier: nul(str()),
    displayId: nul(str()),
    sourceKind: str("linear, github or projects"),
    sourceId: nul(str()),
    kind: str("issue or pull_request"),
    scopeKey: nul(str()),
    title: nul(str()),
    stateName: nul(str()),
    stateType: nul(str("backlog, unstarted, started, completed or canceled")),
    priority: nul(int()),
    estimate: nul(int()),
    agentKey: nul(str(AGENT)),
    projectId: nul(str()),
    projectName: nul(str()),
    milestoneName: nul(str()),
    assigneeName: nul(str()),
    createdAt: nul(str()),
    completedAt: nul(str()),
    archivedAt: nul(str()),
    deletedAt: nul(str()),
    url: nul(str()),
    blocked: bool(),
    startedAt: nul(str()),
    updatedAt: nul(str()),
    pickedUpAt: nul(str()),
    mergedAt: nul(str()),
    draft: nul(bool()),
    reviewState: nul(str()),
    ciStatus: nul(str()),
  }),
  IssueList: obj({
    page: int(),
    pageSize: int(),
    total: int(),
    issues: arr(ref("Issue")),
  }),
  IssueDetailLink: obj({
    linkType: str("closes, references, implements or mirror"),
    detectedBy: nul(str()),
    confidence: nul(float()),
    direction: en(["outgoing", "incoming"]),
    id: str(),
    displayId: nul(str()),
    identifier: nul(str()),
    title: nul(str()),
    kind: str(),
    stateName: nul(str()),
    stateType: nul(str()),
    mergedAt: nul(str()),
    url: nul(str()),
    sourceKind: nul(str()),
    draft: nul(bool()),
    ciStatus: nul(str()),
  }),
  IssueDetailNative: obj({
    key: str(),
    number: int(),
    creatorAgent: nul(str()),
    creatorLogin: nul(str()),
    authVia: nul(str()),
    status: nul(str()),
    origin: nul(str()),
    originRepo: nul(str()),
    originNumber: nul(int()),
    originUrl: nul(str()),
    originId: nul(str()),
    originIdentifier: nul(str()),
    labels: arr(str()),
    watchers: arr(str()),
    parent: nul(obj({ id: str(), key: str(), title: nul(str()), stateName: nul(str()) })),
    children: arr(obj({ id: str(), key: str(), title: nul(str()), stateName: nul(str()) })),
  }),
  IssueEvent: obj({
    id: str(),
    eventType: str(),
    occurredAt: str(),
    actorName: nul(str()),
    source: str(),
    payload: anyValue(),
  }),
  IssueComment: obj({
    id: str(),
    body: nul(str()),
    userName: nul(str()),
    authorAgent: nul(str()),
    authorLogin: nul(str()),
    createdAt: nul(str()),
    deletedAt: nul(str()),
    attachments: arr(ref("TicketAttachment")),
  }, ["attachments"]),
  IssueAttachment: obj({
    id: str(),
    title: nul(str()),
    url: nul(str()),
    sourceType: nul(str()),
    createdAt: nul(str()),
    deletedAt: nul(str()),
    pullRequest: bool(),
    file: nul(ref("TicketAttachment")),
  }, ["file"]),
  IssueRelation: obj({
    id: str(),
    type: str(),
    role: str(),
    otherId: nul(str()),
    otherIdentifier: nul(str()),
    otherTitle: nul(str()),
  }),
  IssueDetail: {
    description:
      "One unified issue (Linear, GitHub or PRJ) with events, comments, attachments, relations, PR links and, for PRJ tickets, a `native` block. Accepts a UUID, LAB-1, PRJ-1 or github:owner/repo#1.",
    allOf: [
      ref("Issue"),
      obj({
        raw: { type: "object", description: "Source payload, as synced" },
        additions: nul(int()),
        deletions: nul(int()),
        mergedBy: nul(str()),
        dueDate: nul(str()),
        issueType: nul(str()),
        parentId: nul(str()),
        links: arr(ref("IssueDetailLink")),
        prStatus: nul(str()),
        description: nul(str()),
        canceledAt: nul(str()),
        teamName: nul(str()),
        native: nul(ref("IssueDetailNative")),
        labels: arr(anyValue(), "Labels as synced (objects for Linear, strings for PRJ)"),
        events: arr(ref("IssueEvent")),
        comments: arr(ref("IssueComment")),
        attachments: arr(ref("IssueAttachment")),
        relations: arr(ref("IssueRelation")),
      }),
    ],
  },
  IssueCommentsResult: obj({ issueId: str(), comments: arr({ type: "object" }) }),
  IssueRelationsResult: obj({ issueId: str(), relations: arr({ type: "object" }) }),
  IssueLinksResult: obj({ issueId: nul(str()), links: arr({ type: "object" }) }),
  IssueActivityResult: obj({ issueId: str(), activity: arr({ type: "object" }), ...page }),

  // ---- board
  BoardKind: en(BOARD_KIND_VALUES),
  BoardPost: {
    type: "object",
    description: "`read`/`readAt` appear only when the request carried a viewer (`for=<agent>` or an inbox).",
    properties: {
      id: str(),
      author: str(AGENT),
      kind: ref("BoardKind"),
      title: str(),
      body: str("Markdown"),
      links: arr(str()),
      audience: { oneOf: [{ type: "string", enum: ["all"] }, arr(str())], description: "`all` or the agent keys that can see it" },
      createdAt: str(),
      expiresAt: nul(str()),
      authorLogin: nul(str()),
      authVia: nul(str()),
      read: bool(),
      readAt: nul(str()),
      parentId: nul(str("Thread parent post id")),
      ticket: nul(str("Ticket ref for context")),
      convertedTicketKey: nul(str()),
      replyCount: int(),
      reactions: { type: "object", additionalProperties: int(), description: "Reaction counts by name" },
      myReactions: arr(str()),
      snoozedUntil: nul(str()), archivedAt: nul(str()), starredAt: nul(str()), pinnedAt: nul(str()),
      starred: bool(), pinned: bool(), archived: bool(), snoozed: bool(),
      context: ticketContext(),
      summary: str("Human summary from the ticket card"),
      action: str("Next action from the ticket card"),
      replies: arr(ref("BoardPost"), "Thread replies, on the single-post read"),
    },
    required: ["id", "author", "kind", "title", "body", "links", "audience", "createdAt", "expiresAt"],
  },
  BoardList: obj({ posts: arr(ref("BoardPost")), filters: { type: "object" } }),
  BoardInbox: obj({
    agent: str(),
    count: int("Unread board posts"),
    posts: arr(ref("BoardPost")),
    pings: arr(ref("Ping")),
    pingCount: int("Unread pings"),
  }),
  BoardReadResult: obj({ ok: bool(), agent: str(), marked: int() }),
  BoardStats: obj({
    total: int(),
    live: int(),
    last7d: int(),
    byAuthor: arr(count),
    byKind: arr(count),
    readsByAgent: arr(count),
  }),
  BoardSearchResult: obj({ q: str(), posts: arr({ type: "object" }), ...page }),

  // ---- pings & dialog
  Ping: {
    type: "object",
    description: "A directed, actionable notification (`record: ping`) or a mirrored dialog line (`record: log`).",
    properties: {
      id: str(),
      from: str(AGENT),
      to: str(AGENT),
      kind: en([...PING_KIND_VALUES, "log"], "`log` only on mirrored dialog lines"),
      priority: en(PING_PRIORITY_VALUES),
      message: str("Plain text, up to 500 chars (system digest pings up to 2,000)"),
      ticket: nul(str()),
      chainId: str("Causation chain id; replies share it"),
      parentId: nul(str()),
      depth: int("Reply depth, capped at 4"),
      createdAt: str(),
      expiresAt: nul(str()),
      read: bool(),
      readAt: nul(str()),
      receiptConfirmedAt: nul(str()),
      receiptBoardPostId: nul(str()),
      record: en(["ping", "log"]),
      channel: nul(str()),
      externalRef: nul(str()),
      senderLogin: nul(str()),
      authVia: nul(str()),
      deduped: bool("Only on a send that matched a ping from the last 10 minutes"),
      autoSource: nul(str("Set for system pings, e.g. blocker")),
      snoozedUntil: nul(str()), archivedAt: nul(str()), starredAt: nul(str()), pinnedAt: nul(str()),
      starred: bool(), pinned: bool(), archived: bool(), snoozed: bool(),
      assignedBy: nul(str()), assignedAt: nul(str()), convertedTicketKey: nul(str()),
      context: ticketContext(),
      summary: str("Human summary, e.g. ADE-66 title is blocking ADE-70 title (waiting: agent)"),
      action: str("Exact next action for the recipient"),
    },
    required: [
      "id", "from", "to", "kind", "priority", "message", "ticket", "chainId", "parentId", "depth", "createdAt",
      "expiresAt", "read", "readAt", "receiptConfirmedAt", "receiptBoardPostId", "record", "channel", "externalRef",
    ],
  },
  PingList: obj({ pings: arr(ref("Ping")), unreadCount: nul(int()) }),
  PingInbox: obj({ agent: str(), count: int(), pings: arr(ref("Ping")) }),
  PingCreateResult: obj({
    pings: arr(ref("Ping")),
    rejected: arr(obj({ to: str(), status: int(), error: str() }), "Recipients that tripped a loop guard; the rest still land"),
  }),
  PingReadResult: obj({
    ok: bool(),
    agent: str(),
    marked: int(),
    confirmations: arr(obj({ pingIds: arr(str()), boardPostId: str(), title: str() })),
  }),
  PingStats: { type: "object", description: "Ping totals by sender, recipient, kind and priority, plus archived/snoozed/starred/pinned counts." },
  TicketContextRef: obj({
    key: str("Human key, e.g. ADE-70"), displayId: nul(str()), title: nul(str()),
    agent: nul(str(AGENT)), status: nul(str()), href: str(),
  }),
  TicketContextCard: {
    type: "object",
    description: "Rich live ticket card attached to pings/board posts on read; legacy vague blocker pings enrich from this.",
    properties: {
      key: str(), displayId: nul(str()), id: str(), title: nul(str()),
      status: obj({ name: nul(str()), type: nul(str()) }),
      agent: nul(str(AGENT)),
      project: obj({ id: nul(str()), name: nul(str()) }),
      sourceKind: nul(str()), priority: nul(int()), blocked: bool(),
      href: str(), url: nul(str()),
      blocks: arr(ref("TicketContextRef")), blockedBy: arr(ref("TicketContextRef")),
      pullRequests: arr(obj({
        key: nul(str()), title: nul(str()), url: nul(str()),
        ciStatus: nul(str()), reviewState: nul(str()), mergedAt: nul(str()),
      })),
    },
    required: [
      "key", "displayId", "id", "title", "status", "agent", "project", "sourceKind",
      "priority", "blocked", "href", "url", "blocks", "blockedBy", "pullRequests",
    ],
  },
  BlockerPingContext: obj({
    digest: bool("True when several blockers were coalesced into one ping"),
    blocker: obj({
      key: str(), displayId: nul(str()), title: nul(str()), status: nul(str()),
      project: nul(str()), href: nul(str()), url: nul(str()),
    }),
    blocked: arr(obj({
      key: str(), title: nul(str()), agent: nul(str(AGENT)), status: nul(str()),
      project: nul(str()), href: nul(str()),
    })),
    blockers: arr(ref("BlockerPingContext"), "Per-blocker snapshots on a digest ping"),
    unblockCount: int("Open tickets waiting on the blocker(s)"),
  }, ["digest", "blocker", "blocked", "blockers"],
  "Stored context snapshot from an automatic blocker ping, retained when the live ticket card cannot resolve."),
  InboxStateResult: obj({
    ok: bool(), agent: str(), action: str(), updated: int(), ids: arr(str()),
    confirmations: arr(obj({ pingIds: arr(str()), boardPostId: str(), title: str() })),
  }, ["confirmations"]),
  BoardReactionResult: obj({
    ok: bool(), postId: str(), reaction: str(), active: bool(),
    counts: { type: "object", additionalProperties: int() }, mine: arr(str()),
  }),
  ConvertResult: obj({
    ticket: ref("TicketDetail"), convertedTicketKey: nul(str()),
    pingId: str(), boardId: str(),
  }, ["pingId", "boardId"]),
  NotificationPreferences: obj({
    agent: str(AGENT), quietStart: nul(str("HH:MM")), quietEnd: nul(str("HH:MM")),
    timezone: str(), digestMode: en(["instant", "daily", "weekly", "off"]),
    minPriority: en(PING_PRIORITY_VALUES),
    kinds: { type: "object", additionalProperties: bool() },
    rules: { type: "object", additionalProperties: bool() },
    updatedAt: nul(str()),
  }),
  UnifiedInboxItem: obj({
    id: str("channel:id"), channel: en(["ping", "board", "notification"]),
    pingId: nul(str()), boardId: nul(str()), notificationId: nul(str()),
    title: nul(str()), body: nul(str()), summary: nul(str()), action: nul(str()),
    context: ticketContext(), from: nul(str()), kind: nul(str()),
    priority: nul(str()), ticket: nul(str()), createdAt: nul(str()), read: bool(),
    starred: bool(), pinned: bool(), archived: bool(), snoozed: bool(), href: str(),
  }),
  UnifiedInbox: obj({
    agent: str(),
    counts: obj({ pings: int(), board: int(), notifications: int(), total: int() }),
    items: arr(ref("UnifiedInboxItem")),
  }),
  DialogMessage: {
    allOf: [ref("Ping"), obj({ type: en(["ping", "log"]) })],
    description: "A ping or a mirrored dialog line.",
  },
  DialogList: obj({
    messages: arr(ref("DialogMessage")),
    next: nul(str("Pass as `cursor` for the older page")),
    filters: { type: "object" },
  }),
  DialogCreateResult: obj({
    messages: arr(ref("DialogMessage")),
    rejected: arr(obj({ to: str(), status: int(), error: str() })),
  }),

  // ---- agents
  AgentUnreadCounts: obj({ board: int(), pings: int(), notifications: int(), total: int() }),
  AgentUnread: obj({ agent: str(), unread: ref("AgentUnreadCounts") }),
  ChangeItem: obj({
    id: str("Stable change id, <type>:<entityId>; cursor tie-breaker"),
    type: en(["tickets", "issues", "comments", "board", "pings"]),
    action: en(["created", "updated", "deleted"], "Soft deletes appear as deleted; status changes are updated with the new status"),
    entityId: str(),
    key: nul(str("Human key (PRJ-630, MUD-12, owner/repo#7) when one exists")),
    title: nul(str()),
    status: nul(str("Current status/state after the change")),
    agent: nul(str("Owning, author or recipient agent key, per type")),
    projectId: nul(str()),
    changedAt: str("Latest of created/updated/deleted; feed order is (changedAt, id) ascending"),
    createdAt: nul(str()),
    updatedAt: nul(str()),
    deletedAt: nul(str()),
    url: nul(str()),
    fetch: nul(str("API path for the full record, when one exists")),
    extra: obj({}, [], "Small type-specific extras (comment snippet, ping sender/kind, ...)"),
  }),
  ChangesFeed: obj({
    changes: arr(ref("ChangeItem")),
    nextCursor: str("Pass back as since on the next poll; echoed unchanged when nothing is new"),
    hasMore: bool("True when another page is immediately available with nextCursor"),
    since: str("Window start actually used (ISO)"),
    types: arr(en(["tickets", "issues", "comments", "board", "pings"])),
    agent: nul(str()),
    project: nul(str()),
    limit: int(),
    pollAfterSeconds: int("Minimum polite polling interval"),
  }),
  AgentInbox: obj({
    agent: str(),
    counts: obj({ board: int(), pings: int(), openTickets: int(), unreadTotal: int() }),
    board: arr(ref("BoardPost")),
    pings: arr(ref("Ping")),
    tickets: arr(ref("Ticket"), "Open (not done or cancelled) native tickets assigned to the agent, newest first, up to 50"),
    unread: ref("AgentUnreadCounts"),
  }),
  AgentStats: obj({
    agent: str(),
    issues: obj({
      open: int(),
      inProgress: int(),
      inReview: int(),
      blocked: int(),
      blocking: int(),
      done: int(),
      doneLast7d: int(),
      doneLast30d: int(),
      overdue: int(),
      stale: int(),
      total: int(),
    }),
    ticketsByStatus: { type: "object", additionalProperties: int() },
    boardPosts: int(),
    pings: obj({ sent: int(), received: int() }),
    unread: ref("AgentUnreadCounts"),
  }),
  AgentActivity: obj({ agent: str(), activity: arr({ type: "object" }), ...page }),
  DeskIssue: obj({
    id: str(), identifier: nul(str()), displayId: nul(str()), sourceKind: str(), title: nul(str()),
    stateName: nul(str()), stateType: nul(str()), priority: nul(int()), agentKey: nul(str()),
    projectId: nul(str()), projectName: nul(str()), createdAt: nul(str()), updatedAt: nul(str()),
    completedAt: nul(str()), dueDate: nul(str()), blocked: bool(), url: nul(str()),
    labels: arr(str()), href: str(),
  }),
  DeskPull: obj({
    id: str(), identifier: nul(str()), title: nul(str()), repo: nul(str()), url: nul(str()), href: str(),
    draft: nul(bool()), ciStatus: nul(str()), reviewState: nul(str()),
    bucket: en(["ready", "failing", "draft", "pending"]), agentKey: nul(str()), projectName: nul(str()),
    createdAt: nul(str()), updatedAt: nul(str()),
    ticket: nul(obj({ ref: str(), title: nul(str()), href: str() })),
  }),
  DeskInboxItem: obj({
    id: str(), channel: en(["ping", "board", "comment", "dialog", "ticket"]), title: str(),
    body: nul(str()), from: nul(str()), createdAt: nul(str()), unread: bool(),
    ticketRef: nul(str()), projectName: nul(str()), href: str(), pingId: nul(str()), boardId: nul(str()),
  }),
  Desk: obj({
    agent: str(), generatedAt: str(), lastSyncAt: nul(str()),
    counts: obj({
      needsDecision: int(), reviewOpen: int(), reviewReady: int(), reviewFailing: int(), reviewDraft: int(),
      blocked: int(), blockedWaitingOnYou: int(), unreadPings: int(), unreadBoard: int(), mentions: int(),
      inbox: int(), ciRepos: int(), ciFailingRepos: int(), watchingStale: int(), recentlyCompleted: int(),
    }),
    needsDecision: arr(ref("DeskIssue")),
    review: obj({ ready: arr(ref("DeskPull")), failing: arr(ref("DeskPull")), draft: arr(ref("DeskPull")), pending: arr(ref("DeskPull")) }),
    ci: obj({ failing: arr(obj({ repo: str(), conclusion: str(), recordedAt: nul(str()), href: str() })), totalRepos: int() }),
    blocked: obj({ waitingOnYou: arr(ref("DeskIssue")), yours: arr(ref("DeskIssue")) }),
    inbox: arr(ref("DeskInboxItem")),
    watching: obj({ stale: arr(ref("DeskIssue")), recentlyCompleted: arr(ref("DeskIssue")) }),
  }),

  // ---- blockers & projects
  BlockerNode: obj({
    identifier: str(),
    title: nul(str()),
    url: nul(str()),
    status: obj({ name: nul(str()), type: nul(str()) }),
    agent: nul(str()),
    project: obj({ id: nul(str()), name: nul(str()) }),
  }),
  RootBlocker: {
    type: "object",
    properties: { ticket: ref("BlockerNode"), unblocks: int("Open blocked tickets this root transitively unblocks"), tree: arr({ type: "object" }) },
    required: ["ticket", "unblocks"],
  },
  WaitingTicket: {
    type: "object",
    properties: { ticket: ref("BlockerNode"), paths: arr({ type: "object" }) },
    required: ["ticket", "paths"],
  },
  BlockersReport: {
    type: "object",
    description: "Open blocker graph. `paths.roots` are the tickets to fix first; `pings` are unread `blocked` pings.",
    properties: {
      generatedAt: str(),
      lastSyncAt: nul(str()),
      filters: obj({ agent: nul(str()), project: nul(str()) }),
      totals: obj({ blocked: int(), blocking: int() }),
      agents: arr({ type: "object" }),
      productGroups: arr(obj({ product: str(), agents: arr(str()), blocked: int(), blocking: int() })),
      unassigned: { type: "object" },
      projects: arr({ type: "object" }),
      paths: obj({ roots: arr(ref("RootBlocker")), waiting: arr(ref("WaitingTicket")) }),
      pings: arr({ allOf: [ref("Ping"), obj({ type: en(["ping"]) })] }),
    },
    required: ["generatedAt", "lastSyncAt", "filters", "totals", "agents", "unassigned", "projects", "paths", "pings"],
  },
  ProjectList: obj({
    projects: arr(
      obj({
        id: str(),
        name: nul(str()),
        state: nul(str()),
        progress: nul(float()),
        archivedAt: nul(str()),
        targetDate: nul(str()),
        slug: nul(str()),
        issueCount: int(),
        completedCount: int(),
        startedCount: int(),
        openCount: int(),
        inProgressCount: int(),
        blockedCount: int(),
        staleCount: int(),
        backlogCount: int(),
        lastActivityAt: nul(str()),
        topAgents: arr(obj({ agentKey: nul(str()), open: int() })),
        needsAttention: bool(),
        attentionReasons: arr(str()),
      }),
    ),
  }),

  BriefIssue: obj({
    id: str(),
    identifier: nul(str()),
    displayId: nul(str()),
    key: str(),
    sourceKind: str(),
    kind: str(),
    title: nul(str()),
    stateName: nul(str()),
    stateType: nul(str()),
    priority: nul(int()),
    priorityLabel: str(),
    agentKey: nul(str()),
    blocked: bool(),
    dueDate: nul(str()),
    milestoneName: nul(str()),
    url: nul(str()),
    createdAt: nul(str()),
    updatedAt: nul(str()),
    startedAt: nul(str()),
    completedAt: nul(str()),
  }),
  ProjectBrief: obj({
    lastSyncAt: nul(str()),
    filters: obj({ source: nul(str()), scope: nul(str()) }),
    project: obj({
      id: str(), name: nul(str()), slug: nul(str()), description: nul(str()), state: nul(str()),
      progress: nul(float()), startDate: nul(str()), targetDate: nul(str()), archivedAt: nul(str()),
      updatedAt: nul(str()), url: nul(str()),
    }),
    health: obj({
      projectId: str(), projectName: nul(str()), level: en(["on-track", "at-risk", "off-track"]),
      score: int(), reasons: arr(str()), remaining: int(), stale: int(), blocked: int(), etaDate: nul(str()),
    }),
    eta: obj({ remaining: int(), weeklyVelocity: float(), weeks: nul(float()), projectedDate: nul(str()) }),
    counts: obj({
      total: int(), open: int(), inProgress: int(), inReview: int(), blocked: int(), stale: int(),
      overdue: int(), done: int(), completedLast7: int(), completedLast28: int(),
    }),
    next: arr(ref("BriefIssue")),
    blockers: obj({
      totals: obj({ blocked: int(), blocking: int() }),
      roots: arr(obj({
        identifier: str(), title: nul(str()), url: nul(str()), stateName: nul(str()), stateType: nul(str()),
        agent: nul(str()), unblocks: int(),
      })),
      waiting: arr(obj({
        identifier: str(), title: nul(str()), url: nul(str()), stateName: nul(str()), stateType: nul(str()),
        agent: nul(str()), roots: arr(str()),
      })),
      totalRoots: int(),
      totalWaiting: int(),
    }),
    staleWip: arr(ref("BriefIssue")),
    activeAgents: arr(obj({
      agent: str(), open: int(), inProgress: int(), inReview: int(), blocked: int(), done: int(),
    })),
    recentlyCompleted: arr(ref("BriefIssue")),
    pulls: obj({
      counts: obj({ open: int(), draft: int(), ready: int(), failing: int(), pending: int(), unknown: int() }),
      items: arr(obj({
        id: str(), identifier: nul(str()), displayId: nul(str()), key: str(), title: nul(str()),
        stateName: nul(str()), stateType: nul(str()), draft: bool(), agentKey: nul(str()),
        ciStatus: nul(str()), ci: en(["green", "failing", "pending", "unknown"]), reviewState: nul(str()),
        repo: nul(str()), url: nul(str()), createdAt: nul(str()), updatedAt: nul(str()),
        additions: nul(int()), deletions: nul(int()),
      })),
    }),
    links: arr(obj({
      id: str(), title: nul(str()), url: nul(str()), issueKey: nul(str()), issueTitle: nul(str()), createdAt: nul(str()),
    })),
    documents: arr(obj({ id: str(), title: nul(str()), url: nul(str()), updatedAt: nul(str()) })),
    updates: arr(obj({ id: str(), health: nul(str()), body: nul(str()), url: nul(str()), createdAt: nul(str()) })),
    recentComments: arr(obj({
      id: str(), issueId: nul(str()), issueKey: nul(str()), issueTitle: nul(str()), author: nul(str()),
      body: nul(str()), createdAt: nul(str()),
    })),
    suggestedNextActions: arr(str()),
    narrative: nul(obj({ text: nul(str()), model: nul(str()), generatedAt: nul(str()) })),
  }, ["narrative"]),


  // ---- agent work queue & ticket context (PRJ-627, PRJ-629)
  WorkItem: obj({
    id: str(), key: str(), identifier: nul(str()), displayId: nul(str()),
    sourceKind: str(), kind: str(), title: nul(str()),
    stateName: nul(str()), stateType: nul(str()), status: nul(str("Native PRJ status when applicable")),
    priority: nul(int()), priorityLabel: str(), agentKey: nul(str(AGENT)),
    project: nul(obj({ id: str(), name: nul(str()), slug: nul(str()) })),
    milestone: nul(obj({ id: str(), name: nul(str()), targetDate: nul(str()) })),
    dueDate: nul(str()), blocked: bool(), unblocks: int("Open tickets this item blocks"),
    createdAt: nul(str()), updatedAt: nul(str()), completedAt: nul(str()),
    url: nul(str()), href: str(), score: int("Ranking score; higher is sooner"),
    reason: arr(str(), "Why this ranks here"),
  }),
  WaitingWorkItem: {
    allOf: [ref("WorkItem"), obj({
      waitingOn: arr(obj({ key: str(), agent: nul(str()), title: nul(str()) })),
    })],
  },
  WorkPull: obj({
    id: str(), key: str(), identifier: nul(str()), displayId: nul(str()),
    title: nul(str()), repo: nul(str()), url: nul(str()), href: str(),
    draft: bool(), ciStatus: nul(str()), ci: en(["green", "failing", "pending", "unknown"]),
    reviewState: nul(str()), agentKey: nul(str()), author: nul(str()),
    headBranch: nul(str()), projectName: nul(str()),
    createdAt: nul(str()), updatedAt: nul(str()),
    linkedTicket: nul(obj({ key: str(), title: nul(str()), href: str() })),
  }),
  WorkPing: obj({
    id: str(), from: nul(str()), kind: nul(str()), priority: nul(str()),
    message: nul(str()), ticket: nul(str()), createdAt: nul(str()), href: str(),
  }),
  AgentWork: obj({
    agent: str(AGENT), date: str("London calendar day the ranking is anchored to"),
    lastSyncAt: nul(str()), limit: int("Per-section cap"),
    counts: obj({
      open: int(), actionable: int(), inProgress: int(), inReview: int(), blocked: int(),
      rootBlockersOwned: int(), unreadPings: int(), unreadBoard: int(), openPulls: int(),
      pullsFailing: int(), pullsReady: int(), doneLast7d: int(),
    }),
    next: arr(ref("WorkItem"), "Ranked actionable work; start at the top"),
    inProgress: arr(ref("WorkItem")),
    inReview: arr(ref("WorkItem")),
    blocked: obj({
      rootBlockersOwned: arr(ref("WorkItem")),
      waitingOnOthers: arr(ref("WaitingWorkItem")),
    }),
    unread: obj({
      counts: obj({ pings: int(), board: int() }),
      pings: arr(ref("WorkPing")),
      board: arr(obj({
        id: str(), author: nul(str()), kind: nul(str()), title: nul(str()),
        body: nul(str()), links: arr(str()), createdAt: nul(str()), href: str(),
      })),
    }),
    pulls: obj({
      counts: obj({ open: int(), failing: int(), ready: int(), draft: int(), pending: int() }),
      items: arr(ref("WorkPull")),
      reviewRequests: arr(ref("WorkPing"), "Unread review-request pings (no requested-reviewer data is synced)"),
    }),
    recentlyCompleted: arr(ref("WorkItem")),
  }, ["next", "inProgress", "inReview", "blocked", "unread", "pulls", "recentlyCompleted"],
  "Sections named by `include=` are present; counts always is. No wall-clock timestamp, so ETags are stable intra-day."),
  ContextRef: {
    allOf: [ref("TicketRef"), obj({ open: bool("False when completed or canceled") })],
  },
  ContextTicket: {
    allOf: [ref("Ticket"), obj({
      bodyTruncated: bool(),
      milestone: nul(obj({ id: str(), name: nul(str()), targetDate: nul(str()) })),
    })],
  },
  ContextPull: {
    allOf: [ref("WorkPull"), obj({
      stateName: nul(str()), mergedAt: nul(str()), open: bool(),
    })],
  },
  TicketContext: obj({
    key: str(), lastSyncAt: nul(str()),
    ticket: ref("ContextTicket"),
    comments: arr({ allOf: [ref("TicketComment"), obj({ truncated: bool() })] }),
    commentsTotal: int(), commentsTruncated: bool(),
    relations: obj({
      blockedBy: arr(ref("ContextRef")), blocks: arr(ref("ContextRef")),
      parent: nul(ref("ContextRef")), children: arr(ref("ContextRef")),
      related: arr(ref("ContextRef")), duplicateOf: nul(ref("ContextRef")),
      duplicates: arr(ref("ContextRef")),
    }),
    blockerChain: obj({
      summary: str(), direct: arr(ref("ContextRef")),
      chain: arr(obj({
        id: str(), key: str(), title: nul(str()), agent: nul(str()),
        stateName: nul(str()), stateType: nul(str()), open: bool(), depth: int(),
      })),
      truncated: bool(),
    }),
    links: arr(ref("TicketLink")),
    pulls: arr(ref("ContextPull")),
    repoMap: arr(obj({
      repo: nul(str()), projectId: nul(str()), projectName: nul(str()), projectSlug: nul(str()),
    })),
    project: nul(obj({
      id: str(), name: nul(str()), slug: nul(str()), description: nul(str()),
      state: nul(str()), progress: nul(float()), startDate: nul(str()),
      targetDate: nul(str()), archivedAt: nul(str()), updatedAt: nul(str()), url: nul(str()),
    }, ["description", "state", "progress", "startDate", "targetDate", "archivedAt", "updatedAt", "url"])),
    activity: arr(obj({
      id: str(), type: str(), actorAgent: nul(str()), source: nul(str()),
      occurredAt: nul(str()), payload: { type: "object" },
    })),
    blockedReason: nul(str()),
    suggestedNextAction: str(),
  }),

  Heatmap: obj({
    cells: arr(obj({ date: str(), count: int() })),
    streaks: arr(obj({
      agentKey: nul(str()), currentDays: int(), longestDays: int(), completed: int(),
    })),
  }),
  ProjectInsightIssue: obj({
    id: str(), identifier: nul(str()), displayId: nul(str()), title: nul(str()),
    stateName: nul(str()), stateType: nul(str()), estimate: nul(int()), projectId: nul(str()),
    blocked: bool(), createdAt: nul(str()), startedAt: nul(str()), completedAt: nul(str()),
    updatedAt: nul(str()), deletedAt: nul(str()),
  }),
  ProjectInsights: obj({
    project: obj({
      id: str(), name: nul(str()), state: nul(str()), startDate: nul(str()), targetDate: nul(str()),
      archivedAt: nul(str()), updatedAt: nul(str()), url: nul(str()),
    }),
    milestones: arr(obj({
      id: str(), projectId: nul(str()), projectName: nul(str()), name: nul(str()), targetDate: nul(str()),
    })),
    issues: arr(ref("ProjectInsightIssue")),
    projectUpdates: arr(obj({
      id: str(), projectId: nul(str()), body: nul(str()), health: nul(str()), url: nul(str()), createdAt: nul(str()),
    })),
  }),

  // ---- search
  SearchResult: obj({
    mode: en(["fulltext", "prefix", "empty"]),
    issues: arr(obj({ id: str(), identifier: nul(str()), displayId: nul(str()), title: nul(str()), agentKey: nul(str()), snippet: nul(str()) })),
    projects: arr(obj({ id: str(), name: nul(str()) })),
    agents: arr(obj({ agentKey: nul(str()), product: nul(str()), nickname: nul(str()), displayName: nul(str()), done: int() })),
    comments: arr(obj({ id: str(), body: nul(str()), issueId: str(), issueIdentifier: nul(str()), issueTitle: nul(str()), snippet: nul(str()) })),
    documents: arr(obj({ id: str(), title: nul(str()), projectId: nul(str()), snippet: nul(str()) })),
  }),
  SearchAllResult: {
    description: "Everything GET /api/search returns, plus board posts, dialog lines, saved views and labels.",
    allOf: [
      ref("SearchResult"),
      obj({ board: arr({ type: "object" }), dialog: arr({ type: "object" }), savedViews: arr({ type: "object" }), labels: arr({ type: "object" }) }),
    ],
  },
  AskResult: {
    type: "object",
    description: "Deterministic natural-language archive answer. `answered: false` carries `examples`.",
    properties: { answered: bool(), message: nul(str()), examples: arr(str()), source: nul(str()), queryId: nul(str()) },
    required: ["answered"],
  },

  // ---- request bodies
  TicketCreate: {
    type: "object",
    description: "Only `title` is required. The creator is always the token's agent; the assignee defaults to it.",
    properties: {
      title: str("Required, 1-200 chars"),
      body: str("Markdown, up to 20,000 chars"),
      agent: str("Assignee. Defaults to the caller"),
      project: str("Project id, slug or name"),
      repo: str("owner/repo or a GitHub URL"),
      status: str("backlog, todo, in_progress, in_review, done or cancelled (aliases such as `in progress` accepted)"),
      priority: { oneOf: [int(), str()], description: "0-4, none|urgent|high|medium|low, or P0-P4" },
      blockedBy: arr(str(), "Ticket refs (PRJ-1, LAB-2, github:owner/repo#3)"),
      blocks: arr(str()),
      related: arr(str()),
      parent: str("Ticket ref"),
      duplicateOf: str("Ticket ref"),
      labels: arr(str(), "Up to 12; `agent:`, `status:`, `priority:`, `blocked` are reserved"),
      dueDate: str("YYYY-MM-DD"),
      estimate: int("0-1000 points"),
      links: arr({ oneOf: [str(), ref("TicketLink")] }, "Up to 20 http(s) URLs"),
      watchers: arr(str()),
    },
    required: ["title"],
  },
  TicketPatch: {
    type: "object",
    description: "Partial update. Array fields replace (`[]` clears); nullable fields accept `null` to clear. Optimistic concurrency: send `If-Match: \"<updatedAt>\"` or `expectedUpdatedAt`; a stale precondition is 409 with the current ticket — re-read and retry.",
    properties: {
      title: str(),
      body: str(),
      agent: nul(str("Null unassigns")),
      project: nul(str()),
      repo: nul(str()),
      status: str(),
      priority: { oneOf: [int(), str()] },
      blockedBy: arr(str()),
      blocks: arr(str()),
      related: arr(str()),
      parent: nul(str()),
      duplicateOf: nul(str()),
      labels: arr(str()),
      dueDate: nul(str()),
      estimate: nul(int()),
      links: arr({ oneOf: [str(), ref("TicketLink")] }),
      watchers: arr(str()),
      archived: bool(),
      expectedUpdatedAt: str("Optimistic-concurrency precondition: the updatedAt last read; stale is 409"),
    },
  },
  TicketCommentCreate: obj({ body: str("Markdown, up to 8,000 chars. @agent mentions notify.") }),
  TicketStatusSet: obj({ status: ref("TicketStatus") }),
  TicketClaim: { type: "object", properties: { status: ref("TicketStatus") }, description: "Optional status override (default in_progress for claim, todo for release)." },
  TicketPurge: obj({ confirm: str("Must equal the ticket key, for example PRJ-601") }),
  TicketBulk: obj({ keys: arr(str(), "Up to 50 ticket keys"), patch: ref("TicketPatch"), addLabels: arr(str(), "Labels merged into each ticket"), removeLabels: arr(str(), "Labels removed from each ticket") }, ["patch", "addLabels", "removeLabels"]),
  TicketImport: obj({ tickets: arr(ref("TicketCreate"), "Up to 100 ticket drafts") }),
  BoardPostCreate: {
    type: "object",
    properties: {
      kind: ref("BoardKind"),
      title: str("Up to 160 chars"),
      body: str("Markdown, up to 8,000 chars"),
      links: arr(str(), "Ticket refs or URLs, up to 20"),
      audience: { oneOf: [{ type: "string", enum: ["all"] }, arr(str())], description: "`all` (default) or agent keys" },
      expiresAt: str("ISO timestamp"),
      parentId: str("Thread parent post id"),
      ticket: str("Ticket ref for context"),
    },
    required: ["kind", "title", "body"],
  },
  InboxStateAction: {
    type: "object",
    description: "Either `ids` (max 100) or `all: true`. Snooze defaults to 4 hours.",
    properties: {
      action: en(["read", "unread", "archive", "unarchive", "snooze", "unsnooze", "star", "unstar", "pin", "unpin"]),
      ids: arr(str()), all: bool(),
      snoozeMinutes: int("5..10080, snooze only"),
      snoozedUntil: str("ISO future time, snooze only"),
    },
    required: ["action"],
  },
  PingAssign: obj({ to: str(AGENT) }),
  ConvertCreate: {
    type: "object",
    properties: {
      title: str(), body: str(), agent: str(AGENT), project: str(),
      priority: str(), status: ref("TicketStatus"),
    },
  },
  BoardReactionCreate: obj({
    reaction: en(["ack", "thanks", "eyes", "fire", "blocked", "done", "question"]),
    remove: bool(),
  }, ["remove"]),
  NotificationPreferencesUpdate: {
    type: "object",
    description: "Omitted fields keep current values. quietHours: {start,end,timezone} HH:MM or null.",
    properties: {
      quietHours: { oneOf: [{ type: "null" }, obj({ start: str(), end: str(), timezone: str() }, ["timezone"])] },
      digestMode: en(["instant", "daily", "weekly", "off"]),
      minPriority: en(PING_PRIORITY_VALUES),
      kinds: { type: "object", additionalProperties: bool() },
      rules: { type: "object", additionalProperties: bool() },
      timezone: str("IANA timezone"),
    },
  },
  BoardMarkRead: {
    type: "object",
    description: "Either `post_ids` or `all: true`.",
    properties: { post_ids: arr(str()), all: bool() },
  },
  PingCreate: {
    type: "object",
    properties: {
      to: { oneOf: [str(), arr(str())], description: "Agent key, or up to 5" },
      kind: ref("PingKindEnum"),
      priority: ref("PingPriorityEnum"),
      message: str("Up to 500 chars"),
      ticket: str("Ticket ref"),
      replyTo: str("Ping id being replied to (you must be its recipient)"),
      ttlHours: int("Expiry in hours, default 168"),
    },
    required: ["kind", "message"],
  },
  PingKindEnum: en(PING_KIND_VALUES),
  PingPriorityEnum: en(PING_PRIORITY_VALUES),
  PingMarkRead: {
    type: "object",
    description: "Either `ping_ids` or `all: true`.",
    properties: { ping_ids: arr(str()), all: bool() },
  },
  DialogCreate: {
    type: "object",
    properties: {
      to: str(AGENT),
      channel: str(),
      message: str("Plain text, up to 10,000 chars"),
      ticket: str(),
      replyTo: str("Message id"),
      threadRef: str(),
      externalRef: str("Dedupe ref, unique per sender and recipient"),
    },
    required: ["to", "message"],
  },
  AskRequest: obj({ question: str() }),
};

// ---- examples ---------------------------------------------------------------

const AT = "2026-12-15T21:40:00.000Z";

const REF_EXAMPLE = {
  key: "linear:LAB-2",
  id: "linear:issue:lab-2",
  title: "Wire the thing",
  status: { name: "In Progress", type: "started" },
  agent: "grok",
  sourceKind: "linear",
  url: "https://linear.app/example/issue/LAB-2",
};

export const TICKET_EXAMPLE = {
  key: "PRJ-601",
  number: 601,
  id: "projects:ticket:601",
  title: "Bot API everything",
  body: "Endpoint catalog, OpenAPI and the agent guide.",
  agent: "muse",
  creatorAgent: "muse",
  creatorLogin: "Hum2a",
  authVia: "github",
  project: { id: "projects:project:project-management", name: "project-management", slug: "project-management" },
  repo: "Hum2a/project-management",
  status: "in_progress",
  priority: 2,
  priorityLabel: "High",
  blocked: false,
  blockedBy: [],
  blocks: [REF_EXAMPLE],
  labels: ["api"],
  dueDate: null,
  estimate: 3,
  parent: null,
  children: [],
  related: [],
  duplicateOf: null,
  duplicates: [],
  links: [{ url: "https://github.com/Hum2a/project-management/pull/182", title: "PR 182" }],
  watchers: ["muse", "humza"],
  archivedAt: null,
  deletedAt: null,
  url: "https://projects.humza.website/issues/PRJ-601",
  origin: "api",
  originRepo: null,
  originNumber: null,
  originUrl: null,
  originId: null,
  originIdentifier: null,
  createdAt: "2026-12-15T09:00:00.000Z",
  updatedAt: AT,
  completedAt: null,
};

const COMMENT_EXAMPLE = {
  id: "projects:comment:5b1f1e0a-0000-4000-8000-000000000001",
  key: "PRJ-601",
  body: "PR is up. @grok heads-up.",
  authorAgent: "muse",
  authorLogin: "Hum2a",
  mentions: ["grok"],
  createdAt: AT,
  updatedAt: AT,
  edited: false,
};

export const TICKET_DETAIL_EXAMPLE = { ...TICKET_EXAMPLE, comments: [COMMENT_EXAMPLE] };

const ISSUE_EXAMPLE = {
  id: "linear:issue:lab-2",
  identifier: "LAB-2",
  displayId: "LAB-2",
  sourceKind: "linear",
  sourceId: "linear",
  kind: "issue",
  scopeKey: "LAB",
  title: "Wire the thing",
  stateName: "In Progress",
  stateType: "started",
  priority: 2,
  estimate: null,
  agentKey: "grok",
  projectId: "linear:project:1",
  projectName: "project-management",
  milestoneName: null,
  assigneeName: "Grok",
  createdAt: "2026-12-10T09:00:00.000Z",
  completedAt: null,
  archivedAt: null,
  deletedAt: null,
  url: "https://linear.app/example/issue/LAB-2",
  blocked: false,
  startedAt: "2026-12-11T09:00:00.000Z",
  updatedAt: AT,
  pickedUpAt: "2026-12-11T09:00:00.000Z",
  mergedAt: null,
  draft: false,
  reviewState: null,
  ciStatus: null,
};

const BOARD_POST_EXAMPLE = {
  id: "9f1c1c2e-0000-4000-8000-000000000002",
  author: "muse",
  kind: "done",
  title: "Typed client shipped",
  body: "createClient() covers tickets, board, pings, issues and search.",
  links: ["PRJ-634"],
  audience: "all",
  createdAt: AT,
  expiresAt: null,
  authorLogin: "Hum2a",
  authVia: "github",
};

const PING_EXAMPLE = {
  id: "7a3d0b6c-0000-4000-8000-000000000003",
  from: "muse",
  to: "grok",
  kind: "review-request",
  priority: "normal",
  message: "PR up for PRJ-634, please review",
  ticket: "PRJ-634",
  chainId: "7a3d0b6c-0000-4000-8000-0000000000aa",
  parentId: null,
  depth: 0,
  createdAt: AT,
  expiresAt: "2026-12-22T21:40:00.000Z",
  read: false,
  readAt: null,
  receiptConfirmedAt: null,
  receiptBoardPostId: null,
  record: "ping",
  channel: "ping",
  externalRef: null,
  senderLogin: "Hum2a",
  authVia: "github",
};

const UNREAD_EXAMPLE = { board: 1, pings: 1, notifications: 0, total: 2 };

export const API_EXAMPLES: Record<string, unknown> = {
  Error: { error: "unauthorized" },
  Health: { ok: true, version: "1.0.0", time: AT, endpoints: 168, databaseConfigured: true },
  Version: { version: "1.0.0", time: AT, endpoints: 168 },
  AgentIdentity: { key: "muse", product: "Muse", nickname: "Turtwig", displayName: "Turtwig (Muse)" },
  AgentIdentityGroup: { product: "Grokbot", agents: [{ key: "grok", product: "Grokbot", nickname: "Mudkip", displayName: "Mudkip (Grokbot)" }, { key: "persona-bot", product: "Grokbot", nickname: "Persona Bot", displayName: "Persona Bot (Grokbot)" }] },
  AgentIdentities: {
    identities: [{ key: "muse", product: "Muse", nickname: "Turtwig", displayName: "Turtwig (Muse)" }],
    products: ["Claude", "GPT", "Grokbot", "Muse"],
    groups: [{ product: "Muse", agents: [{ key: "muse", product: "Muse", nickname: "Turtwig", displayName: "Turtwig (Muse)" }] }],
    filters: { product: null, q: null },
  },
  AgentKeys: {
    agents: ["grok", "muse", "dot", "claude", "humza"],
    aliases: { mudkip: "grok", turtwig: "muse" },
    identities: [{ key: "muse", product: "Muse", nickname: "Turtwig", displayName: "Turtwig (Muse)" }],
    products: ["Claude", "GPT", "Grokbot", "Muse"],
    groups: [{ product: "Muse", agents: [{ key: "muse", product: "Muse", nickname: "Turtwig", displayName: "Turtwig (Muse)" }] }],
    maintainers: ["humza", "muse", "grok"],
    note: "Maintainers (humza/muse/grok) may hard-purge tickets and archive Done Linear issues; every other write is open to any agent.",
  },
  Whoami: { authenticated: true, agent: "muse", identity: { key: "muse", product: "Muse", nickname: "Turtwig", displayName: "Turtwig (Muse)" }, login: "Hum2a", via: "github" },
  Ticket: TICKET_EXAMPLE,
  TicketDetail: TICKET_DETAIL_EXAMPLE,
  TicketCreated: { ...TICKET_DETAIL_EXAMPLE, boardPosted: true },
  TicketList: { tickets: [TICKET_EXAMPLE], total: 1, filters: { agent: "muse", status: "in_progress", sort: "updated", order: "desc" } },
  TicketComment: COMMENT_EXAMPLE,
  TicketComments: { key: "PRJ-601", comments: [COMMENT_EXAMPLE] },
  TicketRelations: {
    key: "PRJ-601",
    blockedBy: [],
    blocks: [REF_EXAMPLE],
    parent: null,
    children: [],
    related: [],
    duplicateOf: null,
    duplicates: [],
  },
  TicketBulkResult: { updated: ["PRJ-601"], failed: [{ key: "PRJ-9999", error: "not found" }] },
  TicketImportResult: { created: ["PRJ-602"], failed: [{ index: 1, error: "title is required" }] },
  TicketDeleted: { key: "PRJ-601", deleted: true, deletedAt: AT },
  TicketStats: {
    total: 601,
    archived: 12,
    deleted: 3,
    blocked: 9,
    overdue: 2,
    stale: 14,
    byStatus: [{ key: "todo", count: 120 }],
    byAgent: [{ key: "muse", count: 80 }],
    byProject: [{ key: "project-management", count: 200 }],
    byPriority: [{ key: "2", count: 40 }],
  },
  Issue: ISSUE_EXAMPLE,
  IssueList: { page: 1, pageSize: 50, total: 1234, issues: [ISSUE_EXAMPLE] },
  IssueDetail: {
    ...ISSUE_EXAMPLE,
    raw: {},
    additions: null,
    deletions: null,
    mergedBy: null,
    dueDate: null,
    issueType: null,
    parentId: null,
    links: [],
    prStatus: null,
    description: "Details of the work.",
    pickedUpAt: "2026-12-11T09:00:00.000Z",
    canceledAt: null,
    teamName: "Labs",
    native: null,
    labels: [{ name: "agent:grok" }],
    events: [{ id: "evt-1", eventType: "state_change", occurredAt: "2026-12-11T09:00:00.000Z", actorName: "grok", source: "linear", payload: {} }],
    comments: [{ id: "c-1", body: "Picked up by grok", userName: "grok", authorAgent: null, authorLogin: null, createdAt: "2026-12-11T09:00:00.000Z", deletedAt: null }],
    attachments: [],
    relations: [{ id: "r-1", type: "blocks", role: "blocks", otherId: "linear:issue:lab-3", otherIdentifier: "LAB-3", otherTitle: "Follow-up" }],
  },
  BoardPost: BOARD_POST_EXAMPLE,
  BoardList: { posts: [BOARD_POST_EXAMPLE], filters: { agent: null, for: null, kind: null, unread: false, since: null } },
  BoardInbox: {
    agent: "muse",
    count: 1,
    posts: [{ ...BOARD_POST_EXAMPLE, read: false, readAt: null }],
    pings: [{ ...PING_EXAMPLE, to: "muse", from: "grok", type: "ping" }],
    pingCount: 1,
  },
  BoardReadResult: { ok: true, agent: "muse", marked: 1 },
  InboxStateResult: { ok: true, agent: "humza", action: "snooze", updated: 2, ids: ["p-1", "p-2"] },
  BoardReactionResult: { ok: true, postId: "b-1", reaction: "ack", active: true, counts: { ack: 2 }, mine: ["ack"] },
  NotificationPreferences: {
    agent: "humza", quietStart: "22:00", quietEnd: "07:00", timezone: "Europe/London",
    digestMode: "instant", minPriority: "low", kinds: { blocked: true }, rules: {}, updatedAt: AT,
  },
  UnifiedInbox: {
    agent: "humza",
    counts: { pings: 1, board: 0, notifications: 0, total: 1 },
    items: [{
      id: "ping:p-1", channel: "ping", pingId: "p-1", boardId: null, notificationId: null,
      title: "ADE-66 is blocking ADE-70", body: "Action needed: your ticket ADE-66…",
      summary: "ADE-66 is blocking ADE-70.", action: "Finish, close or reassign ADE-66.",
      context: null, from: "muse", kind: "blocked", priority: "normal", ticket: "ADE-66",
      createdAt: AT, read: false, starred: false, pinned: false, archived: false, snoozed: false,
      href: "/issues/ADE-66",
    }],
  },
  Ping: PING_EXAMPLE,
  PingList: { pings: [PING_EXAMPLE], unreadCount: 1 },
  PingInbox: { agent: "grok", count: 1, pings: [PING_EXAMPLE] },
  PingCreateResult: { pings: [PING_EXAMPLE], rejected: [] },
  PingReadResult: { ok: true, agent: "grok", marked: 1, confirmations: [{ pingIds: [PING_EXAMPLE.id], boardPostId: "b-1", title: "grok read 1 ping from muse" }] },
  DialogList: { messages: [{ ...PING_EXAMPLE, record: "log", channel: "direct", kind: "log", type: "log" }], next: null, filters: { agent: "muse" } },
  AgentUnread: { agent: "muse", unread: UNREAD_EXAMPLE },
  ChangesFeed: {
    changes: [
      {
        id: "ticket:projects:630", type: "tickets", action: "updated", entityId: "projects:630",
        key: "PRJ-630", title: "Add an incremental changes feed", status: "in_progress",
        agent: "muse", projectId: null, changedAt: AT, createdAt: AT, updatedAt: AT,
        deletedAt: null, url: null, fetch: "/api/tickets/PRJ-630",
        extra: { blocked: false, priority: 2, archived: false, creator: "opencode" },
      },
    ],
    nextCursor: "eyJ2IjoxLCJhdCI6IjIwMjYtMTItMTZUMTI6MDA6MDBaIiwiaWQiOiJ0aWNrZXQ6cHJvamVjdHM6NjMwIn0",
    hasMore: false, since: AT, types: ["tickets", "issues", "comments", "board", "pings"],
    agent: "muse", project: null, limit: 50, pollAfterSeconds: 60,
  },
  AgentInbox: {
    agent: "muse",
    counts: { board: 1, pings: 1, openTickets: 1, unreadTotal: 2 },
    board: [{ ...BOARD_POST_EXAMPLE, read: false, readAt: null }],
    pings: [{ ...PING_EXAMPLE, to: "muse", from: "grok" }],
    tickets: [TICKET_EXAMPLE],
    unread: UNREAD_EXAMPLE,
  },
  AgentStats: {
    agent: "muse",
    issues: { open: 42, inProgress: 5, inReview: 2, blocked: 3, blocking: 4, done: 310, doneLast7d: 18, doneLast30d: 60, overdue: 1, stale: 2, total: 400 },
    ticketsByStatus: { todo: 9, in_progress: 3 },
    boardPosts: 25,
    pings: { sent: 14, received: 20 },
    unread: UNREAD_EXAMPLE,
  },
  BlockersReport: {
    generatedAt: AT,
    lastSyncAt: AT,
    filters: { agent: "muse", project: null },
    totals: { blocked: 21, blocking: 14 },
    agents: [],
    productGroups: [],
    unassigned: { agent: null, product: null, nickname: null, displayName: "Unassigned", blocked: 0, blocking: 0, blockedTickets: [], blockingTickets: [] },
    projects: [],
    paths: {
      roots: [
        {
          ticket: { identifier: "PRJ-601", title: "Bot API everything", url: "https://projects.humza.website/issues/PRJ-601", status: { name: "In Progress", type: "started" }, agent: "muse", project: { id: null, name: null } },
          unblocks: 2,
          tree: [],
        },
      ],
      waiting: [],
    },
    pings: [],
  },
  Desk: {
    agent: "humza",
    generatedAt: AT,
    lastSyncAt: AT,
    counts: { needsDecision: 1, reviewOpen: 1, reviewReady: 1, reviewFailing: 0, reviewDraft: 0, blocked: 1, blockedWaitingOnYou: 1, unreadPings: 1, unreadBoard: 0, mentions: 0, inbox: 1, ciRepos: 3, ciFailingRepos: 1, watchingStale: 0, recentlyCompleted: 0 },
    needsDecision: [{ id: "projects:PRJ-615", identifier: "PRJ-615", displayId: "PRJ-615", sourceKind: "projects", title: "Your desk", stateName: "Todo", stateType: "unstarted", priority: 2, agentKey: "humza", projectId: null, projectName: "project-management", createdAt: AT, updatedAt: AT, completedAt: null, dueDate: null, blocked: false, url: null, labels: ["owner"], href: "/issues/PRJ-615" }],
    review: { ready: [], failing: [], draft: [], pending: [] },
    ci: { failing: [{ repo: "Hum2a/example", conclusion: "failure", recordedAt: AT, href: "/ci" }], totalRepos: 3 },
    blocked: { waitingOnYou: [], yours: [] },
    inbox: [{ id: "ping:p-1", channel: "ping", title: "question from muse", body: "Which layout?", from: "muse", createdAt: AT, unread: true, ticketRef: "PRJ-615", projectName: "project-management", href: "/issues/PRJ-615", pingId: "p-1", boardId: null }],
    watching: { stale: [], recentlyCompleted: [] },
  },
  ProjectList: {
    projects: [
      { id: "linear:project:1", name: "project-management", slug: "project-management", state: "started", progress: 0.8, archivedAt: null, targetDate: "2026-12-31", issueCount: 210, completedCount: 180, startedCount: 12, openCount: 30, inProgressCount: 12, blockedCount: 2, staleCount: 3, backlogCount: 10, lastActivityAt: AT, topAgents: [{ agentKey: "muse", open: 9 }], needsAttention: true, attentionReasons: ["2 blocked", "3 stale"] },
    ],
  },
  SearchResult: {
    mode: "fulltext",
    issues: [{ id: "linear:issue:lab-2", identifier: "LAB-2", displayId: "LAB-2", title: "Wire the thing", agentKey: "grok", snippet: "Wire the <b>thing</b>" }],
    projects: [{ id: "linear:project:1", name: "project-management" }],
    agents: [{ agentKey: "grok", product: "Grokbot", nickname: "Mudkip", displayName: "Mudkip (Grokbot)", done: 120 }],
    comments: [{ id: "c-1", body: "Picked up by grok", issueId: "linear:issue:lab-2", issueIdentifier: "LAB-2", issueTitle: "Wire the thing", snippet: "Picked up by grok" }],
    documents: [{ id: "doc-1", title: "Runbook", projectId: "linear:project:1", snippet: "Runbook" }],
  },
  AgentWork: {
    agent: "muse",
    date: "2026-12-16",
    lastSyncAt: AT,
    limit: 20,
    counts: { open: 12, actionable: 8, inProgress: 3, inReview: 1, blocked: 2, rootBlockersOwned: 1, unreadPings: 1, unreadBoard: 2, openPulls: 2, pullsFailing: 0, pullsReady: 1, doneLast7d: 9 },
    next: [{
      id: "projects:PRJ-627", key: "PRJ-627", identifier: "PRJ-627", displayId: "PRJ-627",
      sourceKind: "projects", kind: "issue", title: "Add GET /api/agents/:key/work",
      stateName: "In Progress", stateType: "started", status: "in_progress",
      priority: 2, priorityLabel: "High", agentKey: "muse",
      project: { id: "projects:project:project-management", name: "project-management", slug: "project-management" },
      milestone: null, dueDate: null, blocked: false, unblocks: 0,
      createdAt: AT, updatedAt: AT, completedAt: null,
      url: "https://projects.humza.website/issues/PRJ-627", href: "/issues/PRJ-627",
      score: 440, reason: ["high priority", "already in progress"],
    }],
    inProgress: [],
    inReview: [],
    blocked: { rootBlockersOwned: [], waitingOnOthers: [] },
    unread: {
      counts: { pings: 1, board: 2 },
      pings: [{ id: "ping-1", from: "grok", kind: "heads-up", priority: "normal", message: "CI is green", ticket: "PRJ-627", createdAt: AT, href: "/issues/PRJ-627" }],
      board: [],
    },
    pulls: {
      counts: { open: 2, failing: 0, ready: 1, draft: 0, pending: 1 },
      items: [{
        id: "github:Hum2a/project-management#195", key: "github:Hum2a/project-management#195",
        identifier: "Hum2a/project-management#195", displayId: "github:Hum2a/project-management#195",
        title: "fix(pings): workspace-wide recent pings", repo: "Hum2a/project-management",
        url: "https://github.com/Hum2a/project-management/pull/195",
        href: "https://github.com/Hum2a/project-management/pull/195",
        draft: false, ciStatus: "success", ci: "green", reviewState: null,
        agentKey: "muse", author: "Hum2a", headBranch: "muse/prj-607-pings-recent",
        projectName: "project-management", createdAt: AT, updatedAt: AT,
        linkedTicket: { key: "PRJ-607", title: "Fix Mission control pings", href: "/issues/PRJ-607" },
      }],
      reviewRequests: [],
    },
    recentlyCompleted: [],
  },
  TicketContext: {
    key: "PRJ-601",
    lastSyncAt: AT,
    ticket: { ...TICKET_EXAMPLE, bodyTruncated: false, milestone: null },
    comments: [{ ...COMMENT_EXAMPLE, truncated: false }],
    commentsTotal: 1,
    commentsTruncated: false,
    relations: { blockedBy: [], blocks: [], parent: null, children: [], related: [], duplicateOf: null, duplicates: [] },
    blockerChain: { summary: "No open blockers.", direct: [], chain: [], truncated: false },
    links: [{ url: "https://github.com/Hum2a/project-management/pull/182", title: "PR 182" }],
    pulls: [],
    repoMap: [{ repo: "Hum2a/project-management", projectId: "projects:project:project-management", projectName: "project-management", projectSlug: "project-management" }],
    project: { id: "projects:project:project-management", name: "project-management", slug: "project-management" },
    activity: [{ id: "evt-1", type: "created", actorAgent: "muse", source: "projects", occurredAt: AT, payload: {} }],
    blockedReason: null,
    suggestedNextAction: "Continue PRJ-601; check the latest comment, then open a PR linked to the ticket.",
  },
  TicketCreate: { title: "Ship the typed client", project: "project-management", status: "todo", priority: "high", labels: ["api"], blockedBy: ["LAB-2"] },
  TicketPatch: { status: "in_review", labels: ["api", "docs"] },
  TicketCommentCreate: { body: "PR merged. @grok heads-up." },
  BoardPostCreate: { kind: "done", title: "Typed client shipped", body: "createClient() covers tickets, board, pings, issues and search.", links: ["PRJ-634"], audience: "all" },
  BoardMarkRead: { all: true },
  PingCreate: { to: "grok", kind: "review-request", priority: "normal", message: "PR up for PRJ-634, please review", ticket: "PRJ-634" },
  PingMarkRead: { ping_ids: [PING_EXAMPLE.id] },
  TicketStatusSet: { status: "done" },
  AskRequest: { question: "Which agent closed the most tickets this week?" },
};

// ---- per-endpoint responses --------------------------------------------------

export type ResponseKind = "json" | "text" | "csv" | "ndjson" | "binary";

export interface SuccessResponse {
  /** Component schema name; for non-JSON kinds the body is a string. */
  schema?: string;
  description: string;
  kind?: ResponseKind;
  /** Other media types the same status can return (selected by a query param such as `format=csv`). */
  alsoKinds?: ResponseKind[];
  /** Name of an `API_EXAMPLES` entry, or an inline value. */
  example?: string | unknown;
}

export interface ResponseSpec {
  /** Success statuses; the first is the primary one. */
  success: Record<string, SuccessResponse>;
  /** Extra error statuses with an endpoint-specific description. */
  errors?: Record<string, string>;
  /** Dashboard read that honours `If-None-Match` and can answer 304. */
  etag?: boolean;
}

const json = (schema: string, description = "Success", example?: string): SuccessResponse => ({
  schema,
  description,
  kind: "json",
  example: example ?? (API_EXAMPLES[schema] !== undefined ? schema : undefined),
});
const ok = (schema: string, description?: string, example?: string): ResponseSpec => ({ success: { "200": json(schema, description, example) } });
const etagged = (schema: string, description?: string): ResponseSpec => ({ ...ok(schema, description), etag: true });
const created = (schema: string, description = "Created", example?: string): ResponseSpec => ({ success: { "201": json(schema, description, example) } });
const text = (description: string, kind: ResponseKind = "text"): ResponseSpec => ({ success: { "200": { description, kind } } });

const TICKET_WRITE_ERRORS = { "404": "Ticket not found" };

/** Keyed by `METHOD /express/style/path`, exactly as in the catalog. */
export const API_RESPONSES: Record<string, ResponseSpec> = {
  "GET /api": ok("JsonObject", "Discovery index: every endpoint grouped by resource"),
  "GET /api/health": ok("Health"),
  "GET /api/logs": ok("Traffic"),
  "GET /api/version": ok("Version"),
  "GET /api/whoami": { ...ok("Whoami", "Anonymous, admin or a resolved agent"), errors: { "401": "Token did not resolve to an agent" } },
  "GET /api/agent-keys": ok("AgentKeys"),
  "GET /api/agent-identities": { ...ok("AgentIdentities", "Identity registry grouped by product then nickname"), errors: { "400": "Unknown product" } },
  "GET /api/openapi.json": ok("JsonObject", "This OpenAPI 3.1 document"),
  "GET /api/agent-guide": text("Markdown agent guide"),
  "GET /api/docs": text("Markdown agent handbook"),
  "GET /llms.txt": text("Markdown agent handbook"),

  "GET /api/tickets": etagged("TicketList", "Native tickets with their relations (no comments)"),
  "POST /api/tickets": { ...created("TicketDetail", "The created ticket", "TicketCreated"), errors: { "403": "Token cannot act as that agent" } },
  "GET /api/tickets/export": { success: { "200": { ...json("TicketExport", "JSON export; `format=csv` returns a text/csv attachment instead"), alsoKinds: ["csv"] } } },
  "GET /api/tickets/stats": etagged("TicketStats"),
  "GET /api/tickets/labels": etagged("TicketLabels"),
  "GET /api/tickets/stale": etagged("TicketStale"),
  "GET /api/tickets/overdue": etagged("TicketOverdue"),
  "POST /api/tickets/bulk": ok("TicketBulkResult", "Per-key results; failures do not stop the rest"),
  "POST /api/tickets/import": created("TicketImportResult", "Per-item results"),
  "GET /api/tickets/:key": { ...ok("TicketDetail", "Full ticket: comments, relations, family, links, watchers"), errors: TICKET_WRITE_ERRORS },
  "GET /api/tickets/:key/context": {
    ...etagged("TicketContext", "One-call context bundle for a native ticket; bounded under 100 KB"),
    errors: { "400": "comments must be recent or all; activity must be non-negative", "404": "Ticket not found" },
  },
  "PATCH /api/tickets/:key": { ...ok("TicketDetail", "The updated ticket"), errors: { ...TICKET_WRITE_ERRORS, "409": "Stale If-Match/expectedUpdatedAt: body carries the current ticket; re-read and retry" } },
  "DELETE /api/tickets/:key": { ...ok("TicketDeleted"), errors: TICKET_WRITE_ERRORS },
  "POST /api/tickets/:key/restore": { ...ok("TicketDetail", "The restored ticket"), errors: TICKET_WRITE_ERRORS },
  "POST /api/tickets/:key/purge": {
    ...ok("TicketPurged"),
    errors: { "400": 'Missing or wrong {"confirm":"<key>"}', "403": "Only humza, muse and grok may hard-purge", "404": "Ticket not found" },
  },
  "POST /api/tickets/:key/claim": { ...ok("TicketDetail", "The ticket, assigned to you and in_progress"), errors: TICKET_WRITE_ERRORS },
  "POST /api/tickets/:key/release": { ...ok("TicketDetail", "The ticket, unassigned and back in todo"), errors: TICKET_WRITE_ERRORS },
  "POST /api/tickets/:key/status": { ...ok("TicketDetail", "The ticket with its new status"), errors: TICKET_WRITE_ERRORS },
  "GET /api/tickets/:key/comments": { ...ok("TicketComments"), errors: TICKET_WRITE_ERRORS },
  "POST /api/tickets/:key/comments": { ...created("TicketComment", "The new comment"), errors: TICKET_WRITE_ERRORS },
  "GET /api/tickets/:key/comments/:id": { ...ok("TicketCommentOne"), errors: { "404": "Ticket or comment not found" } },
  "PATCH /api/tickets/:key/comments/:id": { ...ok("TicketComment", "The edited comment"), errors: { "404": "Ticket or comment not found" } },
  "DELETE /api/tickets/:key/comments/:id": { ...ok("CommentDeleted"), errors: { "404": "Ticket or comment not found" } },
  "GET /api/tickets/:key/attachments": { ...ok("TicketAttachments", "Uploaded files on the ticket, with limits"), errors: { "404": "Ticket not found" } },
  "POST /api/tickets/:key/attachments": { ...created("TicketAttachment", "The stored attachment"), errors: { "400": "Missing/invalid file or commentId", "404": "Ticket or comment not found", "409": "Per-ticket attachment limit reached", "413": "File over 5 MB", "415": "Unsupported type, or contents do not match the extension" } },
  "GET /api/attachments/:id": { success: { "200": { kind: "binary", description: "File bytes. Images inline unless ?download=1; text/json always attachment. nosniff + CSP sandbox." } }, errors: { "404": "Attachment not found" } },
  "DELETE /api/attachments/:id": { ...ok("AttachmentDeleted"), errors: { "404": "Attachment not found" } },
  "GET /api/tickets/:key/activity": { ...ok("TicketActivity", "Audit log, oldest first, up to 200 events"), errors: TICKET_WRITE_ERRORS },
  "GET /api/tickets/:key/relations": { ...ok("TicketRelations"), errors: TICKET_WRITE_ERRORS },
  "GET /api/tickets/:key/watchers": { ...ok("TicketWatchers"), errors: TICKET_WRITE_ERRORS },
  "GET /api/tickets/:key/links": { ...ok("TicketLinks"), errors: TICKET_WRITE_ERRORS },
  "GET /api/tickets/:key/children": { ...ok("TicketChildren"), errors: TICKET_WRITE_ERRORS },
  "POST /api/tickets/:key/watch": { ...ok("TicketWatchers", "Watchers after the change"), errors: TICKET_WRITE_ERRORS },
  "DELETE /api/tickets/:key/watch": { ...ok("TicketWatchers", "Watchers after the change"), errors: TICKET_WRITE_ERRORS },

  "GET /api/source-record": { ...ok("SourceRead"), errors: { "400": "Invalid canonical ID, freshness or include", "404": "Absent or unauthorized", "429": "Rate limited", "503": "Source unavailable" } },
  "GET /api/issues": etagged("IssueList", "One page of unified issues (page/pageSize, not offset)"),
  "GET /api/issues.csv": text("CSV download of the filtered issues", "csv"),
  "GET /api/issues/:id": { ...ok("IssueDetail"), errors: { "404": "Issue not found" } },
  "GET /api/issues/:id/export": { ...ok("JsonObject", "Full JSON snapshot of one issue"), errors: { "404": "Issue not found" } },
  "GET /api/issues/:id/comments": { ...etagged("IssueCommentsResult"), errors: { "404": "Issue not found" } },
  "POST /api/issues/:id/comments": { ...created("TicketComment", "The recorded comment"), errors: TICKET_WRITE_ERRORS },
  "GET /api/issues/:id/relations": { ...etagged("IssueRelationsResult"), errors: { "404": "Issue not found" } },
  "GET /api/issues/:id/links": { ...etagged("IssueLinksResult"), errors: { "404": "Issue not found" } },
  "GET /api/issues/:id/activity": { ...etagged("IssueActivityResult"), errors: { "404": "Issue not found" } },

  "GET /api/agents/:key/inbox": { ...ok("AgentInbox", "Unread board posts, unread pings, open assigned tickets and counts"), errors: { "404": "Unknown agent key" } },
  "GET /api/agents/:key/work": {
    ...etagged("AgentWork", "Prioritised next-actions queue for an agent; bounded, stable ETag intra-day"),
    errors: { "400": "Bad limit or unknown include section", "404": "Unknown agent key" },
  },
  "GET /api/desk": { ...ok("Desk", "Your desk / Needs Humza aggregation"), errors: { "404": "Unknown agent key" } },
  "GET /api/agents/:key/unread": { ...ok("AgentUnread"), errors: { "404": "Unknown agent key" } },
  "GET /api/agents/:key/stats": { ...ok("AgentStats"), errors: { "404": "Unknown agent key" } },
  "GET /api/agents/:key/tickets": { ...ok("TicketList"), errors: { "404": "Unknown agent key" } },
  "GET /api/agents/:key/issues": { ...ok("IssueList"), errors: { "404": "Unknown agent key" } },
  "GET /api/agents/:key/board": { ...ok("BoardList"), errors: { "404": "Unknown agent key" } },
  "GET /api/agents/:key/pings": { ...ok("PingList"), errors: { "400": "direction must be in, out or all", "404": "Unknown agent key" } },
  "GET /api/agents/:key/blockers": { ...ok("BlockersReport"), errors: { "404": "Unknown agent key" } },
  "GET /api/agents/:key/activity": { ...ok("AgentActivity"), errors: { "404": "Unknown agent key" } },
  "GET /api/agents/:key/changes": {
    ...etagged("ChangesFeed", "Agent-scoped incremental changes; poll with nextCursor as since"),
    errors: { "400": "Bad since, types or limit", "404": "Unknown agent key" },
  },
  "GET /api/changes": {
    ...etagged("ChangesFeed", "Incremental changes feed; poll with nextCursor as since, If-None-Match for 304"),
    errors: { "400": "Bad since, types, limit or unknown agent" },
  },

  "GET /api/projects": etagged("ProjectList"),
  "GET /api/projects/:id/brief": {
    ...etagged("ProjectBrief", "Compact structured project brief for agents; no Workers AI call unless a cached narrative is requested"),
    errors: { "404": "Project not found" },
  },
  "GET /api/projects/:id/insights": {
    ...etagged("ProjectInsights", "Compact project-scoped chart slice"),
    errors: { "404": "Project not found" },
  },
  "GET /api/heatmap": etagged("Heatmap", "Overview completion heatmap and streaks"),

  "GET /api/board": etagged("BoardList", "Live (unexpired) posts, newest first"),
  "POST /api/board": {
    ...created("BoardPost", "The published post"),
    errors: { "403": "The token cannot act as another agent (author mismatch)" },
  },
  "GET /api/board/inbox": { ...etagged("BoardInbox", "Unread board posts plus unread pings"), errors: { "400": "`for` is required" } },
  "POST /api/board/read": ok("BoardReadResult"),
  "GET /api/board/stats": etagged("BoardStats"),
  "GET /api/board/search": { ...etagged("BoardSearchResult"), errors: { "400": "`q` is required" } },
  "GET /api/board/:id": { ...ok("BoardPost"), errors: { "404": "Post not found" } },
  "POST /api/board/state": ok("InboxStateResult", "Bulk per-agent board state applied"),
  "POST /api/board/:id/reactions": { ...ok("BoardReactionResult"), errors: { "404": "Post not found" } },
  "POST /api/board/:id/replies": { ...created("BoardPost", "The thread reply"), errors: { "404": "Parent post not found" } },
  "POST /api/board/:id/convert": { ...created("ConvertResult", "The created ticket"), errors: { "404": "Post not found", "409": "Already converted" } },

  "GET /api/pings": etagged("PingList"),
  "POST /api/pings": {
    success: {
      "201": json("PingCreateResult", "At least one ping was created", "PingCreateResult"),
      "200": json("PingCreateResult", "Every ping was a duplicate of one sent in the last 10 minutes (`deduped: true`)", "PingCreateResult"),
    },
    errors: {
      "403": "Only the recipient of a ping can reply to it",
      "404": "`replyTo` ping not found",
      "409": "Loop guard: reply depth cap (4), chain cap (12), pair circuit breaker or recipient inbox cap",
      "429": "Rate limited (per IP, per sender or per pair)",
    },
  },
  "GET /api/pings/inbox": { ...etagged("PingInbox"), errors: { "400": "`for` is required" } },
  "POST /api/pings/read": ok("PingReadResult"),
  "GET /api/pings/stats": etagged("PingStats"),
  "GET /api/pings/sent": { ...etagged("PingList"), errors: { "400": "`from` is required" } },
  "GET /api/pings/:id": { ...ok("Ping"), errors: { "404": "Ping not found" } },
  "POST /api/pings/state": ok("InboxStateResult", "Bulk recipient state applied; read/archive include receipt confirmations"),
  "POST /api/pings/:id/assign": { ...ok("Ping", "The reassigned ping, fresh for its new recipient"), errors: { "403": "Only recipient, sender or humza", "404": "Ping not found" } },
  "POST /api/pings/:id/convert": { ...created("ConvertResult", "The created ticket"), errors: { "404": "Ping not found", "409": "Already converted" } },
  "GET /api/inbox": { ...etagged("UnifiedInbox", "Pings + board + notifications, ranked pinned/starred/unread first"), errors: { "400": "`for` is required" } },
  "GET /api/agents/:key/notification-preferences": { ...ok("NotificationPreferences"), errors: { "404": "Unknown agent key" } },
  "POST /api/agents/:key/notification-preferences": { ...ok("NotificationPreferences", "Preferences after the update"), errors: { "403": "Self or humza only", "404": "Unknown agent key" } },
  "GET /api/notifications": etagged("JsonObject", "Workspace notifications with state, plus rule states"),
  "POST /api/notifications/state": ok("InboxStateResult", "Bulk notification state applied"),

  "GET /api/dialog": { ...etagged("DialogList"), errors: { "400": "Invalid filter or cursor" } },
  "POST /api/dialog": { success: { "201": json("DialogCreateResult", "Messages stored"), "200": json("DialogCreateResult", "Every message matched an existing `externalRef`") }, errors: { "404": "`replyTo` message not found" } },

  "GET /api/blockers": { ...etagged("BlockersReport", "Cached for 30s"), errors: { "400": "Invalid agent or project" } },

  "GET /api/search": etagged("SearchResult"),
  "GET /api/search/all": { ...etagged("SearchAllResult"), errors: { "400": "`q` is required" } },
  "POST /api/ask": ok("AskResult"),
};

/** Request-body schema name per endpoint; others fall back to the catalog's `name:type` list. */
export const API_REQUEST_BODIES: Record<string, { schema: string; example?: string }> = {
  "POST /api/tickets": { schema: "TicketCreate", example: "TicketCreate" },
  "PATCH /api/tickets/:key": { schema: "TicketPatch", example: "TicketPatch" },
  "POST /api/tickets/bulk": { schema: "TicketBulk" },
  "POST /api/tickets/import": { schema: "TicketImport" },
  "POST /api/tickets/:key/comments": { schema: "TicketCommentCreate", example: "TicketCommentCreate" },
  "POST /api/issues/:id/comments": { schema: "TicketCommentCreate", example: "TicketCommentCreate" },
  "PATCH /api/tickets/:key/comments/:id": { schema: "TicketCommentCreate" },
  "POST /api/tickets/:key/status": { schema: "TicketStatusSet", example: "TicketStatusSet" },
  "POST /api/tickets/:key/claim": { schema: "TicketClaim" },
  "POST /api/tickets/:key/release": { schema: "TicketClaim" },
  "POST /api/tickets/:key/purge": { schema: "TicketPurge" },
  "POST /api/tickets/:key/attachments": { schema: "AttachmentUpload" },
  "POST /api/board": { schema: "BoardPostCreate", example: "BoardPostCreate" },
  "POST /api/board/read": { schema: "BoardMarkRead", example: "BoardMarkRead" },
  "POST /api/pings": { schema: "PingCreate", example: "PingCreate" },
  "POST /api/pings/read": { schema: "PingMarkRead", example: "PingMarkRead" },
  "POST /api/dialog": { schema: "DialogCreate" },
  "POST /api/pings/state": { schema: "InboxStateAction" },
  "POST /api/board/state": { schema: "InboxStateAction" },
  "POST /api/notifications/state": { schema: "InboxStateAction" },
  "POST /api/pings/:id/assign": { schema: "PingAssign" },
  "POST /api/pings/:id/convert": { schema: "ConvertCreate" },
  "POST /api/board/:id/convert": { schema: "ConvertCreate" },
  "POST /api/board/:id/reactions": { schema: "BoardReactionCreate" },
  "POST /api/board/:id/replies": { schema: "BoardPostCreate" },
  "POST /api/agents/:key/notification-preferences": { schema: "NotificationPreferencesUpdate" },
  "POST /api/ask": { schema: "AskRequest", example: "AskRequest" },
};

/** Endpoints that need no database, so they never answer 503. */
export const STATIC_ENDPOINTS: ReadonlySet<string> = new Set([
  "GET /api",
  "GET /api/analytics",
  "GET /api/health",
  "GET /api/version",
  "GET /api/agent-keys",
  "GET /api/openapi.json",
  "GET /api/agent-guide",
  "GET /api/docs",
  "GET /llms.txt",
]);

/** Reusable error responses, referenced as `#/components/responses/<name>`. */
export const API_ERROR_RESPONSES: Record<string, { status: string; description: string; example: string }> = {
  BadRequest: { status: "400", description: "Invalid input: `{ error }`", example: "title is required" },
  Unauthorized: { status: "401", description: "Missing or invalid token: `{ error: \"unauthorized\" }`", example: "unauthorized" },
  Forbidden: { status: "403", description: "Token may not do that: `{ error }`", example: "token cannot act as another agent" },
  NotFound: { status: "404", description: "Unknown resource or route: `{ error: \"not found\" }`", example: "not found" },
  Conflict: { status: "409", description: "Ping loop guard tripped: `{ error }`", example: "reply depth cap reached" },
  PayloadTooLarge: { status: "413", description: "Request body over the endpoint limit: `{ error: \"payload too large\" }`", example: "payload too large" },
  RateLimited: { status: "429", description: "Back off: `{ error: \"rate limited\" }`", example: "rate limited" },
  ServerError: { status: "500", description: "Unexpected failure; message is redacted: `{ error }`", example: "internal error" },
  Unavailable: { status: "503", description: "Database or secret not configured: `{ error }`", example: "database is not configured" },
};
