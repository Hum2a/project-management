import { describe, expect, it } from "vitest";
import { planDecisionReply } from "../src/decision.ts";
import {
  buildDecisionCards,
  deskActionMessage,
  describeDeskUpdate,
  filterDecisionCards,
  groupDeskUpdates,
  makeDeskUndo,
  parseDeskAction,
  parseDeskApproveAll,
  parseDeskUndo,
  parseDeskUpdatesQuery,
  parseQuickSubmit,
  selectApproveAllCards,
  type DecisionCard,
  type DecisionCardInput,
  type DeskUpdateInput,
} from "../src/my-desk.ts";

describe("parseDeskAction", () => {
  it("accepts a card action verbatim and the flat form", () => {
    const nested = parseDeskAction({
      action: "approve",
      target: { channel: "ping", ticketRef: "PRJ-615", pingId: "p-1", boardId: null },
    });
    expect(nested.ok && nested.value).toEqual({
      action: "approve",
      target: { channel: "ping", ticketRef: "PRJ-615", pingId: "p-1", boardId: null },
      note: null,
      blocker: null,
    });
    const flat = parseDeskAction({ action: "done", ticketRef: "MUD-4", note: " shipped " });
    expect(flat.ok && flat.value.note).toBe("shipped");
    expect(flat.ok && flat.value.target.ticketRef).toBe("MUD-4");
  });

  it("rejects nowhere-to-land, bad actions and misplaced blocker", () => {
    expect(parseDeskAction({ action: "done", target: {} }).ok).toBe(false);
    expect(parseDeskAction({ action: "yolo", ticketRef: "PRJ-1" }).ok).toBe(false);
    // Unblock on a ping/board item is valid: ticket resolves server-side.
    expect(parseDeskAction({ action: "unblock", pingId: "p-1" }).ok).toBe(true);
    expect(parseDeskAction({ action: "submit", boardId: "b-1" }).ok).toBe(false);
    expect(parseDeskAction({ action: "done", ticketRef: "PRJ-1", blocker: "PRJ-2" }).ok).toBe(false);
    expect(parseDeskAction({ action: "done", ticketRef: "PRJ-1", note: "x".repeat(2001) }).ok).toBe(false);
    const unblock = parseDeskAction({ action: "unblock", ticketRef: "PRJ-1", blocker: "PRJ-2" });
    expect(unblock.ok && unblock.value.blocker).toBe("PRJ-2");
  });

  it("messages keep the verb and append the note", () => {
    expect(deskActionMessage("approve", null)).toContain("Approved");
    expect(deskActionMessage("reject", "too risky")).toContain("too risky");
  });
});

describe("undo descriptor", () => {
  it("round-trips, canonicalises the actor and enforces expiry", () => {
    const now = new Date("2026-12-17T23:00:00Z");
    const undo = makeDeskUndo(
      "done",
      "humza",
      [
        { kind: "ticket-status", key: "PRJ-1", from: "todo", to: "done" },
        { kind: "inbox-state", channel: "ping", id: "p-1", read: false, archived: false },
      ],
      now,
    );
    const parsed = parseDeskUndo({ undo }, now);
    expect(parsed.ok && parsed.value.steps).toHaveLength(2);
    expect(parseDeskUndo(undo, now).ok).toBe(true);
    const later = new Date(now.getTime() + 25 * 3_600_000);
    expect(parseDeskUndo({ undo }, later).ok).toBe(false);
  });

  it("rejects tampered steps and versions; empty steps are a no-op undo", () => {
    const now = new Date("2026-12-17T23:00:00Z");
    const undo = makeDeskUndo("done", "humza", [], now);
    expect(parseDeskUndo({ undo }, now).ok).toBe(true);
    expect(parseDeskUndo({ undo: { ...undo, v: 2 } }, now).ok).toBe(false);
    expect(parseDeskUndo({ undo: { ...undo, steps: [{ kind: "drop-table" }] } }, now).ok).toBe(false);
    expect(parseDeskUndo({ undo: { ...undo, actor: "!!!" } }, now).ok).toBe(false);
  });
});

describe("parseQuickSubmit", () => {
  it("title only: task, muse for humza, caller otherwise", () => {
    const humza = parseQuickSubmit({ title: " Sort layout " }, "humza");
    expect(humza.ok && humza.value).toMatchObject({ title: "Sort layout", agent: "muse", type: "task" });
    const muse = parseQuickSubmit({ title: "x" }, "turtwig");
    expect(muse.ok && muse.value.agent).toBe("muse");
    const grok = parseQuickSubmit({ title: "x", agent: "dot" }, "grok");
    expect(grok.ok && grok.value.agent).toBe("dot");
    expect(parseQuickSubmit({ title: "" }, "humza").ok).toBe(false);
    expect(parseQuickSubmit({ title: "x", agent: "!!!" }, "humza").ok).toBe(false);
  });
});

const cardInput = (over: Partial<DecisionCardInput>): DecisionCardInput => ({
  id: "item-1",
  kind: "decision",
  title: "PRJ-615: Your desk",
  summary: null,
  why: "Needs your call",
  from: "muse",
  projectName: "project-management",
  priority: 2,
  createdAt: "2026-12-17T22:00:00Z",
  updatedAt: null,
  dueDate: null,
  href: "/issues/PRJ-615",
  ticket: {
    ref: "PRJ-615",
    title: "Your desk",
    status: "Todo",
    agent: "humza",
    projectName: "project-management",
    blocked: false,
    blockedBy: [],
    blocks: [],
    pullRequests: [],
    href: "/issues/PRJ-615",
  },
  target: { channel: "ticket", ticketRef: "PRJ-615", pingId: null, boardId: null },
  ...over,
});

describe("buildDecisionCards", () => {
  it("dedupes owner ticket + ping + blocker into one card with union target", () => {
    const cards = buildDecisionCards([
      cardInput({ id: "ticket:1" }),
      cardInput({
        id: "ping:p-1",
        kind: "message",
        title: "question from muse",
        summary: "Which layout do you want for the desk cards?",
        target: { channel: "ping", ticketRef: "PRJ-615", pingId: "p-1", boardId: null },
      }),
      cardInput({ id: "blocked:1", kind: "blocked", title: "PRJ-615 blocked" }),
      cardInput({
        id: "ping:p-2",
        kind: "message",
        title: "No ticket ping",
        ticket: null,
        target: { channel: "ping", ticketRef: null, pingId: "p-2", boardId: null },
      }),
    ]);
    expect(cards).toHaveLength(2);
    const [card] = cards;
    expect(card!.sources).toEqual(["ticket:1", "ping:p-1", "blocked:1"]);
    expect(card!.kind).toBe("decision");
    expect(card!.summary).toContain("Which layout");
    expect(card!.fromLabel).toBe("Turtwig");
    expect(card!.actions.map((entry) => entry.action)).toEqual(["approve", "reject", "done", "submit"]);
    expect(card!.actions[0]).toMatchObject({ primary: true, label: "Approve" });
    expect(card!.actions[0]!.target.pingId).toBe("p-1");
    expect(cards[1]!.actions.map((entry) => entry.action)).toEqual(["done", "approve", "reject"]);
  });

  it("blocked root recommends Done; blocked-by recommends Unblock", () => {
    const root = buildDecisionCards([
      cardInput({
        kind: "blocked",
        ticket: { ...cardInput({}).ticket!, blocks: [{ key: "PRJ-9", title: null, agent: "dot" }] },
      }),
    ]);
    expect(root[0]!.recommendedAction).toBe("done");
    const waiting = buildDecisionCards([
      cardInput({
        kind: "blocked",
        ticket: { ...cardInput({}).ticket!, blocked: true, blockedBy: [{ key: "PRJ-9", title: null, agent: "dot" }] },
      }),
    ]);
    expect(waiting[0]!.actions.map((entry) => entry.action)).toEqual(["unblock", "approve", "done"]);
  });

  it("blocked ping with no ticket does not offer Unblock (it 400'd and bounced back)", () => {
    const cards = buildDecisionCards([
      cardInput({ kind: "blocked", ticket: null, target: { channel: "ping", ticketRef: null, pingId: "p-9", boardId: null } }),
    ]);
    expect(cards[0]!.actions.map((entry) => entry.action)).toEqual(["approve", "done"]);
  });
});

describe("parseDeskApproveAll + selectApproveAllCards", () => {
  it("accepts an empty body and optional desk filters", () => {
    const empty = parseDeskApproveAll({});
    expect(empty.ok && empty.value).toEqual({ agent: null, kind: "all", query: null, cardIds: null, note: null });
    const filtered = parseDeskApproveAll({ agent: "turtwig", kind: "decision", query: " layout ", cardIds: ["ticket:1"], note: " ship it " });
    expect(filtered.ok && filtered.value).toEqual({
      agent: "muse",
      kind: "decision",
      query: "layout",
      cardIds: ["ticket:1"],
      note: "ship it",
    });
  });

  it("rejects unknown agents, kinds and oversized cardIds", () => {
    expect(parseDeskApproveAll({ agent: "not-an-agent" }).ok).toBe(false);
    expect(parseDeskApproveAll({ kind: "yolo" }).ok).toBe(false);
    expect(parseDeskApproveAll({ cardIds: "ticket:1" }).ok).toBe(false);
    expect(parseDeskApproveAll({ query: "x".repeat(201) }).ok).toBe(false);
  });

  it("selects only cards that offer Approve and reports missing ids", () => {
    const cards = buildDecisionCards([
      cardInput({ id: "ticket:1", title: "Decide the desk layout" }),
      cardInput({
        id: "ticket:2",
        kind: "blocked",
        title: "Kart cache",
        ticket: { ...cardInput({}).ticket!, ref: "PRJ-2", title: "Kart cache" },
        target: { channel: "ticket", ticketRef: "PRJ-2", pingId: null, boardId: null },
      }),
    ]);
    expect(filterDecisionCards(cards, "desk layout")).toHaveLength(1);
    const selected = selectApproveAllCards(cards, { kind: "all", query: null, cardIds: [cards[0]!.id, "missing"] });
    expect(selected.selected.map((card) => card.id)).toEqual([cards[0]!.id]);
    expect(selected.missingIds).toEqual(["missing"]);
    const none = selectApproveAllCards(cards, { kind: "message", query: null, cardIds: null });
    expect(none.selected).toEqual([]);
  });

  it("caps selection at 50 and reports the remainder", () => {
    const cards: DecisionCard[] = Array.from({ length: 52 }, (_, index) => ({
      ...buildDecisionCards([cardInput({ id: `ticket:${index}` })])[0]!,
      id: `ticket:${index}`,
    }));
    const selected = selectApproveAllCards(cards, { kind: "all", query: null, cardIds: null });
    expect(selected.selected).toHaveLength(50);
    expect(selected.remaining).toHaveLength(2);
  });
});

const update = (over: Partial<DeskUpdateInput>): DeskUpdateInput => ({
  id: "tickets:PRJ-1",
  type: "tickets",
  action: "updated",
  key: "PRJ-1",
  title: "Thing",
  status: "in_review",
  agent: "muse",
  projectId: "p1",
  projectName: "project-management",
  changedAt: "2026-12-17T22:00:00Z",
  url: null,
  fetch: null,
  ...over,
});

describe("grouped updates", () => {
  it("readable sentences with nicknames", () => {
    expect(describeDeskUpdate(update({}))).toBe("Turtwig moved PRJ-1 “Thing” to In Review");
    expect(describeDeskUpdate(update({ status: "done", agent: "humza" }))).toContain("Humza finished");
    expect(describeDeskUpdate(update({ type: "comments" }))).toContain("commented on PRJ-1");
    expect(describeDeskUpdate(update({ type: "board", key: null, title: "Shipped" }))).toBe("Turtwig posted “Shipped” to the board");
  });

  it("collapses repeats, newest first, groups by day/project/agent", () => {
    const now = new Date("2026-12-17T23:30:00Z");
    const items = [
      update({ id: "a", changedAt: "2026-12-17T20:00:00Z", status: "in_progress" }),
      update({ id: "b", changedAt: "2026-12-17T22:00:00Z" }),
      update({ id: "c", key: "PRJ-2", changedAt: "2026-12-16T22:00:00Z", agent: "grok", projectName: "kart-party" }),
    ];
    const byDay = groupDeskUpdates(items, { groupBy: "day", tz: "Europe/London", now });
    expect(byDay.total).toBe(2);
    expect(byDay.collapsed).toBe(1);
    expect(byDay.groups.map((group) => group.label)).toEqual(["Today", "Yesterday"]);
    expect(byDay.groups[0]!.updates[0]!.collapsed).toBe(1);
    const byProject = groupDeskUpdates(items, { groupBy: "project", now });
    expect(byProject.groups.map((group) => group.label)).toEqual(["project-management", "kart-party"]);
    const byAgent = groupDeskUpdates(items, { groupBy: "agent", now });
    expect(byAgent.groups.map((group) => group.label)).toEqual(["Turtwig", "Mudkip"]);
  });

  it("query parsing bounds everything", () => {
    expect(parseDeskUpdatesQuery({}).ok).toBe(true);
    expect(parseDeskUpdatesQuery({ days: "91" }).ok).toBe(false);
    expect(parseDeskUpdatesQuery({ groupBy: "colour" }).ok).toBe(false);
    expect(parseDeskUpdatesQuery({ tz: "Mars/Olympus" }).ok).toBe(false);
    const mine = parseDeskUpdatesQuery({ agent: "turtwig", scope: "mine" });
    expect(mine.ok && mine.value.agent).toBe("muse");
  });
});

describe("self-approve matrix (desk approve/reject routing)", () => {
  const route = (over: Parameters<typeof planDecisionReply>[0]) => planDecisionReply(over).action;

  it("never addresses the acting identity, aliases included", () => {
    // Own native ticket -> comment on the ticket.
    expect(route({ identity: "humza", from: "humza", channel: "ticket", ticketRef: "PRJ-1" })).toBe("native-comment");
    // Own linked ticket -> linked comment, not a self ping/dialog.
    expect(route({ identity: "muse", from: "turtwig", channel: "ticket", ticketRef: "MUD-4" })).toBe("linked-comment");
    // Own board post with no ticket -> board reply.
    expect(route({ identity: "humza", from: "humza", channel: "board", boardId: "b-1", ticketRef: null })).toBe("board-reply");
    // Own ping, nowhere to record -> mark read only.
    expect(route({ identity: "humza", from: "humza", channel: "ping", pingId: "p-1", ticketRef: null })).toBe("mark-read-only");
    // No sender at all + native ticket -> native comment.
    expect(route({ identity: "humza", from: null, channel: "ticket", ticketRef: "PRJ-1" })).toBe("native-comment");
  });

  it("native tickets always take a comment; other agents otherwise get a reply", () => {
    // Native comment notifies watchers passively and can never loop,
    // whoever sent the item.
    expect(route({ identity: "humza", from: "muse", channel: "ping", pingId: "p-1", ticketRef: "PRJ-1" })).toBe("native-comment");
    expect(route({ identity: "humza", from: "muse", channel: "ping", pingId: "p-1", ticketRef: "MUD-4" })).toBe("ping-reply");
    expect(route({ identity: "humza", from: "muse", channel: "ping", pingId: "p-1", ticketRef: null })).toBe("ping-reply");
    expect(route({ identity: "humza", from: "muse", channel: "ticket", ticketRef: "MUD-4" })).toBe("dialog");
    expect(route({ identity: "humza", from: "grok", channel: "board", boardId: "b-1", ticketRef: "MUD-4" })).toBe("dialog");
  });
});
