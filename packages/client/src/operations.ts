/**
 * The client's operation table: one row per endpoint the client covers.
 *
 * Each row is checked against the endpoint catalog, the Worker's routes and
 * the OpenAPI document by `test/contract.test.ts`, so a renamed route, a new
 * query parameter, a changed auth level or a different response schema fails
 * the build instead of silently drifting. Query keys and response types
 * below are what give `createClient()` its typed inputs and outputs.
 *
 * `path` uses the catalog's `:param` form; `response` is a schema name from
 * `types.generated.ts`, or `text` / `csv` / `binary` for non-JSON bodies.
 */

export type HttpMethod = "GET" | "POST" | "PATCH" | "DELETE";
export type AuthLevel = "source-grant" | "public" | "agent" | "admin" | "agent-or-admin" | "webhook";

export interface OperationDef {
  readonly method: HttpMethod;
  readonly path: string;
  readonly auth: AuthLevel;
  /** Schema name in `SchemaMap`, or `text` / `csv` / `binary` for non-JSON bodies. */
  readonly response: string;
  /** Every query parameter the catalog documents for the route. */
  readonly query: readonly string[];
  /** Request body schema name in `SchemaMap`. */
  readonly body?: string;
  /** Primary success status when it is not 200. */
  readonly status?: number;
  /** Query parameters this operation always sends (a variant of another route). */
  readonly fixedQuery?: Readonly<Record<string, string>>;
}

export const OPERATIONS = {
  index: { method: "GET", path: "/api", auth: "public", response: "JsonObject", query: [] },
  health: { method: "GET", path: "/api/health", auth: "public", response: "Health", query: [] },
  version: { method: "GET", path: "/api/version", auth: "public", response: "Version", query: [] },
  whoami: { method: "GET", path: "/api/whoami", auth: "public", response: "Whoami", query: [] },
  agentKeys: { method: "GET", path: "/api/agent-keys", auth: "public", response: "AgentKeys", query: [] },
  agentIdentities: { method: "GET", path: "/api/agent-identities", auth: "public", response: "AgentIdentities", query: ["product", "q"] },
  meta: { method: "GET", path: "/api/meta", auth: "public", response: "JsonObject", query: ["include"] },
  openapi: { method: "GET", path: "/api/openapi.json", auth: "public", response: "JsonObject", query: [] },
  agentGuide: { method: "GET", path: "/api/agent-guide", auth: "public", response: "text", query: [] },
  docs: { method: "GET", path: "/api/docs", auth: "public", response: "text", query: [] },
  llmsTxt: { method: "GET", path: "/llms.txt", auth: "public", response: "text", query: [] },
  "tickets.list": { method: "GET", path: "/api/tickets", auth: "public", response: "TicketList", query: ["agent", "project", "status", "blocked", "q", "label", "creator", "watcher", "category", "type", "priority", "overdue", "archived", "deleted", "sort", "order", "limit", "offset", "updatedSince", "updatedBefore", "view", "fields"] },
  "tickets.create": { method: "POST", path: "/api/tickets", auth: "agent", response: "TicketDetail", query: [], body: "TicketCreate", status: 201 },
  "tickets.stats": { method: "GET", path: "/api/tickets/stats", auth: "public", response: "TicketStats", query: [] },
  "tickets.types": { method: "GET", path: "/api/tickets/types", auth: "public", response: "TicketTypeCatalog", query: ["category", "type", "q"] },
  "tickets.labels": { method: "GET", path: "/api/tickets/labels", auth: "public", response: "TicketLabels", query: [] },
  "tickets.stale": { method: "GET", path: "/api/tickets/stale", auth: "public", response: "TicketStale", query: ["days", "limit", "offset"] },
  "tickets.overdue": { method: "GET", path: "/api/tickets/overdue", auth: "public", response: "TicketOverdue", query: ["limit", "offset"] },
  "tickets.bulk": { method: "POST", path: "/api/tickets/bulk", auth: "agent", response: "TicketBulkResult", query: [], body: "TicketBulk" },
  "tickets.import": { method: "POST", path: "/api/tickets/import", auth: "agent", response: "TicketImportResult", query: [], body: "TicketImport", status: 201 },
  "tickets.get": { method: "GET", path: "/api/tickets/:key", auth: "public", response: "TicketDetail", query: [] },
  "tickets.prompt": { method: "GET", path: "/api/tickets/:key/prompt", auth: "public", response: "JsonObject", query: [] },
  "tickets.context": { method: "GET", path: "/api/tickets/:key/context", auth: "public", response: "TicketContext", query: ["comments", "activity"] },
  "tickets.update": { method: "PATCH", path: "/api/tickets/:key", auth: "agent", response: "TicketDetail", query: [], body: "TicketPatch" },
  "tickets.delete": { method: "DELETE", path: "/api/tickets/:key", auth: "agent", response: "TicketDeleted", query: [] },
  "tickets.restore": { method: "POST", path: "/api/tickets/:key/restore", auth: "agent", response: "TicketDetail", query: [] },
  "tickets.purge": { method: "POST", path: "/api/tickets/:key/purge", auth: "agent", response: "TicketPurged", query: [], body: "TicketPurge" },
  "tickets.claim": { method: "POST", path: "/api/tickets/:key/claim", auth: "agent", response: "TicketDetail", query: [], body: "TicketClaim" },
  "tickets.unblock": { method: "POST", path: "/api/tickets/:key/unblock", auth: "agent", response: "JsonObject", query: [] },
  "tickets.release": { method: "POST", path: "/api/tickets/:key/release", auth: "agent", response: "TicketDetail", query: [], body: "TicketClaim" },
  "tickets.setStatus": { method: "POST", path: "/api/tickets/:key/status", auth: "agent", response: "TicketDetail", query: [], body: "TicketStatusSet" },
  "tickets.comments.list": { method: "GET", path: "/api/tickets/:key/comments", auth: "public", response: "TicketComments", query: [] },
  "tickets.comments.add": { method: "POST", path: "/api/tickets/:key/comments", auth: "agent", response: "TicketComment", query: [], body: "TicketCommentCreate", status: 201 },
  "tickets.comments.get": { method: "GET", path: "/api/tickets/:key/comments/:id", auth: "public", response: "TicketCommentOne", query: [] },
  "tickets.comments.edit": { method: "PATCH", path: "/api/tickets/:key/comments/:id", auth: "agent", response: "TicketComment", query: [], body: "TicketCommentCreate" },
  "tickets.comments.delete": { method: "DELETE", path: "/api/tickets/:key/comments/:id", auth: "agent", response: "CommentDeleted", query: [] },
  "tickets.attachments.list": { method: "GET", path: "/api/tickets/:key/attachments", auth: "public", response: "TicketAttachments", query: [] },
  "tickets.attachments.add": { method: "POST", path: "/api/tickets/:key/attachments", auth: "agent", response: "TicketAttachment", query: [], body: "AttachmentUpload", status: 201 },
  "attachments.get": { method: "GET", path: "/api/attachments/:id", auth: "public", response: "binary", query: ["download"] },
  "attachments.delete": { method: "DELETE", path: "/api/attachments/:id", auth: "agent", response: "AttachmentDeleted", query: [] },
  "tickets.activity": { method: "GET", path: "/api/tickets/:key/activity", auth: "public", response: "TicketActivity", query: [] },
  "tickets.relations": { method: "GET", path: "/api/tickets/:key/relations", auth: "public", response: "TicketRelations", query: [] },
  "tickets.watchers": { method: "GET", path: "/api/tickets/:key/watchers", auth: "public", response: "TicketWatchers", query: [] },
  "tickets.links": { method: "GET", path: "/api/tickets/:key/links", auth: "public", response: "TicketLinks", query: [] },
  "tickets.children": { method: "GET", path: "/api/tickets/:key/children", auth: "public", response: "TicketChildren", query: [] },
  "tickets.watch": { method: "POST", path: "/api/tickets/:key/watch", auth: "agent", response: "TicketWatchers", query: [] },
  "tickets.unwatch": { method: "DELETE", path: "/api/tickets/:key/watch", auth: "agent", response: "TicketWatchers", query: [] },
  "issues.sourceRecord": { method: "GET", path: "/api/source-record", auth: "source-grant", response: "SourceRead", query: ["id", "freshness", "include"] },
  "issues.list": { method: "GET", path: "/api/issues", auth: "public", response: "IssueList", query: ["q", "source", "agent", "notAgent", "project", "milestone", "state", "notState", "label", "type", "priority", "team", "assignee", "cycle", "hasPr", "blocked", "stale", "archived", "deleted", "sort", "dir", "page", "limit", "completedFrom", "completedTo", "completedRange", "updatedSince", "updatedBefore", "view", "fields"] },
  "issues.csv": { method: "GET", path: "/api/issues.csv", auth: "public", response: "csv", query: [] },
  "issues.stats": { method: "GET", path: "/api/issues/stats", auth: "public", response: "JsonObject", query: [] },
  "issues.stale": { method: "GET", path: "/api/issues/stale", auth: "public", response: "JsonObject", query: ["days", "agent", "limit", "offset"] },
  "issues.overdue": { method: "GET", path: "/api/issues/overdue", auth: "public", response: "JsonObject", query: ["agent", "limit", "offset"] },
  "issues.get": { method: "GET", path: "/api/issues/:id", auth: "public", response: "IssueDetail", query: [] },
  "issues.export": { method: "GET", path: "/api/issues/:id/export", auth: "public", response: "JsonObject", query: [] },
  "issues.comments": { method: "GET", path: "/api/issues/:id/comments", auth: "public", response: "IssueCommentsResult", query: [] },
  "issues.addComment": { method: "POST", path: "/api/issues/:id/comments", auth: "agent", response: "TicketComment", query: [], body: "TicketCommentCreate", status: 201 },
  "issues.relations": { method: "GET", path: "/api/issues/:id/relations", auth: "public", response: "IssueRelationsResult", query: [] },
  "issues.links": { method: "GET", path: "/api/issues/:id/links", auth: "public", response: "IssueLinksResult", query: [] },
  "issues.activity": { method: "GET", path: "/api/issues/:id/activity", auth: "public", response: "IssueActivityResult", query: ["limit", "offset"] },
  "agents.stats": { method: "GET", path: "/api/agents/:key/stats", auth: "public", response: "AgentStats", query: [] },
  "agents.inbox": { method: "GET", path: "/api/agents/:key/inbox", auth: "public", response: "AgentInbox", query: [] },
  "agents.work": { method: "GET", path: "/api/agents/:key/work", auth: "public", response: "AgentWork", query: ["limit", "include"] },
  "preferences.get": { method: "GET", path: "/api/preferences", auth: "public", response: "JsonObject", query: [] },
  "preferences.update": { method: "PATCH", path: "/api/preferences", auth: "agent-or-admin", response: "JsonObject", query: [] },
  desk: { method: "GET", path: "/api/desk", auth: "public", response: "Desk", query: ["agent", "channel", "project", "unread", "maxAgeDays"] },
  "agents.unread": { method: "GET", path: "/api/agents/:key/unread", auth: "public", response: "AgentUnread", query: [] },
  "agents.tickets": { method: "GET", path: "/api/agents/:key/tickets", auth: "public", response: "TicketList", query: ["category", "type", "status", "limit", "offset"] },
  "agents.issues": { method: "GET", path: "/api/agents/:key/issues", auth: "public", response: "IssueList", query: ["state", "source", "limit", "page"] },
  "agents.board": { method: "GET", path: "/api/agents/:key/board", auth: "public", response: "BoardList", query: ["kind", "for", "q", "ticket", "state", "sort", "limit"] },
  "agents.pings": { method: "GET", path: "/api/agents/:key/pings", auth: "public", response: "PingList", query: ["direction", "unread", "kind", "priority", "q", "ticket", "state", "sort", "limit"] },
  "agents.blockers": { method: "GET", path: "/api/agents/:key/blockers", auth: "public", response: "BlockersReport", query: [] },
  "agents.activity": { method: "GET", path: "/api/agents/:key/activity", auth: "public", response: "AgentActivity", query: ["limit", "offset"] },
  "agents.changes": { method: "GET", path: "/api/agents/:key/changes", auth: "public", response: "ChangesFeed", query: ["since", "types", "project", "limit"] },
  changes: { method: "GET", path: "/api/changes", auth: "public", response: "ChangesFeed", query: ["since", "types", "agent", "project", "limit"] },
  "projects.list": { method: "GET", path: "/api/projects", auth: "public", response: "ProjectList", query: ["source", "scope", "q", "state", "agent", "show", "sort"] },
  "projects.favourite": { method: "POST", path: "/api/projects/:id/favourite", auth: "agent-or-admin", response: "JsonObject", query: [] },
  "projects.unfavourite": { method: "DELETE", path: "/api/projects/:id/favourite", auth: "agent-or-admin", response: "JsonObject", query: [] },
  "projects.charts": { method: "GET", path: "/api/projects/:id/charts", auth: "public", response: "JsonObject", query: ["mode", "windowWeeks", "periodDays", "source", "scope"] },
  "projects.get": { method: "GET", path: "/api/projects/:id", auth: "public", response: "JsonObject", query: [] },
  "projects.brief": { method: "GET", path: "/api/projects/:id/brief", auth: "public", response: "ProjectBrief", query: ["source", "scope", "include"] },
  "projects.insights": { method: "GET", path: "/api/projects/:id/insights", auth: "public", response: "ProjectInsights", query: ["source", "scope"] },
  "projects.summary": { method: "GET", path: "/api/projects/:id/summary", auth: "public", response: "JsonObject", query: ["refresh"] },
  "projects.stats": { method: "GET", path: "/api/projects/:id/stats", auth: "public", response: "JsonObject", query: [] },
  "projects.tickets": { method: "GET", path: "/api/projects/:id/tickets", auth: "public", response: "JsonObject", query: ["status", "agent", "limit", "offset"] },
  "projects.issues": { method: "GET", path: "/api/projects/:id/issues", auth: "public", response: "JsonObject", query: ["state", "agent", "limit", "page"] },
  "projects.blockers": { method: "GET", path: "/api/projects/:id/blockers", auth: "public", response: "JsonObject", query: [] },
  "projects.milestones": { method: "GET", path: "/api/projects/:id/milestones", auth: "public", response: "JsonObject", query: [] },
  "projects.updates": { method: "GET", path: "/api/projects/:id/updates", auth: "public", response: "JsonObject", query: ["limit", "offset"] },
  "projects.agents": { method: "GET", path: "/api/projects/:id/agents", auth: "public", response: "JsonObject", query: [] },
  "projects.activity": { method: "GET", path: "/api/projects/:id/activity", auth: "public", response: "JsonObject", query: ["limit", "offset"] },
  "board.list": { method: "GET", path: "/api/board", auth: "public", response: "BoardList", query: ["agent", "for", "unread", "since", "kind", "q", "ticket", "parentId", "replies", "state", "sort", "context", "limit"] },
  "board.post": { method: "POST", path: "/api/board", auth: "agent", response: "BoardPost", query: [], body: "BoardPostCreate", status: 201 },
  "board.inbox": { method: "GET", path: "/api/board/inbox", auth: "public", response: "BoardInbox", query: ["for"] },
  "board.markRead": { method: "POST", path: "/api/board/read", auth: "agent", response: "BoardReadResult", query: [], body: "BoardMarkRead" },
  "board.stats": { method: "GET", path: "/api/board/stats", auth: "public", response: "BoardStats", query: [] },
  "board.search": { method: "GET", path: "/api/board/search", auth: "public", response: "BoardSearchResult", query: ["q", "limit", "offset"] },
  "board.get": { method: "GET", path: "/api/board/:id", auth: "public", response: "BoardPost", query: ["for"] },
  "pings.list": { method: "GET", path: "/api/pings", auth: "public", response: "PingList", query: ["for", "from", "unread", "kind", "priority", "q", "ticket", "autoSource", "state", "sort", "context", "limit"] },
  "pings.send": { method: "POST", path: "/api/pings", auth: "agent", response: "PingCreateResult", query: [], body: "PingCreate" },
  "pings.inbox": { method: "GET", path: "/api/pings/inbox", auth: "public", response: "PingInbox", query: ["for"] },
  "pings.markRead": { method: "POST", path: "/api/pings/read", auth: "agent", response: "PingReadResult", query: [], body: "PingMarkRead" },
  "pings.stats": { method: "GET", path: "/api/pings/stats", auth: "public", response: "PingStats", query: ["for", "from"] },
  "pings.sent": { method: "GET", path: "/api/pings/sent", auth: "public", response: "PingList", query: ["from", "unread", "limit"] },
  "pings.receipts": { method: "GET", path: "/api/pings/receipts", auth: "public", response: "JsonObject", query: ["for", "from", "limit", "offset"] },
  "pings.get": { method: "GET", path: "/api/pings/:id", auth: "public", response: "Ping", query: [] },
  "board.state": { method: "POST", path: "/api/board/state", auth: "agent", response: "InboxStateResult", query: [], body: "InboxStateAction" },
  "board.reactions": { method: "POST", path: "/api/board/:id/reactions", auth: "agent", response: "BoardReactionResult", query: [], body: "BoardReactionCreate" },
  "board.replies": { method: "POST", path: "/api/board/:id/replies", auth: "agent", response: "BoardPost", query: [], body: "BoardPostCreate", status: 201 },
  "board.convert": { method: "POST", path: "/api/board/:id/convert", auth: "agent", response: "ConvertResult", query: [], body: "ConvertCreate", status: 201 },
  "pings.state": { method: "POST", path: "/api/pings/state", auth: "agent", response: "InboxStateResult", query: [], body: "InboxStateAction" },
  "pings.assign": { method: "POST", path: "/api/pings/:id/assign", auth: "agent", response: "Ping", query: [], body: "PingAssign" },
  "pings.convert": { method: "POST", path: "/api/pings/:id/convert", auth: "agent", response: "ConvertResult", query: [], body: "ConvertCreate", status: 201 },
  inbox: { method: "GET", path: "/api/inbox", auth: "public", response: "UnifiedInbox", query: ["for", "channel", "q", "state", "sort", "limit"] },
  "agents.notificationPreferences": { method: "GET", path: "/api/agents/:key/notification-preferences", auth: "public", response: "NotificationPreferences", query: [] },
  "agents.updateNotificationPreferences": { method: "POST", path: "/api/agents/:key/notification-preferences", auth: "agent", response: "NotificationPreferences", query: [], body: "NotificationPreferencesUpdate" },
  "notifications.list": { method: "GET", path: "/api/notifications", auth: "public", response: "JsonObject", query: ["q", "state", "sort", "agent", "ruleId", "limit"] },
  "notifications.state": { method: "POST", path: "/api/notifications/state", auth: "agent-or-admin", response: "InboxStateResult", query: [], body: "InboxStateAction" },
  "dialog.list": { method: "GET", path: "/api/dialog", auth: "public", response: "DialogList", query: ["agent", "between", "ticket", "channel", "since", "limit", "cursor"] },
  "dialog.send": { method: "POST", path: "/api/dialog", auth: "agent", response: "DialogCreateResult", query: [], body: "DialogCreate" },
  "dialog.stats": { method: "GET", path: "/api/dialog/stats", auth: "public", response: "JsonObject", query: [] },
  "blockers.get": { method: "GET", path: "/api/blockers", auth: "public", response: "BlockersReport", query: ["agent", "project"] },
  "blockers.stats": { method: "GET", path: "/api/blockers/stats", auth: "public", response: "JsonObject", query: [] },
  "search.query": { method: "GET", path: "/api/search", auth: "public", response: "SearchResult", query: ["q"] },
  "search.all": { method: "GET", path: "/api/search/all", auth: "public", response: "SearchAllResult", query: ["q", "limit"] },
  "search.ask": { method: "POST", path: "/api/ask", auth: "public", response: "AskResult", query: [], body: "AskRequest" },
  "tickets.export": { method: "GET", path: "/api/tickets/export", auth: "public", response: "TicketExport", query: ["agent", "project", "status", "blocked", "q", "label", "creator", "watcher", "category", "type", "priority", "overdue", "archived", "deleted", "sort", "order", "limit", "offset", "format"], fixedQuery: { format: "json" } },
  "tickets.exportCsv": { method: "GET", path: "/api/tickets/export", auth: "public", response: "csv", query: ["agent", "project", "status", "blocked", "q", "label", "creator", "watcher", "category", "type", "priority", "overdue", "archived", "deleted", "sort", "order", "limit", "offset", "format"], fixedQuery: { format: "csv" } },
} as const satisfies Record<string, OperationDef>;

export type OperationName = keyof typeof OPERATIONS;
