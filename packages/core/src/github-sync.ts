import { agentKeyFromName, isAgentLabelName } from "./agents.ts";
import { githubSearchUrl, isPullRequestUrl, parseCommitActivity, parseGithubPending } from "./github.ts";
import { githubDisplayId, githubSourceId, parseDisplayId } from "./ids.ts";
import { asArray, asRecord, bool, num, str, timestamp } from "./json.ts";
import { applyMirrorPlan, linksFromPullRequest, planMirrors, type TicketRef } from "./links.ts";
import { emptyChangeSet, type ChangeSet, type CommentWrite, type EventWrite, type IssueWrite, type UserWrite } from "./types.ts";

export interface GithubSourceSpec {
  owner: string;
  repo: string | null;
}

export interface GithubRepoCursor {
  owner: string;
  name: string;
  archived: boolean;
  listEtag: string | null;
}

export interface GithubDetailJob {
  owner: string;
  name: string;
  number: number;
  isPr: boolean;
  archivedRepo: boolean;
  step: "comments" | "timeline" | "pull" | "commits" | "reviews" | "checks" | "graphql";
  page: number;
  etag: string | null;
  sha: string | null;
}

export interface GithubStatJob {
  owner: string;
  name: string;
  step: "commits" | "ci";
}

export interface GithubCursor {
  phase: "repos" | "list" | "detail" | "pending" | "stats" | "done";
  owners: GithubSourceSpec[];
  ownerIndex: number;
  ownerPage: number;
  repos: GithubRepoCursor[];
  repoIndex: number;
  listPage: number;
  since: string | null;
  queue: GithubDetailJob[];
  mode: "backfill" | "incremental" | "pending";
  pauseUntil: number | null;
  projectsUnavailable: boolean;
  startedAt: string | null;
  pendingPage: number;
  stats: GithubStatJob[];
  /** Set when an incremental pass finishes, used as the next `since`. */
  watermark: string | null;
}

/** Repos that must not be imported. Hum2a/26 is always excluded. */
export const DEFAULT_GITHUB_EXCLUDE_REPOS = ["Hum2a/26"];

export function githubExcludeRepos(extra: string | null | undefined): string[] {
  const repos = [...DEFAULT_GITHUB_EXCLUDE_REPOS];
  if (!extra) return repos;
  for (const part of extra.split(",")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    if (repos.some((item) => item.toLowerCase() === trimmed.toLowerCase())) continue;
    repos.push(trimmed);
  }
  return repos;
}

export function githubRepoExcluded(owner: string, name: string, excludes: readonly string[]): boolean {
  const full = `${owner}/${name}`.toLowerCase();
  return excludes.some((item) => item.toLowerCase() === full);
}

export function parseGithubSources(value: string | null | undefined): GithubSourceSpec[] {
  if (!value) return [];
  const specs: GithubSourceSpec[] = [];
  for (const part of value.split(",")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const slash = trimmed.indexOf("/");
    if (slash === -1) specs.push({ owner: trimmed, repo: null });
    else {
      const owner = trimmed.slice(0, slash).trim();
      const repo = trimmed.slice(slash + 1).trim();
      if (owner && repo) specs.push({ owner, repo });
    }
  }
  return specs;
}

export function parseAgentMap(value: string | null | undefined): Record<string, string> {
  const map: Record<string, string> = {};
  if (!value) return map;
  for (const part of value.split(",")) {
    const trimmed = part.trim();
    const index = trimmed.indexOf(":");
    if (index <= 0) continue;
    const login = trimmed.slice(0, index).trim().toLowerCase();
    const agent = trimmed.slice(index + 1).trim();
    if (login && agent) map[login] = agent;
  }
  return map;
}

export function initialGithubCursor(config: {
  owner?: string | null;
  repo?: string | null;
  mode?: string | null;
  since?: string | null;
}): GithubCursor {
  const blank: GithubCursor = {
    phase: "done",
    owners: [],
    ownerIndex: 0,
    ownerPage: 1,
    repos: [],
    repoIndex: 0,
    listPage: 1,
    since: config.since ?? null,
    queue: [],
    mode: config.mode === "pending" ? "pending" : config.since ? "incremental" : "backfill",
    pauseUntil: null,
    projectsUnavailable: false,
    startedAt: null,
    pendingPage: 1,
    stats: [],
    watermark: null,
  };
  if (config.mode === "pending") return { ...blank, phase: "pending", mode: "pending" };
  if (config.owner && config.repo) {
    return {
      ...blank,
      phase: "list",
      repos: [{ owner: config.owner, name: config.repo, archived: false, listEtag: null }],
    };
  }
  if (config.owner) {
    return { ...blank, phase: "repos", owners: [{ owner: config.owner, repo: null }] };
  }
  return blank;
}

export function asGithubCursor(value: unknown, fallback: GithubCursor): GithubCursor {
  const record = asRecord(value);
  if (!record || typeof record.phase !== "string") return { ...fallback, queue: [], repos: [...fallback.repos] };
  return {
    ...fallback,
    ...record,
    owners: Array.isArray(record.owners) ? (record.owners as GithubCursor["owners"]) : fallback.owners,
    repos: Array.isArray(record.repos) ? (record.repos as GithubCursor["repos"]) : fallback.repos,
    queue: Array.isArray(record.queue) ? (record.queue as GithubCursor["queue"]) : [],
    stats: Array.isArray(record.stats) ? (record.stats as GithubCursor["stats"]) : [],
    phase: record.phase as GithubCursor["phase"],
  };
}

const PER_PAGE = 30;

function githubHeaders(token: string, etag: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    accept: "application/vnd.github+json",
    authorization: `Bearer ${token}`,
    "user-agent": "project-management",
    "x-github-api-version": "2022-11-28",
  };
  if (etag) headers["if-none-match"] = etag;
  return headers;
}

export function githubPauseMs(
  status: number,
  headers: { get(name: string): string | null },
  body: string,
  now: number,
): number | null {
  const remaining = Number(headers.get("x-ratelimit-remaining"));
  const reset = Number(headers.get("x-ratelimit-reset"));
  const retry = Number(headers.get("retry-after"));
  const secondary = status === 403 && /secondary rate limit|abuse detection/i.test(body);
  const limited = status === 429 || secondary || (status === 403 && Number.isFinite(remaining) && remaining <= 0);
  if (!limited) return null;
  if (Number.isFinite(retry) && retry > 0) return retry * 1000;
  if (Number.isFinite(reset) && reset > 0) return Math.max(0, reset * 1000 - now);
  return 60_000;
}

export interface GithubSliceResult {
  change: ChangeSet;
  cursor: GithubCursor;
  done: boolean;
  paused: boolean;
  pauseMs: number;
  requests: number;
  discovered: { id: string; kind: string; name: string; config: Record<string, unknown> }[];
  error?: string;
}

function repoName(owner: string, name: string): string {
  return `${owner}/${name}`;
}

export function githubAgent(
  labels: readonly { name: string }[],
  login: string | null,
  agentMap: Record<string, string>,
): { agentKey: string | null; agentLabelId: string | null } {
  const labeled = labels.map((label) => label.name).filter((name) => isAgentLabelName(name));
  const chosen = labeled[labeled.length - 1];
  if (chosen) return { agentKey: agentKeyFromName(chosen), agentLabelId: `agent:${agentKeyFromName(chosen)}` };
  if (!login) return { agentKey: null, agentLabelId: null };
  const mapped = agentMap[login.toLowerCase()];
  if (!mapped) return { agentKey: null, agentLabelId: null };
  return { agentKey: agentKeyFromName(mapped), agentLabelId: null };
}

function userFromLogin(login: string | null, sourceId: string, raw: unknown): UserWrite | null {
  if (!login) return null;
  return {
    id: `github:user:${login.toLowerCase()}`,
    name: login,
    displayName: login,
    email: null,
    active: true,
    raw,
    sourceId,
    sourceKind: "github",
    externalId: login,
  };
}

export function mapGithubIssue(
  node: unknown,
  repo: { owner: string; name: string; archived: boolean },
  agentMap: Record<string, string>,
  options: { isPr?: boolean; lifecycle?: Record<string, unknown> | null } = {},
): { issue: IssueWrite; change: ChangeSet } {
  const record = asRecord(node) ?? {};
  const full = repoName(repo.owner, repo.name);
  const sourceId = githubSourceId(full);
  const number = num(record.number) ?? 0;
  const id = githubDisplayId(full, number);
  const pullPayload = record.pull_request;
  const isPr = options.isPr === true
    || (pullPayload != null && typeof pullPayload === "object")
    || isPullRequestUrl(str(record.html_url))
    || (asRecord(options.lifecycle)?.merged != null && asRecord(options.lifecycle)?.head != null);
  const lifecycle = asRecord(options.lifecycle) ?? (isPr ? asRecord(record.pull_request) : null);
  const merged = bool(record.merged) === true || bool(lifecycle?.merged) === true || timestamp(record.merged_at) != null || timestamp(lifecycle?.merged_at) != null;
  const state = str(record.state) ?? "open";
  const draft = isPr ? bool(lifecycle?.draft) ?? bool(record.draft) : null;
  let stateName = "Open";
  let stateType = "started";
  if (isPr && merged) {
    stateName = "Merged";
    stateType = "completed";
  } else if (state === "closed") {
    stateName = "Closed";
    stateType = isPr ? "canceled" : "completed";
  } else if (draft) {
    stateName = "Draft";
    stateType = "unstarted";
  }
  const labelNodes = asArray(record.labels) ?? [];
  const labels = labelNodes.flatMap((item) => {
    const label = asRecord(item);
    const name = str(label?.name);
    if (!label || !name) return [];
    return [{ id: `${sourceId}:label:${name}`, name }];
  });
  const user = asRecord(record.user);
  const login = str(user?.login);
  const agent = githubAgent(labels, login, agentMap);
  const assignees = asArray(record.assignees) ?? [];
  const assigneeLogin = str(asRecord(assignees[0])?.login) ?? login;
  const milestone = asRecord(record.milestone);
  const milestoneNumber = num(milestone?.number);
  const change = emptyChangeSet();
  change.teams.push({
    id: sourceId,
    key: full,
    name: full,
    raw: { owner: repo.owner, name: repo.name, archived: repo.archived },
    sourceId,
    sourceKind: "github",
    externalId: full,
  });
  const author = userFromLogin(login, sourceId, user);
  if (author) change.users.push(author);
  const assignee = userFromLogin(assigneeLogin, sourceId, asRecord(assignees[0]) ?? user);
  if (assignee && assignee.id !== author?.id) change.users.push(assignee);
  for (const label of labels) {
    const rawLabel = labelNodes.map(asRecord).find((item) => str(item?.name) === label.name);
    change.labels.push({
      id: label.id,
      name: label.name,
      color: str(rawLabel?.color),
      parentId: null,
      isGroup: false,
      teamId: sourceId,
      deletedAt: null,
      raw: rawLabel ?? { name: label.name },
      sourceId,
      sourceKind: "github",
      externalId: label.name,
    });
  }
  if (milestone && milestoneNumber != null) {
    change.milestones.push({
      id: `${sourceId}:milestone:${milestoneNumber}`,
      projectId: null,
      name: str(milestone.title),
      description: typeof milestone.description === "string" ? milestone.description : null,
      targetDate: str(milestone.due_on),
      sortOrder: milestoneNumber,
      raw: milestone,
    });
  }
  const mergedAt = timestamp(record.merged_at) ?? timestamp(lifecycle?.merged_at);
  const mergedBy = str(asRecord(record.merged_by)?.login) ?? str(asRecord(lifecycle?.merged_by)?.login);
  const issue: IssueWrite = {
    id,
    identifier: `${full}#${number}`,
    title: str(record.title),
    description: typeof record.body === "string" ? record.body : null,
    stateId: null,
    stateName,
    stateType,
    priority: null,
    estimate: null,
    projectId: null,
    milestoneId: milestone && milestoneNumber != null ? `${sourceId}:milestone:${milestoneNumber}` : null,
    teamId: sourceId,
    cycleId: null,
    assigneeId: assignee?.id ?? null,
    creatorId: author?.id ?? null,
    agentLabelId: agent.agentLabelId,
    agentKey: agent.agentKey,
    agentKnown: true,
    fullSnapshot: true,
    url: str(record.html_url),
    createdAt: timestamp(record.created_at),
    updatedAt: timestamp(record.updated_at),
    startedAt: null,
    completedAt: stateType === "completed" ? (mergedAt ?? timestamp(record.closed_at)) : null,
    canceledAt: stateType === "canceled" ? timestamp(record.closed_at) : null,
    archivedAt: repo.archived ? (timestamp(record.updated_at) ?? timestamp(record.created_at)) : null,
    deletedAt: null,
    touchDeleted: false,
    pickedUpAt: null,
    blocked: false,
    blockedKnown: false,
    labels,
    raw: record,
    sourceId,
    sourceKind: "github",
    externalId: str(record.node_id) ?? (num(record.id) != null ? String(record.id) : String(number)),
    displayId: id,
    kind: isPr ? "pull_request" : "issue",
    scopeKey: full,
    countsInStats: !( !isPr && labels.some((label) => label.name.toLowerCase() === "linear-pending")),
    headBranch: str(asRecord(record.head)?.ref) ?? str(asRecord(lifecycle?.head)?.ref),
    changedFiles: num(record.changed_files) ?? num(lifecycle?.changed_files),
    draft,
    stateReason: str(record.state_reason) ?? (merged ? "merged" : null),
    reviewState: str(record.review_state),
    ciStatus: str(record.ci_status),
    additions: num(record.additions) ?? num(lifecycle?.additions),
    deletions: num(record.deletions) ?? num(lifecycle?.deletions),
    mergedBy,
    mergedAt,
    locked: bool(record.locked),
    dueDate: null,
    parentId: null,
    sla: null,
    issueType: str(asRecord(record.type)?.name),
    rawMerge: false,
    lifecycleKnown: options.lifecycle != null || isPr,
  };
  change.issues.push(issue);
  if (!isPr && labels.some((label) => label.name.toLowerCase() === "linear-pending")) {
    change.githubPending.push({
      repo: full,
      number,
      title: issue.title ?? "",
      url: issue.url ?? `https://github.com/${full}/issues/${number}`,
      state: state === "closed" ? "closed" : "open",
      updatedAt: issue.updatedAt,
      syncedAt: new Date().toISOString(),
      body: issue.description,
      labels: labels.map((label) => label.name),
      agentKey: agent.agentKey,
    });
  }
  return { issue, change };
}

function mergeChange(into: ChangeSet, extra: ChangeSet): void {
  into.teams.push(...extra.teams);
  into.users.push(...extra.users);
  into.projects.push(...extra.projects);
  into.milestones.push(...extra.milestones);
  into.labels.push(...extra.labels);
  into.issues.push(...extra.issues);
  into.comments.push(...extra.comments);
  into.events.push(...extra.events);
  into.relations.push(...extra.relations);
  into.githubPending.push(...extra.githubPending);
  into.ticketLinks.push(...extra.ticketLinks);
  into.commitDays.push(...extra.commitDays);
  into.repoCi.push(...extra.repoCi);
}

function commentWrite(node: unknown, issueId: string, sourceId: string): CommentWrite | null {
  const record = asRecord(node);
  const id = num(record?.id);
  if (!record || id == null) return null;
  const user = asRecord(record.user);
  return {
    id: `github:comment:${id}`,
    issueId,
    body: typeof record.body === "string" ? record.body : null,
    userId: str(user?.login) ? `github:user:${str(user?.login)?.toLowerCase()}` : null,
    userName: str(user?.login),
    url: str(record.html_url),
    createdAt: timestamp(record.created_at),
    updatedAt: timestamp(record.updated_at),
    deletedAt: null,
    raw: record,
    sourceId,
    sourceKind: "github",
    externalId: String(id),
  };
}

function eventWrite(issueId: string, sourceId: string, externalId: string, type: string, at: string, actor: string | null, payload: unknown): EventWrite {
  return {
    issueId,
    eventType: type,
    occurredAt: at,
    actorId: actor ? `github:user:${actor.toLowerCase()}` : null,
    actorName: actor,
    source: "github",
    externalId,
    payload,
    sourceId,
    sourceKind: "github",
    raw: payload,
  };
}

const PROJECT_QUERY = `query($owner:String!,$name:String!,$number:Int!){
  repository(owner:$owner,name:$name){
    issue(number:$number){
      issueType{name}
      parent{number}
      subIssues(first:20){nodes{number title}}
      projectItems(first:8){nodes{project{title number} fieldValues(first:12){nodes{
        ... on ProjectV2ItemFieldTextValue{text field{... on ProjectV2FieldCommon{name}}}
        ... on ProjectV2ItemFieldSingleSelectValue{name field{... on ProjectV2FieldCommon{name}}}
        ... on ProjectV2ItemFieldNumberValue{number field{... on ProjectV2FieldCommon{name}}}
        ... on ProjectV2ItemFieldDateValue{date field{... on ProjectV2FieldCommon{name}}}
      }}}}
    }
    pullRequest(number:$number){
      closingIssuesReferences(first:20){nodes{number url repository{nameWithOwner}}}
      reviewDecision
    }
  }
}`;

const PROJECT_QUERY_SAFE = `query($owner:String!,$name:String!,$number:Int!){
  repository(owner:$owner,name:$name){
    issue(number:$number){ issueType{name} parent{number} subIssues(first:20){nodes{number title}} }
    pullRequest(number:$number){ closingIssuesReferences(first:20){nodes{number url repository{nameWithOwner}}} reviewDecision }
  }
}`;

function enqueue(repo: GithubRepoCursor, number: number, isPr: boolean): GithubDetailJob[] {
  const base = { owner: repo.owner, name: repo.name, number, isPr, archivedRepo: repo.archived, page: 1, etag: null, sha: null as string | null };
  const jobs: GithubDetailJob[] = [
    { ...base, step: "comments" },
    { ...base, step: "timeline" },
  ];
  if (isPr) {
    jobs.push({ ...base, step: "pull" }, { ...base, step: "graphql" });
  } else {
    jobs.push({ ...base, step: "graphql" });
  }
  return jobs;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function runGithubSlice(options: {
  token: string | null;
  cursor: GithubCursor;
  agentMap?: Record<string, string>;
  knownTickets?: readonly TicketRef[];
  fetchImpl?: typeof fetch;
  now?: () => number;
  maxRequests?: number;
  excludeRepos?: readonly string[];
}): Promise<GithubSliceResult> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? Date.now;
  const maxRequests = options.maxRequests ?? 6;
  const agentMap = options.agentMap ?? {};
  const excludes = options.excludeRepos ?? githubExcludeRepos(undefined);
  const known = options.knownTickets ?? [];
  const cursor: GithubCursor = {
    ...options.cursor,
    repos: options.cursor.repos.map((repo) => ({ ...repo })),
    queue: options.cursor.queue.map((job) => ({ ...job })),
    owners: [...options.cursor.owners],
    stats: (options.cursor.stats ?? []).map((job) => ({ ...job })),
  };
  const change = emptyChangeSet();
  const discovered: GithubSliceResult["discovered"] = [];
  let requests = 0;
  let waited = false;

  const finish = (partial: Partial<GithubSliceResult> = {}): GithubSliceResult => {
    const mirrors = planMirrors(change.issues, known);
    applyMirrorPlan(change.issues, mirrors);
    change.ticketLinks.push(...mirrors.links);
    for (const link of mirrors.links) {
      change.relations.push({
        id: `mirror:${link.fromTicket}:${link.toTicket}`,
        issueId: link.fromTicket,
        relatedIssueId: link.toTicket,
        type: "mirror",
        direction: "outgoing",
        raw: { detectedBy: link.detectedBy, confidence: link.confidence },
      });
    }
    return {
      change,
      cursor,
      done: cursor.phase === "done",
      paused: false,
      pauseMs: 0,
      requests,
      discovered,
      ...partial,
    };
  };

  if (!options.token) return finish({ cursor: { ...cursor, phase: "done" }, done: true });
  if (cursor.pauseUntil != null && cursor.pauseUntil > now()) {
    return finish({ paused: true, pauseMs: cursor.pauseUntil - now() });
  }
  cursor.pauseUntil = null;
  cursor.startedAt ??= new Date(now()).toISOString();

  const token = options.token;

  async function call(url: string, etag: string | null, init: RequestInit = {}): Promise<{ status: number; headers: Headers; body: unknown; text: string; etag: string | null } | { pauseMs: number }> {
    requests += 1;
    const response = await fetchImpl(url, { ...init, signal: init.signal ?? AbortSignal.timeout(15_000), headers: { ...githubHeaders(token, etag), ...(init.headers ?? {}) } });
    if (response.status === 304) return { status: 304, headers: response.headers, body: null, text: "", etag: response.headers.get("etag") };
    const text = await response.text();
    const pauseMs = githubPauseMs(response.status, response.headers, text, now());
    if (pauseMs != null) return { pauseMs };
    let body: unknown = null;
    if (text) {
      try {
        body = JSON.parse(text);
      } catch {
        body = text;
      }
    }
    if (!response.ok) {
      return { status: response.status, headers: response.headers, body, text, etag: response.headers.get("etag") };
    }
    return { status: response.status, headers: response.headers, body, text, etag: response.headers.get("etag") };
  }

  while (cursor.phase !== "done" && requests < maxRequests) {
    if (cursor.phase === "pending") {
      const result = await call(githubSearchUrl(cursor.pendingPage), null);
      if ("pauseMs" in result) {
        cursor.pauseUntil = now() + result.pauseMs;
        if (result.pauseMs <= 2000 && !waited) {
          waited = true;
          await sleep(result.pauseMs);
          cursor.pauseUntil = null;
          requests -= 0;
          continue;
        }
        return finish({ paused: true, pauseMs: result.pauseMs });
      }
      if (result.status >= 400) return finish({ error: `GitHub HTTP ${result.status}` });
      const syncedAt: string = cursor.startedAt ?? new Date(now()).toISOString();
      cursor.startedAt = syncedAt;
      const parsed = parseGithubPending(result.body, syncedAt);
      change.githubPending.push(...parsed.items);
      const seen = cursor.pendingPage * 100;
      if (seen < parsed.total && parsed.items.length > 0) cursor.pendingPage += 1;
      else {
        cursor.phase = "done";
        cursor.watermark = cursor.startedAt;
      }
      continue;
    }

    if (cursor.phase === "repos") {
      const owner = cursor.owners[cursor.ownerIndex];
      if (!owner) {
        cursor.phase = "done";
        break;
      }
      const orgUrl = `https://api.github.com/orgs/${owner.owner}/repos?per_page=100&page=${cursor.ownerPage}&type=all`;
      let result = await call(orgUrl, null);
      if ("pauseMs" in result) return finish({ paused: true, pauseMs: result.pauseMs, cursor: { ...cursor, pauseUntil: now() + result.pauseMs } });
      if (result.status === 404) {
        result = await call(`https://api.github.com/users/${owner.owner}/repos?per_page=100&page=${cursor.ownerPage}&type=owner`, null);
        if ("pauseMs" in result) return finish({ paused: true, pauseMs: result.pauseMs });
      }
      if (result.status >= 400) return finish({ error: `GitHub HTTP ${result.status}` });
      const rows = asArray(result.body) ?? [];
      for (const row of rows) {
        const record = asRecord(row);
        const name = str(record?.name);
        if (!record || !name) continue;
        if (githubRepoExcluded(owner.owner, name, excludes)) continue;
        const full = repoName(owner.owner, name);
        discovered.push({
          id: githubSourceId(full),
          kind: "github",
          name: full,
          config: { owner: owner.owner, repo: name, archived: record.archived === true },
        });
      }
      if (rows.length === 100) cursor.ownerPage += 1;
      else {
        cursor.ownerIndex += 1;
        cursor.ownerPage = 1;
        if (cursor.ownerIndex >= cursor.owners.length) cursor.phase = "done";
      }
      continue;
    }

    if (cursor.phase === "list") {
      if (cursor.queue.length >= 8) {
        cursor.phase = "detail";
        continue;
      }
      const repo = cursor.repos[cursor.repoIndex];
      if (repo && githubRepoExcluded(repo.owner, repo.name, excludes)) {
        cursor.repoIndex += 1;
        cursor.listPage = 1;
        continue;
      }
      if (!repo) {
        cursor.phase = cursor.queue.length > 0 ? "detail" : cursor.stats.length > 0 ? "stats" : "done";
        if (cursor.phase === "done") cursor.watermark = cursor.startedAt;
        continue;
      }
      const since = cursor.since ? `&since=${encodeURIComponent(cursor.since)}` : "";
      const url = `https://api.github.com/repos/${repo.owner}/${repo.name}/issues?state=all&per_page=${PER_PAGE}&page=${cursor.listPage}${since}`;
      const etag = cursor.listPage === 1 ? repo.listEtag : null;
      const result = await call(url, etag);
      if ("pauseMs" in result) return finish({ paused: true, pauseMs: result.pauseMs, cursor: { ...cursor, pauseUntil: now() + result.pauseMs } });
      if (result.status === 304) {
        cursor.stats.push({ owner: repo.owner, name: repo.name, step: "commits" });
        cursor.repoIndex += 1;
        cursor.listPage = 1;
        continue;
      }
      if (result.status >= 400) return finish({ error: `GitHub HTTP ${result.status}` });
      if (cursor.listPage === 1 && result.etag) repo.listEtag = result.etag;
      const rows = asArray(result.body) ?? [];
      for (const row of rows) {
        const isPr = asRecord(row)?.pull_request != null;
        const mapped = mapGithubIssue(row, repo, agentMap, { isPr });
        mergeChange(change, mapped.change);
        const number = num(asRecord(row)?.number);
        if (number != null) cursor.queue.push(...enqueue(repo, number, isPr));
        if (isPr) {
          const record = asRecord(row);
          change.ticketLinks.push(
            ...linksFromPullRequest({
              fromId: mapped.issue.id,
              repo: repoName(repo.owner, repo.name),
              title: str(record?.title),
              body: typeof record?.body === "string" ? record.body : null,
              branch: null,
              known,
            }),
          );
        }
      }
      if (rows.length >= PER_PAGE) cursor.listPage += 1;
      else {
        cursor.stats.push({ owner: repo.owner, name: repo.name, step: "commits" });
        cursor.repoIndex += 1;
        cursor.listPage = 1;
      }
      continue;
    }

    if (cursor.phase === "stats") {
      const job = cursor.stats[0];
      if (!job) {
        cursor.phase = "done";
        cursor.watermark = cursor.startedAt;
        continue;
      }
      const full = repoName(job.owner, job.name);
      const url = job.step === "commits"
        ? `https://api.github.com/repos/${full}/stats/commit_activity`
        : `https://api.github.com/repos/${full}/commits/HEAD/status`;
      const result = await call(url, null);
      if ("pauseMs" in result) return finish({ paused: true, pauseMs: result.pauseMs, cursor: { ...cursor, pauseUntil: now() + result.pauseMs } });
      if (result.status === 202) {
        const rest = cursor.stats.slice(1);
        cursor.stats = [...rest, job];
        if (rest.length === 0) return finish({ paused: true, pauseMs: 5000, cursor: { ...cursor, pauseUntil: now() + 5000 } });
        continue;
      }
      if (result.status === 403 || result.status === 404) {
        cursor.stats.shift();
        continue;
      }
      if (result.status >= 400) return finish({ error: `GitHub HTTP ${result.status}` });
      if (job.step === "commits") {
        change.commitDays.push(...parseCommitActivity(result.body, full));
        cursor.stats[0] = { ...job, step: "ci" };
      } else {
        const record = asRecord(result.body);
        const sha = str(record?.sha);
        const conclusion = str(record?.state) ?? "unknown";
        if (sha) {
          change.repoCi.push({
            repo: full,
            sha,
            ref: str(record?.ref) ?? "HEAD",
            conclusion,
            recordedAt: new Date(now()).toISOString(),
          });
        }
        cursor.stats.shift();
      }
      continue;
    }

    if (cursor.phase === "detail") {
      const job = cursor.queue[0];
      if (!job) {
        cursor.phase = "list";
        continue;
      }
      const full = repoName(job.owner, job.name);
      const issueId = githubDisplayId(full, job.number);
      const sourceId = githubSourceId(full);
      let url = "";
      if (job.step === "comments") url = `https://api.github.com/repos/${full}/issues/${job.number}/comments?per_page=50&page=${job.page}`;
      else if (job.step === "timeline") url = `https://api.github.com/repos/${full}/issues/${job.number}/timeline?per_page=100&page=${job.page}`;
      else if (job.step === "pull") url = `https://api.github.com/repos/${full}/pulls/${job.number}`;
      else if (job.step === "commits") url = `https://api.github.com/repos/${full}/pulls/${job.number}/commits?per_page=20&page=1`;
      else if (job.step === "reviews") url = `https://api.github.com/repos/${full}/pulls/${job.number}/reviews?per_page=20`;
      else if (job.step === "checks") url = `https://api.github.com/repos/${full}/commits/${job.sha}/status`;
      else url = "https://api.github.com/graphql";

      const init: RequestInit = job.step === "graphql"
        ? {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              query: cursor.projectsUnavailable ? PROJECT_QUERY_SAFE : PROJECT_QUERY,
              variables: { owner: job.owner, name: job.name, number: job.number },
            }),
          }
        : {};
      const result = await call(url, job.etag, init);
      if ("pauseMs" in result) return finish({ paused: true, pauseMs: result.pauseMs, cursor: { ...cursor, pauseUntil: now() + result.pauseMs } });
      if (result.status === 304) {
        cursor.queue.shift();
        continue;
      }
      if (job.step === "graphql" && result.status >= 400 && !cursor.projectsUnavailable) {
        cursor.projectsUnavailable = true;
        continue;
      }
      if (result.status === 403 || result.status === 404 || result.status === 410 || result.status === 422) {
        if (job.step === "checks" || job.step === "graphql") {
          if (job.step === "checks") {
            change.issues.push(partialIssue(issueId, { ciStatus: "unavailable", lifecycleKnown: true }));
          }
          cursor.queue.shift();
          continue;
        }
      }
      if (result.status >= 400) return finish({ error: `GitHub HTTP ${result.status}` });
      const rows = asArray(result.body) ?? [];
      if (job.step === "comments") {
        for (const row of rows) {
          const comment = commentWrite(row, issueId, sourceId);
          if (!comment) continue;
          change.comments.push(comment);
          if (comment.createdAt) {
            change.events.push(eventWrite(issueId, sourceId, `comment:${comment.externalId}`, "comment", comment.createdAt, comment.userName, comment.raw));
          }
        }
        if (rows.length >= 50) cursor.queue[0] = { ...job, page: job.page + 1 };
        else cursor.queue.shift();
        continue;
      }
      if (job.step === "timeline") {
        const timelineRefs: { event: string; repo: string | null; number: number | null }[] = [];
        for (const row of rows) {
          const record = asRecord(row);
          if (!record) continue;
          const eventName = str(record.event) ?? "timeline";
          const eventId = str(record.id) ?? str(record.node_id) ?? `${eventName}:${timestamp(record.created_at) ?? job.page}`;
          const actor = str(asRecord(record.actor)?.login) ?? str(asRecord(record.user)?.login);
          change.events.push(eventWrite(issueId, sourceId, `timeline:${full}#${job.number}:${eventId}`, eventName, timestamp(record.created_at) ?? new Date(0).toISOString(), actor, record));
          const source = asRecord(record.source);
          const sourceIssue = asRecord(source?.issue);
          const html = str(sourceIssue?.html_url) ?? str(record.url);
          const parsed = html ? /github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/(?:issues|pull)\/(\d+)/.exec(html) : null;
          if (parsed?.[1] && parsed[2] && (eventName === "cross-referenced" || eventName === "referenced" || eventName === "connected")) {
            timelineRefs.push({ event: eventName, repo: parsed[1], number: Number(parsed[2]) });
          }
        }
        if (job.isPr && timelineRefs.length > 0) {
          change.ticketLinks.push(...linksFromPullRequest({ fromId: issueId, repo: full, title: null, body: null, branch: null, timeline: timelineRefs, known }));
        }
        if (rows.length >= 100) cursor.queue[0] = { ...job, page: job.page + 1 };
        else cursor.queue.shift();
        continue;
      }
      if (job.step === "pull") {
        const record = asRecord(result.body) ?? {};
        const mapped = mapGithubIssue(
          { ...record, pull_request: { html_url: record.html_url }, state_reason: record.merged ? "merged" : record.state_reason },
          { owner: job.owner, name: job.name, archived: job.archivedRepo },
          agentMap,
          { isPr: true, lifecycle: record },
        );
        mapped.issue.rawMerge = true;
        mapped.issue.raw = { pull: record };
        change.issues.push(mapped.issue);
        const sha = str(asRecord(record.head)?.sha);
        const branch = str(asRecord(record.head)?.ref);
        change.ticketLinks.push(...linksFromPullRequest({
          fromId: issueId,
          repo: full,
          title: str(record.title),
          body: typeof record.body === "string" ? record.body : null,
          branch,
          known,
        }));
        cursor.queue.shift();
        if (sha) cursor.queue.unshift({ ...job, step: "checks", sha, page: 1 });
        cursor.queue.unshift({ ...job, step: "reviews", page: 1 });
        cursor.queue.unshift({ ...job, step: "commits", page: 1 });
        continue;
      }
      if (job.step === "commits") {
        const messages: string[] = [];
        for (const row of rows) {
          const message = str(asRecord(asRecord(row)?.commit)?.message);
          if (message) messages.push(message);
        }
        change.issues.push(partialIssue(issueId, { raw: { commitMessages: messages }, rawMerge: true }));
        change.ticketLinks.push(...linksFromPullRequest({ fromId: issueId, repo: full, title: null, body: null, branch: null, commitMessages: messages, known }));
        cursor.queue.shift();
        continue;
      }
      if (job.step === "reviews") {
        const states = rows.map((row) => str(asRecord(row)?.state)).filter((item): item is string => item != null);
        let reviewState = "review_required";
        if (states.some((item) => item === "CHANGES_REQUESTED")) reviewState = "changes_requested";
        else if (states.some((item) => item === "APPROVED")) reviewState = "approved";
        else if (states.length === 0) reviewState = "review_required";
        change.issues.push(partialIssue(issueId, { reviewState, lifecycleKnown: true, raw: { reviews: result.body }, rawMerge: true }));
        cursor.queue.shift();
        continue;
      }
      if (job.step === "checks") {
        const state = str(asRecord(result.body)?.state) ?? "unknown";
        change.issues.push(partialIssue(issueId, { ciStatus: state, lifecycleKnown: true, raw: { status: result.body }, rawMerge: true }));
        cursor.queue.shift();
        continue;
      }
      const data = asRecord(asRecord(result.body)?.data);
      const errors = asArray(asRecord(result.body)?.errors);
      if (errors && errors.length > 0 && !cursor.projectsUnavailable) {
        cursor.projectsUnavailable = true;
        continue;
      }
      const repository = asRecord(data?.repository);
      const issueNode = asRecord(repository?.issue);
      const pullNode = asRecord(repository?.pullRequest);
      const closing = asArray(asRecord(pullNode?.closingIssuesReferences)?.nodes) ?? [];
      const closingIssues = closing.flatMap((node) => {
        const row = asRecord(node);
        const repoRef = str(asRecord(row?.repository)?.nameWithOwner);
        const number = num(row?.number);
        if (!repoRef || number == null) return [];
        return [{ repo: repoRef, number }];
      });
      if (job.isPr) {
        change.ticketLinks.push(...linksFromPullRequest({
          fromId: issueId,
          repo: full,
          title: null,
          body: null,
          branch: null,
          closingIssues,
          known,
        }));
      }
      const parentNumber = num(asRecord(issueNode?.parent)?.number);
      const subNodes = asArray(asRecord(issueNode?.subIssues)?.nodes) ?? [];
      change.issues.push(partialIssue(issueId, {
        parentId: parentNumber != null ? githubDisplayId(full, parentNumber) : null,
        issueType: str(asRecord(issueNode?.issueType)?.name),
        reviewState: str(pullNode?.reviewDecision)?.toLowerCase() ?? null,
        lifecycleKnown: pullNode != null,
        raw: { githubExtras: { issue: issueNode, pullRequest: pullNode } },
        rawMerge: true,
      }));
      for (const node of subNodes) {
        const number = num(asRecord(node)?.number);
        if (number == null) continue;
        change.relations.push({
          id: `${issueId}:sub:${number}`,
          issueId,
          relatedIssueId: githubDisplayId(full, number),
          type: "sub-issue",
          direction: "outgoing",
          raw: node,
        });
      }
      cursor.queue.shift();
      continue;
    }

    cursor.phase = "done";
  }

  if (cursor.phase === "list" && cursor.repoIndex >= cursor.repos.length && cursor.queue.length === 0) {
    cursor.phase = "done";
    cursor.watermark = cursor.watermark ?? cursor.startedAt;
  }
  return finish();
}

function partialIssue(id: string, patch: Partial<IssueWrite>): IssueWrite {
  const parsed = parseDisplayId(id);
  const sourceId = parsed?.kind === "github" && parsed.repo ? githubSourceId(parsed.repo) : undefined;
  return {
    id,
    identifier: null,
    title: null,
    description: null,
    stateId: null,
    stateName: null,
    stateType: null,
    priority: null,
    estimate: null,
    projectId: null,
    milestoneId: null,
    teamId: null,
    cycleId: null,
    assigneeId: null,
    creatorId: null,
    agentLabelId: null,
    agentKey: null,
    agentKnown: false,
    fullSnapshot: false,
    url: null,
    createdAt: null,
    updatedAt: null,
    startedAt: null,
    completedAt: null,
    canceledAt: null,
    archivedAt: null,
    deletedAt: null,
    touchDeleted: false,
    pickedUpAt: null,
    blocked: false,
    blockedKnown: false,
    labels: [],
    raw: patch.raw ?? {},
    displayId: id,
    sourceKind: "github",
    sourceId,
    scopeKey: parsed?.kind === "github" ? parsed.repo ?? null : null,
    ...patch,
  };
}

export function githubWebhookChange(event: string, body: unknown, agentMap: Record<string, string>): ChangeSet {
  const record = asRecord(body) ?? {};
  const repository = asRecord(record.repository);
  const owner = str(asRecord(repository?.owner)?.login) ?? "";
  const name = str(repository?.name) ?? "";
  const archived = repository?.archived === true;
  const change = emptyChangeSet();
  if (!owner || !name) return change;
  const repo = { owner, name, archived };
  if (event === "issues" || event === "issue_comment") {
    const mapped = mapGithubIssue(record.issue, repo, agentMap, { isPr: asRecord(record.issue)?.pull_request != null });
    mergeChange(change, mapped.change);
    if (event === "issue_comment") {
      const comment = commentWrite(record.comment, mapped.issue.id, githubSourceId(repoName(owner, name)));
      if (comment) change.comments.push(comment);
    }
  } else if (event === "pull_request" || event === "pull_request_review") {
    const pull = asRecord(record.pull_request) ?? {};
    const mapped = mapGithubIssue(
      { ...pull, pull_request: { html_url: pull.html_url } },
      repo,
      agentMap,
      { isPr: true, lifecycle: pull },
    );
    mergeChange(change, mapped.change);
    const full = repoName(owner, name);
    change.ticketLinks.push(...linksFromPullRequest({
      fromId: mapped.issue.id,
      repo: full,
      title: str(pull.title),
      body: typeof pull.body === "string" ? pull.body : null,
      branch: str(asRecord(pull.head)?.ref),
    }));
  } else if (event === "check_run" || event === "check_suite" || event === "workflow_run") {
    const check = asRecord(record.check_run) ?? asRecord(record.workflow_run) ?? asRecord(record.check_suite) ?? {};
    const sha = str(check.head_sha) ?? str(asRecord(record.workflow_run)?.head_sha);
    const conclusion = str(check.conclusion) ?? str(check.status) ?? str(asRecord(record.check_suite)?.conclusion) ?? "pending";
    const ref = str(check.head_branch) ?? "HEAD";
    const recordedAt = timestamp(check.completed_at) ?? timestamp(check.updated_at) ?? new Date().toISOString();
    if (sha) {
      change.repoCi.push({ repo: repoName(owner, name), sha, ref, conclusion, recordedAt });
    }
    const pulls = asArray(check.pull_requests) ?? [];
    for (const pull of pulls) {
      const number = num(asRecord(pull)?.number);
      if (number == null) continue;
      change.issues.push(partialIssue(githubDisplayId(repoName(owner, name), number), { ciStatus: conclusion, lifecycleKnown: true }));
    }
  }
  return change;
}
