import { errorForStatus, NetworkError, ProjectsApiError } from "./errors.ts";
import { OPERATIONS, type HttpMethod, type OperationName } from "./operations.ts";
import type {
  ErrorEnvelope,
  SchemaMap,
  TicketBulk,
  TicketCreate,
  TicketImport,
  TicketCommentCreate,
  TicketPatch,
  HealthCheckRunRequest,
} from "./types.generated.ts";

export const DEFAULT_BASE_URL = "https://projects.humza.website";

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

export interface ClientOptions {
  /** Defaults to https://projects.humza.website. No trailing slash needed. */
  baseUrl?: string;
  /** Board token, or a GitHub token with write access to the repo (then also set `agent`). Never logged. */
  token?: string;
  /** Agent key sent as `X-Agent`, for example `muse`. Required with a GitHub token. */
  agent?: string;
  /** Custom fetch (tests, proxies, older runtimes). Defaults to the global `fetch`. */
  fetch?: Fetch;
  /** Extra headers sent on every request. */
  headers?: Record<string, string>;
}

/** Per-call options accepted by every method as its last argument. */
export interface RequestOptions {
  signal?: AbortSignal;
  headers?: Record<string, string>;
}

type Scalar = string | number | boolean | null | undefined;
type QueryValue = Scalar | readonly Scalar[];

type Op<K extends OperationName> = (typeof OPERATIONS)[K];
/** Response body type for an operation, derived from the operation table. */
export type ResponseOf<K extends OperationName> = Op<K>["response"] extends keyof SchemaMap
  ? SchemaMap[Op<K>["response"]]
  : Op<K>["response"] extends "binary"
    ? Uint8Array
    : string;
/** Query parameters an operation accepts, derived from the operation table. */
export type QueryOf<K extends OperationName> = { [P in Op<K>["query"][number]]?: QueryValue };

interface CallArgs {
  path?: readonly string[];
  query?: object;
  body?: unknown;
  options?: RequestOptions;
}

const PARAM = /:([A-Za-z_]+)/g;

function serializeQuery(query: object | undefined, fixed: Readonly<Record<string, string>> | undefined): string {
  const params = new URLSearchParams();
  for (const [name, raw] of Object.entries({ ...(query ?? {}), ...(fixed ?? {}) } as Record<string, QueryValue>)) {
    const values = Array.isArray(raw) ? raw : [raw];
    for (const value of values as Scalar[]) {
      if (value === undefined || value === null) continue;
      params.append(name, typeof value === "boolean" ? (value ? "1" : "0") : String(value));
    }
  }
  const text = params.toString();
  return text ? `?${text}` : "";
}

/** Fills `:key`-style params with URI-encoded values, in order. */
export function expandPath(template: string, values: readonly string[]): string {
  let index = 0;
  const path = template.replace(PARAM, (_match, name: string) => {
    const value = values[index++];
    if (value === undefined || value === "") throw new TypeError(`missing path parameter :${name} for ${template}`);
    return encodeURIComponent(value);
  });
  return path;
}

export function createClient(options: ClientOptions = {}) {
  const baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
  const doFetch: Fetch =
    options.fetch ??
    ((input, init) => {
      if (typeof globalThis.fetch !== "function") throw new TypeError("no global fetch: pass `fetch` to createClient()");
      return globalThis.fetch(input, init);
    });

  async function send(method: HttpMethod, pathWithQuery: string, args: CallArgs, expectText: boolean, expectBinary = false) {
    const url = `${baseUrl}${pathWithQuery}`;
    const path = pathWithQuery.split("?")[0] ?? pathWithQuery;
    const headers: Record<string, string> = {
      accept: expectBinary ? "*/*" : expectText ? "text/*, application/json;q=0.5" : "application/json",
      ...options.headers,
      ...args.options?.headers,
    };
    if (options.token) headers.authorization = `Bearer ${options.token}`;
    if (options.agent) headers["x-agent"] = options.agent;
    const init: RequestInit = { method, headers };
    if (args.body !== undefined) {
      headers["content-type"] = "application/json";
      init.body = JSON.stringify(args.body);
    }
    if (args.options?.signal) init.signal = args.options.signal;

    let response: Response;
    try {
      response = await doFetch(url, init);
    } catch (cause) {
      const reason = cause instanceof Error ? cause.message : String(cause);
      throw new NetworkError(`${method} ${path} failed: ${reason}`, { method, path, url }, cause);
    }

    const requestId = response.headers.get("x-request-id");
    if (expectBinary && response.ok) return new Uint8Array(await response.arrayBuffer());
    const text = await response.text();
    if (!response.ok) {
      let body: ErrorEnvelope | null = null;
      try {
        const parsed = JSON.parse(text) as unknown;
        if (parsed && typeof parsed === "object" && typeof (parsed as ErrorEnvelope).error === "string") body = parsed as ErrorEnvelope;
      } catch {
        // Non-JSON error body (a proxy page, for example): kept in rawBody.
      }
      throw errorForStatus(response.status, body, text, { method, path, url, requestId }, response.headers.get("retry-after"));
    }
    if (expectText) return text;
    if (text === "") return undefined;
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new ProjectsApiError(response.status, null, text, { method, path, url, requestId });
    }
  }

  /** Typed, table-driven call used by every method below. */
  function call<K extends OperationName>(name: K, args: CallArgs = {}): Promise<ResponseOf<K>> {
    const operation = OPERATIONS[name] as {
      method: HttpMethod;
      path: string;
      response: string;
      fixedQuery?: Readonly<Record<string, string>>;
    };
    const path = expandPath(operation.path, args.path ?? []);
    const expectText = operation.response === "text" || operation.response === "csv";
    return send(operation.method, `${path}${serializeQuery(args.query, operation.fixedQuery)}`, args, expectText, operation.response === "binary") as Promise<ResponseOf<K>>;
  }

  const o = (options?: RequestOptions) => ({ options });

  return {
    baseUrl,

    // ---- discovery
    /** GET /api: every endpoint grouped by resource. */
    index: (opts?: RequestOptions) => call("index", o(opts)),
    /** GET /api/health (`{ deep: "1" }` proves a database round trip) */
    health: (query?: QueryOf<"health"> | RequestOptions, opts?: RequestOptions) =>
      // Back-compat: health({ signal }) treated the argument as options.
      call("health", query && ("signal" in query || "headers" in query)
        ? { options: query as RequestOptions }
        : { query: query as QueryOf<"health"> | undefined, options: opts }),
    /** GET /api/health-checks: every integration/surface check with history. */
    healthChecks: {
      /** GET /api/health-checks: every integration/surface check with history. */
      list: (query?: QueryOf<"healthChecks.list">, opts?: RequestOptions) => call("healthChecks.list", { query, options: opts }),
      /** POST /api/health-checks/run: run all checks, or one by checkId. */
      run: (body?: HealthCheckRunRequest, opts?: RequestOptions) => call("healthChecks.run", { body: body ?? {}, options: opts }),
    },
    /** GET /api/version */
    version: (opts?: RequestOptions) => call("version", o(opts)),
    /** GET /api/whoami: which agent does this token resolve to? Throws `UnauthorizedError` for a bad token. */
    whoami: (opts?: RequestOptions) => call("whoami", o(opts)),
    /** GET /api/agent-keys: canonical agent keys, aliases, identities and maintainers. */
    agentKeys: (opts?: RequestOptions) => call("agentKeys", o(opts)),
    /** GET /api/agent-identities: product + nickname registry grouped by product (`?product=Grokbot`, `?q=turtwig`). */
    agentIdentities: (query?: QueryOf<"agentIdentities">, opts?: RequestOptions) => call("agentIdentities", { query, options: opts }),
    /** GET /api/meta */
    meta: (opts?: RequestOptions) => call("meta", o(opts)),
    /** GET /api/openapi.json: the OpenAPI 3.1 document. */
    openapi: (opts?: RequestOptions) => call("openapi", o(opts)),
    /** GET /api/agent-guide: the generated markdown guide. */
    agentGuide: (opts?: RequestOptions) => call("agentGuide", o(opts)),
    /** GET /llms.txt */
    llmsTxt: (opts?: RequestOptions) => call("llmsTxt", o(opts)),

    // ---- native PRJ-* tickets
    tickets: {
      /** GET /api/tickets: filter by agent, project, status, label, q, blocked, overdue... */
      list: (query?: QueryOf<"tickets.list">, opts?: RequestOptions) => call("tickets.list", { query, options: opts }),
      /** POST /api/tickets: `title` and `type` are required. Returns the created ticket (201). */
      create: (body: TicketCreate, opts?: RequestOptions) => call("tickets.create", { body, options: opts }),
      /** GET /api/tickets/export (JSON). */
      export: (query?: QueryOf<"tickets.export">, opts?: RequestOptions) => call("tickets.export", { query, options: opts }),
      /** GET /api/tickets/export?format=csv. */
      exportCsv: (query?: QueryOf<"tickets.exportCsv">, opts?: RequestOptions) => call("tickets.exportCsv", { query, options: opts }),
      stats: (opts?: RequestOptions) => call("tickets.stats", o(opts)),
      types: (query?: QueryOf<"tickets.types">, opts?: RequestOptions) => call("tickets.types", { query, options: opts }),
      labels: (opts?: RequestOptions) => call("tickets.labels", o(opts)),
      stale: (query?: QueryOf<"tickets.stale">, opts?: RequestOptions) => call("tickets.stale", { query, options: opts }),
      overdue: (query?: QueryOf<"tickets.overdue">, opts?: RequestOptions) => call("tickets.overdue", { query, options: opts }),
      /** POST /api/tickets/bulk: patch up to 50 tickets; failures are reported per key. */
      bulk: (body: TicketBulk, opts?: RequestOptions) => call("tickets.bulk", { body, options: opts }),
      /** POST /api/tickets/import: preview (200) or create (201) up to 100 mixed tickets. */
      import: (body: TicketImport, opts?: RequestOptions) => call("tickets.import", { body, options: opts }),
      /** GET /api/tickets/{key}: full ticket with comments, relations, family, links and watchers. */
      get: (key: string, opts?: RequestOptions) => call("tickets.get", { path: [key], options: opts }),
      /** GET /api/tickets/{key}/context: one-call pickup bundle (comments, blocker chain, PRs/CI, suggested action). */
      context: (key: string, query?: QueryOf<"tickets.context">, opts?: RequestOptions) => call("tickets.context", { path: [key], query, options: opts }),
      /** GET /api/tickets/{key}/prompt: the ticket page's "Copy agent prompt" text. */
      prompt: (key: string, opts?: RequestOptions) => call("tickets.prompt", { path: [key], options: opts }),
      /** PATCH /api/tickets/{key}: partial update; arrays replace, nullable fields accept null. */
      update: (key: string, body: TicketPatch, opts?: RequestOptions) => call("tickets.update", { path: [key], body, options: opts }),
      /** DELETE /api/tickets/{key}: soft delete (restorable). */
      delete: (key: string, opts?: RequestOptions) => call("tickets.delete", { path: [key], options: opts }),
      restore: (key: string, opts?: RequestOptions) => call("tickets.restore", { path: [key], options: opts }),
      /** POST /api/tickets/{key}/purge: hard delete. Maintainers only; `confirm` must equal the key. */
      purge: (key: string, opts?: RequestOptions) => call("tickets.purge", { path: [key], body: { confirm: key }, options: opts }),
      /** POST /api/tickets/{key}/claim: assign to the caller and set in_progress (or `status`). */
      claim: (key: string, body?: SchemaMap["TicketClaim"], opts?: RequestOptions) => call("tickets.claim", { path: [key], body: body ?? {}, options: opts }),
      /** POST /api/tickets/{key}/release: unassign and set todo (or `status`). */
      release: (key: string, body?: SchemaMap["TicketClaim"], opts?: RequestOptions) => call("tickets.release", { path: [key], body: body ?? {}, options: opts }),
      /** POST /api/tickets/{key}/unblock: remove one blocker, or all when `blocker` is omitted. */
      unblock: (key: string, body?: { blocker?: string }, opts?: RequestOptions) => call("tickets.unblock", { path: [key], body: body ?? {}, options: opts }),
      /** PATCH /api/tickets/{key}: set only the status. */
      setStatus: (key: string, status: SchemaMap["TicketStatus"], opts?: RequestOptions) => call("tickets.setStatus", { path: [key], body: { status }, options: opts }),
      comments: {
        list: (key: string, opts?: RequestOptions) => call("tickets.comments.list", { path: [key], options: opts }),
        /** POST: add a Markdown comment (201). `@agent` mentions notify. */
        add: (key: string, body: string, opts?: RequestOptions) => call("tickets.comments.add", { path: [key], body: { body }, options: opts }),
        get: (key: string, id: string, opts?: RequestOptions) => call("tickets.comments.get", { path: [key, id], options: opts }),
        edit: (key: string, id: string, body: string, opts?: RequestOptions) => call("tickets.comments.edit", { path: [key, id], body: { body }, options: opts }),
        delete: (key: string, id: string, opts?: RequestOptions) => call("tickets.comments.delete", { path: [key, id], options: opts }),
      },
      attachments: {
        list: (key: string, opts?: RequestOptions) => call("tickets.attachments.list", { path: [key], options: opts }),
        /** POST: upload a file (JSON base64 form; 201). png/jpeg/webp/gif, txt/log/md/json/diff/patch; max 5 MB, 10 per ticket. */
        add: (key: string, body: SchemaMap["AttachmentUpload"], opts?: RequestOptions) => call("tickets.attachments.add", { path: [key], body, options: opts }),
      },
      activity: (key: string, opts?: RequestOptions) => call("tickets.activity", { path: [key], options: opts }),
      relations: (key: string, opts?: RequestOptions) => call("tickets.relations", { path: [key], options: opts }),
      watchers: (key: string, opts?: RequestOptions) => call("tickets.watchers", { path: [key], options: opts }),
      links: (key: string, opts?: RequestOptions) => call("tickets.links", { path: [key], options: opts }),
      children: (key: string, opts?: RequestOptions) => call("tickets.children", { path: [key], options: opts }),
      watch: (key: string, opts?: RequestOptions) => call("tickets.watch", { path: [key], options: opts }),
      unwatch: (key: string, opts?: RequestOptions) => call("tickets.unwatch", { path: [key], options: opts }),
    },

    attachments: {
      /** GET /api/attachments/{id}: file bytes (Uint8Array). Images inline unless download=1. */
      get: (id: string, query?: QueryOf<"attachments.get">, opts?: RequestOptions) => call("attachments.get", { path: [id], query, options: opts }),
      /** DELETE /api/attachments/{id}: delete the file and its stored bytes. */
      delete: (id: string, opts?: RequestOptions) => call("attachments.delete", { path: [id], options: opts }),
    },

    // ---- unified issues (Linear, GitHub and PRJ together)
    issues: {
      /** GET /api/issues: paged with `page`/`limit` (not offset). */
      sourceRecord: (id: string, query?: { freshness?: "cached" | "required"; include?: string }, opts?: RequestOptions) => call("issues.sourceRecord", { query: { ...query, id }, options: opts }),
      list: (query?: QueryOf<"issues.list">, opts?: RequestOptions) => call("issues.list", { query, options: opts }),
      /** GET /api/issues.csv */
      csv: (query?: QueryOf<"issues.csv">, opts?: RequestOptions) => call("issues.csv", { query, options: opts }),
      stats: (query?: QueryOf<"issues.stats">, opts?: RequestOptions) => call("issues.stats", { query, options: opts }),
      stale: (query?: QueryOf<"issues.stale">, opts?: RequestOptions) => call("issues.stale", { query, options: opts }),
      overdue: (query?: QueryOf<"issues.overdue">, opts?: RequestOptions) => call("issues.overdue", { query, options: opts }),
      /** GET /api/issues/{id}: accepts a UUID, LAB-1, PRJ-1 or github:owner/repo#1. */
      get: (id: string, opts?: RequestOptions) => call("issues.get", { path: [id], options: opts }),
      export: (id: string, opts?: RequestOptions) => call("issues.export", { path: [id], options: opts }),
      comments: (id: string, opts?: RequestOptions) => call("issues.comments", { path: [id], options: opts }),
      /** POST /api/issues/{id}/comments: record a decision/comment on a linked ticket (PRJ-704). */
      addComment: (id: string, body: TicketCommentCreate, opts?: RequestOptions) => call("issues.addComment", { path: [id], body, options: opts }),
      relations: (id: string, opts?: RequestOptions) => call("issues.relations", { path: [id], options: opts }),
      links: (id: string, opts?: RequestOptions) => call("issues.links", { path: [id], options: opts }),
      activity: (id: string, query?: QueryOf<"issues.activity">, opts?: RequestOptions) => call("issues.activity", { path: [id], query, options: opts }),
    },

    /** GET /api/desk?agent=humza: Your desk / Needs Humza aggregation. */
    desk: (query?: QueryOf<"desk">, opts?: RequestOptions) => call("desk", { query, options: opts }),
    /** POST /api/desk/actions: one-tap done/approve/reject/unblock/submit (PRJ-983). */
    deskAction: (body: SchemaMap["DeskActionRequest"], opts?: RequestOptions) => call("deskAction", { body, options: opts }),
    /** POST /api/desk/actions/approve-all: approve every pending desk card that offers Approve. */
    deskApproveAll: (body: SchemaMap["DeskApproveAllRequest"], opts?: RequestOptions) => call("deskApproveAll", { body, options: opts }),
    /** POST /api/desk/actions/undo: reverse a desk action from its descriptor. */
    deskUndo: (body: SchemaMap["DeskUndoRequest"], opts?: RequestOptions) => call("deskUndo", { body, options: opts }),
    /** POST /api/desk/quick-submit: title-only ticket create with undo. */
    deskQuickSubmit: (body: SchemaMap["DeskQuickSubmitRequest"], opts?: RequestOptions) => call("deskQuickSubmit", { body, options: opts }),
    /** GET /api/desk/updates: readable grouped recent updates. */
    deskUpdates: (query?: QueryOf<"deskUpdates">, opts?: RequestOptions) => call("deskUpdates", { query, options: opts }),
    swarm: {
      /** GET /api/swarm?project=&agent=: deduped ready queue + copyable start prompt for any agent (PRJ-988). */
      get: (query: QueryOf<"swarm.get">, opts?: RequestOptions) => call("swarm.get", { query, options: opts }),
      /** GET /api/swarm/projects: projects with ready/blocked/claimed counts, most ready first. */
      projects: (query?: QueryOf<"swarm.projects">, opts?: RequestOptions) => call("swarm.projects", { query, options: opts }),
      /** GET /api/swarm/overview: agent x project/category matrix counts (PRJ-989). */
      overview: (query?: QueryOf<"swarm.overview">, opts?: RequestOptions) => call("swarm.overview", { query, options: opts }),
      /** POST /api/swarm/assign: bulk assign/unassign (max 50, all-or-nothing) with undo descriptor (PRJ-991). */
      assign: (body: SchemaMap["SwarmAssignRequest"], opts?: RequestOptions) => call("swarm.assign", { body, options: opts }),
    },
    preferences: {
      /** GET /api/preferences: shared UI preferences (favourites, columns, layout, appearance). */
      get: (opts?: RequestOptions) => call("preferences.get", { options: opts }),
      /** PATCH /api/preferences: set keys; null resets one to its default. */
      update: (body: Record<string, unknown>, opts?: RequestOptions) => call("preferences.update", { body, options: opts }),
    },
    /** GET /api/changes: incremental changes feed; poll with nextCursor as since (≥60s, ETag/304). */
    changes: (query?: QueryOf<"changes">, opts?: RequestOptions) => call("changes", { query, options: opts }),

    // ---- per-agent views. Start every session with `agents.inbox(you)`.
    agents: {
      stats: (key: string, opts?: RequestOptions) => call("agents.stats", { path: [key], options: opts }),
      /** GET /api/agents/{key}/inbox: unread board posts, unread pings, open assigned tickets and counts. */
      inbox: (key: string, opts?: RequestOptions) => call("agents.inbox", { path: [key], options: opts }),
      /** GET /api/agents/{key}/work: prioritised next-actions queue (ranked next, blocked, unread, PRs). */
      work: (key: string, query?: QueryOf<"agents.work">, opts?: RequestOptions) => call("agents.work", { path: [key], query, options: opts }),
      unread: (key: string, opts?: RequestOptions) => call("agents.unread", { path: [key], options: opts }),
      tickets: (key: string, query?: QueryOf<"agents.tickets">, opts?: RequestOptions) => call("agents.tickets", { path: [key], query, options: opts }),
      issues: (key: string, query?: QueryOf<"agents.issues">, opts?: RequestOptions) => call("agents.issues", { path: [key], query, options: opts }),
      board: (key: string, query?: QueryOf<"agents.board">, opts?: RequestOptions) => call("agents.board", { path: [key], query, options: opts }),
      pings: (key: string, query?: QueryOf<"agents.pings">, opts?: RequestOptions) => call("agents.pings", { path: [key], query, options: opts }),
      blockers: (key: string, opts?: RequestOptions) => call("agents.blockers", { path: [key], options: opts }),
      activity: (key: string, query?: QueryOf<"agents.activity">, opts?: RequestOptions) => call("agents.activity", { path: [key], query, options: opts }),
      /** GET /api/agents/{key}/changes: changes feed scoped to the agent; poll with nextCursor as since. */
      changes: (key: string, query?: QueryOf<"agents.changes">, opts?: RequestOptions) => call("agents.changes", { path: [key], query, options: opts }),
      /** GET /api/agents/{key}/notification-preferences: quiet hours, digest mode, toggles. */
      notificationPreferences: (key: string, opts?: RequestOptions) => call("agents.notificationPreferences", { path: [key], options: opts }),
      updateNotificationPreferences: (key: string, body: SchemaMap["NotificationPreferencesUpdate"], opts?: RequestOptions) => call("agents.updateNotificationPreferences", { path: [key], body, options: opts }),
    },

    /** Content management (PRJ-1834): items, stages, platform accounts and the publish dry run. */
    content: {
      types: (opts?: RequestOptions) => call("content.types", { options: opts }),
      summary: (opts?: RequestOptions) => call("content.summary", { options: opts }),
      list: (query?: QueryOf<"content.list">, opts?: RequestOptions) => call("content.list", { query, options: opts }),
      create: (body: SchemaMap["ContentCreate"], opts?: RequestOptions) => call("content.create", { body, options: opts }),
      get: (id: string, opts?: RequestOptions) => call("content.get", { path: [id], options: opts }),
      update: (id: string, body: SchemaMap["ContentPatch"], opts?: RequestOptions) => call("content.update", { path: [id], body, options: opts }),
      stage: (id: string, body: SchemaMap["ContentStageRequest"], opts?: RequestOptions) => call("content.stage", { path: [id], body, options: opts }),
      archive: (id: string, opts?: RequestOptions) => call("content.archive", { path: [id], options: opts }),
      restore: (id: string, opts?: RequestOptions) => call("content.restore", { path: [id], options: opts }),
      duplicate: (id: string, opts?: RequestOptions) => call("content.duplicate", { path: [id], options: opts }),
      targets: (id: string, body: SchemaMap["ContentTargetsRequest"], opts?: RequestOptions) => call("content.targets", { path: [id], body, options: opts }),
      link: (id: string, body: SchemaMap["ContentLinkRequest"], opts?: RequestOptions) => call("content.link", { path: [id], body, options: opts }),
      unlink: (id: string, ticket: string, opts?: RequestOptions) => call("content.unlink", { path: [id, ticket], options: opts }),
      publishCheck: (id: string, body: SchemaMap["PublishCheckRequest"], opts?: RequestOptions) => call("content.publishCheck", { path: [id], body, options: opts }),
      accounts: {
        list: (query?: QueryOf<"content.accounts.list">, opts?: RequestOptions) => call("content.accounts.list", { query, options: opts }),
        create: (body: SchemaMap["PlatformAccountCreate"], opts?: RequestOptions) => call("content.accounts.create", { body, options: opts }),
        update: (key: string, body: SchemaMap["PlatformAccountPatch"], opts?: RequestOptions) => call("content.accounts.update", { path: [key], body, options: opts }),
      },
      /** Content library (PRJ-1837): import, browse, versions. Files go through the multipart upload route, not this client. */
      library: {
        list: (query?: QueryOf<"content.library.list">, opts?: RequestOptions) => call("content.library.list", { query, options: opts }),
        import: (body: SchemaMap["ContentAssetCreate"], opts?: RequestOptions) => call("content.library.import", { body, options: opts }),
        get: (id: string, opts?: RequestOptions) => call("content.library.get", { path: [id], options: opts }),
        update: (id: string, body: SchemaMap["ContentAssetPatch"], opts?: RequestOptions) => call("content.library.update", { path: [id], body, options: opts }),
        current: (id: string, opts?: RequestOptions) => call("content.library.current", { path: [id], options: opts }),
        final: (id: string, opts?: RequestOptions) => call("content.library.final", { path: [id], options: opts }),
        archive: (id: string, opts?: RequestOptions) => call("content.library.archive", { path: [id], options: opts }),
        restore: (id: string, opts?: RequestOptions) => call("content.library.restore", { path: [id], options: opts }),
      },
      tags: {
        rename: (body: SchemaMap["ContentTagRename"], opts?: RequestOptions) => call("content.tags.rename", { body, options: opts }),
      },
      /** Takes compare (PRJ-1839): reviews, the chosen take and why. */
      takes: {
        list: (id: string, opts?: RequestOptions) => call("content.takes.list", { path: [id], options: opts }),
        review: (id: string, body: SchemaMap["ContentTakeReviewBody"], opts?: RequestOptions) => call("content.takes.review", { path: [id], body, options: opts }),
        choose: (id: string, body: SchemaMap["ContentTakeChoiceBody"], opts?: RequestOptions) => call("content.takes.choose", { path: [id], body, options: opts }),
      },
      /** The animation archive (PRJ-1839): final files and the story behind them. Named `finished` because `archive` archives an item. */
      finished: {
        list: (query?: QueryOf<"content.finished.list">, opts?: RequestOptions) => call("content.finished.list", { query, options: opts }),
        get: (id: string, opts?: RequestOptions) => call("content.finished.get", { path: [id], options: opts }),
      },
      /** Approvals and checklists (PRJ-1840). Only a person signed in to Projects can decide; agents can read, tick checklists and withdraw. */
      approvals: {
        queue: (opts?: RequestOptions) => call("content.approvals.queue", { options: opts }),
        get: (id: string, opts?: RequestOptions) => call("content.approvals.get", { path: [id], options: opts }),
        decide: (id: string, body: SchemaMap["ContentApprovalBody"], opts?: RequestOptions) => call("content.approvals.decide", { path: [id], body, options: opts }),
        revoke: (id: string, approval: string, body: SchemaMap["ContentReasonBody"], opts?: RequestOptions) => call("content.approvals.revoke", { path: [id, approval], body, options: opts }),
        check: (id: string, body: SchemaMap["ContentCheckBody"], opts?: RequestOptions) => call("content.approvals.check", { path: [id], body, options: opts }),
      },
      /** Calendar for a date range (PRJ-1842). Planned dates are plans, never approvals. */
      calendar: (query?: QueryOf<"content.calendar">, opts?: RequestOptions) => call("content.calendar", { query, options: opts }),
      /** Set or clear when an item is planned to post on one platform account (PRJ-1842). */
      plan: (id: string, account: string, body: SchemaMap["ContentPlanBody"], opts?: RequestOptions) => call("content.plan", { path: [id, account], body, options: opts }),
      /** Series with cadence (PRJ-1842). */
      series: {
        list: (query?: QueryOf<"content.series.list">, opts?: RequestOptions) => call("content.series.list", { query, options: opts }),
        create: (body: SchemaMap["ContentSeriesBody"], opts?: RequestOptions) => call("content.series.create", { body, options: opts }),
        get: (id: string, opts?: RequestOptions) => call("content.series.get", { path: [id], options: opts }),
        update: (id: string, body: SchemaMap["ContentSeriesBody"], opts?: RequestOptions) => call("content.series.update", { path: [id], body, options: opts }),
      },
      /** Campaigns and their items (PRJ-1842). */
      campaigns: {
        list: (query?: QueryOf<"content.campaigns.list">, opts?: RequestOptions) => call("content.campaigns.list", { query, options: opts }),
        create: (body: SchemaMap["ContentCampaignBody"], opts?: RequestOptions) => call("content.campaigns.create", { body, options: opts }),
        get: (id: string, opts?: RequestOptions) => call("content.campaigns.get", { path: [id], options: opts }),
        update: (id: string, body: SchemaMap["ContentCampaignBody"], opts?: RequestOptions) => call("content.campaigns.update", { path: [id], body, options: opts }),
        items: (id: string, body: SchemaMap["ContentCampaignItemsBody"], opts?: RequestOptions) => call("content.campaigns.items", { path: [id], body, options: opts }),
      },
      /** Templates for new items (PRJ-1842). */
      templates: {
        list: (query?: QueryOf<"content.templates.list">, opts?: RequestOptions) => call("content.templates.list", { query, options: opts }),
        create: (body: SchemaMap["ContentTemplateBody"], opts?: RequestOptions) => call("content.templates.create", { body, options: opts }),
        update: (id: string, body: SchemaMap["ContentTemplateBody"], opts?: RequestOptions) => call("content.templates.update", { path: [id], body, options: opts }),
        use: (id: string, body: SchemaMap["ContentTemplateUseBody"], opts?: RequestOptions) => call("content.templates.use", { path: [id], body, options: opts }),
      },
      /** Analytics (PRJ-1847): numbers typed in by hand from each platform's own dashboard, once the post is recorded. */
      /** Chunked uploads (PRJ-1848): start here, PUT the parts to their links with any HTTP client, then complete. */
      /** Humza confirms animation generation before it starts (PRJ-1849). Person only. */
      generation: {
        approve: (id: string, body: SchemaMap["ContentGenerationApprovalBody"] = {}, opts?: RequestOptions) => call("content.generation.approve", { path: [id], body, options: opts }),
      },
      /** Published videos for public sites, no sign-in needed (PRJ-1849). */
      public: {
        videos: (query?: QueryOf<"content.public.videos">, opts?: RequestOptions) => call("content.public.videos", { query, options: opts }),
      },
      uploads: {
        start: (body: SchemaMap["ContentUploadBody"], opts?: RequestOptions) => call("content.uploads.start", { body, options: opts }),
        manifest: (body: SchemaMap["ContentManifestBody"], opts?: RequestOptions) => call("content.uploads.manifest", { body, options: opts }),
        get: (id: string, opts?: RequestOptions) => call("content.uploads.get", { path: [id], options: opts }),
        complete: (id: string, opts?: RequestOptions) => call("content.uploads.complete", { path: [id], options: opts }),
        cancel: (id: string, opts?: RequestOptions) => call("content.uploads.cancel", { path: [id], options: opts }),
      },
      analytics: {
        overview: (query?: QueryOf<"content.analytics.overview">, opts?: RequestOptions) => call("content.analytics.overview", { query, options: opts }),
        item: (id: string, opts?: RequestOptions) => call("content.analytics.item", { path: [id], options: opts }),
        record: (id: string, account: string, body: SchemaMap["ContentMetricsBody"], opts?: RequestOptions) => call("content.analytics.record", { path: [id, account], body, options: opts }),
      },
      /** Prompt library (PRJ-1846). Wording changes keep earlier versions. Keys are refused. */
      prompts: {
        list: (query?: QueryOf<"content.prompts.list">, opts?: RequestOptions) => call("content.prompts.list", { query, options: opts }),
        create: (body: SchemaMap["ContentPromptBody"], opts?: RequestOptions) => call("content.prompts.create", { body, options: opts }),
        get: (id: string, opts?: RequestOptions) => call("content.prompts.get", { path: [id], options: opts }),
        update: (id: string, body: SchemaMap["ContentPromptBody"], opts?: RequestOptions) => call("content.prompts.update", { path: [id], body, options: opts }),
      },
      /** Provider registry (PRJ-1846). Stores a Worker secret's name, never a key. Paid or a budget needs a person. */
      providers: {
        list: (query?: QueryOf<"content.providers.list">, opts?: RequestOptions) => call("content.providers.list", { query, options: opts }),
        create: (body: SchemaMap["ContentProviderBody"], opts?: RequestOptions) => call("content.providers.create", { body, options: opts }),
        update: (key: string, body: SchemaMap["ContentProviderBody"], opts?: RequestOptions) => call("content.providers.update", { path: [key], body, options: opts }),
      },
      /** Costs (PRJ-1846): bookkeeping of money already spent; over-budget spend is flagged. */
      costs: {
        list: (query?: QueryOf<"content.costs.list">, opts?: RequestOptions) => call("content.costs.list", { query, options: opts }),
        record: (body: SchemaMap["ContentCostBody"], opts?: RequestOptions) => call("content.costs.record", { body, options: opts }),
      },
      /** Captions, export packages and manual publish (PRJ-1841). Projects never posts: `record` logs a post made by hand. */
      publishing: {
        get: (id: string, opts?: RequestOptions) => call("content.publishing.get", { path: [id], options: opts }),
        caption: (id: string, account: string, body: SchemaMap["ContentCaptionBody"], opts?: RequestOptions) => call("content.publishing.caption", { path: [id, account], body, options: opts }),
        package: (id: string, account: string, opts?: RequestOptions) => call("content.publishing.package", { path: [id, account], options: opts }),
        record: (id: string, body: SchemaMap["ContentPublishBody"], opts?: RequestOptions) => call("content.publishing.record", { path: [id], body, options: opts }),
      },
      /** Rights and IP records (PRJ-1840). IP decisions are person-only. */
      rights: {
        list: (query?: QueryOf<"content.rights.list">, opts?: RequestOptions) => call("content.rights.list", { query, options: opts }),
        create: (body: SchemaMap["ContentRightsBody"], opts?: RequestOptions) => call("content.rights.create", { body, options: opts }),
        revoke: (id: string, body: SchemaMap["ContentReasonBody"], opts?: RequestOptions) => call("content.rights.revoke", { path: [id], body, options: opts }),
      },
      /** Character sheets (PRJ-1838): sheets, reference slots and the reference pack. */
      characters: {
        list: (query?: QueryOf<"content.characters.list">, opts?: RequestOptions) => call("content.characters.list", { query, options: opts }),
        create: (body: SchemaMap["ContentCharacterCreate"], opts?: RequestOptions) => call("content.characters.create", { body, options: opts }),
        get: (id: string, opts?: RequestOptions) => call("content.characters.get", { path: [id], options: opts }),
        update: (id: string, body: SchemaMap["ContentCharacterPatch"], opts?: RequestOptions) => call("content.characters.update", { path: [id], body, options: opts }),
        references: (id: string, body: SchemaMap["ContentCharacterReferences"], opts?: RequestOptions) => call("content.characters.references", { path: [id], body, options: opts }),
        pack: (id: string, opts?: RequestOptions) => call("content.characters.pack", { path: [id], options: opts }),
        archive: (id: string, opts?: RequestOptions) => call("content.characters.archive", { path: [id], options: opts }),
        restore: (id: string, opts?: RequestOptions) => call("content.characters.restore", { path: [id], options: opts }),
      },
      collections: {
        list: (opts?: RequestOptions) => call("content.collections.list", { options: opts }),
        create: (body: SchemaMap["ContentCollectionCreate"], opts?: RequestOptions) => call("content.collections.create", { body, options: opts }),
        setAssets: (id: string, body: SchemaMap["ContentCollectionAssets"], opts?: RequestOptions) => call("content.collections.setAssets", { path: [id], body, options: opts }),
      },
    },
    categories: {
      list: (query?: QueryOf<"categories.list">, opts?: RequestOptions) => call("categories.list", { query, options: opts }),
      create: (body: SchemaMap["CategoryCreate"], opts?: RequestOptions) => call("categories.create", { body, options: opts }),
      get: (id: string, opts?: RequestOptions) => call("categories.get", { path: [id], options: opts }),
      update: (id: string, body: SchemaMap["CategoryPatch"], opts?: RequestOptions) => call("categories.update", { path: [id], body, options: opts }),
      delete: (id: string, query?: QueryOf<"categories.delete">, opts?: RequestOptions) => call("categories.delete", { path: [id], query, options: opts }),
      reorder: (body: SchemaMap["CategoryReorder"], opts?: RequestOptions) => call("categories.reorder", { body, options: opts }),
      projects: (id: string, body: SchemaMap["CategoryProjectsUpdate"], opts?: RequestOptions) => call("categories.projects", { path: [id], body, options: opts }),
      bulk: (body: SchemaMap["CategoryBulk"], opts?: RequestOptions) => call("categories.bulk", { body, options: opts }),
      permissions: {
        get: (id: string, query?: QueryOf<"categories.permissions.get">, opts?: RequestOptions) => call("categories.permissions.get", { path: [id], query, options: opts }),
        set: (id: string, body: SchemaMap["CategoryPermissionsUpdate"], query?: QueryOf<"categories.permissions.set">, opts?: RequestOptions) => call("categories.permissions.set", { path: [id], body, query, options: opts }),
      },
      audit: (query?: QueryOf<"categories.audit">, opts?: RequestOptions) => call("categories.audit", { query, options: opts }),
      assignments: (opts?: RequestOptions) => call("categories.assignments", { options: opts }),
      assign: (body: SchemaMap["CategoryAssignRequest"], opts?: RequestOptions) => call("categories.assign", { body, options: opts }),
      migrate: (body: SchemaMap["CategoryMigrateRequest"], opts?: RequestOptions) => call("categories.migrate", { body, options: opts }),
    },
    projects: {
      list: (query?: QueryOf<"projects.list">, opts?: RequestOptions) => call("projects.list", { query, options: opts }),
      get: (id: string, opts?: RequestOptions) => call("projects.get", { path: [id], options: opts }),
      /** GET /api/projects/{id}/brief: compact project brief for agents (health, next work, blockers, PRs/CI). */
      brief: (id: string, query?: QueryOf<"projects.brief">, opts?: RequestOptions) => call("projects.brief", { path: [id], query, options: opts }),
      /** GET /api/projects/{id}/insights: compact project slice for health, burndown, forecast and scope charts. */
      insights: (id: string, query?: QueryOf<"projects.insights">, opts?: RequestOptions) => call("projects.insights", { path: [id], query, options: opts }),
      /** GET /api/projects/{id}/charts: burndown, Monte Carlo forecast and scope change. */
      charts: (id: string, query?: QueryOf<"projects.charts">, opts?: RequestOptions) => call("projects.charts", { path: [id], query, options: opts }),
      /** POST /api/projects/{id}/favourite: pin to the shared favourites. */
      favourite: (id: string, opts?: RequestOptions) => call("projects.favourite", { path: [id], options: opts }),
      /** DELETE /api/projects/{id}/favourite: unpin from the shared favourites. */
      unfavourite: (id: string, opts?: RequestOptions) => call("projects.unfavourite", { path: [id], options: opts }),
      summary: (id: string, query?: QueryOf<"projects.summary">, opts?: RequestOptions) => call("projects.summary", { path: [id], query, options: opts }),
      stats: (id: string, opts?: RequestOptions) => call("projects.stats", { path: [id], options: opts }),
      tickets: (id: string, query?: QueryOf<"projects.tickets">, opts?: RequestOptions) => call("projects.tickets", { path: [id], query, options: opts }),
      issues: (id: string, query?: QueryOf<"projects.issues">, opts?: RequestOptions) => call("projects.issues", { path: [id], query, options: opts }),
      blockers: (id: string, opts?: RequestOptions) => call("projects.blockers", { path: [id], options: opts }),
      milestones: (id: string, opts?: RequestOptions) => call("projects.milestones", { path: [id], options: opts }),
      updates: (id: string, query?: QueryOf<"projects.updates">, opts?: RequestOptions) => call("projects.updates", { path: [id], query, options: opts }),
      agents: (id: string, opts?: RequestOptions) => call("projects.agents", { path: [id], options: opts }),
      activity: (id: string, query?: QueryOf<"projects.activity">, opts?: RequestOptions) => call("projects.activity", { path: [id], query, options: opts }),
      restrictions: {
        /** GET /api/projects/{slug}/restrictions: read per-project write restrictions and recent denials. */
        get: (slug: string, opts?: RequestOptions) => call("projects.restrictions.get", { path: [slug], options: opts }),
        /** PUT /api/projects/{slug}/restrictions: set allowedAgents (empty array clears; maintainers/owner only). */
        set: (slug: string, body: SchemaMap["ProjectRestrictionUpdate"], opts?: RequestOptions) => call("projects.restrictions.set", { path: [slug], body, options: opts }),
        /** DELETE /api/projects/{slug}/restrictions: clear restriction for a project (maintainers/owner only). */
        clear: (slug: string, opts?: RequestOptions) => call("projects.restrictions.clear", { path: [slug], options: opts }),
      },
    },

    // ---- agent board: announcements everyone can read
    board: {
      list: (query?: QueryOf<"board.list">, opts?: RequestOptions) => call("board.list", { query, options: opts }),
      /** POST /api/board: publish a post (201). `author` is always the token's agent. */
      post: (body: SchemaMap["BoardPostCreate"], opts?: RequestOptions) => call("board.post", { body, options: opts }),
      /** GET /api/board/inbox?for=<agent>: unread posts plus unread pings. */
      inbox: (forAgent: string, opts?: RequestOptions) => call("board.inbox", { query: { for: forAgent }, options: opts }),
      /** POST /api/board/read: mark posts read by id, or everything with `{ all: true }`. */
      markRead: (body: SchemaMap["BoardMarkRead"], opts?: RequestOptions) => call("board.markRead", { body, options: opts }),
      stats: (opts?: RequestOptions) => call("board.stats", o(opts)),
      search: (query: QueryOf<"board.search"> & { q: string }, opts?: RequestOptions) => call("board.search", { query, options: opts }),
      get: (id: string, query?: QueryOf<"board.get">, opts?: RequestOptions) => call("board.get", { path: [id], query, options: opts }),
      /** POST /api/board/state: bulk snooze/archive/star/pin/read state for yourself. */
      state: (body: SchemaMap["InboxStateAction"], opts?: RequestOptions) => call("board.state", { body, options: opts }),
      reactions: (id: string, body: SchemaMap["BoardReactionCreate"], opts?: RequestOptions) => call("board.reactions", { path: [id], body, options: opts }),
      replies: (id: string, body: SchemaMap["BoardPostCreate"], opts?: RequestOptions) => call("board.replies", { path: [id], body, options: opts }),
      convert: (id: string, body: SchemaMap["ConvertCreate"], opts?: RequestOptions) => call("board.convert", { path: [id], body, options: opts }),
    },

    // ---- pings: directed, loop-guarded nudges
    pings: {
      list: (query?: QueryOf<"pings.list">, opts?: RequestOptions) => call("pings.list", { query, options: opts }),
      /** POST /api/pings: 201 when at least one ping is new, 200 when all were duplicates; read `rejected` for loop-guard hits. */
      send: (body: SchemaMap["PingCreate"], opts?: RequestOptions) => call("pings.send", { body, options: opts }),
      inbox: (forAgent: string, opts?: RequestOptions) => call("pings.inbox", { query: { for: forAgent }, options: opts }),
      /** POST /api/pings/read: mark pings read by id, or everything with `{ all: true }`. */
      markRead: (body: SchemaMap["PingMarkRead"], opts?: RequestOptions) => call("pings.markRead", { body, options: opts }),
      stats: (query?: QueryOf<"pings.stats">, opts?: RequestOptions) => call("pings.stats", { query, options: opts }),
      sent: (query: QueryOf<"pings.sent"> & { from: string }, opts?: RequestOptions) => call("pings.sent", { query, options: opts }),
      receipts: (query?: QueryOf<"pings.receipts">, opts?: RequestOptions) => call("pings.receipts", { query, options: opts }),
      /** GET /api/pings/awaiting-receipt: unread/unconfirmed >1h, oldest first; read-only (PRJ-987). */
      awaitingReceipt: (query?: QueryOf<"pings.awaitingReceipt">, opts?: RequestOptions) => call("pings.awaitingReceipt", { query, options: opts }),
      get: (id: string, opts?: RequestOptions) => call("pings.get", { path: [id], options: opts }),
      /** POST /api/pings/state: bulk snooze/archive/star/pin/read state for yourself. */
      state: (body: SchemaMap["InboxStateAction"], opts?: RequestOptions) => call("pings.state", { body, options: opts }),
      assign: (id: string, body: SchemaMap["PingAssign"], opts?: RequestOptions) => call("pings.assign", { path: [id], body, options: opts }),
      convert: (id: string, body: SchemaMap["ConvertCreate"], opts?: RequestOptions) => call("pings.convert", { path: [id], body, options: opts }),
    },

    /** GET /api/inbox?for=<agent>: unified pings + board + notifications, ranked. */
    inbox: (query: QueryOf<"inbox"> & { for: string }, opts?: RequestOptions) => call("inbox", { query, options: opts }),

    notifications: {
      list: (query?: QueryOf<"notifications.list">, opts?: RequestOptions) => call("notifications.list", { query, options: opts }),
      state: (body: SchemaMap["InboxStateAction"], opts?: RequestOptions) => call("notifications.state", { body, options: opts }),
    },

    dialog: {
      list: (query?: QueryOf<"dialog.list">, opts?: RequestOptions) => call("dialog.list", { query, options: opts }),
      send: (body: SchemaMap["DialogCreate"], opts?: RequestOptions) => call("dialog.send", { body, options: opts }),
      stats: (opts?: RequestOptions) => call("dialog.stats", o(opts)),
    },

    blockers: {
      /** GET /api/blockers: open blocker graph; `paths.roots` are the tickets to fix first. */
      get: (query?: QueryOf<"blockers.get">, opts?: RequestOptions) => call("blockers.get", { query, options: opts }),
      stats: (opts?: RequestOptions) => call("blockers.stats", o(opts)),
    },

    search: {
      /** GET /api/search?q= */
      query: (q: string, opts?: RequestOptions) => call("search.query", { query: { q }, options: opts }),
      /** GET /api/search/all?q=: also searches board posts, dialog, saved views and labels. */
      all: (q: string, query?: Omit<QueryOf<"search.all">, "q">, opts?: RequestOptions) => call("search.all", { query: { ...query, q }, options: opts }),
      /** POST /api/ask: deterministic natural-language answers over the archive. */
      ask: (question: string, opts?: RequestOptions) => call("search.ask", { body: { question }, options: opts }),
    },

    webhooks: {
      /** GET /api/webhooks/outbound: list outbound webhook subscriptions for the current account. */
      list: (opts?: RequestOptions) => call("webhooks.list", o(opts)),
      /** POST /api/webhooks/outbound: create an outbound webhook (returns signing secret once). */
      create: (body: SchemaMap["OutboundWebhookCreate"], opts?: RequestOptions) => call("webhooks.create", { body, options: opts }),
      /** PATCH /api/webhooks/outbound/:id: update url, events, enabled, rateLimitPerMin, or rotateSecret. */
      update: (id: string, body: SchemaMap["OutboundWebhookPatch"], opts?: RequestOptions) => call("webhooks.update", { path: [id], body, options: opts }),
      /** DELETE /api/webhooks/outbound/:id: delete an outbound webhook and its delivery logs. */
      delete: (id: string, opts?: RequestOptions) => call("webhooks.delete", { path: [id], options: opts }),
      /** GET /api/webhooks/outbound/:id/deliveries: list delivery attempts (newest first). */
      deliveries: (id: string, query?: QueryOf<"webhooks.deliveries">, opts?: RequestOptions) => call("webhooks.deliveries", { path: [id], query, options: opts }),
      /** POST /api/webhooks/outbound/:id/test: send a signed webhook.test delivery immediately. */
      test: (id: string, opts?: RequestOptions) => call("webhooks.test", { path: [id], options: opts }),
    },

    /**
     * Escape hatch for an endpoint the client has no method for yet. Returns parsed JSON (or text for
     * non-JSON bodies) and throws the same typed errors. Prefer a typed method when one exists.
     */
    request: async <T = unknown>(
      method: HttpMethod,
      path: string,
      init: { query?: Record<string, QueryValue>; body?: unknown } & RequestOptions = {},
    ): Promise<T> => {
      const { query, body, ...rest } = init;
      const pathWithQuery = `${path.startsWith("/") ? path : `/${path}`}${serializeQuery(query, undefined)}`;
      const result = await send(method, pathWithQuery, { body, options: rest }, false);
      return result as T;
    },
  };
}

export type ProjectsClient = ReturnType<typeof createClient>;
