import { describe, expect, it } from "vitest";
import {
  DECISION_TEMPLATES,
  contextAction,
  extractTicketRefs,
  filterInboxQol,
  filterPings,
  fixIssueHref,
  groupAutoBlockerPings,
  groupInbox,
  isAutoBlockerPing,
  isHidden,
  moveIndex,
  needsDecision,
  normalizeTicketRef,
  parseBlockerMessage,
  parseTicketContext,
  readLocalState,
  type QolInboxItem,
} from "@/lib/qol";

describe("normalizeTicketRef", () => {
  it("fixes linear:ADE-66 to the resolving Projects route", () => {
    const ref = normalizeTicketRef("linear:ADE-66");
    expect(ref?.key).toBe("ADE-66");
    expect(ref?.projectsHref).toBe("/issues/ADE-66");
    expect(ref?.contextKey).toBe("ADE-66");
    expect(ref?.source).toBe("linear");
  });

  it("handles workspace linear refs and bare keys", () => {
    expect(normalizeTicketRef("linear:lifesmart:ENG-15")?.key).toBe("ENG-15");
    expect(normalizeTicketRef("MUD-12")?.projectsHref).toBe("/issues/MUD-12");
  });

  it("handles github and native refs with external links", () => {
    const gh = normalizeTicketRef("github:Hum2a/project-management#195");
    expect(gh?.key).toBe("Hum2a/project-management#195");
    expect(gh?.externalHref).toBe("https://github.com/Hum2a/project-management/issues/195");
    expect(gh?.projectsHref).toContain("/issues/github%3A");
    const prj = normalizeTicketRef("prj-471");
    expect(prj?.key).toBe("PRJ-471");
    expect(prj?.isNative).toBe(true);
  });

  it("unwraps URLs", () => {
    expect(normalizeTicketRef("https://linear.app/mudkips-army/issue/ADE-66/x")?.key).toBe("ADE-66");
    expect(normalizeTicketRef("https://github.com/Hum2a/x/pull/9")?.key).toBe("Hum2a/x#9");
    expect(normalizeTicketRef("https://projects.humza.website/issues/PRJ-9")?.key).toBe("PRJ-9");
    expect(normalizeTicketRef("")).toBeNull();
    expect(normalizeTicketRef(null)).toBeNull();
  });
});

describe("fixIssueHref", () => {
  it("rewrites broken server hrefs", () => {
    expect(fixIssueHref("/issues/linear%3AADE-66")).toBe("/issues/ADE-66");
    expect(fixIssueHref("/issues/linear:ADE-66")).toBe("/issues/ADE-66");
    expect(fixIssueHref("/board")).toBe("/board");
    expect(fixIssueHref("/issues/PRJ-1")).toBe("/issues/PRJ-1");
  });
});

describe("blocker pings", () => {
  const ping = {
    id: "p1",
    from: "muse",
    kind: "blocked",
    autoSource: "blocker",
    ticket: "linear:ADE-66",
    message: "Your ticket linear:ADE-66 is blocking 1 open ticket: linear:ADE-70. Unblocking it clears work for others.",
    read: false,
  };

  it("parses blocker + downstream", () => {
    const parsed = parseBlockerMessage(ping.message, ping.ticket);
    expect(parsed?.blocker.key).toBe("ADE-66");
    expect(parsed?.downstream.map((ref) => ref.key)).toEqual(["ADE-70"]);
    expect(isAutoBlockerPing(ping)).toBe(true);
    expect(isAutoBlockerPing({ id: "x", message: "hello" })).toBe(false);
  });

  it("groups auto blocker pings with downstream count", () => {
    const grouped = groupAutoBlockerPings([
      ping,
      { ...ping, id: "p2", ticket: "PRJ-471", message: "Your ticket PRJ-471 is blocking 1 open ticket: PRJ-475. Unblocking it clears work for others." },
      { id: "p3", from: "dot", kind: "question", message: "Which layout?", read: false },
    ]);
    expect(grouped.autoBlocker).toHaveLength(2);
    expect(grouped.rest).toHaveLength(1);
    expect(grouped.downstreamCount).toBe(2);
    expect(grouped.unreadAuto).toBe(2);
  });

  it("extracts refs from text deduped", () => {
    expect(extractTicketRefs("see linear:ADE-66 and ADE-66 and PRJ-1").map((ref) => ref.key)).toEqual(["ADE-66", "PRJ-1"]);
  });
});

const inboxItem = (patch: Partial<QolInboxItem>): QolInboxItem => ({
  id: "i1",
  channel: "ping",
  title: "blocked from muse",
  body: "Your ticket linear:ADE-66 is blocking 1 open ticket: linear:ADE-70.",
  from: "muse",
  createdAt: "2026-12-16T09:07:44.000Z",
  unread: true,
  ticketRef: "linear:ADE-66",
  projectName: "freeparkingfinder",
  href: "/issues/linear%3AADE-66",
  pingId: "p1",
  boardId: null,
  ...patch,
});

describe("inbox filtering/grouping", () => {
  const items = [
    inboxItem({}),
    inboxItem({ id: "i2", channel: "board", from: "dot", unread: false, title: "Update", body: "All green", ticketRef: null, projectName: null, kind: "update", priority: "high" }),
    inboxItem({ id: "i3", channel: "ticket", from: "humza", title: "Decide layout", kind: "question", priority: 1 }),
  ];
  const base = { query: "", kind: "all", agent: "all", project: "all", read: "all", priority: "all" };

  it("filters by query/agent/project/read/priority/kind", () => {
    expect(filterInboxQol(items, { ...base, query: "ade-66" })).toHaveLength(2);
    expect(filterInboxQol(items, { ...base, agent: "dot" })).toHaveLength(1);
    expect(filterInboxQol(items, { ...base, project: "freeparkingfinder" })).toHaveLength(2);
    expect(filterInboxQol(items, { ...base, read: "unread" })).toHaveLength(2);
    expect(filterInboxQol(items, { ...base, priority: "high" })).toHaveLength(1);
    expect(filterInboxQol(items, { ...base, priority: "urgent" })).toHaveLength(1);
    expect(filterInboxQol(items, { ...base, kind: "question" })).toHaveLength(1);
    expect(filterInboxQol(items, { ...base, kind: "board" })).toHaveLength(1);
  });

  it("groups", () => {
    expect(groupInbox(items, "channel").map((group) => group.label)).toEqual(["ping", "board", "ticket"]);
    expect(groupInbox(items, "none")[0]?.unread).toBe(2);
  });

  it("filters pings", () => {
    const pings = [
      { id: "1", from: "muse", kind: "blocked", priority: "high", message: "x", read: false },
      { id: "2", from: "dot", kind: "done", priority: "normal", message: "y", read: true },
    ];
    expect(filterPings(pings, { ...base, kind: "blocked" })).toHaveLength(1);
    expect(filterPings(pings, { ...base, read: "read" })).toHaveLength(1);
  });
});

describe("local state + decision + keyboard", () => {
  it("hides snoozed/archived, tolerates server fields", () => {
    const local = { a: { archived: true, at: "2026-12-16T00:00:00Z" }, b: { snoozedUntil: "2999-01-01T00:00:00Z", at: "x" } };
    expect(isHidden({ id: "a" }, local)).toBe(true);
    expect(isHidden({ id: "b" }, local)).toBe(true);
    expect(isHidden({ id: "c", state: "archived" }, {})).toBe(true);
    expect(isHidden({ id: "d" }, {})).toBe(false);
    expect(readLocalState(null)).toEqual({});
    expect(readLocalState({ getItem: () => "nope" })).toEqual({});
  });

  it("detects decisions and moves selection", () => {
    expect(needsDecision({ id: "1", kind: "question" })).toBe(true);
    expect(needsDecision({ id: "2", channel: "ticket" })).toBe(true);
    expect(needsDecision({ id: "3", kind: "done", message: "shipped" })).toBe(false);
    expect(moveIndex(-1, 1, 3)).toBe(0);
    expect(moveIndex(2, 1, 3)).toBe(2);
    expect(moveIndex(0, -1, 3)).toBe(0);
  });
});

describe("parseTicketContext", () => {
  it("parses the unified issue shape with duplicated relations", () => {
    const ref = normalizeTicketRef("linear:ADE-66")!;
    const context = parseTicketContext(
      {
        identifier: "ADE-66",
        title: "Signed mobile release pipeline",
        stateName: "Backlog",
        agentKey: "humza",
        projectName: "freeparkingfinder",
        priority: 2,
        url: "https://linear.app/mudkips-army/issue/ADE-66/x",
        sourceKind: "linear",
        blocked: true,
        relations: [
          { role: "blocks", otherIdentifier: "linear:ADE-70", otherTitle: "Device testing" },
          { role: "blocks", otherIdentifier: "linear:ADE-70", otherTitle: "Device testing" },
          { role: "blocked-by", otherIdentifier: "linear:ADE-55", otherTitle: "Store accounts" },
        ],
      },
      ref,
    );
    expect(context?.title).toContain("Signed mobile");
    expect(context?.priority).toBe("high");
    expect(context?.blocks).toHaveLength(1);
    expect(context?.blocks[0]?.ref.projectsHref).toBe("/issues/ADE-70");
    expect(context?.blockedBy[0]?.title).toBe("Store accounts");
    expect(contextAction(context!)).toContain("ADE-70");
  });

  it("parses the native context shape", () => {
    const ref = normalizeTicketRef("PRJ-471")!;
    const context = parseTicketContext(
      {
        key: "PRJ-471",
        ticket: { key: "PRJ-471", title: "Pipeline", status: "in_progress", agent: "humza", blocked: false },
        relations: { blockedBy: ["PRJ-1"], blocks: [{ key: "PRJ-475", title: "Downstream" }] },
        suggestedNextAction: "Do the thing",
        project: { name: "freeparkingfinder" },
      },
      ref,
    );
    expect(context?.state).toBe("in_progress");
    expect(context?.project).toBe("freeparkingfinder");
    expect(context?.blocks[0]?.title).toBe("Downstream");
    expect(contextAction(context!)).toBe("Do the thing");
  });

  it("rejects error payloads", () => {
    expect(parseTicketContext({ error: "not found" }, normalizeTicketRef("ADE-66")!)).toBeNull();
  });
});

describe("decision templates + channels (PRJ-704)", () => {
  it("approve/reject/default/defer templates are complete", () => {
    expect(DECISION_TEMPLATES.map((t) => t.label)).toEqual(["Approve", "Reject", "Use your default", "Defer"]);
    for (const template of DECISION_TEMPLATES) expect(template.body.length).toBeGreaterThan(10);
  });

  it("ticket-channel items need a decision even when from yourself", () => {
    expect(needsDecision({ id: "t1", channel: "ticket", from: "humza" } as never)).toBe(true);
    expect(needsDecision({ id: "p1", kind: "blocked", message: "Your ticket ADE-66 is blocking 1 open ticket: ADE-70." })).toBe(true);
    expect(needsDecision({ id: "p2", kind: "review-request" })).toBe(true);
  });
});
