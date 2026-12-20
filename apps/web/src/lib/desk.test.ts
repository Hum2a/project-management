import { describe, expect, it } from "vitest";
import {
  approvableDecisionCards,
  approveAllLabel,
  bulkPatchBody,
  deskShortcutAction,
  filterDecisionCards,
  filterDeskUpdateGroups,
  type DecisionCard,
  filterInbox,
  filterProjects,
  readFavourites,
  replyTicketKey,
  selectionOf,
  toggleSelection,
  type InboxItem,
} from "./desk.ts";
import type { IssueItem, ProjectRow } from "./types.ts";

const item = (partial: Partial<InboxItem>): InboxItem => ({
  id: "ping:1",
  channel: "ping",
  title: "Question",
  body: null,
  from: "muse",
  createdAt: "2026-12-15T00:00:00Z",
  unread: true,
  ticketRef: null,
  projectName: null,
  href: "/pings",
  pingId: "1",
  boardId: null,
  ...partial,
});

describe("filterInbox", () => {
  const now = Date.parse("2026-12-16T00:00:00Z");
  const items = [
    item({ id: "a" }),
    item({ id: "b", channel: "board", projectName: "Ledger", createdAt: "2026-11-01T00:00:00Z" }),
    item({ id: "c", channel: "ticket", unread: false, projectName: "Ledger" }),
  ];
  it("filters by channel, project, unread and age together", () => {
    expect(filterInbox(items, { channel: "all", project: "all", unreadOnly: true, maxAgeDays: 7 }, now).map((i) => i.id)).toEqual(["a"]);
    expect(filterInbox(items, { channel: "all", project: "Ledger", unreadOnly: false, maxAgeDays: null }, now)).toHaveLength(2);
  });
  it("only native tickets are replyable in place", () => {
    expect(replyTicketKey({ ticketRef: "PRJ-615" })).toBe("PRJ-615");
    expect(replyTicketKey({ ticketRef: "MUD-12" })).toBeNull();
    expect(replyTicketKey({ ticketRef: null })).toBeNull();
  });
});

const project = (partial: Partial<ProjectRow>): ProjectRow => ({
  id: "p1",
  name: "Ledger",
  state: "started",
  progress: 0.4,
  archivedAt: null,
  targetDate: null,
  issueCount: 10,
  completedCount: 4,
  startedCount: 2,
  openCount: 6,
  blockedCount: 0,
  staleCount: 0,
  lastActivityAt: "2026-12-15T00:00:00Z",
  topAgents: [{ agentKey: "muse", open: 3 }],
  needsAttention: false,
  attentionReasons: [],
  ...partial,
});

describe("filterProjects", () => {
  const now = Date.parse("2026-12-16T00:00:00Z");
  const projects = [
    project({ id: "empty", name: "Empty mod", issueCount: 0, openCount: 0, topAgents: [], lastActivityAt: null }),
    project({ id: "busy", name: "Busy", blockedCount: 2, needsAttention: true, attentionReasons: ["2 blocked"] }),
    project({ id: "fav", name: "Favourite", issueCount: 2, openCount: 1 }),
  ];
  const base = { query: "", state: "all", agent: "all", chips: new Set<never>(), favourites: new Set<string>(), sort: "issues" as const };

  it("pins favourites first and hides empty projects on request", () => {
    const pinned = filterProjects(projects, { ...base, favourites: new Set(["fav"]) }, now);
    expect(pinned[0]?.id).toBe("fav");
    const hidden = filterProjects(projects, { ...base, chips: new Set(["hideEmpty" as const]) }, now);
    expect(hidden.map((p) => p.id)).not.toContain("empty");
  });

  it("combines attention, agent and activity filters with sorting", () => {
    expect(filterProjects(projects, { ...base, chips: new Set(["attention" as const]) }, now).map((p) => p.id)).toEqual(["busy"]);
    expect(filterProjects(projects, { ...base, agent: "muse", sort: "blocked" }, now)[0]?.id).toBe("busy");
    expect(filterProjects(projects, { ...base, chips: new Set(["active30" as const]) }, now).map((p) => p.id)).not.toContain("empty");
  });

  it("reads favourites defensively", () => {
    expect(readFavourites({ getItem: () => '["a", 3, "b"]' })).toEqual(["a", "b"]);
    expect(readFavourites({ getItem: () => "not json" })).toEqual([]);
    expect(readFavourites(null)).toEqual([]);
  });
});

const issue = (partial: Partial<IssueItem>): IssueItem => ({
  id: "i1",
  identifier: "PRJ-1",
  sourceKind: "projects",
  title: "One",
  stateName: "Todo",
  stateType: "unstarted",
  priority: 2,
  estimate: null,
  agentKey: "muse",
  projectId: null,
  projectName: null,
  milestoneName: null,
  assigneeName: null,
  createdAt: null,
  completedAt: null,
  archivedAt: null,
  deletedAt: null,
  url: null,
  blocked: false,
  startedAt: null,
  updatedAt: null,
  pickedUpAt: null,
  ...partial,
});

describe("bulk selection", () => {
  const issues = [
    issue({ id: "a", identifier: "PRJ-1" }),
    issue({ id: "b", identifier: "MUD-2", sourceKind: "linear" }),
    issue({ id: "c", identifier: "PRJ-3" }),
  ];

  it("separates native keys from skipped non-native rows", () => {
    const selection = selectionOf(issues, new Set(["a", "b", "c"]));
    expect([...selection.keys]).toEqual(["PRJ-1", "PRJ-3"]);
    expect(selection.skipped).toBe(1);
  });

  it("shift-click selects a range and toggles it off again", () => {
    const ranged = toggleSelection(new Set(["a"]), issues, 2, 0, true);
    expect([...ranged].sort()).toEqual(["a", "b", "c"]);
    const off = toggleSelection(ranged, issues, 2, 0, true);
    expect(off.size).toBe(0);
  });

  it("builds the bulk request with label operations", () => {
    expect(bulkPatchBody(["PRJ-1", "PRJ-3"], { status: "todo", addLabels: "bug, ui", removeLabels: "stale" })).toEqual({
      keys: ["PRJ-1", "PRJ-3"],
      patch: { status: "todo" },
      addLabels: ["bug", "ui"],
      removeLabels: ["stale"],
    });
  });
});

describe("human-first desk helpers (PRJ-984)", () => {
  const card = (partial: Partial<DecisionCard>): DecisionCard =>
    ({
      id: "c1",
      kind: "decision",
      title: "Ship the desk",
      summary: "Layout call",
      why: "Assigned to you",
      from: "muse",
      fromLabel: "Turtwig",
      projectName: "Projects",
      priority: 2,
      createdAt: null,
      updatedAt: null,
      dueDate: null,
      href: "/issues/PRJ-984",
      ticket: null,
      recommendedAction: "approve",
      actions: [],
      sources: [],
      ...partial,
    }) as DecisionCard;

  it("filters cards by kind and multi-word search", () => {
    const cards = [card({}), card({ id: "c2", kind: "blocked", title: "Kart cache" })];
    expect(filterDecisionCards(cards, "turtwig desk")).toHaveLength(1);
    expect(filterDecisionCards(cards, "", "blocked").map((c) => c.id)).toEqual(["c2"]);
    expect(filterDecisionCards(cards, "missing")).toEqual([]);
  });

  it("counts only cards that offer Approve and labels the bulk button", () => {
    const cards = [
      card({ actions: [{ action: "approve", label: "Approve", primary: true, target: { channel: "ticket", ticketRef: "PRJ-984", pingId: null, boardId: null } }] }),
      card({ id: "c2", actions: [{ action: "done", label: "Done", primary: true, target: { channel: "ticket", ticketRef: "PRJ-1", pingId: null, boardId: null } }] }),
    ];
    expect(approvableDecisionCards(cards).map((entry) => entry.id)).toEqual(["c1"]);
    expect(approveAllLabel(0)).toBe("Approve all");
    expect(approveAllLabel(3)).toBe("Approve all (3)");
    expect(approveAllLabel(3, true)).toBe("Approving…");
  });

  it("filters update groups and drops empty ones", () => {
    const groups = [
      {
        key: "today",
        label: "Today",
        count: 2,
        updates: [
          { id: "1", text: "Turtwig moved PRJ-983", key: "PRJ-983" },
          { id: "2", text: "Dot commented", key: "PRJ-984" },
        ],
      },
    ] as never[];
    const filtered = filterDeskUpdateGroups(groups, "prj-983");
    expect(filtered).toHaveLength(1);
    expect(filtered[0]?.count).toBe(1);
    expect(filterDeskUpdateGroups(groups, "zzz")).toEqual([]);
  });

  it("maps d/a/u shortcuts only", () => {
    expect(deskShortcutAction("d")).toBe("done");
    expect(deskShortcutAction("A")).toBe("approve");
    expect(deskShortcutAction("u")).toBe("unblock");
    expect(deskShortcutAction("x")).toBeNull();
  });
});
