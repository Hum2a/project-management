import { describe, expect, it } from "vitest";
import {
  DIALOG_SINCE_OPTIONS,
  dialogChannels,
  dialogFiltersFromParams,
  dialogPlainText,
  dialogSinceIso,
  dialogSummary,
  filterDialogMessages,
  groupDialogDays,
  groupDialogThreads,
  timelineDialog,
  type DialogMessage,
} from "@/lib/dialog";

function message(over: Partial<DialogMessage> & { id: string }): DialogMessage {
  return {
    type: "log",
    from: "muse",
    to: "grok",
    channel: "grok-bot-direct",
    kind: "log",
    message: "hello",
    ticket: null,
    chainId: "chain-1",
    parentId: null,
    depth: 0,
    createdAt: "2026-12-14T10:00:00.000Z",
    read: false,
    ...over,
  };
}

const messages: DialogMessage[] = [
  message({ id: "m1", message: "First line", chainId: "chain-1", createdAt: "2026-12-14T09:00:00.000Z" }),
  message({
    id: "p1",
    type: "ping",
    kind: "question",
    channel: "ping",
    message: "Which layout? PRJ-615",
    ticket: "PRJ-615",
    chainId: "chain-2",
    createdAt: "2026-12-14T10:00:00.000Z",
    read: false,
  }),
  message({
    id: "p2",
    type: "ping",
    kind: "blocked",
    channel: null,
    message: "Blocked on ADE-66",
    ticket: "linear:ADE-66",
    chainId: "chain-3",
    createdAt: "2026-12-15T11:00:00.000Z",
    read: true,
  }),
  message({
    id: "m2",
    message: "Second reply",
    chainId: "chain-1",
    createdAt: "2026-12-14T12:00:00.000Z",
    from: "grok",
    to: "muse",
  }),
];

describe("dialog URL filters", () => {
  it("reads known params and falls back for invalid values", () => {
    const filters = dialogFiltersFromParams(
      new URLSearchParams("q=hello&agent=muse&with=grok&channel=ping&ticket=PRJ-1&kind=blocked&read=unread&since=7d&view=timeline&order=oldest"),
    );
    expect(filters).toMatchObject({
      query: "hello",
      agent: "muse",
      withAgent: "grok",
      channel: "ping",
      ticket: "PRJ-1",
      kind: "blocked",
      read: "unread",
      since: "7d",
      view: "timeline",
      order: "oldest",
    });
    expect(dialogFiltersFromParams(new URLSearchParams("view=wat&since=forever&kind=wat&read=wat"))).toMatchObject({
      view: "threads",
      since: "all",
      kind: "all",
      read: "all",
      order: "newest",
    });
  });

  it("turns since presets into an ISO lower bound", () => {
    const now = new Date("2026-12-16T12:00:00.000Z");
    expect(dialogSinceIso("all", now)).toBeNull();
    expect(dialogSinceIso("24h", now)).toBe("2026-12-15T12:00:00.000Z");
    expect(dialogSinceIso("7d", now)).toBe("2026-12-09T12:00:00.000Z");
    expect(dialogSinceIso("30d", now)).toBe("2026-11-16T12:00:00.000Z");
    expect(DIALOG_SINCE_OPTIONS.map(([value]) => value)).toContain("7d");
  });
});

describe("dialog filtering", () => {
  const filters = dialogFiltersFromParams(new URLSearchParams());

  it("searches message text, ticket, sender and channel case-insensitively", () => {
    expect(filterDialogMessages(messages, { ...filters, query: "LAYOUT prj-615" }).map((m) => m.id)).toEqual(["p1"]);
    expect(filterDialogMessages(messages, { ...filters, query: "second" }).map((m) => m.id)).toEqual(["m2"]);
    expect(filterDialogMessages(messages, { ...filters, query: "grok-bot-direct" }).map((m) => m.id)).toEqual(["m1", "m2"]);
  });

  it("filters kind, read, ticket, channel and pair", () => {
    expect(filterDialogMessages(messages, { ...filters, kind: "ping" }).map((m) => m.id)).toEqual(["p1", "p2"]);
    expect(filterDialogMessages(messages, { ...filters, kind: "blocked" }).map((m) => m.id)).toEqual(["p2"]);
    expect(filterDialogMessages(messages, { ...filters, read: "unread" }).map((m) => m.id)).toEqual(["p1"]);
    expect(filterDialogMessages(messages, { ...filters, read: "read" }).map((m) => m.id)).toEqual(["p2"]);
    expect(filterDialogMessages(messages, { ...filters, ticket: "prj-615" }).map((m) => m.id)).toEqual(["p1"]);
    expect(filterDialogMessages(messages, { ...filters, channel: "ping" }).map((m) => m.id)).toEqual(["p1", "p2"]);
    const withOutsider = [...messages, message({ id: "x1", from: "dot", to: "muse", chainId: "chain-4" })];
    expect(filterDialogMessages(withOutsider, { ...filters, agent: "muse", withAgent: "grok" }).map((m) => m.id)).toEqual(["m1", "p1", "p2", "m2"]);
    expect(filterDialogMessages(withOutsider, { ...filters, agent: "dot", withAgent: "grok" }).map((m) => m.id)).toEqual([]);
    expect(filterDialogMessages(withOutsider, { ...filters, agent: "dot" }).map((m) => m.id)).toEqual(["x1"]);
    expect(filterDialogMessages(messages, { ...filters, agent: "grok", withAgent: "grok" }).map((m) => m.id)).toEqual(["m1", "p1", "p2", "m2"]);
  });
});

describe("dialog grouping and display", () => {
  it("groups replies into chronological threads and sorts threads newest or oldest first", () => {
    const newest = groupDialogThreads(messages, "newest");
    expect(newest.map((thread) => thread.key)).toEqual(["chain-3", "chain-1", "chain-2"]);
    const chain1 = newest.find((thread) => thread.key === "chain-1")!;
    expect(chain1.messages.map((m) => m.id)).toEqual(["m1", "m2"]);
    expect(chain1.agents).toEqual(["grok", "muse"]);
    expect(chain1.logs).toBe(2);
    expect(chain1.pings).toBe(0);
    expect(groupDialogThreads(messages, "oldest").map((thread) => thread.key)).toEqual(["chain-1", "chain-2", "chain-3"]);
  });

  it("builds a flat timeline in either order and groups it by UK day", () => {
    expect(timelineDialog(messages, "newest").map((m) => m.id)).toEqual(["p2", "m2", "p1", "m1"]);
    expect(timelineDialog(messages, "oldest").map((m) => m.id)).toEqual(["m1", "p1", "m2", "p2"]);
    const days = groupDialogDays(timelineDialog(messages, "oldest"));
    expect(days.map((day) => day.messages.map((m) => m.id))).toEqual([
      ["m1", "p1", "m2"],
      ["p2"],
    ]);
    expect(days[0]?.label).toContain("14 Dec 2026");
  });

  it("summarises totals, unread pings, agents and channels", () => {
    const summary = dialogSummary(messages);
    expect(summary).toMatchObject({ total: 4, threads: 3, pings: 2, logs: 2, unread: 1 });
    expect(summary.agents).toEqual(["grok", "muse"]);
    expect(dialogChannels(messages)).toEqual(["grok-bot-direct", "ping"]);
  });

  it("exports plain text with readable metadata and untouched message bodies", () => {
    const text = dialogPlainText([messages[0]!, messages[1]!], "Dialog export");
    expect(text).toContain("Dialog export");
    expect(text).toContain("muse -> grok");
    expect(text).toContain("grok-bot-direct · log");
    expect(text).toContain("ping · question · unread · ticket PRJ-615");
    expect(text).toContain("Which layout? PRJ-615");
    expect(text).not.toContain("<strong>");
  });
});
