import { runGithubSlice, githubWebhookChange, initialGithubCursor, asGithubCursor, type GithubCursor } from "./github-sync.ts";
import { asRecord, str } from "./json.ts";
import {
  INITIAL_CURSOR,
  ISSUES_SINCE_QUERY,
  LINEAR_GRAPHQL_URL,
  linearApiKey,
  linearErrorMessage,
  parseLinearData,
  runSyncSlice,
} from "./linear.ts";
import type { ProviderInput, ProviderPage, TicketProvider } from "./provider.ts";
import { verifyGithubSignature, verifyLinearSignature } from "./signature.ts";
import { stampLinearSource, type LinearSourceStamp } from "./source-stamp.ts";
import { emptyChangeSet, type SyncCursor } from "./types.ts";
import { parseWebhook } from "./webhook.ts";

function linearCursor(value: unknown): SyncCursor {
  const record = asRecord(value);
  if (!record || typeof record.phase !== "string") return { ...INITIAL_CURSOR, extras: [] };
  return {
    phase: record.phase as SyncCursor["phase"],
    after: typeof record.after === "string" ? record.after : null,
    extras: Array.isArray(record.extras) ? (record.extras as SyncCursor["extras"]) : [],
    githubPage: typeof record.githubPage === "number" ? record.githubPage : 1,
    githubStartedAt: typeof record.githubStartedAt === "string" ? record.githubStartedAt : null,
  };
}

function mergeBatches(result: { batches: { issues: unknown[] }[] }): ReturnType<typeof emptyChangeSet> {
  const change = emptyChangeSet();
  for (const batch of result.batches) {
    change.teams.push(...(batch as ReturnType<typeof emptyChangeSet>).teams);
    change.users.push(...(batch as ReturnType<typeof emptyChangeSet>).users);
    change.projects.push(...(batch as ReturnType<typeof emptyChangeSet>).projects);
    change.milestones.push(...(batch as ReturnType<typeof emptyChangeSet>).milestones);
    change.labels.push(...(batch as ReturnType<typeof emptyChangeSet>).labels);
    change.cycles.push(...(batch as ReturnType<typeof emptyChangeSet>).cycles);
    change.issues.push(...(batch as ReturnType<typeof emptyChangeSet>).issues);
    change.comments.push(...(batch as ReturnType<typeof emptyChangeSet>).comments);
    change.attachments.push(...(batch as ReturnType<typeof emptyChangeSet>).attachments);
    change.projectUpdates.push(...(batch as ReturnType<typeof emptyChangeSet>).projectUpdates);
    change.documents.push(...(batch as ReturnType<typeof emptyChangeSet>).documents);
    change.events.push(...(batch as ReturnType<typeof emptyChangeSet>).events);
    change.relations.push(...(batch as ReturnType<typeof emptyChangeSet>).relations);
    change.githubPending.push(...(batch as ReturnType<typeof emptyChangeSet>).githubPending);
    change.ticketLinks.push(...(batch as ReturnType<typeof emptyChangeSet>).ticketLinks);
    change.commitDays.push(...(batch as ReturnType<typeof emptyChangeSet>).commitDays);
    change.repoCi.push(...(batch as ReturnType<typeof emptyChangeSet>).repoCi);
  }
  return change;
}

function linearWorkspaceStamp(input: ProviderInput): LinearSourceStamp | undefined {
  const slug = str(input.source.config.workspace);
  if (!slug) return undefined;
  return { sourceId: input.source.id, slug };
}

export const linearProvider: TicketProvider = {
  kind: "linear",
  async fetchBackfillPage(input: ProviderInput): Promise<ProviderPage> {
    const cursor = linearCursor(input.cursor);
    const result = await runSyncSlice({
      fetchImpl: input.fetchImpl,
      apiKey: input.credentials.apiKey ?? "",
      githubToken: null,
      cursor,
      catalog: input.catalog,
      maxRequests: input.maxRequests ?? 6,
      now: input.now,
      workspace: linearWorkspaceStamp(input),
    });
    const next: SyncCursor = result.cursor.phase === "github" ? { ...result.cursor, phase: "done" } : result.cursor;
    return {
      change: mergeBatches(result),
      cursor: next,
      done: next.phase === "done",
      paused: result.paused,
      pauseMs: result.pauseMs,
      requests: result.requests,
      error: result.error,
    };
  },
  async fetchIncremental(input: ProviderInput): Promise<ProviderPage> {
    const state = asRecord(input.cursor) ?? {};
    const backfill = linearCursor(state.backfill ?? state);
    if (backfill.phase !== "done") {
      const page = await linearProvider.fetchBackfillPage({ ...input, cursor: backfill });
      return { ...page, cursor: { ...state, backfill: page.cursor } };
    }
    const since = str(state.since) ?? new Date((input.now ?? Date.now)() - 20 * 60_000).toISOString();
    const after = str(state.after);
    const fetchImpl = input.fetchImpl ?? fetch;
    const response = await fetchImpl(LINEAR_GRAPHQL_URL, {
      method: "POST", signal: AbortSignal.timeout(15_000),
      headers: { authorization: linearApiKey(input.credentials.apiKey), "content-type": "application/json" },
      body: JSON.stringify({ query: ISSUES_SINCE_QUERY, variables: { after, since } }),
    });
    const body: unknown = await response.json().catch(() => null);
    const data = asRecord(body)?.data;
    if (!response.ok || data == null) {
      return {
        change: emptyChangeSet(),
        cursor: input.cursor,
        done: false,
        paused: false,
        pauseMs: 0,
        requests: 1,
        error: linearErrorMessage(body, response.status),
      };
    }
    const parsed = parseLinearData("issues", data, input.catalog ?? []);
    stampLinearSource(parsed.change, linearWorkspaceStamp(input));
    const done = !parsed.page.hasNextPage;
    return {
      change: parsed.change,
      cursor: { backfill, since: done ? new Date((input.now ?? Date.now)()).toISOString() : since, after: done ? null : parsed.page.endCursor },
      done,
      paused: false,
      pauseMs: 0,
      requests: 1,
    };
  },
  verifyWebhook(rawBody, headers, secret) {
    return verifyLinearSignature(rawBody, headers.get("linear-signature"), secret);
  },
  async handleWebhook(rawBody, _headers, input) {
    const body: unknown = JSON.parse(rawBody);
    return parseWebhook(body, input.catalog ?? [], linearWorkspaceStamp(input)).change;
  },
};

function githubConfigCursor(input: ProviderInput, since: string | null): GithubCursor {
  const config = input.source.config;
  const mode = str(config.mode);
  return initialGithubCursor({
    owner: str(config.owner),
    repo: str(config.repo),
    mode: mode === "pending" ? "pending" : since ? "incremental" : "backfill",
    since,
  });
}

export const githubProvider: TicketProvider = {
  kind: "github",
  async fetchBackfillPage(input) {
    const fallback = githubConfigCursor(input, null);
    const cursor = asGithubCursor(input.cursor, fallback);
    const result = await runGithubSlice({
      token: input.credentials.token ?? null,
      cursor,
      agentMap: input.agentMap,
      knownTickets: input.knownTickets,
      fetchImpl: input.fetchImpl,
      now: input.now,
      maxRequests: input.maxRequests ?? 6,
      excludeRepos: input.excludeRepos,
    });
    return {
      change: result.change,
      cursor: result.cursor,
      done: result.done,
      paused: result.paused,
      pauseMs: result.pauseMs,
      requests: result.requests,
      discovered: result.discovered.map((row) => ({ ...row, config: row.config })),
      error: result.error,
    };
  },
  async fetchIncremental(input) {
    const state = asRecord(input.cursor) ?? {};
    const backfill = asGithubCursor(state.backfill ?? (state.phase ? state : null), githubConfigCursor(input, null));
    if (backfill.phase !== "done") {
      const page = await githubProvider.fetchBackfillPage({ ...input, cursor: backfill });
      return { ...page, cursor: { backfill: page.cursor, since: state.since ?? null, incremental: state.incremental ?? null } };
    }
    const since = str(state.since) ?? str(asRecord(backfill)?.watermark) ?? str(backfill.watermark);
    const incremental = asGithubCursor(state.incremental, githubConfigCursor(input, since));
    if (incremental.phase === "done") {
      const restarted = githubConfigCursor(input, since);
      const page = await runGithubSlice({
        token: input.credentials.token ?? null,
        cursor: restarted,
        agentMap: input.agentMap,
        knownTickets: input.knownTickets,
        fetchImpl: input.fetchImpl,
        now: input.now,
        maxRequests: input.maxRequests ?? 6,
        excludeRepos: input.excludeRepos,
      });
      return {
        change: page.change,
        cursor: { backfill, since: page.done ? (page.cursor.watermark ?? since) : since, incremental: page.cursor },
        done: page.done,
        paused: page.paused,
        pauseMs: page.pauseMs,
        requests: page.requests,
        discovered: page.discovered,
        error: page.error,
      };
    }
    const page = await runGithubSlice({
      token: input.credentials.token ?? null,
      cursor: { ...incremental, since: incremental.since ?? since },
      agentMap: input.agentMap,
      knownTickets: input.knownTickets,
      fetchImpl: input.fetchImpl,
      now: input.now,
      maxRequests: input.maxRequests ?? 6,
      excludeRepos: input.excludeRepos,
    });
    return {
      change: page.change,
      cursor: { backfill, since: page.done ? (page.cursor.watermark ?? since) : since, incremental: page.cursor },
      done: page.done,
      paused: page.paused,
      pauseMs: page.pauseMs,
      requests: page.requests,
      discovered: page.discovered,
      error: page.error,
    };
  },
  verifyWebhook(rawBody, headers, secret) {
    return verifyGithubSignature(rawBody, headers.get("x-hub-signature-256"), secret);
  },
  async handleWebhook(rawBody, headers, input) {
    const event = headers.get("x-github-event") ?? "";
    if (event === "ping") return emptyChangeSet();
    const body: unknown = JSON.parse(rawBody);
    return githubWebhookChange(event, body, input.agentMap ?? {});
  },
};

const REGISTRY: Record<string, TicketProvider> = {
  linear: linearProvider,
  github: githubProvider,
};

export function providerFor(kind: string): TicketProvider | null {
  return REGISTRY[kind] ?? null;
}

/** HiveMind and other trackers register here without changing the worker loop. */
export function registerProvider(provider: TicketProvider): void {
  REGISTRY[provider.kind] = provider;
}
