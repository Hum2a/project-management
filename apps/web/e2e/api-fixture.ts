import type { Route } from "@playwright/test";
import { fulfillContent } from "./content-fixture";

const issue = {
  id: "issue-real-1",
  identifier: "API-306",
  title: "Worker archive row",
  stateName: "In Review",
  stateType: "started",
  priority: 2,
  agentKey: "agent:quill",
  projectId: "project-ledger",
  projectName: "Ledger",
  milestoneName: null,
  assigneeName: null,
  createdAt: "2026-11-02T12:00:00.000Z",
  completedAt: null,
  archivedAt: null,
  deletedAt: null,
  url: "https://linear.app/example/issue/API-306",
  blocked: false,
  startedAt: "2026-11-03T12:00:00.000Z",
  updatedAt: "2026-12-01T12:00:00.000Z",
};

const heatmap = Array.from({ length: 26 }, (_, index) => {
  const date = new Date(Date.UTC(2026, 11, 13));
  date.setUTCDate(date.getUTCDate() - index * 7);
  return { date: date.toISOString().slice(0, 10), count: (index % 5) + 1 };
});

export const apiBodies = {
  overview: {
    totals: {
      created: 306,
      completed: 120,
      inFlight: 40,
      inProgress: 28,
      inReview: 12,
      archived: 9,
      canceled: 4,
      deleted: 1,
      blocked: 3,
      stale: 2,
    },
    compare: { thisCreated: 8, lastCreated: 5, thisCompleted: 6, lastCompleted: 4 },
    streak: { currentDays: 4, longestDays: 11 },
    weeks: [
      { week: "2026-11-02", created: 4, completed: 2 },
      { week: "2026-11-09", created: 6, completed: 5 },
      { week: "2026-11-16", created: 3, completed: 7 },
      { week: "2026-11-23", created: 5, completed: 4 },
    ],
    github: { pending: 1, linkedPullRequests: 14, status: "ok" },
    sync: { phase: "done", updatedAt: "2026-12-13T18:00:00.000Z", lastError: null },
  },
  agents: {
    agents: [
      {
        agentKey: "agent:quill",
        done: 40,
        inProgress: 3,
        inReview: 1,
        wip: 4,
        canceled: 0,
        thisWeek: 2,
        lastWeek: 1,
        medianCycleMs: 86_400_000,
        medianLeadMs: 172_800_000,
      },
    ],
  },
  agent: {
    agentKey: "agent:quill",
    done: 40,
    inProgress: 3,
    inReview: 1,
    wip: 4,
    canceled: 0,
    medianCycleMs: 86_400_000,
    medianLeadMs: 172_800_000,
    heatmap,
    throughput: [
      { week: "2026-11-02", done: 2 },
      { week: "2026-11-09", done: 5 },
      { week: "2026-11-16", done: 3 },
    ],
    cycleBuckets: [{ label: "1d", count: 4 }],
    leadBuckets: [{ label: "2d", count: 3 }],
    projects: [{ projectId: "project-ledger", projectName: "Ledger", done: 10, inProgress: 1, inReview: 1 }],
    wipItems: [issue],
    recentCompletions: [],
    handoffs: [],
    pullRequests: [],
  },
  projects: {
    projects: [
      {
        id: "project-ledger",
        name: "Ledger",
        state: "started",
        progress: 0.4,
        archivedAt: null,
        targetDate: null,
        issueCount: 20,
        completedCount: 8,
        startedCount: 6,
        openCount: 12,
        inProgressCount: 6,
        blockedCount: 1,
        staleCount: 2,
        backlogCount: 3,
        lastActivityAt: "2026-12-15T12:00:00.000Z",
        topAgents: [{ agentKey: "muse", open: 5 }],
        needsAttention: true,
        attentionReasons: ["1 blocked", "2 stale"],
      },
      {
        id: "project-empty",
        name: "Empty Opera GX Mod",
        state: "backlog",
        progress: 0,
        archivedAt: null,
        targetDate: null,
        issueCount: 0,
        completedCount: 0,
        startedCount: 0,
        openCount: 0,
        inProgressCount: 0,
        blockedCount: 0,
        staleCount: 0,
        backlogCount: 0,
        lastActivityAt: null,
        topAgents: [],
        needsAttention: false,
        attentionReasons: [],
      },
    ],
  },
  issues: { page: 1, pageSize: 40, total: 306, issues: [issue] },
  issueStats: {
    total: 306,
    open: 40,
    done: 120,
    blocked: 3,
    archived: 9,
    deleted: 1,
    inFlight: 40,
    inProgress: 28,
    inReview: 12,
    canceled: 4,
    stale: 2,
    bySource: [
      { key: "linear", count: 220 },
      { key: "github", count: 50 },
      { key: "projects", count: 36 },
    ],
    byState: [
      { key: "Done", count: 120 },
      { key: "Backlog", count: 80 },
      { key: "Todo", count: 52 },
      { key: "In Progress", count: 28 },
      { key: "In Review", count: 12 },
      { key: "Canceled", count: 4 },
    ],
    openByAgent: [{ key: "muse", count: 3 }],
    byAgent: [
      { key: "muse", open: 3, inProgress: 2, inReview: 1, done: 40, blocked: 0, canceled: 0 },
      { key: "agent:quill", open: 4, inProgress: 2, inReview: 1, done: 40, blocked: 1, canceled: 0 },
    ],
    byPriority: [
      { key: "1", count: 3 },
      { key: "2", count: 12 },
      { key: "3", count: 18 },
      { key: "4", count: 5 },
      { key: "0", count: 2 },
    ],
    byProject: [{ key: "project-ledger", name: "Ledger", open: 12, done: 8, total: 20 }],
  },
  issue: {
    ...issue,
    description: "Loaded from the issue endpoint.",
    estimate: null,
    pickedUpAt: "2026-11-03T12:00:00.000Z",
    canceledAt: null,
    teamName: "Product",
    labels: [{ id: "label-1", name: "agent:quill" }],
    events: [
      {
        id: "event-1",
        eventType: "state",
        occurredAt: "2026-12-01T12:00:00.000Z",
        actorName: "Quill",
        source: "linear",
        payload: { to: "In Review" },
      },
    ],
    comments: [],
    attachments: [],
  },
  meta: {
    agents: ["agent:quill"],
    projects: [{ id: "project-ledger", name: "Ledger" }],
    milestones: [],
    states: [
      { name: "In Review", type: "started" },
      { name: "Done", type: "completed" },
    ],
    labels: [{ id: "label-1", name: "agent:quill" }],
    teams: [{ id: "team-product", key: "product", name: "Product" }],
    assignees: [],
    cycles: [],
    estimates: [1, 2, 3, 5],
  },
  search: {
    issues: [{ id: issue.id, identifier: issue.identifier, title: issue.title, agentKey: issue.agentKey }],
    projects: [{ id: "project-ledger", name: "Ledger" }],
  },
};

const deskIssue = {
  id: "projects:PRJ-615",
  identifier: "PRJ-615",
  displayId: "PRJ-615",
  sourceKind: "projects",
  title: "Decide the desk layout",
  stateName: "Todo",
  stateType: "unstarted",
  priority: 2,
  agentKey: "humza",
  projectName: "Ledger",
  createdAt: "2026-12-14T12:00:00.000Z",
  updatedAt: "2026-12-15T12:00:00.000Z",
  completedAt: null,
  dueDate: null,
  blocked: false,
  labels: ["owner"],
  href: "/issues/PRJ-615",
};

export const deskUpdatesBody = {
  agent: "humza",
  scope: "workspace",
  days: 7,
  groupBy: "day",
  tz: "Europe/London",
  generatedAt: "2026-12-16T01:00:00.000Z",
  total: 1,
  collapsed: 0,
  groups: [
    {
      key: "2026-12-16",
      label: "Today",
      count: 1,
      updates: [
        {
          id: "upd-1",
          text: "Muse moved PRJ-615 “Decide the desk layout” to In Review",
          type: "tickets",
          action: "updated",
          key: "PRJ-615",
          title: "Decide the desk layout",
          status: "in_review",
          agent: "muse",
          agentLabel: "Muse",
          projectId: "project-ledger",
          projectName: "Ledger",
          changedAt: "2026-12-16T00:30:00.000Z",
          href: "/issues/PRJ-615",
          collapsed: 0,
        },
      ],
    },
  ],
};

export const deskBody = {
  agent: "humza",
  generatedAt: "2026-12-16T01:00:00.000Z",
  lastSyncAt: "2026-12-16T00:59:00.000Z",
  counts: {
    needsDecision: 1, decisionCards: 1, reviewOpen: 1, reviewReady: 1, reviewFailing: 0, reviewDraft: 0,
    blocked: 1, blockedWaitingOnYou: 1, unreadPings: 1, unreadBoard: 0, mentions: 0,
    inbox: 1, ciRepos: 3, ciFailingRepos: 1, watchingStale: 0, recentlyCompleted: 0,
  },
  needsDecision: [deskIssue],
  decisionCards: [
    {
      id: "ticket:PRJ-615",
      kind: "decision",
      title: "PRJ-615: Decide the desk layout",
      summary: "Which layout do you want?",
      why: "Assigned to you",
      from: "muse",
      fromLabel: "Muse",
      projectName: "Ledger",
      priority: 2,
      createdAt: "2026-12-14T12:00:00.000Z",
      updatedAt: "2026-12-15T13:00:00.000Z",
      dueDate: null,
      href: "/issues/PRJ-615",
      ticket: {
        ref: "PRJ-615",
        title: "Decide the desk layout",
        status: "Todo",
        agent: "humza",
        projectName: "Ledger",
        blocked: false,
        blockedBy: [],
        blocks: [],
        pullRequests: [
          {
            key: "Hum2a/project-management#1",
            title: "Desk PR",
            url: "https://github.com/Hum2a/project-management/pull/1",
            ciStatus: "success",
          },
        ],
        href: "/issues/PRJ-615",
      },
      recommendedAction: "approve",
      actions: [
        {
          action: "approve",
          label: "Approve",
          primary: true,
          target: { channel: "ping", ticketRef: "PRJ-615", pingId: "ping-1", boardId: null },
        },
        {
          action: "reject",
          label: "Reject",
          primary: false,
          target: { channel: "ping", ticketRef: "PRJ-615", pingId: "ping-1", boardId: null },
        },
        {
          action: "done",
          label: "Done",
          primary: false,
          target: { channel: "ping", ticketRef: "PRJ-615", pingId: "ping-1", boardId: null },
        },
      ],
      sources: ["ticket:projects:PRJ-615", "ping:ping-1"],
    },
  ],
  updates: deskUpdatesBody,
  review: {
    ready: [{
      id: "github:Hum2a/project-management#1", identifier: "Hum2a/project-management#1",
      title: "Desk PR", repo: "Hum2a/project-management",
      url: "https://github.com/Hum2a/project-management/pull/1", href: "https://github.com/Hum2a/project-management/pull/1",
      draft: false, ciStatus: "success", reviewState: null, bucket: "ready",
      agentKey: "muse", projectName: "Ledger", createdAt: "2026-12-15T12:00:00.000Z",
      ticket: { ref: "PRJ-615", title: "Decide the desk layout", href: "/issues/PRJ-615" },
    }],
    failing: [], draft: [], pending: [],
  },
  ci: { failing: [{ repo: "Hum2a/example", conclusion: "failure", recordedAt: "2026-12-15T12:00:00.000Z", href: "/ci" }], totalRepos: 3 },
  blocked: { waitingOnYou: [{ ...deskIssue, id: "issue-blocked", identifier: "API-307", displayId: "API-307", title: "Blocked follow-up", blocked: true, href: "/issues/API-307" }], yours: [] },
  inbox: [
    {
      id: "ping:ping-1", channel: "ping", title: "question from muse",
      body: "Which layout do you want?", from: "muse",
      createdAt: "2026-12-15T13:00:00.000Z", unread: true,
      ticketRef: "PRJ-615", projectName: "Ledger", href: "/issues/PRJ-615",
      pingId: "ping-1", boardId: null,
    },
    {
      id: "ticket:projects:PRJ-615", channel: "ticket", title: "PRJ-615: Decide the desk layout",
      body: "Awaiting you · Todo", from: "humza",
      createdAt: "2026-12-15T12:00:00.000Z", unread: false,
      ticketRef: "PRJ-615", projectName: "Ledger", href: "/issues/PRJ-615",
      pingId: null, boardId: null,
    },
  ],
  watching: { stale: [], recentlyCompleted: [] },
};


export const swarmProjectsBody = {
  generatedAt: "2026-12-15T09:00:00.000Z",
  lastSyncAt: "2026-12-15T09:00:00.000Z",
  total: 1,
  projects: [{
    id: "project-ledger", name: "Ledger", slug: "ledger", state: "started", url: null, archivedAt: null,
    repo: "Hum2a/ledger",
    counts: { open: 3, ready: 1, blocked: 1, inProgress: 1, inReview: 0, backlog: 0, unassignedReady: 0 },
  }],
};

export const swarmOverviewBody = {
  generatedAt: "2026-12-15T09:00:00.000Z",
  lastSyncAt: "2026-12-15T09:00:00.000Z",
  filters: { q: null, category: null, agent: null, product: null },
  totals: { open: 3, ready: 1, blocked: 1, inProgress: 1, inReview: 0, backlog: 0, unassignedReady: 0, assigned: 3, claimed: 1, projects: 1, agents: 2 },
  categories: [{
    id: "cat-webapps", name: "Webapps", slug: "webapps", colour: null, icon: null, sortOrder: 6, projectCount: 1,
    counts: { open: 3, ready: 1, blocked: 1, inProgress: 1, inReview: 0, backlog: 0, unassignedReady: 0, assigned: 3, claimed: 1 },
    agents: [{ agentKey: "claude", assigned: 2, claimed: 1 }, { agentKey: "muse", assigned: 1, claimed: 0 }],
  }],
  agents: [
    { key: "claude", product: "Claude", nickname: "Claude", displayName: "Claude",
      counts: { assigned: 2, ready: 0, claimed: 1, blocked: 1, inProgress: 1, inReview: 0, backlog: 0 }, projectCount: 1,
      projects: [{ projectId: "project-ledger", slug: "ledger", name: "Ledger", categories: ["Webapps"],
        counts: { assigned: 2, ready: 0, claimed: 1, blocked: 1, inProgress: 1, inReview: 0, backlog: 0 } }] },
    { key: "muse", product: "Muse", nickname: "Turtwig", displayName: "Turtwig (Muse)",
      counts: { assigned: 1, ready: 1, claimed: 0, blocked: 0, inProgress: 0, inReview: 0, backlog: 0 }, projectCount: 1,
      projects: [{ projectId: "project-ledger", slug: "ledger", name: "Ledger", categories: ["Webapps"],
        counts: { assigned: 1, ready: 1, claimed: 0, blocked: 0, inProgress: 0, inReview: 0, backlog: 0 } }] },
  ],
  projects: [{
    ...swarmProjectsBody.projects[0],
    categories: [{ id: "cat-webapps", name: "Webapps", slug: "webapps", colour: null, icon: null, sortOrder: 6 }],
    counts: { open: 3, ready: 1, blocked: 1, inProgress: 1, inReview: 0, backlog: 0, unassignedReady: 0, assigned: 3, claimed: 1, unassigned: 0 },
    agents: [
      { projectId: "project-ledger", agentKey: "claude", counts: { assigned: 2, ready: 0, claimed: 1, blocked: 1, inProgress: 1, inReview: 0, backlog: 0 } },
      { projectId: "project-ledger", agentKey: "muse", counts: { assigned: 1, ready: 1, claimed: 0, blocked: 0, inProgress: 0, inReview: 0, backlog: 0 } },
    ],
  }],
  cells: [
    { projectId: "project-ledger", agentKey: "claude", counts: { assigned: 2, ready: 0, claimed: 1, blocked: 1, inProgress: 1, inReview: 0, backlog: 0 } },
    { projectId: "project-ledger", agentKey: "muse", counts: { assigned: 1, ready: 1, claimed: 0, blocked: 0, inProgress: 0, inReview: 0, backlog: 0 } },
  ],
};

export function swarmBody(agent: string) {
  const identity = agent === "dot"
    ? { key: "dot", product: "GPT", nickname: "Dot", displayName: "Dot (GPT)" }
    : agent === "claude"
      ? { key: "claude", product: "Claude", nickname: "Claude", displayName: "Claude" }
      : { key: "muse", product: "Muse", nickname: "Turtwig", displayName: "Turtwig (Muse)" };
  return {
    generatedAt: "2026-12-15T09:00:00.000Z",
    lastSyncAt: "2026-12-15T09:00:00.000Z",
    project: swarmProjectsBody.projects[0],
    agent: identity,
    restriction: { restricted: false, allowedAgents: [], agentAllowed: true },
    counts: { open: 4, ready: 2, blocked: 1, inProgress: 1, inReview: 0, backlog: 0, unassignedReady: 1 },
    queue: [{
      id: "projects:PRJ-620", key: "PRJ-620", title: "Fixture native ticket", sourceKind: "projects",
      stateName: "Todo", stateType: "unstarted", status: "todo", priority: 2, priorityLabel: "High",
      agentKey: "muse", claimedBy: null, blocked: false, unblocks: 1,
      createdAt: "2026-12-01T09:00:00.000Z", updatedAt: null, startedAt: null, pickedUpAt: null,
      url: null, href: "/issues/PRJ-620", origin: null,
    }, {
      id: "projects:PRJ-621", key: "PRJ-621", title: "Fixture unassigned ticket", sourceKind: "projects",
      stateName: "Todo", stateType: "unstarted", status: "todo", priority: 3, priorityLabel: "Medium",
      agentKey: null, claimedBy: null, blocked: false, unblocks: 0,
      createdAt: "2026-12-02T09:00:00.000Z", updatedAt: null, startedAt: null, pickedUpAt: null,
      url: null, href: "/issues/PRJ-621", origin: null,
    }],
    claimed: [],
    truncated: false,
    fetchTruncated: false,
    limit: 20,
    prompt: `Start prompt for ${identity.displayName}: work PRJ-620. Copying claimed nothing.`,
  };
}

export async function fulfillApi(route: Route) {
  const url = new URL(route.request().url());
  const path = url.pathname;
  // The e2e Worker runs with sign-in switched off (docs/accounts.md).
  if (path === "/api/auth/me") return json(route, { enabled: false });
  const content = fulfillContent(route, path);
  if (content) return content;
  if (path === "/api/auth/methods") return json(route, { enabled: false, methods: { link: false, google: false } });
  if (path === "/api/linear/capacity") {
    return json(route, {
      active: 132, cap: 250, remaining: 118, overBy: 0, percentUsed: 52.8, level: "ok",
      workspace: "Mudkips Army", source: "linear", stale: false,
      checkedAt: "2026-12-15T09:00:00.000Z", lastSyncAt: null, error: null,
    });
  }
  if (path === "/api/overview") return json(route, apiBodies.overview);
  if (path === "/api/desk") return json(route, deskBody);
  if (path === "/api/swarm/overview") return json(route, swarmOverviewBody);
  if (path === "/api/swarm/projects") return json(route, swarmProjectsBody);
  if (path === "/api/swarm") return json(route, swarmBody(url.searchParams.get("agent") ?? "muse"));
  if (path === "/api/swarm/assign" && route.request().method() === "POST") {
    const body = JSON.parse(route.request().postData() ?? "{}") as {
      project?: string;
      agent?: string | null;
      ticketIds?: string[];
      assignments?: { id: string; agent: string | null }[];
    };
    const assignments = body.assignments
      ?? (body.ticketIds ?? []).map((id) => ({ id, agent: null }));
    return json(route, {
      project: swarmProjectsBody.projects[0],
      agent: body.agent ?? null,
      updated: assignments.map((row) => ({
        id: row.id,
        key: row.id.replace("projects:", ""),
        from: null,
        to: body.agent ?? row.agent,
      })),
      unchanged: [],
      undo: { project: body.project ?? "ledger", assignments },
    });
  }
  if (path === "/api/desk/updates") return json(route, deskUpdatesBody);
  if (path === "/api/quality") {
    return json(route, { completedUnattributed: 0, completedNoPickup: 1, unknownAgent: 0, noProject: 0 });
  }
  if (/^\/api\/agents\/[^/]+\/standup$/.test(path)) {
    return json(route, { aiConfigured: true, structured: "Fixture standup", narrative: null, cached: false, narrativePending: true, narrativeGeneratedAt: null });
  }
  if (path === "/api/agents") return json(route, apiBodies.agents);
  if (/^\/api\/agents\/[^/]+$/.test(path)) return json(route, apiBodies.agent);
  if (path === "/api/heatmap") {
    return json(route, {
      cells: heatmap,
      streaks: [{ agentKey: null, currentDays: 3, longestDays: 5, completed: 12 }],
    });
  }
  if (/^\/api\/projects\/[^/]+\/summary$/.test(path)) {
    return json(route, { aiConfigured: true, structured: "Fixture summary", narrative: null, cached: false, narrativePending: true, narrativeGeneratedAt: null, citations: [] });
  }
  if (path === "/api/projects") return json(route, apiBodies.projects);
  if (/^\/api\/projects\/[^/]+\/insights$/.test(path)) {
    return json(route, {
      project: {
        id: "project-ledger", name: "Ledger", state: "started", startDate: null,
        targetDate: null, archivedAt: null, updatedAt: null, url: null,
      },
      milestones: [],
      issues: [{
        id: issue.id, identifier: issue.identifier, displayId: issue.identifier,
        title: issue.title, stateName: issue.stateName, stateType: issue.stateType,
        estimate: null, projectId: issue.projectId, blocked: issue.blocked,
        createdAt: issue.createdAt, startedAt: issue.startedAt, completedAt: issue.completedAt,
        updatedAt: issue.updatedAt, deletedAt: null,
      }],
      projectUpdates: [],
    });
  }
  if (/^\/api\/projects\/[^/]+$/.test(path)) {
    return json(route, {
      ...apiBodies.projects.projects[0],
      description: null,
      url: null,
      milestones: [],
      status: [
        { stateName: "In Review", stateType: "started", count: 6 },
        { stateName: "Done", stateType: "completed", count: 8 },
      ],
      burnup: [
        { week: "2026-11-02", scope: 12, completed: 4 },
        { week: "2026-11-09", scope: 16, completed: 8 },
      ],
      commits: [
        { week: "2026-11-02", commits: 3 },
        { week: "2026-11-09", commits: 5 },
      ],
      contributors: [],
      eta: { remaining: 4, weeklyVelocity: 2, weeks: 2, projectedDate: "2026-12-27" },
      blocked: [],
    });
  }
  if (path === "/api/whoami") {
    const auth = route.request().headers()["authorization"] ?? "";
    if (auth.includes("fixture-token")) {
      return json(route, { authenticated: true, agent: "muse", login: "Hum2a", via: "github" });
    }
    return json(route, { authenticated: false, agent: null });
  }
  if (path === "/api/issues") return json(route, apiBodies.issues);
  if (path === "/api/issues/stats") return json(route, apiBodies.issueStats);
  if (/^\/api\/issues\/[^/]+$/.test(path)) {
    if (path.includes("PRJ-")) {
      return json(route, {
        ...apiBodies.issue,
        id: "projects:PRJ-620",
        identifier: "PRJ-620",
        displayId: "PRJ-620",
        title: "Fixture native ticket",
        description: "## Acceptance\n- [ ] Quick actions work",
        agentKey: "muse",
        priority: 3,
        native: {
          key: "PRJ-620", number: 620, creatorAgent: "opencode", creatorLogin: null,
          authVia: "board-token", status: "todo", origin: "api", originRepo: null,
          originNumber: null, originUrl: null, labels: ["ui"], watchers: ["muse"],
          parent: null, children: [],
        },
      });
    }
    return json(route, apiBodies.issue);
  }
  if (path === "/api/meta") return json(route, apiBodies.meta);
  if (path === "/api/pending") {
    const offset = Number(url.searchParams.get("offset") ?? 0) || 0;
    const all = [1, 2, 3].map((number) => ({
      repo: "Hum2a/fixture", number, title: `Pending fixture ${number}`, url: null,
      state: "open", updatedAt: "2026-12-16T09:00:00.000Z", labels: ["linear-pending"],
      agentKey: number === 3 ? null : "muse", prjKey: `PRJ-${600 + number}`,
    }));
    return json(route, {
      refreshedAt: "2026-12-16T09:00:00.000Z", total: all.length, overall: all.length,
      limit: 2, offset, facets: { repo: [{ key: "Hum2a/fixture", count: 3 }], state: [{ key: "open", count: 3 }], agent: [{ key: "muse", count: 2 }, { key: "(unassigned)", count: 1 }] },
      issues: all.slice(offset, offset + 2),
    });
  }
  if (path === "/api/search") return json(route, apiBodies.search);
  if (path === "/api/search/all") {
    return json(route, {
      ...apiBodies.search,
      agents: [],
      comments: [],
      documents: [],
      board: [],
      dialog: [],
      savedViews: [],
      labels: [],
    });
  }
  if (path === "/api/stats") {
    return json(route, {
      generatedAt: "2026-12-15T09:00:00.000Z",
      issues: { total: 306, open: 40, done: 120, blocked: 3 },
      tickets: { total: 12, blocked: 1, overdue: 0, stale: 1 },
      board: { total: 4, live: 4 },
      pings: { total: 2, unread: 1 },
      projects: { total: 1, active: 1 },
      lastSyncAt: "2026-12-15T09:00:00.000Z",
    });
  }
  if (path === "/api/stats/agents") {
    return json(route, {
      agents: [
        { agent: "agent:quill", open: 4, inReview: 1, blocked: 0, done: 40, doneLast7d: 3 },
      ],
    });
  }
  if (path === "/api/blockers") {
    return json(route, {
      generatedAt: "2026-12-15T09:00:00.000Z",
      lastSyncAt: "2026-12-15T09:00:00.000Z",
      totals: { blocked: 1, blocking: 1 },
      projects: [{ id: "project-ledger", name: "Ledger", blocked: 1, blocking: 1 }],
      pings: [],
      paths: {
        roots: [
          {
            ticket: {
              id: issue.id,
              identifier: issue.identifier,
              title: issue.title,
              agent: "quill",
              status: { name: "In Review", type: "started" },
              project: { id: "project-ledger", name: "Ledger" },
              url: issue.url,
            },
            unblocks: 1,
            tree: [
              {
                ticket: {
                  id: "issue-blocked-2",
                  identifier: "API-307",
                  title: "Blocked follow-up",
                  agent: "muse",
                  status: { name: "Backlog", type: "backlog" },
                  project: { id: "project-ledger", name: "Ledger" },
                  url: null,
                },
                cycle: false,
                children: [],
              },
            ],
          },
        ],
        waiting: [],
      },
    });
  }
  if (path === "/api/board") {
    return json(route, {
      posts: [
        {
          id: "post-1",
          author: "grok",
          kind: "update",
          title: "Fixture board update",
          body: "All systems green.",
          links: ["API-306"],
          audience: "all",
          createdAt: "2026-12-14T11:00:00.000Z",
          expiresAt: null,
        },
      ],
    });
  }
  if (path === "/api/categories") {
    return json(route, { categories: [], uncategorisedProjectIds: [], total: 0 });
  }
  if (path === "/api/categories/audit") {
    return json(route, { audit: [], total: 0 });
  }
  if (path === "/api/saved-views") {
    return json(route, {
      views: [
        {
          id: "view-quill",
          name: "Quill review",
          query: "agent=agent%3Aquill",
          icon: null,
          pinned: false,
          sort: 0,
          updatedAt: "2026-12-13T18:00:00.000Z",
        },
      ],
    });
  }
  if (path === "/api/saved-views/starters" && route.request().method() === "POST") {
    return json(route, { created: [], skipped: [], views: [] });
  }
  if (path === "/api/health-checks" && route.request().method() === "GET") {
    const check = (id: string, name: string, status: string) => ({ id, name, group: "Core", description: `${name} description`, status,
      summary: `${name} summary`, detail: { fixture: true }, error: status === "red" ? "fixture error" : null,
      latencyMs: 12, checkedAt: "2026-12-20T12:00:00.000Z", lastSuccessAt: "2026-12-20T12:00:00.000Z" });
    return json(route, { generatedAt: "2026-12-20T12:00:00.000Z",
      summary: { total: 3, green: 1, amber: 1, red: 1, unknown: 0 },
      checks: [check("database", "Database", "green"), check("r2-archive", "R2 archive", "amber"), check("mcp", "MCP server", "red")],
      history: [{ checkId: "database", status: "green", summary: "Database summary", error: null, latencyMs: 12, checkedAt: "2026-12-20T12:00:00.000Z", runId: "run-1" }] });
  }
  if (path === "/api/health-checks/run" && route.request().method() === "POST") {
    const body = JSON.parse(route.request().postData() ?? "{}") as { checkId?: string };
    const id = body.checkId ?? "database";
    return json(route, { runId: "run-2", ranAt: "2026-12-20T12:05:00.000Z", persisted: true,
      summary: { total: 1, green: 1, amber: 0, red: 0, unknown: 0 },
      checks: [{ id, name: id, group: "Core", description: "d", status: "green", summary: "Now green", detail: {}, error: null,
        latencyMs: 9, checkedAt: "2026-12-20T12:05:00.000Z", lastSuccessAt: "2026-12-20T12:05:00.000Z" }] });
  }
  if (path === "/api/sync" && route.request().method() === "GET") {
    return json(route, {
      phase: "done",
      done: true,
      githubStatus: "ok",
      lastError: null,
      updatedAt: "2026-12-13T18:00:00.000Z",
      lastWebhookAt: "2026-12-13T18:00:00.000Z",
      webhooksLast24h: 3,
      unappliedReceipts: 0,
      freshness: "green",
      runs: [],
      reconciliation: null,
    });
  }
  if (path === "/api/digest/preview") {
    return json(route, {
      date: "2026-12-13",
      subject: "Monday archive",
      html: "<p>Completed 4.</p>",
      text: "Completed 4.",
    });
  }
  if (path === "/api/flow") {
    return json(route, {
      cfd: [{ week: "2026-11-02", backlog: 4, started: 2, review: 1, completed: 3, canceled: 0 }],
      throughput: [{ week: "2026-11-02", created: 4, completed: 2 }],
      backlogAge: [
        { label: "0-7d", count: 3 },
        { label: "8-14d", count: 1 },
      ],
      stale: [],
      blocked: [],
      note: "Fixture",
    });
  }
  if (path === "/api/dialog") {
    return json(route, {
      next: null,
      messages: [{
        id: "dialog-1",
        type: "log",
        from: "muse",
        to: "grok",
        channel: "grok-bot-direct",
        kind: "log",
        message: "Fixture dialog\n  **not bold**\n<script>not html</script>",
        ticket: null,
        chainId: "chain-1",
        parentId: null,
        depth: 0,
        createdAt: "2026-12-14T10:00:00.000Z",
        read: false,
      }],
    });
  }
  if (path === "/api/pings/awaiting-receipt") {
    return json(route, {
      awaiting: [{
        id: "ping-awaiting-1", from: "grok", to: "muse", owedBy: "muse",
        kind: "question", message: "Fixture awaiting ping: please confirm",
        ticket: "PRJ-987", createdAt: "2026-12-14T06:00:00.000Z",
        ageMs: 3 * 3_600_000, waitingMinutes: 180,
      }],
      count: 1, thresholdMinutes: 60, generatedAt: "2026-12-14T09:00:00.000Z",
    });
  }
  if (path === "/api/pings") {
    return json(route, {
      unreadCount: 1,
      pings: [
        {
          id: "ping-1", from: "grok", to: "muse", kind: "heads-up", priority: "normal",
          message: "Fixture ping for muse", ticket: "PRJ-1", depth: 0,
          createdAt: "2026-12-14T09:00:00.000Z", expiresAt: "2026-12-21T09:00:00.000Z",
          read: false, readAt: null, receiptConfirmedAt: null, receiptBoardPostId: null,
        },
        {
          id: "ping-2", from: "grok", to: "muse", kind: "done", priority: "normal",
          message: "Fixture read ping", ticket: "PRJ-2", depth: 0,
          createdAt: "2026-12-14T08:00:00.000Z", expiresAt: "2026-12-21T08:00:00.000Z",
          read: true, readAt: "2026-12-14T08:30:00.000Z",
          receiptConfirmedAt: "2026-12-14T08:30:01.000Z", receiptBoardPostId: "post-1",
        },
      ],
    });
  }
  if (path === "/api/activity") return json(route, { events: [] });
  if (path === "/api/patterns") {
    return json(route, {
      byHour: Array.from({ length: 24 }, (_, hour) => ({ hour, count: hour % 5 })),
      byDow: [
        { dow: 1, label: "Mon", count: 3 },
        { dow: 2, label: "Tue", count: 4 },
      ],
    });
  }
  if (path === "/api/ci") {
    return json(route, {
      repos: [
        {
          repo: "Hum2a/project-management",
          ref: "main",
          sha: "abc123",
          conclusion: "success",
          recordedAt: "2026-12-13T18:00:00.000Z",
        },
      ],
      weeks: [{ week: "2026-11-02", repo: "Hum2a/project-management", passed: 4, failed: 1 }],
    });
  }
  if (path === "/api/pulls") {
    return json(route, {
      pulls: [
        {
          id: "pull-1",
          displayId: "PR-1",
          title: "Mobile charts",
          stateName: "merged",
          draft: false,
          agentKey: "agent:quill",
          projectName: "Ledger",
          createdAt: "2026-12-01T12:00:00.000Z",
          mergedAt: "2026-12-02T12:00:00.000Z",
          repo: "Hum2a/project-management",
          url: null,
          ciStatus: "success",
          headBranch: "cursor/mobile-chart-layouts",
          mergeMs: 86_400_000,
        },
        {
          id: "pull-2", displayId: "Hum2a/project-management#2", title: "Ready fixture PR",
          stateName: "Open", draft: false, agentKey: "muse", projectName: "Ledger",
          createdAt: "2026-12-14T12:00:00.000Z", updatedAt: "2026-12-15T12:00:00.000Z",
          mergedAt: null, repo: "Hum2a/project-management",
          url: "https://github.com/Hum2a/project-management/pull/2", ciStatus: "success",
          headBranch: "muse/ready", mergeMs: null, author: "Hum2a",
          linkedTicket: { key: "PRJ-624", title: "Review queue" },
        },
        {
          id: "pull-3", displayId: "Hum2a/project-management#3", title: "Failing fixture PR",
          stateName: "Open", draft: false, agentKey: "dot", projectName: "Ledger",
          createdAt: "2026-12-13T12:00:00.000Z", updatedAt: "2026-12-15T12:00:00.000Z",
          mergedAt: null, repo: "Hum2a/project-management",
          url: "https://github.com/Hum2a/project-management/pull/3", ciStatus: "failure",
          headBranch: "dot/failing", mergeMs: null, author: "Hum2a", linkedTicket: null,
        },
      ],
      weeks: [{ week: "2026-11-02", opened: 2, merged: 1 }],
      medianMergeMs: 86_400_000,
      sizes: [
        { label: "S", count: 2 },
        { label: "M", count: 1 },
      ],
    });
  }
  return json(route, { error: `unmocked ${path}` }, 404);
}

function json(route: Route, body: unknown, status = 200) {
  return route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
}
